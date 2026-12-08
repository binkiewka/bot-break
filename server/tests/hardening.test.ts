import { once } from 'node:events';
import type http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createBotBreakApp, type BotBreakApp, type BotBreakServerOptions } from '../src/index.js';
import { SlidingWindowLimiter, resolveClientIp } from '../src/connection-limits.js';
import { RoomManager } from '../src/room-manager.js';
import { MatchSimulation } from '../src/simulation.js';

const sleep = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));
let app: BotBreakApp | undefined;
let clients: WebSocket[] = [];
afterEach(async () => {
  for (const ws of clients) ws.terminate();
  clients = [];
  await sleep();
  await app?.closeAll();
  app = undefined;
});
async function setup(options: BotBreakServerOptions = {}) {
  app = createBotBreakApp({ serveStatic: false, ...options });
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('No port');
  const httpBase = `http://127.0.0.1:${address.port}`;
  const url = `ws://127.0.0.1:${address.port}/ws`;
  async function connect(headers?: Record<string, string>) {
    const ws = new WebSocket(url, headers ? { headers } : undefined);
    const messages: any[] = [];
    ws.on('message', (raw) => messages.push(JSON.parse(raw.toString())));
    ws.on('error', () => {});
    clients.push(ws);
    await once(ws, 'open');
    return { ws, messages, send: async (msg: unknown, type: string) => {
      const start = messages.length;
      ws.send(JSON.stringify(msg));
      for (let i = 0; i < 100; i++) {
        await sleep(5);
        const found = messages.slice(start).find((m) => m.type === type);
        if (found) return found;
      }
      throw new Error(`Timed out: ${type}`);
    } };
  }
  return { app, httpBase, url, connect };
}
const join = (code: string, seatToken?: string) => ({ type: 'join_seat', roomCode: code, nickname: 'phone', inputMode: 'trackpad', seatToken });

describe('Connection and authority regressions', () => {
  it('never carries host authority or display identity across a seat-room switch', async () => {
    const { app, connect } = await setup();
    const a = app.roomManager.createRoom(), b = app.roomManager.createRoom();
    const c = await connect();
    await c.send({ type: 'hello_display', roomCode: a.roomCode, hostToken: a.hostToken }, 'welcome_display');
    await c.send(join(b.roomCode), 'welcome_seat');
    c.ws.send(JSON.stringify({ type: 'set_room_options', phonesOnly: true }));
    c.ws.send(JSON.stringify({ type: 'start_match', solo: true }));
    await sleep();
    expect(b.options.phonesOnly).toBe(false);
    expect(b.simulation.getPhase()).toBe('warmup');
    const v = await c.send({ type: 'voice_join' }, 'voice_joined');
    expect(v.peers.find((p: any) => p.peerId === v.peerId).kind).toBe('controller');
  });
  it('retains host authority for intentional same-room display + mouse', async () => {
    const { app, connect } = await setup(); const room = app.roomManager.createRoom(); const c = await connect();
    await c.send({ type: 'hello_display', roomCode: room.roomCode, hostToken: room.hostToken }, 'welcome_display');
    await c.send({ ...join(room.roomCode), inputMode: 'mouse' }, 'welcome_seat');
    await c.send({ type: 'start_match', solo: true }, 'room_state');
    expect(room.simulation.getPhase()).toBe('countdown');
  });
  it('supersedes old ownership without allowing stale aim, close or voice cleanup', async () => {
    const { app, connect } = await setup(); const room = app.roomManager.createRoom();
    const old = await connect(); const seat = await old.send(join(room.roomCode), 'welcome_seat');
    await old.send({ type: 'voice_join' }, 'voice_joined');
    const current = await connect(); await current.send(join(room.roomCode, seat.seatToken), 'welcome_seat');
    const voice = await current.send({ type: 'voice_join' }, 'voice_joined');
    if (old.ws.readyState === WebSocket.OPEN) old.ws.send(JSON.stringify({ type: 'aim', x: 0.1, y: 0.1, seq: 999, clientTs: 1 }));
    await sleep(); expect(room.seats[0].cursor.x).toBe(0.5);
    old.ws.close(); await sleep(); expect(room.seats[0].connected).toBe(true);
    expect(current.messages.filter(m => m.type === 'voice_peers').at(-1).peers.some((p: any) => p.peerId === voice.peerId)).toBe(true);
    current.ws.send(JSON.stringify({ type: 'aim', x: 0.8, y: 0.7, seq: 1, clientTs: 1 }));
    await sleep(); expect(room.seats[0].cursor.x).toBe(0.8);
  });
  it('makes repeated same-socket joins idempotent and cleans up on room/role transitions', async () => {
    const { app, connect } = await setup(); const a = app.roomManager.createRoom(), b = app.roomManager.createRoom(); const c = await connect();
    for (let i = 0; i < 6; i++) await c.send(join(a.roomCode), 'welcome_seat');
    expect(a.seats).toHaveLength(1);
    await c.send(join(b.roomCode), 'welcome_seat'); expect(a.seats[0].connected).toBe(false);
    await c.send({ type: 'hello_display', roomCode: b.roomCode }, 'welcome_display'); expect(b.seats[0].connected).toBe(false);
  });
  it('resets sequence acceptance on reload but rejects stale owners', async () => {
    const { app, connect } = await setup(); const room = app.roomManager.createRoom(); const a = await connect();
    const seat = await a.send(join(room.roomCode), 'welcome_seat');
    a.ws.send(JSON.stringify({ type: 'aim', x: 0.2, y: 0.2, seq: 5000, clientTs: 1 })); await sleep();
    const b = await connect(); await b.send(join(room.roomCode, seat.seatToken), 'welcome_seat');
    b.ws.send(JSON.stringify({ type: 'aim', x: 0.8, y: 0.8, seq: 1, clientTs: 1 })); await sleep();
    expect(room.seats[0].cursor.x).toBe(0.8);
  });
  it('replays frozen results and snapshot when a controller resumes after completion', async () => {
    const { app, connect } = await setup(); const room = app.roomManager.createRoom(); const a = await connect();
    const seat = await a.send(join(room.roomCode), 'welcome_seat');
    room.simulation.startCountdown(1000, true); room.simulation.step(4000); room.seats[0].score = 7; room.simulation.step(94000); app.roomManager.freezeMatchResults(room);
    const b = await connect(); await b.send(join(room.roomCode, seat.seatToken), 'welcome_seat'); await sleep();
    expect(b.messages.some(m => m.type === 'snapshot' && m.phase === 'results')).toBe(true);
    expect(b.messages.find(m => m.type === 'match_results')?.results[0].score).toBe(7);
  });
  it('survives an oversized unauthenticated message and serves another connection', async () => {
    const { connect } = await setup(); const bad = await connect();
    const closed = once(bad.ws, 'close'); bad.ws.send(Buffer.alloc(65537)); await closed;
    const healthy = await connect(); const pong = await healthy.send({ type: 'ping', clientTs: 1 }, 'pong'); expect(pong.clientTs).toBe(1);
  });
  it('does not allocate a seat for a claimant that disconnected before approval', async () => {
    const { app, connect } = await setup(); const room = app.roomManager.createRoom(); const display = await connect();
    await display.send({ type: 'hello_display', roomCode: room.roomCode }, 'welcome_display');
    const ticket = await display.send({ type: 'create_pair_ticket' }, 'pair_ticket_created'); const phone = await connect();
    phone.ws.send(JSON.stringify({ type: 'claim_pair_ticket', roomCode: room.roomCode, ticketId: ticket.ticketId, nickname: 'phone', inputMode: 'trackpad' })); await sleep();
    phone.ws.close(); await sleep(); display.ws.send(JSON.stringify({ type: 'confirm_pair_ticket', ticketId: ticket.ticketId, approve: true })); await sleep(); expect(room.seats).toHaveLength(0);
  });
});

describe('Match-state and effect regressions', () => {
  it('rejects early next-shift/start/rematch and freezes configuration until warmup', () => {
    const rm = new RoomManager(); const room = rm.createRoom(1000); rm.joinOrResumeSeat(room.roomCode, 'mouse', 'mouse', undefined, 1000);
    rm.setRoomOptions(room.roomCode, { tournamentMode: true }); rm.startMatch(room.roomCode, true, 2000);
    const match = room.matchId; expect(rm.startMatch(room.roomCode, true, 2100)).toHaveProperty('errorCode');
    expect(rm.rematch(room.roomCode, 2100)).toBe(false);
    expect(rm.advanceTournamentShift(room.roomCode, 2100)).toHaveProperty('errorCode');
    rm.setRoomOptions(room.roomCode, { themeId: 'range', tournamentMode: false }); expect(room.options.themeId).toBe('depot'); expect(room.options.tournamentMode).toBe(true);
    room.simulation.step(5000); room.seats[0].score = 7;
    expect(rm.advanceTournamentShift(room.roomCode, 6000)).toHaveProperty('errorCode'); expect(room.matchId).toBe(match); expect(room.seats[0].score).toBe(7);
    room.simulation.step(95000); const next = rm.advanceTournamentShift(room.roomCode, 95000);
    expect(next).toHaveProperty('stage', 2); expect(room.seats[0].tournamentScore).toBe(7);
    expect(rm.advanceTournamentShift(room.roomCode, 95001)).toHaveProperty('errorCode'); expect(room.seats[0].tournamentScore).toBe(7);
  });
  it('restores reversal when Freeze overlaps and preserves the underlying event', () => {
    const sim = new MatchSimulation(1000, 42); sim.startCountdown(1000, true); sim.step(4000); sim.triggerStageEvent(5000);
    sim.activateTimeFreeze(5100); sim.step(11000); expect(sim.getBeltDirectionSign()).toBe(-1);
    sim.step(20000); expect(sim.getBeltDirectionSign()).toBe(1); expect(sim.getActiveEvent(20000)).toBeUndefined();
  });
  it('keeps High Noon scoring active under an independent Freeze', () => {
    const sim = new MatchSimulation(1000, 42); sim.setArena('saloon'); sim.startCountdown(1000, true); sim.step(4000); sim.triggerStageEvent(5000); sim.activateTimeFreeze(5100);
    expect(sim.isOverclockFever(5200)).toBe(true);
  });
});

describe('Adversarial network boundaries', () => {
  it('drops malformed protocol frames without harming healthy rooms', async () => {
    const { connect } = await setup(); const bad = await connect();
    const closed = once(bad.ws, 'close');
    // Deliberately set RSV1 with no negotiated compression, using the isolated test connection.
    (bad.ws as unknown as { _socket: { write: (buffer: Buffer) => void } })._socket.write(Buffer.from([0xc1, 0x80, 0, 0, 0, 0]));
    await closed;
    const good = await connect(); expect(await good.send({ type: 'ping', clientTs: 2 }, 'pong')).toHaveProperty('clientTs', 2);
  });
  it('closes message floods instead of processing unbounded ping work', async () => {
    const { connect } = await setup(); const spam = await connect(); const closed = once(spam.ws, 'close');
    for (let i = 0; i < 300; i++) spam.ws.send(JSON.stringify({ type: 'ping', clientTs: i }));
    const [code] = await closed; expect(code).toBe(1008);
    const healthy = await connect(); expect(await healthy.send({ type: 'ping', clientTs: 3 }, 'pong')).toHaveProperty('clientTs', 3);
  });
  it('evicts a socket that does not answer server heartbeats', async () => {
    app = createBotBreakApp({ serveStatic: false, heartbeatIntervalMs: 25 }); app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening');
    const address = app.server.address(); if (!address || typeof address === 'string') throw new Error('No port');
    const silent = new WebSocket(`ws://127.0.0.1:${address.port}/ws`, { autoPong: false }); clients.push(silent);
    const closed = once(silent, 'close'); await once(silent, 'open'); await closed; expect(silent.readyState).toBe(WebSocket.CLOSED);
  });
  it('does not broadcast rejected shot spam to bystanders', async () => {
    const { app, connect } = await setup(); const room = app.roomManager.createRoom(); const display = await connect(); const phone = await connect();
    await display.send({ type: 'hello_display', roomCode: room.roomCode }, 'welcome_display');
    await phone.send(join(room.roomCode), 'welcome_seat');
    const receipt = await phone.send({ type: 'tag', matchId: 'stale', commandId: 'stale-command', x: 0.5, y: 0.5, clientTs: 1 }, 'tag_receipt');
    expect(receipt.result).toBe('rejected'); expect(display.messages.some(m => m.type === 'tag_receipt')).toBe(false);
  });
});

describe('Shot accounting', () => {
  it('counts armor cracks, misses, distractors and successful recalls as shots rather than target totals', () => {
    const rm = new RoomManager(); const room = rm.createRoom(1000); const result = rm.joinOrResumeSeat(room.roomCode, 'mouse', 'mouse', undefined, 1000);
    if ('errorCode' in result) throw new Error('Join failed');
    rm.startMatch(room.roomCode, true, 2000); room.simulation.step(5000);
    // Inject deterministic isolated targets; only the hit/scoring path is under test here.
    (room.simulation as unknown as { bots: any[] }).bots = [
      { id: 'armor', type: 'armored_crate', laneId: 0, x: 0.3, y: 0.46, vx: 0, facing: 1, state: 'active', hp: 2, maxHp: 2, spawnSeq: 1 },
      { id: 'cleaner', type: 'cleaner', laneId: 1, x: 0.8, y: 0.7, vx: 0, facing: 1, state: 'active', hp: 1, spawnSeq: 2 },
    ];
    const shot = (id: string, x: number, y: number, now: number) => rm.processTag(room.roomCode, result.seat.seatId, room.matchId, id, x, y, now);
    expect(shot('crack', .3, .46, 6000)?.cracked).toBe(true);
    expect(shot('break', .3, .46, 6400)?.newScore).toBe(3);
    expect(shot('miss', .5, .1, 6800)?.result).toBe('miss');
    expect(shot('clean', .8, .7, 7200)?.pointsDelta).toBe(-1);
    expect(result.seat.stats.shots).toBe(4); expect(result.seat.stats.successfulShots).toBe(2); expect(result.seat.stats.hits).toBe(1);
    shot('too-soon', .5, .1, 7201); expect(result.seat.stats.shots).toBe(4);
  });
});

describe('Live session capacity, rate limits, and idle expiry', () => {
  it('resolves client IPs across proxy hops and optional Cloudflare headers', () => {
    const req = (remoteAddress: string, headers: Record<string, string> = {}) =>
      ({ socket: { remoteAddress }, headers }) as unknown as http.IncomingMessage;

    expect(resolveClientIp(req('::ffff:127.0.0.1', { 'x-forwarded-for': '203.0.113.5' }), { trustProxyHops: 0, trustCfConnectingIp: false })).toBe('127.0.0.1');
    expect(resolveClientIp(req('::ffff:127.0.0.1', { 'x-forwarded-for': '203.0.113.5' }), { trustProxyHops: 1, trustCfConnectingIp: false })).toBe('203.0.113.5');
    expect(resolveClientIp(req('127.0.0.1', { 'x-forwarded-for': '198.51.100.9, 172.70.1.2' }), { trustProxyHops: 2, trustCfConnectingIp: false })).toBe('198.51.100.9');
    expect(resolveClientIp(req('127.0.0.1', { 'x-forwarded-for': '1.2.3.4', 'cf-connecting-ip': '203.0.113.77' }), { trustProxyHops: 1, trustCfConnectingIp: true })).toBe('203.0.113.77');
    expect(resolveClientIp(req('127.0.0.1', { 'x-forwarded-for': '203.0.113.5', 'cf-connecting-ip': '198.51.100.88' }), { trustProxyHops: 1, trustCfConnectingIp: false })).toBe('203.0.113.5');
  });

  it('computes sliding-window limits, retry-after, and key bounds cleanly', () => {
    const limiter = new SlidingWindowLimiter(10_000, 2, 2);
    expect(limiter.take('a', 1000).allowed).toBe(true);
    expect(limiter.take('a', 2000).allowed).toBe(true);
    const blocked = limiter.take('a', 2500);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBe(9);
    expect(limiter.take('b', 2500).allowed).toBe(true);
    expect(limiter.take('c', 2500).allowed).toBe(false);
    expect(limiter.take('a', 11_001).allowed).toBe(true);
  });

  it('enforces maxRooms (503) and separate per-IP room creation vs summary rate limits (429)', async () => {
    const { httpBase } = await setup({ maxRooms: 2, maxRoomCreatesPerMin: 2, maxSummaryRequestsPerMin: 2, trustProxyHops: 1 });
    const r1 = await fetch(`${httpBase}/api/rooms`, { method: 'POST', headers: { 'x-forwarded-for': '198.51.100.1' } });
    expect(r1.status).toBe(201);
    const { roomCode } = (await r1.json()) as { roomCode: string };
    const r2 = await fetch(`${httpBase}/api/rooms`, { method: 'POST', headers: { 'x-forwarded-for': '198.51.100.1' } });
    expect(r2.status).toBe(201);

    // Same IP hits room creation rate limit (429) with Retry-After.
    const r3 = await fetch(`${httpBase}/api/rooms`, { method: 'POST', headers: { 'x-forwarded-for': '198.51.100.1' } });
    expect(r3.status).toBe(429);
    expect(Number(r3.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    expect((await r3.json()).error).toBe('RATE_LIMITED');

    // A different IP hits global maxRooms capacity (503 SERVER_FULL).
    const r4 = await fetch(`${httpBase}/api/rooms`, { method: 'POST', headers: { 'x-forwarded-for': '198.51.100.2' } });
    expect(r4.status).toBe(503);
    expect(r4.headers.get('retry-after')).toBe('15');
    expect((await r4.json()).error).toBe('SERVER_FULL');

    // Summary endpoint has its own independent limiter.
    expect((await fetch(`${httpBase}/api/rooms/${roomCode}/summary`, { headers: { 'x-forwarded-for': '198.51.100.1' } })).status).toBe(200);
    expect((await fetch(`${httpBase}/api/rooms/${roomCode}/summary`, { headers: { 'x-forwarded-for': '198.51.100.1' } })).status).toBe(200);
    expect((await fetch(`${httpBase}/api/rooms/${roomCode}/summary`, { headers: { 'x-forwarded-for': '198.51.100.1' } })).status).toBe(429);
  });

  it('enforces per-IP and global WebSocket connection caps and releases slots on close', async () => {
    const { url, connect } = await setup({ maxWsPerIp: 2, maxWsClients: 3, trustProxyHops: 1 });
    const a1 = await connect({ 'x-forwarded-for': '203.0.113.10' });
    await connect({ 'x-forwarded-for': '203.0.113.10' });

    // Third socket from same IP gets 429 on upgrade.
    const rejectedPerIp = new Promise<number>((resolve, reject) => {
      const ws = new WebSocket(url, { headers: { 'x-forwarded-for': '203.0.113.10' } });
      clients.push(ws);
      ws.once('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      ws.once('open', () => reject(new Error('Should have been rejected')));
      ws.on('error', () => {});
    });
    expect(await rejectedPerIp).toBe(429);

    // Different IP can use the 3rd global slot; 4th global slot gets 503.
    await connect({ 'x-forwarded-for': '203.0.113.11' });
    const rejectedGlobal = new Promise<number>((resolve, reject) => {
      const ws = new WebSocket(url, { headers: { 'x-forwarded-for': '203.0.113.12' } });
      clients.push(ws);
      ws.once('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      ws.once('open', () => reject(new Error('Should have been rejected')));
      ws.on('error', () => {});
    });
    expect(await rejectedGlobal).toBe(503);

    // Closing one socket releases both its IP slot and global slot.
    a1.ws.close();
    await sleep(40);
    const a3 = await connect({ 'x-forwarded-for': '203.0.113.10' });
    expect((await a3.send({ type: 'ping', clientTs: 9 }, 'pong')).clientTs).toBe(9);
  });

  it('evicts idle display rooms and frees capacity while protecting active playing rooms', async () => {
    const { app, httpBase, connect } = await setup({
      maxRooms: 1,
      idleRoomTtlMs: 1000,
      emptyRoomTtlMs: 1000,
      cleanupIntervalMs: 30,
    });
    const res = await fetch(`${httpBase}/api/rooms`, { method: 'POST' });
    expect(res.status).toBe(201);
    const { roomCode, hostToken } = (await res.json()) as { roomCode: string; hostToken: string };
    const display = await connect();
    await display.send({ type: 'hello_display', roomCode, hostToken }, 'welcome_display');

    // Backdate lastActivityAtMs to simulate an idle background display tab past TTL.
    const room = app.roomManager.getRoom(roomCode)!;
    const closed = once(display.ws, 'close');
    room.lastActivityAtMs = Date.now() - 2000;
    const [closeCode] = await closed;
    expect(closeCode).toBe(4000);
    expect(display.messages.some((m) => m.type === 'error' && m.code === 'ROOM_IDLE_EXPIRED')).toBe(true);
    expect(app.roomManager.getRoom(roomCode)).toBeUndefined();

    // Freed capacity allows creating a new room immediately.
    const res2 = await fetch(`${httpBase}/api/rooms`, { method: 'POST' });
    expect(res2.status).toBe(201);

    // Active occupied playing rooms are never evicted even if lastActivityAtMs is old.
    const rm = new RoomManager({ idleRoomTtlMs: 1000, emptyRoomTtlMs: 1000 });
    const playingRoom = rm.createRoom(1000);
    rm.joinOrResumeSeat(playingRoom.roomCode, 'mouse', 'mouse', undefined, 1000);
    rm.startMatch(playingRoom.roomCode, true, 1000);
    playingRoom.simulation.step(5000);
    expect(rm.pruneExpiredRooms(100_000, () => true)).toEqual([]);
    expect(rm.getRoom(playingRoom.roomCode)).toBeDefined();
  });

  it('expires abandoned mid-round rooms after the empty grace window and frees capacity', async () => {
    const { app, httpBase, connect } = await setup({
      maxRooms: 1,
      idleRoomTtlMs: 60_000,
      emptyRoomTtlMs: 120,
      cleanupIntervalMs: 30,
    });
    const res = await fetch(`${httpBase}/api/rooms`, { method: 'POST' });
    expect(res.status).toBe(201);
    const { roomCode, hostToken } = (await res.json()) as { roomCode: string; hostToken: string };
    const display = await connect();
    await display.send({ type: 'hello_display', roomCode, hostToken }, 'welcome_display');
    await display.send({ ...join(roomCode), inputMode: 'mouse' }, 'welcome_seat');
    await display.send({ type: 'start_match', solo: true }, 'room_state');
    expect(app.roomManager.getRoom(roomCode)?.simulation.getPhase()).toBe('countdown');

    // Last connection leaves mid-round: room stays alive during emptyRoomTtlMs for reconnects...
    display.ws.close();
    await sleep(45);
    expect(app.roomManager.getRoom(roomCode)).toBeDefined();

    // ...then expires once emptyRoomTtlMs elapses and frees the room slot.
    await sleep(160);
    expect(app.roomManager.getRoom(roomCode)).toBeUndefined();
    const res2 = await fetch(`${httpBase}/api/rooms`, { method: 'POST' });
    expect(res2.status).toBe(201);
  });
});
