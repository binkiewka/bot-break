import { newCommandId } from '../../web/src/shared/commandId.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SnapshotBuffer } from '../../web/src/display/SnapshotBuffer.js';
import { BotBreakWsClient } from '../../web/src/shared/wsClient.js';
import { ArenaRenderer } from '../../web/src/display/ArenaRenderer.js';
import { TokenBucket, sendBounded } from '../src/connection-limits.js';
import type { BotEntity } from '@bot-break/shared';
import type { WebSocket as ServerSocket } from 'ws';

const bot: BotEntity = { id: 'b', type: 'runner', laneId: 0, x: 0.2, y: 0.5, vx: 0.1, facing: 1, state: 'active', spawnSeq: 1 };
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe('Render interpolation', () => {
  it('uses observed positions, never velocity guesses, and freezes on stale data', () => {
    const buffer = new SnapshotBuffer(); const start = { ...bot }; const end = { ...bot, x: 0.203 }; // Freeze-modified motion.
    buffer.push([start], 100, 'match'); buffer.push([end], 133, 'match');
    expect(buffer.sample(149.5)[0].x).toBeCloseTo(0.2015);
    expect(buffer.sample(10000)[0].x).toBe(end.x);
    expect(buffer.isStale(2200)).toBe(true);
    expect(start.x).toBe(0.2); expect(end.x).toBe(0.203);
  });
  it('does not interpolate recalls, teleports, or across match/arena changes', () => {
    const buffer = new SnapshotBuffer(); buffer.push([bot], 100, 'm:a');
    buffer.push([{ ...bot, x: 0.9 }], 133, 'm:a'); expect(buffer.sample(133)[0].x).toBe(0.9);
    buffer.push([{ ...bot, x: 0.85, state: 'recalled' }], 166, 'm:a'); expect(buffer.sample(166)[0].state).toBe('recalled');
    buffer.push([{ ...bot, x: 0.4 }], 199, 'new:arena'); expect(buffer.sample(199)[0].x).toBe(0.4);
  });
  it('resets rather than rewinding after a network gap', () => {
    const buffer = new SnapshotBuffer(); buffer.push([bot], 100, 'm'); buffer.push([{ ...bot, x: 0.3 }], 1000, 'm');
    expect(buffer.sample(1000)[0].x).toBe(0.3);
  });
});

describe('Output and rate limits', () => {
  it('bounds bursts and refills with elapsed time without trusting backward clocks', () => {
    const bucket = new TokenBucket(2, 1, 1000);
    expect(bucket.take(2, 1000)).toBe(true); expect(bucket.take(1, 1500)).toBe(false);
    expect(bucket.take(1, 2000)).toBe(true); expect(bucket.take(1, 1000)).toBe(false);
  });
  it('drops telemetry early, preserves bounded important messages, and evicts slow sockets', () => {
    const fake = { readyState: 1, bufferedAmount: 150000, send: vi.fn(), terminate: vi.fn() };
    sendBounded(fake as unknown as ServerSocket, '{}', true); expect(fake.send).not.toHaveBeenCalled();
    sendBounded(fake as unknown as ServerSocket, '{}'); expect(fake.send).toHaveBeenCalledOnce();
    fake.bufferedAmount = 2000000; sendBounded(fake as unknown as ServerSocket, '{}'); expect(fake.terminate).toHaveBeenCalledOnce();
  });
});

class FakeSocket {
  static OPEN = 1; static CLOSING = 2; static instances: FakeSocket[] = [];
  readyState = 0; bufferedAmount = 0; sent: any[] = [];
  handlers = new Map<string, ((event: any) => void)[]>();
  constructor(_url: string) { FakeSocket.instances.push(this); }
  addEventListener(type: string, cb: (event: any) => void) { this.handlers.set(type, [...(this.handlers.get(type) ?? []), cb]); }
  emit(type: string, event: any = {}) { for (const cb of this.handlers.get(type) ?? []) cb(event); }
  send(raw: string) { this.sent.push(JSON.parse(raw)); }
  close() { if (this.readyState === 3) return; this.readyState = 3; this.emit('close'); }
  open() { this.readyState = 1; this.emit('open'); }
}
function fakeBrowser() {
  vi.useFakeTimers(); FakeSocket.instances = [];
  vi.stubGlobal('window', { location: { protocol: 'http:', host: 'local' }, setTimeout, clearTimeout, setInterval, clearInterval });
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.spyOn(performance, 'now').mockImplementation(() => Date.now());
}
describe('Browser socket lifecycle', () => {
  it('reconnects a silent-open socket on pong deadline and cancels reconnect on dispose', () => {
    fakeBrowser(); const client = new BotBreakWsClient(); const status = vi.fn(); client.onStatus(status); client.connect();
    const socket = FakeSocket.instances[0]; socket.open(); vi.advanceTimersByTime(10000);
    expect(socket.readyState).toBe(3); expect(status).toHaveBeenCalledWith(false, null);
    client.dispose(); vi.advanceTimersByTime(20000); expect(FakeSocket.instances).toHaveLength(1);
  });
  it('reconnects even when a dead network never completes the close handshake', () => {
    fakeBrowser();
    class SlowCloseSocket extends FakeSocket { close() { this.readyState = 2; } }
    vi.stubGlobal('WebSocket', SlowCloseSocket);
    const client = new BotBreakWsClient(); const status = vi.fn(); client.onStatus(status); client.connect();
    FakeSocket.instances[0].open(); vi.advanceTimersByTime(10000);
    expect(status).toHaveBeenCalledWith(false, null);
    vi.advanceTimersByTime(1000); expect(FakeSocket.instances).toHaveLength(2); client.dispose();
  });
  it('closes a connection that never opens and avoids duplicate concurrent connects', () => {
    fakeBrowser(); const client = new BotBreakWsClient(); client.connect(); client.connect(); expect(FakeSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(8000); expect(FakeSocket.instances[0].readyState).toBe(3); client.dispose();
  });
  it('calibrates server time independently of a skewed device clock', () => {
    fakeBrowser(); const client = new BotBreakWsClient(); client.connect(); const socket = FakeSocket.instances[0]; socket.open();
    const sent = socket.sent[0].clientTs; vi.advanceTimersByTime(20);
    socket.emit('message', { data: JSON.stringify({ type: 'pong', clientTs: sent, serverTs: 1000 }) });
    expect(client.getServerNowMs()).toBe(1010); vi.advanceTimersByTime(100); expect(client.getServerNowMs()).toBe(1110); client.dispose();
  });
  it('reports application handler failures without swallowing later listeners', () => {
    fakeBrowser(); const error = vi.spyOn(console, 'error').mockImplementation(() => {}); const later = vi.fn();
    const client = new BotBreakWsClient(); client.connect(); const socket = FakeSocket.instances[0]; socket.open();
    client.onMessage(() => { throw new Error('application bug'); }); client.onMessage(later);
    socket.emit('message', { data: JSON.stringify({ type: 'pong', clientTs: Date.now(), serverTs: 1000 }) });
    expect(error).toHaveBeenCalledOnce(); expect(later).toHaveBeenCalledOnce(); client.dispose();
  });
  it('does not auto-reconnect when the server closes an idle room with code 4000', () => {
    fakeBrowser(); const client = new BotBreakWsClient(); client.connect();
    const socket = FakeSocket.instances[0]; socket.open();
    socket.readyState = 3; socket.emit('close', { code: 4000 });
    vi.advanceTimersByTime(30000);
    expect(FakeSocket.instances).toHaveLength(1);
    client.dispose();
  });
});

describe('Progressive assets and recovery', () => {
  function mockImages(fail: Set<string>, requests: string[]) {
    vi.stubGlobal('Image', class {
      onload = () => {}; onerror = () => {};
      set src(value: string) { requests.push(value); queueMicrotask(() => (fail.has(value) || fail.has(value.split('?')[0])) ? this.onerror() : this.onload()); }
    });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ cols: 1, rows: 1, frameWidth: 1, frameHeight: 1, animations: { travel: { start: 0, count: 1, fps: 1 } } }) })));
  }
  it('loads only the requested Range arena and never fetches depot bot sheets', async () => {
    const requests: string[] = []; mockImages(new Set(), requests); const renderer = new ArenaRenderer();
    await renderer.loadAssets('carnival');
    expect(requests.some(s => s.includes('arena_carnival_base'))).toBe(true);
    expect(requests.some(s => s.includes('arena_saloon_base'))).toBe(false);
    expect(requests.some(s => s.includes('runner_expressive'))).toBe(false);
    expect(requests.some(s => s.includes('boost_freeze_sheet'))).toBe(true);
  });
  it('does not let optional VFX failure block the arena', async () => {
    const requests: string[] = []; mockImages(new Set(['/assets/vfx_hit_burst.png']), requests);
    await expect(new ArenaRenderer().loadAssets('depot')).resolves.toBeUndefined();
  });
  it('exposes failed essential assets, avoids snapshot-frequency retries, and recovers', async () => {
    const requests: string[] = []; const fail = new Set(['/assets/arena_base.webp']); mockImages(fail, requests); const renderer = new ArenaRenderer();
    renderer.setArena('depot'); await new Promise(r => setTimeout(r, 0)); expect(renderer.getLoadError()).not.toBeNull();
    const count = requests.length; renderer.setArena('depot'); await new Promise(r => setTimeout(r, 0)); expect(requests).toHaveLength(count);
    await expect(renderer.retryAssets()).rejects.toThrow(); expect(renderer.getLoadError()).not.toBeNull();
    fail.clear(); await renderer.retryAssets(); expect(renderer.getLoadError()).toBeNull();
  });
  it('tracks per-arena readiness, notifies listeners, and preloads upcoming tour arenas silently', async () => {
    const requests: string[] = []; const fail = new Set<string>(); mockImages(fail, requests);
    const renderer = new ArenaRenderer(); const onReady = vi.fn(); renderer.onReadyChange(onReady);
    expect(renderer.isArenaReady('depot')).toBe(false);
    renderer.setArena('depot');
    await new Promise(r => setTimeout(r, 10));
    expect(renderer.isArenaReady('depot')).toBe(true);
    expect(renderer.isArenaReady('cryo')).toBe(false);
    expect(onReady).toHaveBeenCalled();

    // Background preload of next tour arena makes it ready without switching active arena.
    renderer.preloadArena('cryo');
    await new Promise(r => setTimeout(r, 10));
    expect(renderer.isArenaReady('cryo')).toBe(true);
    expect(renderer.getLoadError()).toBeNull();

    // Failed background preload must not break the active arena's error state.
    fail.add('/assets/arena_foundry_base.webp');
    renderer.preloadArena('foundry');
    await new Promise(r => setTimeout(r, 10));
    expect(renderer.isArenaReady('foundry')).toBe(false);
    expect(renderer.getLoadError()).toBeNull();
  });
});

 describe('HTTP LAN fallback', () => {
  it('generates unique deduplication IDs when insecure-context randomUUID is unavailable', () => {
    vi.stubGlobal('crypto', {});
    const ids = Array.from({ length: 500 }, () => newCommandId());
    expect(new Set(ids).size).toBe(500);
    expect(ids.every(id => id.length >= 8 && id.length <= 128)).toBe(true);
  });
});
