# One-line installation

The GitHub-hosted installer builds the game in Docker and runs one standalone container. It does **not** install Docker, invoke `sudo`, obtain certificates, change DNS, or modify a reverse proxy/firewall.

## Requirements

A Linux host with Bash 4+, Git, GNU utilities (including `realpath`), and a working **local** Docker daemon accessible to your account. The download command also requires `curl`. Building needs internet access and sufficient disk/RAM for a Node-based image build. Node/pnpm are not required on the host. Remote Docker contexts and automatic adoption of existing containers are deliberately rejected.

## Quick install

```sh
curl -fsSL https://raw.githubusercontent.com/binkiewka/bot-break/main/install.sh -o bot-break-install.sh && bash bot-break-install.sh install --yes
```

This downloads the complete script before executing it, rather than running a partial network stream. It writes `bot-break-install.sh` in your current directory, replacing a file of that name if present. The `--yes` flag explicitly accepts the displayed installation defaults. **The URL tracks mutable `main`: executing it trusts the repository owner and GitHub.** For inspection/pinning, download first, read the script, and replace `main` in the URL with a reviewed full commit SHA. A script cannot authenticate itself against a compromised download source.

Default outcome:

- Container: `bot-break`, restart policy `unless-stopped`, application runs as non-root `node`.
- Host binding: **127.0.0.1:8788 → container 8080**. Open **http://127.0.0.1:8788/display** on that host. It is not reachable from other computers by default.
- State: `${XDG_DATA_HOME:-$HOME/.local/share}/bot-break/bot-break`.
- Application source: the installer’s explicit, tested **40-character Git commit pin**. Source objects are stored once in `source.git`; detached build worktrees share those objects. No source archive is downloaded/extracted.
- A no-port preflight container must serve valid `/health` JSON and the display SPA before an existing game is interrupted. The deployed container is probed again. This proves internal HTTP readiness, not public proxy delivery, TV performance or sensor behavior.

The app’s base Docker image is still the project Dockerfile’s `node:24-alpine`; a pinned application commit is **not** a promise of a bit-identical, digest-pinned image build.

### Interactive / custom installation

```sh
# Inspect first, then run the wizard. Final confirmation defaults to No.
less bot-break-install.sh
bash bot-break-install.sh install

# Separate name, explicitly exposed to the network on a custom port:
bash bot-break-install.sh install --yes --name party-game --bind 0.0.0.0 --port 8790

# Or keep loopback binding behind an existing trusted HTTPS proxy:
bash bot-break-install.sh install --yes --url https://game.example.com
```

`0.0.0.0` exposes the published port on all IPv4 interfaces. Use a real host address in your browser, not `0.0.0.0`. Decide access/firewall rules yourself; the installer does not provide authentication or secure internet admission. Without `--yes`, mutation requires a terminal and explicit confirmation. EOF/Ctrl+C cancels. `--help` makes no changes.

Motion aiming requires **trusted HTTPS** and sensor permissions. Plain HTTP supports trackpad/mouse. `--url` only records/prints your intended address: **it does not set up or verify HTTPS**. Follow [reverse-proxy examples](../deploy/README.md) and verify public join/play/results yourself.

## Update and rollback

Use the same account, `--name` and any custom `--state-dir` on every invocation.

```sh
# Download the latest installer, then deploy its tested application pin:
curl -fsSL https://raw.githubusercontent.com/binkiewka/bot-break/main/install.sh -o bot-break-install.sh && bash bot-break-install.sh update --yes

# Deliberately opt into a different application revision:
bash bot-break-install.sh update --yes --ref main
# Prefer --ref <reviewed-full-commit-sha> for controlled deployment.

bash bot-break-install.sh rollback --yes
bash bot-break-install.sh status
```

The installer resolves a supplied tag/branch to one immutable commit before building. **A custom ref is an opt-in, not necessarily a tested release.** After installing a custom revision, pass that ref explicitly for later updates if you do not want to return to the installer’s tested default pin.

Each successful replacement retains the preceding stopped container, with its original environment/configuration, and atomically records it for rollback. Rollback switches to that container; another rollback can switch forward again. Candidates are tested before downtime. A failed start/readiness check after cutover attempts to restore and recheck the previous container; a failed recovery is reported, not called success. Failed/older containers and images are retained for inspection; no image/volume pruning occurs.

**Any replacement—including rerunning `install`—resets active in-memory rooms.** Browser clients may reconnect, but the old rooms do not survive. Announce maintenance; reload existing tabs after an asset-version change.

The build/configuration lock prevents simultaneous mutations in the same state directory. After an uncatchable `SIGKILL` or host crash, inspect the Docker containers and saved state before manually removing a stale `.lock` directory. Signal recovery is best-effort; no shell script can recover while its host/daemon is unavailable.

## Configuration and ownership

The state directory holds plain-data `bind`, `port`, `url`, and `server.env` files; **none are sourced as shell code**. Configure optional voice values in `server.env`, using Docker env-file `KEY=value` syntax. Keep that file private and out of Git. App `NODE_ENV`, `PORT=8080`, and `HOST=0.0.0.0` are fixed by the installer; the separate `port` file controls the host port.

Update/rollback refuse binding/URL flags to avoid accidental changes; they load saved settings. To deliberately change the binding for a subsequent update, edit the corresponding plain-data files and rerun update. Rollback uses its retained container’s original settings, not later env-file edits. Source and state are private user data; do not point `--state-dir` at an untrusted shared directory. Symlinks and Docker access inherit the invoking account’s trust.

The installer only replaces containers labelled as its own **and** matching the exact state directory. It will refuse the project’s pre-existing manually deployed live instance. It does not adopt Compose installations, mounts, custom networks or externally edited Docker settings; continue managing those with their existing workflow. Its managed environment/topology is defined by these state files and the script.

Old backups/worktrees/images consume disk. Inspect and explicitly remove only obsolete installation-owned resources after acceptance. Do not blindly prune shared Docker images or volumes. There is no automatic uninstall mode.

## Verification and tests

```sh
bash -n install.sh tests/installer-e2e.sh
python3 -m unittest discover -s tests -p 'test_*.py' -v
# ShellCheck can run without installing it on the host:
docker run --rm --network none -v "$PWD:/mnt:ro" koalaman/shellcheck:v0.12.0 -x install.sh scripts/*.sh tests/*.sh
```

The Python suite uses fake Git/Docker executables and real PTYs; it never calls the host daemon. It covers non-interactive consent, terminal yes/no/EOF/Ctrl+C, ownership, configuration preservation, locking, malformed arguments, unhealthy candidates, failed cutover recovery and rollback. It does not stand in for a real image build.

For an **explicitly opted-in**, uniquely named local Docker end-to-end check from this existing Git checkout:

```sh
pnpm build
pnpm exec playwright install chromium
BOT_BREAK_INSTALLER_E2E=1 bash tests/installer-e2e.sh
```

This shares the existing repository’s Git objects, builds the pinned public source, exercises real install/browser party/update/rollback, rejects an intentionally broken QA candidate, and removes only its labelled temporary QA containers/build worktree. Browser coverage uses the actual app and a phone-sized page, not physical orientation sensors. Receipts stay under ignored `artifacts/`. CI runs the fake/PTY and shell-lint checks; real Docker deployment is an explicit operator test, not a CI action against production.
