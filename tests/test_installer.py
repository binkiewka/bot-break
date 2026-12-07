"""Installer CLI/PTY and transaction regression tests. Fakes never access host Docker."""
import json
import os
from pathlib import Path
import pty
import select
import signal
import subprocess
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / 'install.sh'
A, B = 'c' * 40, 'b' * 40
FAKE = r'''#!/usr/bin/env python3
import json, os, pathlib, sys
p=pathlib.Path(os.environ['FAKE_DB']); d=json.loads(p.read_text()); a=sys.argv[1:]; tool=pathlib.Path(sys.argv[0]).name
# No env-file contents or environment secrets are recorded.
d['events'].append([tool]+a)
def done(out='',code=0):
 p.write_text(json.dumps(d)); print(out) if out else None; sys.exit(code)
def container(n):
 if n not in d['containers']:done(code=1)
 return d['containers'][n]
if tool=='git':
 if a[0]=='init':pathlib.Path(a[-1]).mkdir(parents=True,exist_ok=True); done()
 if 'get-url' in a:done('https://github.com/binkiewka/bot-break.git')
 if 'fetch' in a:
  d['sha']=a[-1] if len(a[-1])==40 else 'b'*40;done()
 if 'rev-parse' in a:done(d.get('sha','c'*40))
 if 'status' in a:done(' M Dockerfile' if d.get('dirty') else '')
 if 'worktree' in a:
  w=pathlib.Path(a[-2]);(w/'deploy').mkdir(parents=True);(w/'deploy/Dockerfile').write_text('FROM scratch\n');done()
 done()
if a[0]=='info':done(code=1 if d.get('daemon_fail') else 0)
if a[0]=='context':done(d.get('endpoint','unix:///fake/docker.sock'))
if a[0]=='inspect':
 c=container(a[-1]);f=a[a.index('--format')+1] if '--format' in a else ''
 if 'len .Mounts' in f:done(c.get('topology','0|bridge|node|false|unless-stopped'))
 if 'index .Config.Labels' in f:done(c['labels'].get(f.split('"')[1],'<no value>'))
 if '.State.Running' in f:done('true' if c.get('running') else 'false')
 if '.Id' in f:done(c['id'])
 done(json.dumps([c]))
if a[0]=='build':done(code=1 if d.get('build_fail') else 0)
if a[0]=='create':
 name=a[a.index('--name')+1]
 if name in d['containers']:done(code=1)
 labels={}
 for i,v in enumerate(a):
  if v=='--label':k,val=a[i+1].split('=',1);labels[k]=val
 c={'id':'id-'+name,'labels':labels,'image':a[-1],'running':False,'args':a};d['containers'][name]=c;done(c['id'])
if a[0]=='start':
 c=container(a[-1]);
 if a[-1]=='test-game' and d.get('fail_start',0):d['fail_start']-=1;done(code=1)
 c['running']=True;done(a[-1])
if a[0]=='stop':container(a[-1])['running']=False;done()
if a[0]=='rename':
 if a[-1] in d['containers']:done(code=1)
 c=container(a[-2]);d['containers'][a[-1]]=c;del d['containers'][a[-2]];done()
if a[0]=='rm':container(a[-1]);del d['containers'][a[-1]];done()
if a[0]=='exec':
 c=container(a[1]);bad=d.get('preflight_fail') and '-preflight-' in a[1]
 bad=bad or (a[1]=='test-game' and d.get('bad_live_image')==c['image'])
 done(code=1 if bad else 0)
done(code=1)
'''


class InstallerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='bot-break installer ')
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.bin = self.root / 'bin'
        self.bin.mkdir()
        for name in ('git', 'docker'):
            p = self.bin / name
            p.write_text(FAKE)
            p.chmod(0o755)
        self.db = self.root / 'db.json'
        self.db.write_text(json.dumps({'containers': {}, 'events': []}))
        self.state = self.root / 'state'
        self.env = dict(os.environ, PATH=f'{self.bin}:{os.environ["PATH"]}',
                        FAKE_DB=str(self.db), HOME=str(self.root))
        self.env.pop('DOCKER_HOST', None)
        self.args = ['--name', 'test-game', '--state-dir', str(self.state), '--timeout', '1']

    def data(self):
        return json.loads(self.db.read_text())

    def patch(self, **values):
        d = self.data(); d.update(values); self.db.write_text(json.dumps(d))

    def run_script(self, action='install', flags=(), yes=True, ok=True):
        command = ['bash', str(SCRIPT), action] + self.args + (['--yes'] if yes else []) + list(flags)
        result = subprocess.run(command, env=self.env, text=True, input='',
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=20)
        self.assertEqual(result.returncode == 0, ok, result.stdout)
        return result.stdout

    def mutations(self):
        return [e for e in self.data()['events'] if e[0] == 'docker' and e[1] in
                ('build', 'create', 'start', 'stop', 'rename', 'rm')]

    def install(self):
        self.run_script(flags=['--ref', A])

    def test_noninteractive_requires_confirmation(self):
        self.run_script(yes=False, ok=False)
        self.assertFalse(self.state.exists())
        self.assertEqual(self.mutations(), [])

    def test_invalid_settings_no_mutations(self):
        for flags in (['--port', '0'], ['--port', '08080'], ['--port', '99999'],
                      ['--bind', '999.2.3.4'], ['--url', 'http://example.com'],
                      ['--url', 'https://user:pass@example.com'], ['--ref', 'main;touch x'],
                      ['--name', '../oops'], ['--timeout', '0'], ['--unknown']):
            self.run_script(flags=flags, ok=False)
        self.assertEqual(self.mutations(), [])

    def test_foreign_container_untouched(self):
        self.patch(containers={'test-game': {'id': 'foreign', 'labels': {}, 'running': True}})
        self.run_script(ok=False)
        self.assertFalse(self.state.exists())
        self.assertEqual(self.mutations(), [])

    def test_remote_daemon_refused(self):
        self.patch(endpoint='ssh://another-host')
        self.run_script(ok=False)
        self.assertFalse(self.state.exists())
        self.assertEqual(self.mutations(), [])

    def test_daemon_failure_no_mutations(self):
        self.patch(daemon_fail=True)
        self.run_script(ok=False)
        self.assertEqual(self.mutations(), [])

    def test_install_default_pin_loopback_and_preflight_cleanup(self):
        self.run_script()
        d = self.data(); c = d['containers']['test-game']
        self.assertTrue(c['running'])
        self.assertEqual(c['labels']['org.botbreak.revision'], 'cc78ecac59e1af264b4f306a95b58624f2033958')
        self.assertIn('127.0.0.1:8788:8080', c['args'])
        self.assertFalse(any('preflight' in name for name in d['containers']))
        self.assertFalse((self.state / '.lock').exists())

    def test_update_preserves_config_and_environment_file(self):
        self.run_script(flags=['--ref', A, '--bind', '0.0.0.0', '--port', '9123', '--url', 'https://game.example.org'])
        secret = 'TURN_CREDENTIAL=dummy-secret-for-test\n'
        (self.state / 'server.env').write_text(secret)
        before = {p: (self.state / p).read_bytes() for p in ['bind', 'port', 'url', 'server.env']}
        output = self.run_script('update', ['--ref', B])
        self.assertNotIn('dummy-secret', output)
        self.assertIn('0.0.0.0:9123:8080', self.data()['containers']['test-game']['args'])
        self.assertEqual(before, {p: (self.state / p).read_bytes() for p in before})
        previous = (self.state / 'previous').read_text().strip()
        self.assertEqual(self.data()['containers'][previous]['image'], f'bot-break-installer:{A}')
        self.assertFalse(self.data()['containers'][previous]['running'])

    def test_rollback_and_rollforward(self):
        self.install(); self.run_script('update', ['--ref', B]); self.run_script('rollback')
        self.assertEqual(self.data()['containers']['test-game']['image'], f'bot-break-installer:{A}')
        self.run_script('rollback')
        self.assertEqual(self.data()['containers']['test-game']['image'], f'bot-break-installer:{B}')

    def test_failed_build_leaves_current_running(self):
        self.install(); self.patch(build_fail=True)
        self.run_script('update', ['--ref', B], ok=False)
        self.assertTrue(self.data()['containers']['test-game']['running'])
        self.assertEqual(self.data()['containers']['test-game']['image'], f'bot-break-installer:{A}')
        self.assertFalse((self.state / '.lock').exists())

    def test_unhealthy_preflight_does_not_stop_current(self):
        self.install(); self.patch(preflight_fail=True)
        stops = sum(e[1] == 'stop' for e in self.mutations())
        self.run_script('update', ['--ref', B], ok=False)
        self.assertEqual(stops, sum(e[1] == 'stop' for e in self.mutations()))
        self.assertTrue(self.data()['containers']['test-game']['running'])
        self.assertFalse(any('preflight' in name for name in self.data()['containers']))

    def test_failed_start_recovers_previous(self):
        self.install(); self.patch(fail_start=1)
        output = self.run_script('update', ['--ref', B], ok=False)
        self.assertIn('Previous container restored and ready', output)
        self.assertTrue(self.data()['containers']['test-game']['running'])
        self.assertEqual(self.data()['containers']['test-game']['image'], f'bot-break-installer:{A}')
        self.assertTrue(any('failed' in name for name in self.data()['containers']))

    def test_failed_live_readiness_recovers_previous(self):
        self.install(); self.patch(bad_live_image=f'bot-break-installer:{B}')
        self.run_script('update', ['--ref', B], ok=False)
        self.assertTrue(self.data()['containers']['test-game']['running'])
        self.assertEqual(self.data()['containers']['test-game']['image'], f'bot-break-installer:{A}')

    def test_failed_rollback_keeps_rollback_reference_valid(self):
        self.install(); self.run_script('update', ['--ref', B])
        old = (self.state / 'previous').read_text().strip()
        self.patch(fail_start=1)
        self.run_script('rollback', ok=False)
        self.assertIn(old, self.data()['containers'])
        self.assertTrue(self.data()['containers']['test-game']['running'])
        self.assertEqual(self.data()['containers']['test-game']['image'], f'bot-break-installer:{B}')

    def test_partial_config_never_overwritten(self):
        self.state.mkdir(); (self.state / 'port').write_text('a pre-existing canary')
        self.run_script(ok=False)
        self.assertEqual((self.state / 'port').read_text(), 'a pre-existing canary')
        self.assertEqual(self.mutations(), [])

    def test_filesystem_root_state_refused(self):
        self.run_script(flags=['--state-dir', '/'], ok=False)
        self.assertEqual(self.mutations(), [])

    def test_locked_install_no_docker_mutations(self):
        self.state.mkdir(); (self.state / '.lock').mkdir()
        self.run_script(ok=False)
        self.assertEqual(self.mutations(), [])

    def test_dirty_worktree_refused_before_build(self):
        self.install(); self.patch(dirty=True)
        count = len(self.mutations())
        self.run_script('update', ok=False)
        self.assertEqual(count, len(self.mutations()))

    def test_config_is_data_not_shell(self):
        self.install()
        (self.state / 'port').write_text('$(touch /tmp/never-run-this)')
        count = len(self.mutations())
        self.run_script('update', ok=False)
        self.assertEqual(count, len(self.mutations()))

    def test_missing_previous_or_unowned_previous_refused(self):
        self.install(); self.run_script('rollback', ok=False)
        (self.state / 'previous').write_text('other-container\n')
        self.patch(containers={**self.data()['containers'], 'other-container': {'id': 'other', 'labels': {}, 'running': False}})
        count = len(self.mutations()); self.run_script('rollback', ok=False)
        self.assertEqual(count, len(self.mutations()))

    def test_modified_container_topology_refused(self):
        self.install()
        d = self.data(); d['containers']['test-game']['topology'] = '1|bridge|node|false|unless-stopped'
        self.db.write_text(json.dumps(d))
        count = len(self.mutations()); self.run_script('update', ok=False)
        self.assertEqual(count, len(self.mutations()))
        self.assertTrue(self.data()['containers']['test-game']['running'])

    def test_status_is_read_only(self):
        self.install(); count = len(self.mutations()); self.run_script('status')
        self.assertEqual(count, len(self.mutations()))

    def drive_pty(self, final):
        pid, fd = pty.fork()
        if pid == 0:
            os.execve('/bin/bash', ['bash', str(SCRIPT), 'install'] + self.args, self.env)
        output = b''
        try:
            for prompt, answer in [(b'Bind IPv4', b'\n'), (b'Host port', b'\n'),
                                   (b'Intended HTTPS URL', b'\n'), (b'Proceed?', final)]:
                deadline = time.monotonic() + 8
                while prompt not in output:
                    if time.monotonic() > deadline: self.fail(f'PTY prompt timed out: {output!r}')
                    if select.select([fd], [], [], .1)[0]: output += os.read(fd, 65536)
                os.write(fd, answer)
            deadline = time.monotonic() + 8
            while time.monotonic() < deadline:
                found, status = os.waitpid(pid, os.WNOHANG)
                if found: return os.waitstatus_to_exitcode(status), output
                if select.select([fd], [], [], .1)[0]:
                    try: output += os.read(fd, 65536)
                    except OSError: pass
            self.fail('PTY child did not finish')
        finally:
            try: os.kill(pid, signal.SIGKILL)
            except ProcessLookupError: pass
            try: os.waitpid(pid, 0)
            except ChildProcessError: pass
            os.close(fd)

    def test_terminal_confirmation_defaults_no(self):
        code, _ = self.drive_pty(b'\n')
        self.assertEqual(code, 0); self.assertFalse(self.state.exists()); self.assertEqual(self.mutations(), [])

    def test_terminal_eof_cancels(self):
        code, _ = self.drive_pty(b'\x04')
        self.assertNotEqual(code, 0); self.assertEqual(self.mutations(), [])

    def test_terminal_ctrl_c_cancels(self):
        code, _ = self.drive_pty(b'\x03')
        self.assertNotEqual(code, 0); self.assertEqual(self.mutations(), [])

    def test_terminal_yes_provisions(self):
        code, _ = self.drive_pty(b'y\n')
        self.assertEqual(code, 0); self.assertTrue(self.data()['containers']['test-game']['running'])


if __name__ == '__main__':
    unittest.main()
