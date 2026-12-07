import { once } from 'node:events';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createBotBreakApp, type BotBreakApp } from '../src/index.js';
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
async function setup() {
  app = createBotBreakApp({ serveStatic: false });
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('No port');
  const url = `ws://127.0.0.1:${address.port}/ws`;
  async function connect() {
    const ws = new WebSocket(url);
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
  return { app, connect };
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
