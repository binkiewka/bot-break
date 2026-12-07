import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  AERIAL_LANE_ID,
  AERIAL_LANE_Y,
  ARENA_CONFIGS,
  BOT_CONFIGS,
  clientToStageNormalized,
  computeLetterboxRect,
  COUNTDOWN_MS,
  createMotionReference,
  DISCONNECT_GRACE_MS,
  EMP_JAM_DURATION_MS,
  getLaneYAtX,
  projectOrientationToStage,
  RAPID_FIRE_COOLDOWN_MS,
  RAPID_FIRE_DURATION_MS,
  ROUND_DURATION_MS,
  TAG_COOLDOWN_MS,
  THEME_ARENA_ORDER,
  TOURNAMENT_ARENA_ORDER,
  type BotEntity,
  type ServerMessage,
} from '@bot-break/shared';
import { evaluateTagCommand } from '../hit-resolver.js';
import { createBotBreakApp, type BotBreakApp } from '../index.js';
import { RoomManager } from '../room-manager.js';
import { MatchSimulation } from '../simulation.js';

describe('Stage 16:9 letterbox invariance', () => {
  it('maps the same normalized point identically across 16:9, 21:9 ultrawide, and 4:3 viewports', () => {
    const viewports = [
      { w: 1920, h: 1080 },
      { w: 2560, h: 1080 },
      { w: 1024, h: 768 },
    ];

    for (const vp of viewports) {
      const rect = computeLetterboxRect(vp.w, vp.h);
      expect(rect.width / rect.height).toBeCloseTo(16 / 9, 5);

      const clientX = rect.x + rect.width * 0.35;
      const clientY = rect.y + rect.height * 0.70;
      const pt = clientToStageNormalized(clientX, clientY, rect);
      expect(pt.inside).toBe(true);
      expect(pt.x).toBeCloseTo(0.35, 5);
      expect(pt.y).toBeCloseTo(0.70, 5);
    }
  });
});

describe('Hit resolver deterministic rules & all 4 bots', () => {
  const bots: BotEntity[] = [
    {
      id: 'bot_back',
      type: 'runner',
      laneId: 0,
      x: 0.5,
      y: 0.46,
      vx: 0.14,
      facing: 1,
      state: 'active',
      spawnSeq: 1,
    },
    {
      id: 'bot_front',
      type: 'runner',
      laneId: 1,
      x: 0.5,
      y: 0.70,
      vx: -0.14,
      facing: -1,
      state: 'active',
      spawnSeq: 2,
    },
  ];

  it('picks front-most target deterministically when vertically overlapping', () => {
    const overlapping: BotEntity[] = [
      { ...bots[0], y: 0.50, spawnSeq: 1 },
      { ...bots[1], y: 0.55, spawnSeq: 2 },
    ];
    const res = evaluateTagCommand({
      seatId: 's1',
      matchId: 'm1',
      commandId: 'cmd1',
      x: 0.5,
      y: 0.52,
      nowMs: 1000,
      phase: 'playing',
      activeMatchId: 'm1',
      lastTagAtMs: 0,
      processedCommandIds: new Set(),
      bots: overlapping,
    });
    expect(res.result).toBe('hit');
    expect(res.targetBot?.id).toBe('bot_front');
  });

  it('rejects duplicate commandId, stale matchId, out-of-bounds, cooldown, and countdown/results phases', () => {
    const seen = new Set(['dup_cmd']);

    const dup = evaluateTagCommand({
      seatId: 's1',
      matchId: 'm1',
      commandId: 'dup_cmd',
      x: 0.5,
      y: 0.7,
      nowMs: 2000,
      phase: 'playing',
      activeMatchId: 'm1',
      lastTagAtMs: 0,
      processedCommandIds: seen,
      bots,
    });
    expect(dup.result).toBe('rejected');

    const stale = evaluateTagCommand({
      seatId: 's1',
      matchId: 'old_match',
      commandId: 'cmd_stale',
      x: 0.5,
      y: 0.7,
      nowMs: 2000,
      phase: 'playing',
      activeMatchId: 'm1',
      lastTagAtMs: 0,
      processedCommandIds: seen,
      bots,
    });
    expect(stale.result).toBe('rejected');

    const inCountdown = evaluateTagCommand({
      seatId: 's1',
      matchId: 'm1',
      commandId: 'cmd_cd',
      x: 0.5,
      y: 0.7,
      nowMs: 2000,
      phase: 'countdown',
      activeMatchId: 'm1',
      lastTagAtMs: 0,
      processedCommandIds: seen,
      bots,
    });
    expect(inCountdown.result).toBe('rejected');

    const oob = evaluateTagCommand({
      seatId: 's1',
      matchId: 'm1',
      commandId: 'cmd_oob',
      x: 1.2,
      y: 0.7,
      nowMs: 2000,
      phase: 'playing',
      activeMatchId: 'm1',
      lastTagAtMs: 0,
      processedCommandIds: seen,
      bots,
    });
    expect(oob.result).toBe('rejected');

    const cool = evaluateTagCommand({
      seatId: 's1',
      matchId: 'm1',
      commandId: 'cmd_cool',
      x: 0.5,
      y: 0.7,
      nowMs: 1000 + TAG_COOLDOWN_MS - 50,
      phase: 'playing',
      activeMatchId: 'm1',
      lastTagAtMs: 1000,
      processedCommandIds: seen,
      bots,
    });
    expect(cool.result).toBe('cooldown');
  });
});

describe('Full Party Match, Cleaner Penalty, Ties, Grace & Single-Use Pairing', () => {
  it('applies Cleaner -1 once, floors score at 0, and blocks stale prior-round commands after rematch', () => {
    const rm = new RoomManager();
    const room = rm.createRoom(1000);
    const p1 = rm.joinOrResumeSeat(room.roomCode, 'Alice', 'motion', undefined, 1000);
    const p2 = rm.joinOrResumeSeat(room.roomCode, 'Bob', 'trackpad', undefined, 1000);
    if ('errorCode' in p1 || 'errorCode' in p2) throw new Error('Join failed');

    rm.setSeatReady(room.roomCode, p1.seat.seatId, true);
    rm.setSeatReady(room.roomCode, p2.seat.seatId, true);
    const started = rm.startMatch(room.roomCode, false, 2000);
    expect('ok' in started).toBe(true);

    // Advance past 3s countdown -> playing
    room.simulation.step(2000 + COUNTDOWN_MS + 50);
    expect(room.simulation.getPhase()).toBe('playing');

    const cleaner = room.simulation.getBots().find((b) => b.type === 'cleaner');
    expect(cleaner).toBeTruthy();

    // First Cleaner hit: -1 floored at 0
    const c1 = rm.processTag(
      room.roomCode,
      p1.seat.seatId,
      room.matchId,
      'clean_1',
      cleaner!.x,
      cleaner!.y,
      6000
    )!;
    expect(c1.result).toBe('hit');
    expect(c1.pointsDelta).toBe(-1);
    expect(c1.newScore).toBe(0);

    // Second tag on the same moping Cleaner: 'taken' with 0 penalty!
    const c2 = rm.processTag(
      room.roomCode,
      p2.seat.seatId,
      room.matchId,
      'clean_2',
      cleaner!.x,
      cleaner!.y,
      6100
    )!;
    expect(c2.result).toBe('taken');
    expect(c2.pointsDelta).toBe(0);

    // Score a Runner before rematch
    const runner = room.simulation.getBots().find((b) => b.type === 'runner')!;
    const rHit = rm.processTag(
      room.roomCode,
      p1.seat.seatId,
      room.matchId,
      'run_1',
      runner.x,
      runner.y,
      6500
    )!;
    expect(rHit.result).toBe('hit');
    expect(rHit.newScore).toBe(1);

    // Trigger rematch with a fresh matchId
    const oldMatchId = room.matchId;
    room.simulation.step(96000);
    rm.rematch(room.roomCode, 100000);
    expect(room.matchId).not.toBe(oldMatchId);
    room.simulation.step(100000 + COUNTDOWN_MS + 50);

    // Late command from oldMatchId must be rejected and change nothing
    const staleCmd = rm.processTag(
      room.roomCode,
      p1.seat.seatId,
      oldMatchId,
      'late_cmd',
      0.5,
      0.5,
      14000
    )!;
    expect(staleCmd.result).toBe('rejected');
    expect(staleCmd.newScore).toBe(0);
  });

  it('caps Gold Return to <= 2 per 90s round and computes shared ties on results', () => {
    const rm = new RoomManager();
    const room = rm.createRoom(1000);
    const p1 = rm.joinOrResumeSeat(room.roomCode, 'A', 'motion', undefined, 1000);
    const p2 = rm.joinOrResumeSeat(room.roomCode, 'B', 'trackpad', undefined, 1000);
    if ('errorCode' in p1 || 'errorCode' in p2) throw new Error('Join failed');

    rm.setSeatReady(room.roomCode, p1.seat.seatId, true);
    rm.setSeatReady(room.roomCode, p2.seat.seatId, true);
    rm.startMatch(room.roomCode, false, 2000);

    let t = 2000 + COUNTDOWN_MS + 100;
    let goldSeen = new Set<string>();
    while (t < 2000 + COUNTDOWN_MS + ROUND_DURATION_MS + 200) {
      room.simulation.step(t);
      for (const b of room.simulation.getBots()) {
        if (b.type === 'gold_return') goldSeen.add(b.id);
      }
      t += 100;
    }
    expect(goldSeen.size).toBeLessThanOrEqual(2);
    expect(room.simulation.getPhase()).toBe('results');

    // Equal scores -> shared first place tie
    p1.seat.score = 4;
    p2.seat.score = 4;
    const results = rm.freezeMatchResults(room);
    expect(results[0].rank).toBe(1);
    expect(results[1].rank).toBe(1);
    expect(results[0].tied).toBe(true);
    expect(results[1].tied).toBe(true);
  });

  it('enforces single-use display-confirmed pairing tickets and Phones Only mode', () => {
    const rm = new RoomManager();
    const room = rm.createRoom(1000);

    // Phones Only rejects mouse
    rm.setRoomOptions(room.roomCode, { phonesOnly: true });
    const mouseTry = rm.joinOrResumeSeat(room.roomCode, 'PC', 'mouse', undefined, 1100);
    expect('errorCode' in mouseTry && mouseTry.errorCode).toBe('PHONES_ONLY');

    // Display creates single-use pair ticket
    const ticket = rm.createPairTicket(room.roomCode, 'disp_remote_1', 1200)!;
    const claimed = rm.claimPairTicket(
      room.roomCode,
      ticket.ticketId,
      'RemotePhone',
      'motion',
      1300
    );
    expect('errorCode' in claimed).toBe(false);

    // Another display cannot confirm someone else's ticket
    const wrongDisp = rm.confirmPairTicket(
      room.roomCode,
      'disp_wrong',
      ticket.ticketId,
      true,
      1400
    );
    expect('errorCode' in wrongDisp && wrongDisp.errorCode).toBe('PAIR_FORBIDDEN');

    // Correct display approves
    const approved = rm.confirmPairTicket(
      room.roomCode,
      'disp_remote_1',
      ticket.ticketId,
      true,
      1500
    );
    expect('approved' in approved && approved.approved).toBe(true);

    // Re-scanning or re-claiming consumed ticket fails
    const reuse = rm.claimPairTicket(
      room.roomCode,
      ticket.ticketId,
      'Thief',
      'motion',
      1600
    );
    expect('errorCode' in reuse && reuse.errorCode).toBe('PAIR_USED');
  });

  it('reserves disconnected seat within 30s grace window and resumes without duplicate seat', () => {
    const rm = new RoomManager();
    const room = rm.createRoom(1000);
    const first = rm.joinOrResumeSeat(room.roomCode, 'Nate', 'motion', undefined, 1000);
    if ('errorCode' in first) throw new Error('Join failed');

    rm.markSeatDisconnected(room.roomCode, first.seat.seatId, 2000);
    const pubDuringGrace = rm.getPublicSeats(room, 5000);
    expect(pubDuringGrace[0].connected).toBe(false);
    expect(pubDuringGrace[0].graceExpiresAtMs).toBe(2000 + DISCONNECT_GRACE_MS);

    const resumed = rm.joinOrResumeSeat(
      room.roomCode,
      'Nate',
      'trackpad',
      first.seat.seatToken,
      5500
    );
    if ('errorCode' in resumed) throw new Error('Resume failed');

    expect(resumed.resumed).toBe(true);
    expect(resumed.seat.seatId).toBe(first.seat.seatId);
    expect(room.seats.length).toBe(1);
    expect(resumed.seat.inputMode).toBe('trackpad');
  });

  it('scores all 4 bot types (including Skipper during windup) and prunes expired grace seats only in warmup', () => {
    const botsAll: BotEntity[] = [
      { id: 'b_run', type: 'runner', laneId: 0, x: 0.2, y: 0.46, vx: 0.14, facing: 1, state: 'active', spawnSeq: 1 },
      { id: 'b_skip', type: 'skipper', laneId: 0, x: 0.4, y: 0.46, vx: 0.2, facing: 1, state: 'windup', spawnSeq: 2 },
      { id: 'b_gold', type: 'gold_return', laneId: 1, x: 0.6, y: 0.7, vx: -0.1, facing: -1, state: 'active', spawnSeq: 3 },
      { id: 'b_clean', type: 'cleaner', laneId: 1, x: 0.8, y: 0.7, vx: -0.09, facing: -1, state: 'active', spawnSeq: 4 },
    ];

    const runHit = evaluateTagCommand({
      seatId: 's1', matchId: 'm1', commandId: 'c1', x: 0.2, y: 0.46,
      nowMs: 1000, phase: 'playing', activeMatchId: 'm1', lastTagAtMs: 0,
      processedCommandIds: new Set(), bots: botsAll,
    });
    expect(runHit.result).toBe('hit');
    expect(runHit.pointsDelta).toBe(1);

    const skipHit = evaluateTagCommand({
      seatId: 's1', matchId: 'm1', commandId: 'c2', x: 0.4, y: 0.46,
      nowMs: 1500, phase: 'playing', activeMatchId: 'm1', lastTagAtMs: 1000,
      processedCommandIds: new Set(), bots: botsAll,
    });
    expect(skipHit.result).toBe('hit');
    expect(skipHit.pointsDelta).toBe(2);

    const goldHit = evaluateTagCommand({
      seatId: 's1', matchId: 'm1', commandId: 'c3', x: 0.6, y: 0.7,
      nowMs: 2000, phase: 'playing', activeMatchId: 'm1', lastTagAtMs: 1500,
      processedCommandIds: new Set(), bots: botsAll,
    });
    expect(goldHit.result).toBe('hit');
    expect(goldHit.pointsDelta).toBe(3);

    const cleanHit = evaluateTagCommand({
      seatId: 's1', matchId: 'm1', commandId: 'c4', x: 0.8, y: 0.7,
      nowMs: 2500, phase: 'playing', activeMatchId: 'm1', lastTagAtMs: 2000,
      processedCommandIds: new Set(), bots: botsAll,
    });
    expect(cleanHit.result).toBe('hit');
    expect(cleanHit.pointsDelta).toBe(-1);

    // Grace pruning removes expired disconnected seats in warmup, not in playing
    const rm = new RoomManager();
    const room = rm.createRoom(1000);
    const s1 = rm.joinOrResumeSeat(room.roomCode, 'KeepMe', 'mouse', undefined, 1000);
    const s2 = rm.joinOrResumeSeat(room.roomCode, 'DropMe', 'motion', undefined, 1000);
    if ('errorCode' in s1 || 'errorCode' in s2) throw new Error('Join failed');

    rm.markSeatDisconnected(room.roomCode, s2.seat.seatId, 2000);
    expect(rm.pruneExpiredGraceSeats(room, 2000 + DISCONNECT_GRACE_MS - 1)).toBe(false);
    expect(room.seats).toHaveLength(2);
    expect(rm.pruneExpiredGraceSeats(room, 2000 + DISCONNECT_GRACE_MS + 1)).toBe(true);
    expect(room.seats).toHaveLength(1);
    expect(room.seats[0].seatId).toBe(s1.seat.seatId);

    const s3 = rm.joinOrResumeSeat(room.roomCode, 'InPlay', 'motion', undefined, 5000);
    if ('errorCode' in s3) throw new Error('Join failed');
    rm.setSeatReady(room.roomCode, s3.seat.seatId, true);
    rm.startMatch(room.roomCode, false, 6000);
    room.simulation.step(6000 + COUNTDOWN_MS + 10);
    rm.markSeatDisconnected(room.roomCode, s3.seat.seatId, 10000);
    expect(rm.pruneExpiredGraceSeats(room, 10000 + DISCONNECT_GRACE_MS + 5000)).toBe(false);
    expect(room.seats).toHaveLength(2);
  });

  it('supports Armored Crate 2-hit crack/break, Hover Drone, Depot Cat -2, Battery EMP 1.5s jam isolation, and 3-Shift Tournament', () => {
    const rm = new RoomManager();
    const room = rm.createRoom(1000);
    const p1 = rm.joinOrResumeSeat(room.roomCode, 'Cracker', 'motion', undefined, 1000);
    const p2 = rm.joinOrResumeSeat(room.roomCode, 'Finisher', 'trackpad', undefined, 1000);
    if ('errorCode' in p1 || 'errorCode' in p2) throw new Error('Join failed');

    rm.setSeatReady(room.roomCode, p1.seat.seatId, true);
    rm.setSeatReady(room.roomCode, p2.seat.seatId, true);
    rm.setRoomOptions(room.roomCode, { tournamentMode: true });
    rm.startMatch(room.roomCode, false, 2000);
    expect(room.tournamentStage).toBe(1);
    expect(room.simulation.getArenaId()).toBe('depot');

    // Step past countdown into Wave 1
    room.simulation.step(2000 + COUNTDOWN_MS + 50);

    // Seed explicit bots in simulation list to deterministically test all 4 new mechanics
    const internalBots = room.simulation as unknown as {
      bots: BotEntity[];
    };
    internalBots.bots = [
      {
        id: 'b_armored',
        type: 'armored_crate',
        laneId: 0,
        x: 0.30,
        y: 0.46,
        vx: 0.09,
        facing: 1,
        state: 'active',
        hp: 2,
        maxHp: 2,
        spawnSeq: 50,
      },
      {
        id: 'b_drone',
        type: 'hover_drone',
        laneId: AERIAL_LANE_ID,
        x: 0.50,
        y: AERIAL_LANE_Y,
        vx: 0.18,
        facing: 1,
        state: 'active',
        hp: 1,
        maxHp: 1,
        spawnSeq: 51,
      },
      {
        id: 'b_cat',
        type: 'depot_cat',
        laneId: 1,
        x: 0.70,
        y: 0.70,
        vx: -0.11,
        facing: -1,
        state: 'active',
        hp: 1,
        maxHp: 1,
        spawnSeq: 52,
      },
      {
        id: 'b_bat',
        type: 'battery_bot',
        laneId: 1,
        x: 0.85,
        y: 0.70,
        vx: -0.12,
        facing: -1,
        state: 'active',
        hp: 1,
        maxHp: 1,
        spawnSeq: 53,
      },
    ];

    // Armored Crate 1st hit cracks (0 pts, still targetable), 2nd hit breaks (+3 pts)
    const crack = rm.processTag(room.roomCode, p1.seat.seatId, room.matchId, 'arm_1', 0.30, 0.46, 6000)!;
    expect(crack.result).toBe('hit');
    expect(crack.cracked).toBe(true);
    expect(crack.pointsDelta).toBe(0);
    expect(room.simulation.getBots().find((b) => b.id === 'b_armored')?.state).toBe('cracked');

    const smash = rm.processTag(room.roomCode, p2.seat.seatId, room.matchId, 'arm_2', 0.30, 0.46, 6050)!;
    expect(smash.result).toBe('hit');
    expect(smash.cracked).toBeUndefined();
    expect(smash.pointsDelta).toBe(3);
    expect(smash.newScore).toBe(3);

    // Hover Drone aerial lane (+2)
    const droneHit = rm.processTag(room.roomCode, p2.seat.seatId, room.matchId, 'dr_1', 0.50, AERIAL_LANE_Y, 6500)!;
    expect(droneHit.result).toBe('hit');
    expect(droneHit.pointsDelta).toBe(2);
    expect(droneHit.newScore).toBe(5);

    // Depot Cat (-2 once, second tag 'taken' with 0 penalty)
    const cat1 = rm.processTag(room.roomCode, p2.seat.seatId, room.matchId, 'cat_1', 0.70, 0.70, 7000)!;
    expect(cat1.result).toBe('hit');
    expect(cat1.pointsDelta).toBe(-2);
    expect(cat1.newScore).toBe(3);

    const cat2 = rm.processTag(room.roomCode, p1.seat.seatId, room.matchId, 'cat_2', 0.70, 0.70, 7050)!;
    expect(cat2.result).toBe('taken');
    expect(cat2.pointsDelta).toBe(0);

    // Battery Bot jams shooter p1 for EMP_JAM_DURATION_MS, while p2 is unaffected
    const batHit = rm.processTag(room.roomCode, p1.seat.seatId, room.matchId, 'bat_1', 0.85, 0.70, 8000)!;
    expect(batHit.result).toBe('hit');
    expect(batHit.jammedUntilMs).toBe(8000 + EMP_JAM_DURATION_MS);

    const jammedTry = rm.processTag(room.roomCode, p1.seat.seatId, room.matchId, 'jam_1', 0.50, 0.50, 8600)!;
    expect(jammedTry.result).toBe('jammed');

    const unjammedTry = rm.processTag(room.roomCode, p1.seat.seatId, room.matchId, 'unjam_1', 0.50, 0.50, 8000 + EMP_JAM_DURATION_MS + 10)!;
    expect(unjammedTry.result).not.toBe('jammed');

    // Freeze Shift 1 -> advance Shift 2 (Cryo) -> Shift 3 (Foundry) cumulative scores
    const r1 = rm.freezeMatchResults(room);
    const p2Shift1Tour = r1.find((r) => r.seatId === p2.seat.seatId)!.tournamentScore;
    expect(p2Shift1Tour).toBe(3);

    room.simulation.step(96000);
    const next2 = rm.advanceTournamentShift(room.roomCode, 100000);
    expect('ok' in next2 && next2.stage).toBe(2);
    expect('ok' in next2 && next2.arenaId).toBe('cryo');
    expect(p2.seat.score).toBe(0);
    expect(p2.seat.tournamentScore).toBe(3);
  });

  it('provides distinct arena layouts/mechanics and working 2x, Magnet, Time Freeze, and Rapid Fire boosters', () => {
    expect(ARENA_CONFIGS.depot.lanes).toHaveLength(2);
    expect(ARENA_CONFIGS.cryo.lanes).toHaveLength(3);
    expect(ARENA_CONFIGS.foundry.launchPortsX).toEqual([0.32, 0.68]);

    const rm = new RoomManager();
    const room = rm.createRoom(1000);
    const p1 = rm.joinOrResumeSeat(room.roomCode, 'Booster', 'mouse', undefined, 1000);
    const p2 = rm.joinOrResumeSeat(room.roomCode, 'Sidekick', 'motion', undefined, 1000);
    if ('errorCode' in p1 || 'errorCode' in p2) throw new Error('Join failed');
    rm.setSeatReady(room.roomCode, p1.seat.seatId, true);
    rm.setSeatReady(room.roomCode, p2.seat.seatId, true);
    rm.startMatch(room.roomCode, false, 2000);
    room.simulation.step(2000 + COUNTDOWN_MS + 50);

    const internalSim = room.simulation as unknown as {
      bots: BotEntity[];
    };
    internalSim.bots = [
      { id: 'bst_2x', type: 'boost_double', laneId: AERIAL_LANE_ID, x: 0.2, y: 0.25, vx: 0.1, facing: 1, state: 'active', spawnSeq: 60 },
      { id: 'bst_run', type: 'runner', laneId: 0, x: 0.4, y: 0.46, vx: 0.1, facing: 1, state: 'active', spawnSeq: 61 },
      { id: 'bst_clean', type: 'cleaner', laneId: 1, x: 0.6, y: 0.70, vx: -0.1, facing: -1, state: 'active', spawnSeq: 62 },
      { id: 'bst_frz', type: 'boost_freeze', laneId: AERIAL_LANE_ID, x: 0.8, y: 0.25, vx: -0.1, facing: -1, state: 'active', spawnSeq: 63 },
      { id: 'bst_mag', type: 'boost_magnet', laneId: AERIAL_LANE_ID, x: 0.5, y: 0.25, vx: 0.1, facing: 1, state: 'active', spawnSeq: 64 },
      { id: 'bst_skip', type: 'skipper', laneId: 0, x: 0.75, y: 0.46, vx: 0.2, facing: 1, state: 'active', spawnSeq: 65 },
    ];

    // 1) 2x Points doubles positive targets (+1 -> +2) while keeping penalties (-1) undoubled
    const hit2x = rm.processTag(room.roomCode, p1.seat.seatId, room.matchId, 'b1', 0.2, 0.25, 6000)!;
    expect(hit2x.boosterLabel).toContain('2×');
    const dblRunner = rm.processTag(room.roomCode, p1.seat.seatId, room.matchId, 'b2', 0.4, 0.46, 6400)!;
    expect(dblRunner.pointsDelta).toBe(2);
    const dblClean = rm.processTag(room.roomCode, p1.seat.seatId, room.matchId, 'b3', 0.6, 0.70, 6800)!;
    expect(dblClean.pointsDelta).toBe(-1);

    // 2) Time Freeze activates time_freeze event
    const hitFrz = rm.processTag(room.roomCode, p1.seat.seatId, room.matchId, 'b4', 0.8, 0.25, 7200)!;
    expect(hitFrz.boosterLabel).toContain('FREEZE');
    expect(room.simulation.getActiveEvent(7300)?.kind).toBe('time_freeze');

    // 3) Magnet sweeps active targets (Skipper), leaves Cleaner alone (already moping; reset one fresh cleaner to verify spared)
    internalSim.bots.push({
      id: 'fresh_clean',
      type: 'cleaner',
      laneId: 1,
      x: 0.3,
      y: 0.7,
      vx: -0.09,
      facing: -1,
      state: 'active',
      spawnSeq: 66,
    });
    const hitMag = rm.processTag(room.roomCode, p2.seat.seatId, room.matchId, 'b5', 0.5, 0.25, 7600)!;
    expect(hitMag.boosterLabel).toContain('MAGNET');
    expect(room.simulation.getBots().find((b) => b.id === 'bst_skip')?.state).toBe('recalled');
    expect(room.simulation.getBots().find((b) => b.id === 'fresh_clean')?.state).toBe('active');

    // 4) Depot Belt Reversal flips beltDirectionSign to -1 and reverses belt velocities
    const revAnn = room.simulation.triggerStageEvent(8000);
    expect(revAnn?.tone).toBe('boost');
    expect(room.simulation.getBeltDirectionSign()).toBe(-1);
    expect(room.simulation.getBots().find((b) => b.id === 'fresh_clean')?.facing).toBe(1);

    // 5) Rapid Fire lowers cooldown to RAPID_FIRE_COOLDOWN_MS (110ms)
    p2.seat.rapidFireUntilMs = 9000 + RAPID_FIRE_DURATION_MS;
    const rapid1 = rm.processTag(room.roomCode, p2.seat.seatId, room.matchId, 'rf1', 0.1, 0.1, 9000)!;
    expect(rapid1.result).toBe('miss');
    const rapid2 = rm.processTag(room.roomCode, p2.seat.seatId, room.matchId, 'rf2', 0.1, 0.1, 9000 + RAPID_FIRE_COOLDOWN_MS + 10)!;
    expect(rapid2.result).toBe('miss');
  });

  it('supports 6 distinct arenas, 4 signature arena robots, and Neon/Bio-Dome/Orbital events', () => {
    expect(TOURNAMENT_ARENA_ORDER).toEqual([
      'depot',
      'cryo',
      'foundry',
      'neon',
      'greenhouse',
      'orbital',
    ]);
    expect(ARENA_CONFIGS.neon.lanes).toHaveLength(3);
    expect(ARENA_CONFIGS.neon.launchPortsX).toEqual([0.50]);
    expect(ARENA_CONFIGS.greenhouse.lanes).toHaveLength(2);
    expect(ARENA_CONFIGS.orbital.launchPortsX).toEqual([0.22, 0.78]);

    const rm = new RoomManager();
    const room = rm.createRoom(1000);
    const p1 = rm.joinOrResumeSeat(room.roomCode, 'Explorer', 'mouse', undefined, 1000);
    const p2 = rm.joinOrResumeSeat(room.roomCode, 'CoPilot', 'motion', undefined, 1000);
    if ('errorCode' in p1 || 'errorCode' in p2) throw new Error('Join failed');

    // Warm-up arena switches re-seed arena-signature robots
    rm.setRoomOptions(room.roomCode, { arenaId: 'cryo' });
    expect(room.simulation.getBots().some((b) => b.type === 'cryo_bot')).toBe(true);

    rm.setRoomOptions(room.roomCode, { arenaId: 'foundry' });
    expect(room.simulation.getBots().some((b) => b.type === 'forge_bot')).toBe(true);

    rm.setRoomOptions(room.roomCode, { arenaId: 'neon' });
    expect(room.simulation.getBots().some((b) => b.type === 'cyber_orb')).toBe(true);

    rm.setRoomOptions(room.roomCode, { arenaId: 'greenhouse' });
    expect(room.simulation.getBots().some((b) => b.type === 'sprout_bot')).toBe(true);

    rm.setRoomOptions(room.roomCode, { arenaId: 'orbital' });
    expect(room.simulation.getBots().some((b) => b.type === 'cryo_bot')).toBe(true);
    expect(room.simulation.getBots().some((b) => b.type === 'cyber_orb')).toBe(true);

    // Start active match and verify scoring of the 4 signature robots (+2, +2, +3, +2)
    rm.setSeatReady(room.roomCode, p1.seat.seatId, true);
    rm.setSeatReady(room.roomCode, p2.seat.seatId, true);
    rm.startMatch(room.roomCode, false, 2000);
    room.simulation.step(2000 + COUNTDOWN_MS + 50);

    const internalSim = room.simulation as unknown as { bots: BotEntity[] };
    internalSim.bots = [
      { id: 'sig_cryo', type: 'cryo_bot', laneId: 0, x: 0.20, y: 0.44, vx: 0.19, facing: 1, state: 'active', spawnSeq: 100 },
      { id: 'sig_forge', type: 'forge_bot', laneId: 1, x: 0.40, y: 0.72, vx: -0.15, facing: -1, state: 'active', spawnSeq: 101 },
      { id: 'sig_orb', type: 'cyber_orb', laneId: AERIAL_LANE_ID, x: 0.60, y: 0.22, vx: 0.20, facing: 1, state: 'active', spawnSeq: 102 },
      { id: 'sig_sprout', type: 'sprout_bot', laneId: 0, x: 0.80, y: 0.44, vx: 0.14, facing: 1, state: 'active', spawnSeq: 103 },
    ];

    expect(rm.processTag(room.roomCode, p1.seat.seatId, room.matchId, 's1', 0.20, 0.44, 6000)?.pointsDelta).toBe(2);
    expect(rm.processTag(room.roomCode, p1.seat.seatId, room.matchId, 's2', 0.40, 0.72, 6400)?.pointsDelta).toBe(2);
    expect(rm.processTag(room.roomCode, p1.seat.seatId, room.matchId, 's3', 0.60, 0.22, 6800)?.pointsDelta).toBe(3);
    expect(rm.processTag(room.roomCode, p1.seat.seatId, room.matchId, 's4', 0.80, 0.44, 7200)?.pointsDelta).toBe(2);
    expect(p1.seat.score).toBe(9);

    // Stage events for Orbital, Neon Lab, and Bio-Dome
    expect(room.simulation.triggerStageEvent(8000)?.text).toContain('ZERO-G');
    expect(room.simulation.getActiveEvent(8100)?.kind).toBe('zero_g_drift');

    room.simulation.setArena('neon');
    expect(room.simulation.triggerStageEvent(9000)?.text).toContain('QUANTUM GLITCH');
    expect(room.simulation.getActiveEvent(9100)?.kind).toBe('neon_glitch');

    room.simulation.setArena('greenhouse');
    expect(room.simulation.triggerStageEvent(10000)?.text).toContain('BIO-BLOOM');
    expect(room.simulation.getActiveEvent(10100)?.kind).toBe('pollen_bloom');
  });

  it('tracks sloped diagonal conveyors and blocks hits through 3D tunnels and overpasses', () => {
    expect(getLaneYAtX(ARENA_CONFIGS.foundry.lanes[1], 0)).toBeCloseTo(0.38, 4);
    expect(getLaneYAtX(ARENA_CONFIGS.foundry.lanes[1], 0.5)).toBeCloseTo(0.58, 4);
    expect(getLaneYAtX(ARENA_CONFIGS.foundry.lanes[1], 1)).toBeCloseTo(0.78, 4);

    expect(getLaneYAtX(ARENA_CONFIGS.neon.lanes[1], 0.5)).toBeCloseTo(0.63, 4);
    expect(getLaneYAtX(ARENA_CONFIGS.neon.lanes[2], 0.5)).toBeCloseTo(0.63, 4);
    expect(getLaneYAtX(ARENA_CONFIGS.orbital.lanes[0], 0.5)).toBeCloseTo(0.59, 4);
    expect(getLaneYAtX(ARENA_CONFIGS.orbital.lanes[1], 0.5)).toBeCloseTo(0.59, 4);

    const rm = new RoomManager();
    const room = rm.createRoom(1000);
    const p1 = rm.joinOrResumeSeat(room.roomCode, 'Sniper', 'mouse', undefined, 1000);
    const p2 = rm.joinOrResumeSeat(room.roomCode, 'Helper', 'motion', undefined, 1000);
    if ('errorCode' in p1 || 'errorCode' in p2) throw new Error('Join failed');
    rm.setRoomOptions(room.roomCode, { arenaId: 'foundry' });
    rm.setSeatReady(room.roomCode, p1.seat.seatId, true);
    rm.setSeatReady(room.roomCode, p2.seat.seatId, true);
    rm.startMatch(room.roomCode, false, 2000);
    room.simulation.step(2000 + COUNTDOWN_MS + 50);

    // Verify sloped belt traversal moves Y proportionally to X on Foundry overpass lane 1
    const internalSim = room.simulation as unknown as { bots: BotEntity[] };
    internalSim.bots = [
      { id: 'slope_runner', type: 'forge_bot', laneId: 1, x: 0.10, y: 0.42, vx: 0.20, facing: 1, state: 'active', spawnSeq: 200 },
    ];
    room.simulation.step(2000 + COUNTDOWN_MS + 150);
    const moved = room.simulation.getBots().find((b) => b.id === 'slope_runner')!;
    expect(moved.x).toBeGreaterThan(0.10);
    expect(moved.y).toBeCloseTo(getLaneYAtX(ARENA_CONFIGS.foundry.lanes[1], moved.x), 3);

    // Verify overpass/tunnel occlusion: lower lane 0 bot at x=0.50 (inside [0.42, 0.58]) cannot be hit
    const blockedRes = evaluateTagCommand({
      seatId: p1.seat.seatId,
      matchId: room.matchId,
      commandId: 'occ_miss',
      x: 0.50,
      y: 0.58,
      nowMs: 7000,
      phase: 'playing',
      activeMatchId: room.matchId,
      arenaId: 'foundry',
      lastTagAtMs: 0,
      processedCommandIds: new Set(),
      bots: [
        { id: 'under_bridge', type: 'runner', laneId: 0, x: 0.50, y: 0.58, vx: -0.15, facing: -1, state: 'active', spawnSeq: 201 },
      ],
    });
    expect(blockedRes.result).toBe('miss');

    // When both an occluded lower bot and an upper bridge bot overlap at (0.50, 0.58), upper bridge bot is hit
    const overlapRes = evaluateTagCommand({
      seatId: p1.seat.seatId,
      matchId: room.matchId,
      commandId: 'occ_upper',
      x: 0.50,
      y: 0.58,
      nowMs: 7500,
      phase: 'playing',
      activeMatchId: room.matchId,
      arenaId: 'foundry',
      lastTagAtMs: 0,
      processedCommandIds: new Set(),
      bots: [
        { id: 'under_bridge', type: 'runner', laneId: 0, x: 0.50, y: 0.58, vx: -0.15, facing: -1, state: 'active', spawnSeq: 202 },
        { id: 'over_bridge', type: 'forge_bot', laneId: 1, x: 0.50, y: 0.58, vx: 0.15, facing: 1, state: 'active', spawnSeq: 203 },
      ],
    });
    expect(overlapRes.result).toBe('hit');
    expect(overlapRes.targetBot?.id).toBe('over_bridge');

    // Once lower bot exits occlusion span (x=0.35), it is hit normally
    const clearRes = evaluateTagCommand({
      seatId: p1.seat.seatId,
      matchId: room.matchId,
      commandId: 'occ_clear',
      x: 0.35,
      y: 0.58,
      nowMs: 8000,
      phase: 'playing',
      activeMatchId: room.matchId,
      arenaId: 'foundry',
      lastTagAtMs: 0,
      processedCommandIds: new Set(),
      bots: [
        { id: 'under_bridge', type: 'runner', laneId: 0, x: 0.35, y: 0.58, vx: -0.15, facing: -1, state: 'active', spawnSeq: 204 },
      ],
    });
    expect(clearRes.result).toBe('hit');
    expect(clearRes.targetBot?.id).toBe('under_bridge');
  });
});

describe('HTTP & WebSocket integration', () => {
  let appBundle: BotBreakApp;
  let baseUrl = '';
  let wsBaseUrl = '';

  beforeAll(async () => {
    appBundle = createBotBreakApp({ serveStatic: false });
    appBundle.server.listen(0, '127.0.0.1');
    await once(appBundle.server, 'listening');
    const addr = appBundle.server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    wsBaseUrl = `ws://127.0.0.1:${addr.port}/ws`;
  });

  afterAll(async () => {
    await appBundle.closeAll();
  });

  it('serves /health, creates rooms, relays immediate cursor batches, and redacts tokens', async () => {
    const health = await fetch(`${baseUrl}/health`).then((r) => r.json());
    expect(health.ok).toBe(true);

    const created = await fetch(`${baseUrl}/api/rooms`, { method: 'POST' }).then((r) =>
      r.json()
    );
    expect(created.roomCode).toHaveLength(4);
    expect(created.hostToken).toBeTruthy();

    const summary = await fetch(
      `${baseUrl}/api/rooms/${created.roomCode}/summary`
    ).then((r) => r.json());
    expect(summary.roomCode).toBe(created.roomCode);
    expect(summary.hostToken).toBeUndefined();
    expect(summary.seatToken).toBeUndefined();

    const displayWs = new WebSocket(wsBaseUrl);
    await once(displayWs, 'open');

    const receivedDisplayMsgs: ServerMessage[] = [];
    displayWs.on('message', (buf) => {
      receivedDisplayMsgs.push(JSON.parse(buf.toString('utf8')) as ServerMessage);
    });

    displayWs.send(
      JSON.stringify({
        type: 'hello_display',
        roomCode: created.roomCode,
        hostToken: created.hostToken,
      })
    );

    const ctrlWs = new WebSocket(wsBaseUrl);
    await once(ctrlWs, 'open');
    const ctrlMsgs: ServerMessage[] = [];
    ctrlWs.on('message', (buf) => {
      ctrlMsgs.push(JSON.parse(buf.toString('utf8')) as ServerMessage);
    });

    ctrlWs.send(
      JSON.stringify({
        type: 'join_seat',
        roomCode: created.roomCode,
        nickname: 'PhoneOne',
        inputMode: 'motion',
      })
    );

    await new Promise((r) => setTimeout(r, 120));

    ctrlWs.send(
      JSON.stringify({
        type: 'aim',
        x: 0.42,
        y: 0.68,
        seq: 1,
        clientTs: Date.now(),
      })
    );

    await new Promise((r) => setTimeout(r, 80));

    const welcomeSeat = ctrlMsgs.find((m) => m.type === 'welcome_seat');
    expect(welcomeSeat).toBeTruthy();

    const cursorBatch = receivedDisplayMsgs.find((m) => m.type === 'cursor_batch');
    expect(cursorBatch).toBeTruthy();

    const roomState = receivedDisplayMsgs.find((m) => m.type === 'room_state');
    expect(roomState).toBeTruthy();
    const rawState = JSON.stringify(roomState);
    expect(rawState).not.toContain(created.hostToken);
    if (welcomeSeat?.type === 'welcome_seat') {
      expect(rawState).not.toContain(welcomeSeat.seatToken);
    }

    displayWs.close();
    ctrlWs.close();
  });

  it('supports dual displays, 6 mixed seats, ROOM_FULL for 7th, simultaneous tags, duplicate cmd rejection, and host mouse pairing', async () => {
    const created = await fetch(`${baseUrl}/api/rooms`, { method: 'POST' }).then((r) =>
      r.json()
    );

    const hostDisplay = new WebSocket(wsBaseUrl);
    const secondDisplay = new WebSocket(wsBaseUrl);
    await Promise.all([once(hostDisplay, 'open'), once(secondDisplay, 'open')]);

    const hostMsgs: ServerMessage[] = [];
    const secondMsgs: ServerMessage[] = [];
    hostDisplay.on('message', (b) => hostMsgs.push(JSON.parse(b.toString('utf8')) as ServerMessage));
    secondDisplay.on('message', (b) => secondMsgs.push(JSON.parse(b.toString('utf8')) as ServerMessage));

    hostDisplay.send(JSON.stringify({ type: 'hello_display', roomCode: created.roomCode, hostToken: created.hostToken }));
    secondDisplay.send(JSON.stringify({ type: 'hello_display', roomCode: created.roomCode }));

    // Seat 1 is mouse ON hostDisplay (must not break create_pair_ticket)
    hostDisplay.send(JSON.stringify({ type: 'join_seat', roomCode: created.roomCode, nickname: 'HostMouse', inputMode: 'mouse' }));

    // Seats 2..6 are mixed motion & trackpad controllers
    const seatSockets: WebSocket[] = [];
    const seatMsgs: ServerMessage[][] = [];
    for (let i = 0; i < 5; i++) {
      const ws = new WebSocket(wsBaseUrl);
      await once(ws, 'open');
      const inbox: ServerMessage[] = [];
      ws.on('message', (b) => inbox.push(JSON.parse(b.toString('utf8')) as ServerMessage));
      ws.send(JSON.stringify({
        type: 'join_seat',
        roomCode: created.roomCode,
        nickname: `Phone${i + 1}`,
        inputMode: i % 2 === 0 ? 'motion' : 'trackpad',
      }));
      seatSockets.push(ws);
      seatMsgs.push(inbox);
    }

    await new Promise((r) => setTimeout(r, 100));

    // Host display with active mouse seat must still be able to create pair tickets
    hostDisplay.send(JSON.stringify({ type: 'create_pair_ticket' }));
    await new Promise((r) => setTimeout(r, 60));
    expect(hostMsgs.some((m) => m.type === 'pair_ticket_created')).toBe(true);

    // 7th player must be rejected with ROOM_FULL
    const seventh = new WebSocket(wsBaseUrl);
    await once(seventh, 'open');
    const seventhMsgs: ServerMessage[] = [];
    seventh.on('message', (b) => seventhMsgs.push(JSON.parse(b.toString('utf8')) as ServerMessage));
    seventh.send(JSON.stringify({ type: 'join_seat', roomCode: created.roomCode, nickname: 'TooMany', inputMode: 'motion' }));
    await new Promise((r) => setTimeout(r, 60));
    expect(seventhMsgs.some((m) => m.type === 'error' && m.code === 'ROOM_FULL')).toBe(true);
    seventh.close();

    // Mark all phones ready and verify solo/party start syncs across both displays
    for (const ws of seatSockets) {
      ws.send(JSON.stringify({ type: 'set_ready', ready: true }));
    }
    await new Promise((r) => setTimeout(r, 60));
    hostDisplay.send(JSON.stringify({ type: 'start_match', solo: false }));
    await new Promise((r) => setTimeout(r, 80));

    const hostSnap = [...hostMsgs].reverse().find((m) => m.type === 'snapshot');
    const secSnap = [...secondMsgs].reverse().find((m) => m.type === 'snapshot');
    expect(hostSnap?.type === 'snapshot' && hostSnap.phase).toBe('countdown');
    expect(secSnap?.type === 'snapshot' && secSnap.phase).toBe('countdown');

    // Race two players tagging the same warmup/active runner via direct room sim & WS tag path
    const room = appBundle.roomManager.getRoom(created.roomCode)!;
    // Fast-forward match into active playing state deterministically for simultaneous WS tag check
    room.simulation.startCountdown(Date.now() - COUNTDOWN_MS - 100, false);
    room.simulation.step(Date.now());
    const activeRunner = room.simulation.getBots().find((b) => b.type === 'runner' && b.state === 'active')!;
    expect(activeRunner).toBeTruthy();

    hostMsgs.length = 0;
    const dupCmdId = 'same-cmd-uuid-1234';
    seatSockets[0].send(JSON.stringify({
      type: 'tag', matchId: room.matchId, commandId: dupCmdId,
      x: activeRunner.x, y: activeRunner.y, clientTs: Date.now(),
    }));
    seatSockets[1].send(JSON.stringify({
      type: 'tag', matchId: room.matchId, commandId: 'racer-cmd-2',
      x: activeRunner.x, y: activeRunner.y, clientTs: Date.now(),
    }));
    // Re-send exact duplicate commandId after 10ms
    seatSockets[0].send(JSON.stringify({
      type: 'tag', matchId: room.matchId, commandId: dupCmdId,
      x: activeRunner.x, y: activeRunner.y, clientTs: Date.now(),
    }));

    await new Promise((r) => setTimeout(r, 80));

    const receipts = hostMsgs.filter((m) => m.type === 'tag_receipt');
    const hits = receipts.filter((m) => m.type === 'tag_receipt' && m.result === 'hit');
    const takens = receipts.filter((m) => m.type === 'tag_receipt' && m.result === 'taken');
    // Invalid/cooldown receipts are private to the sender, not amplified to displays.
    const rejects = receipts.filter((m) => m.type === 'tag_receipt' && m.result === 'rejected');
    expect(hits).toHaveLength(1);
    expect(takens).toHaveLength(1);
    expect(rejects).toHaveLength(0);

    hostDisplay.close();
    secondDisplay.close();
    for (const ws of seatSockets) ws.close();
  });

  it('serves /api/voice/config, broadcasts opt-in voice_peers, relays large SDP signals within room only, and cleans up on leave/close', async () => {
    const voiceCfg = await fetch(`${baseUrl}/api/voice/config`).then((r) => r.json());
    expect(Array.isArray(voiceCfg.iceServers)).toBe(true);
    expect(voiceCfg.iceServers.length).toBeGreaterThan(0);

    const roomA = await fetch(`${baseUrl}/api/rooms`, { method: 'POST' }).then((r) => r.json());
    const roomB = await fetch(`${baseUrl}/api/rooms`, { method: 'POST' }).then((r) => r.json());

    const dispA = new WebSocket(wsBaseUrl);
    const localPhoneA = new WebSocket(wsBaseUrl); // Never joins voice
    const remotePhoneA = new WebSocket(wsBaseUrl);
    const remotePhoneB = new WebSocket(wsBaseUrl);
    await Promise.all([
      once(dispA, 'open'),
      once(localPhoneA, 'open'),
      once(remotePhoneA, 'open'),
      once(remotePhoneB, 'open'),
    ]);

    const dispAMsgs: ServerMessage[] = [];
    const localAMsgs: ServerMessage[] = [];
    const remoteAMsgs: ServerMessage[] = [];
    const remoteBMsgs: ServerMessage[] = [];
    dispA.on('message', (b) => dispAMsgs.push(JSON.parse(b.toString('utf8')) as ServerMessage));
    localPhoneA.on('message', (b) => localAMsgs.push(JSON.parse(b.toString('utf8')) as ServerMessage));
    remotePhoneA.on('message', (b) => remoteAMsgs.push(JSON.parse(b.toString('utf8')) as ServerMessage));
    remotePhoneB.on('message', (b) => remoteBMsgs.push(JSON.parse(b.toString('utf8')) as ServerMessage));

    dispA.send(JSON.stringify({ type: 'hello_display', roomCode: roomA.roomCode, hostToken: roomA.hostToken }));
    localPhoneA.send(JSON.stringify({ type: 'join_seat', roomCode: roomA.roomCode, nickname: 'CouchPhone', inputMode: 'motion' }));
    remotePhoneA.send(JSON.stringify({ type: 'join_seat', roomCode: roomA.roomCode, nickname: 'RemoteMic', inputMode: 'trackpad' }));
    remotePhoneB.send(JSON.stringify({ type: 'join_seat', roomCode: roomB.roomCode, nickname: 'OtherRoom', inputMode: 'motion' }));

    await new Promise((r) => setTimeout(r, 80));

    // Only Display and RemoteMic opt into voice; CouchPhone stays off voice
    dispA.send(JSON.stringify({ type: 'voice_join', label: 'Host Screen', muted: false }));
    remotePhoneA.send(JSON.stringify({ type: 'voice_join', label: 'RemoteMic', muted: false }));
    remotePhoneB.send(JSON.stringify({ type: 'voice_join', label: 'OtherRoom', muted: false }));

    await new Promise((r) => setTimeout(r, 80));

    const dispJoined = dispAMsgs.find((m) => m.type === 'voice_joined');
    const remoteJoined = remoteAMsgs.find((m) => m.type === 'voice_joined');
    const otherJoined = remoteBMsgs.find((m) => m.type === 'voice_joined');
    expect(dispJoined?.type).toBe('voice_joined');
    expect(remoteJoined?.type).toBe('voice_joined');
    expect(otherJoined?.type).toBe('voice_joined');
    if (
      dispJoined?.type !== 'voice_joined' ||
      remoteJoined?.type !== 'voice_joined' ||
      otherJoined?.type !== 'voice_joined'
    ) {
      throw new Error('Missing voice_joined');
    }

    // Even non-voice CouchPhone receives room's voice_peers count (2 peers in Room A)
    const lastLocalPeers = [...localAMsgs].reverse().find((m) => m.type === 'voice_peers');
    expect(lastLocalPeers?.type === 'voice_peers' && lastLocalPeers.peers).toHaveLength(2);

    // Relay ~6 KB SDP offer from RemoteMic -> Display in Room A (verifying raised WS maxPayload)
    const largeSdp = `v=0\r\no=- 12345 2 IN IP4 127.0.0.1\r\n${'a=fmtp:111 minptime=10;useinbandfec=1\r\n'.repeat(150)}`;
    expect(Buffer.byteLength(largeSdp, 'utf8')).toBeGreaterThan(5500);

    remotePhoneA.send(
      JSON.stringify({
        type: 'voice_signal',
        toPeerId: dispJoined.peerId,
        signalType: 'offer',
        sdp: largeSdp,
      })
    );

    // Attempt cross-room signal from Room A -> Room B (must NOT be delivered)
    remotePhoneA.send(
      JSON.stringify({
        type: 'voice_signal',
        toPeerId: otherJoined.peerId,
        signalType: 'offer',
        sdp: 'v=0-cross-room',
      })
    );

    // Mute & speaking state update broadcast
    remotePhoneA.send(JSON.stringify({ type: 'voice_state', muted: true, speaking: false }));

    await new Promise((r) => setTimeout(r, 80));

    const relayedToDisp = dispAMsgs.find((m) => m.type === 'voice_signal');
    expect(relayedToDisp?.type).toBe('voice_signal');
    if (relayedToDisp?.type === 'voice_signal') {
      expect(relayedToDisp.fromPeerId).toBe(remoteJoined.peerId);
      expect(relayedToDisp.sdp).toBe(largeSdp);
    }
    expect(remoteBMsgs.some((m) => m.type === 'voice_signal')).toBe(false);

    const latestDispPeers = [...dispAMsgs].reverse().find((m) => m.type === 'voice_peers');
    expect(
      latestDispPeers?.type === 'voice_peers' &&
        latestDispPeers.peers.find((p) => p.peerId === remoteJoined.peerId)?.muted
    ).toBe(true);

    // voice_leave removes peer; closing socket removes remaining peer
    remotePhoneA.send(JSON.stringify({ type: 'voice_leave' }));
    await new Promise((r) => setTimeout(r, 60));
    const afterLeave = [...dispAMsgs].reverse().find((m) => m.type === 'voice_peers');
    expect(afterLeave?.type === 'voice_peers' && afterLeave.peers).toHaveLength(1);

    // Paired couch phone carries pairedDisplayId on its VoicePeer entry for anti-echo muting
    dispA.send(JSON.stringify({ type: 'create_pair_ticket' }));
    await new Promise((r) => setTimeout(r, 40));
    const ticketMsg = [...dispAMsgs].reverse().find((m) => m.type === 'pair_ticket_created');
    expect(ticketMsg?.type).toBe('pair_ticket_created');
    if (ticketMsg?.type !== 'pair_ticket_created') throw new Error('Missing pair ticket');

    const pairedPhoneA = new WebSocket(wsBaseUrl);
    await once(pairedPhoneA, 'open');
    const pairedMsgs: ServerMessage[] = [];
    pairedPhoneA.on('message', (b) => pairedMsgs.push(JSON.parse(b.toString('utf8')) as ServerMessage));
    pairedPhoneA.send(JSON.stringify({
      type: 'claim_pair_ticket',
      roomCode: roomA.roomCode,
      ticketId: ticketMsg.ticketId,
      nickname: 'PairedMic',
      inputMode: 'motion',
    }));
    await new Promise((r) => setTimeout(r, 40));
    dispA.send(JSON.stringify({ type: 'confirm_pair_ticket', ticketId: ticketMsg.ticketId, approve: true }));
    await new Promise((r) => setTimeout(r, 50));
    pairedPhoneA.send(JSON.stringify({ type: 'voice_join', label: 'PairedMic', muted: false }));
    await new Promise((r) => setTimeout(r, 50));

    const pairedJoined = pairedMsgs.find((m) => m.type === 'voice_joined');
    expect(pairedJoined?.type).toBe('voice_joined');
    if (pairedJoined?.type === 'voice_joined') {
      const dispPeer = pairedJoined.peers.find((p) => p.label === 'Host Screen');
      const pairedPeer = pairedJoined.peers.find((p) => p.label === 'PairedMic');
      expect(dispPeer?.peerId).toBeTruthy();
      expect(pairedPeer?.pairedDisplayId).toBe(dispPeer?.peerId);
    }

    dispA.close();
    await new Promise((r) => setTimeout(r, 60));
    const afterClose = [...localAMsgs].reverse().find((m) => m.type === 'voice_peers');
    expect(afterClose?.type === 'voice_peers' && afterClose.peers).toHaveLength(1);

    pairedPhoneA.close();
    localPhoneA.close();
    remotePhoneA.close();
    remotePhoneB.close();
  });
});

describe('Phone motion orientation math', () => {
  it('maps right/left yaw, up/down pitch, and roll isolation in natural remote grip', () => {
    const ref = createMotionReference(120, 35, 0, 0);
    const center = projectOrientationToStage(ref, 120, 35, 0, 0, 1.0);
    expect(center.x).toBeCloseTo(0.5, 4);
    expect(center.y).toBeCloseTo(0.5, 4);

    const right = projectOrientationToStage(ref, 110, 35, 0, 0, 1.0);
    expect(right.x).toBeGreaterThan(0.7);
    expect(right.y).toBeCloseTo(0.5, 1);

    const left = projectOrientationToStage(ref, 130, 35, 0, 0, 1.0);
    expect(left.x).toBeLessThan(0.3);

    const up = projectOrientationToStage(ref, 120, 42, 0, 0, 1.0);
    expect(up.y).toBeLessThan(0.3);

    const down = projectOrientationToStage(ref, 120, 28, 0, 0, 1.0);
    expect(down.y).toBeGreaterThan(0.7);

    const roll = projectOrientationToStage(ref, 120, 35, 18, 0, 1.0);
    expect(roll.x).toBeCloseTo(0.5, 3);
    expect(roll.y).toBeCloseTo(0.5, 3);
  });

  it('handles upright camera grip without inverting left/right/up/down', () => {
    const ref = createMotionReference(40, 82, 0, 0);
    const right = projectOrientationToStage(ref, 30, 82, 0, 0, 1.0);
    const left = projectOrientationToStage(ref, 50, 82, 0, 0, 1.0);
    const up = projectOrientationToStage(ref, 40, 88, 0, 0, 1.0);
    const down = projectOrientationToStage(ref, 40, 75, 0, 0, 1.0);

    expect(right.x).toBeGreaterThan(0.7);
    expect(left.x).toBeLessThan(0.3);
    expect(up.y).toBeLessThan(0.3);
    expect(down.y).toBeGreaterThan(0.7);
  });
});

describe('Theme 2: Pop-Up Shooting Range', () => {
  it('switches themes and syncs arena/theme options in warmup', () => {
    const rm = new RoomManager();
    const room = rm.createRoom(1000);
    expect(room.options.themeId).toBe('depot');
    expect(room.options.arenaId).toBe('depot');

    // Switching to range defaults arenaId to 'carnival' and seeds pop-up warmup targets
    rm.setRoomOptions(room.roomCode, { themeId: 'range', tournamentMode: false });
    expect(room.options.themeId).toBe('range');
    expect(room.options.arenaId).toBe('carnival');
    expect(room.simulation.getArenaId()).toBe('carnival');

    const warmupBots = room.simulation.getBots();
    expect(warmupBots.length).toBe(4);
    const popupBots = warmupBots.filter((b) => b.popProgress !== undefined && b.slotId !== undefined);
    const arcBots = warmupBots.filter((b) => b.arcVy !== undefined);
    expect(popupBots).toHaveLength(3);
    expect(arcBots).toHaveLength(1);

    // Setting a range arena directly syncs themeId to 'range'
    rm.setRoomOptions(room.roomCode, { arenaId: 'holodeck' });
    expect(room.options.themeId).toBe('range');
    expect(room.options.arenaId).toBe('holodeck');

    // Switching back to depot resets arenaId to 'depot'
    rm.setRoomOptions(room.roomCode, { themeId: 'depot' });
    expect(room.options.themeId).toBe('depot');
    expect(room.options.arenaId).toBe('depot');
  });

  it('progresses cleanly through the 6-arena Range tournament order', () => {
    const rm = new RoomManager();
    const room = rm.createRoom(10_000);
    rm.setRoomOptions(room.roomCode, { themeId: 'range', tournamentMode: true });
    expect(room.options.arenaId).toBe('carnival');

    const p1 = rm.joinOrResumeSeat(room.roomCode, 'Sharpshooter1', 'mouse', undefined, 10_050);
    const p2 = rm.joinOrResumeSeat(room.roomCode, 'Sharpshooter2', 'trackpad', undefined, 10_050);
    if ('errorCode' in p1 || 'errorCode' in p2) throw new Error('Join failed');
    rm.setSeatReady(room.roomCode, p1.seat.seatId, true);
    rm.setSeatReady(room.roomCode, p2.seat.seatId, true);

    const startRes = rm.startMatch(room.roomCode, false, 10_100);
    expect('errorCode' in startRes).toBe(false);
    expect(room.tournamentStage).toBe(1);
    expect(room.options.arenaId).toBe('carnival');

    const expectedOrder = THEME_ARENA_ORDER.range;
    expect(expectedOrder).toEqual(['carnival', 'saloon', 'tactical', 'haunted', 'pirate', 'holodeck']);

    for (let i = 1; i < expectedOrder.length; i++) {
      const start = 10_100 + (i - 1) * 100_000;
      room.simulation.step(start + COUNTDOWN_MS);
      room.simulation.step(start + COUNTDOWN_MS + ROUND_DURATION_MS);
      const adv = rm.advanceTournamentShift(room.roomCode, 10_100 + i * 100_000);
      expect(adv).toEqual({ ok: true, arenaId: expectedOrder[i], stage: i + 1 });
    }

    room.simulation.step(513_100);
    room.simulation.step(603_100);
    const doneRes = rm.advanceTournamentShift(room.roomCode, 604_000);
    expect('errorCode' in doneRes && doneRes.errorCode).toBe('NO_NEXT_SHIFT');

    const results = rm.freezeMatchResults(room);
    expect(results).toHaveLength(2);
  });

  it('enforces pop-up cover occlusion (< 0.45) and front depthLayer priority', () => {
    const behindCover: BotEntity = {
      id: 'slot_hidden',
      type: 'range_bullseye',
      laneId: 1,
      x: 0.5,
      y: 0.5,
      vx: 0,
      facing: 1,
      state: 'active',
      spawnSeq: 1,
      slotId: 4,
      depthLayer: 1,
      popProgress: 0.30,
      popPhase: 'rising',
      popDirection: 'up',
      popScale: 1,
    };

    const missBehind = evaluateTagCommand({
      seatId: 's1',
      matchId: 'm1',
      commandId: 'c1',
      x: 0.5,
      y: 0.5,
      nowMs: 5000,
      phase: 'playing',
      activeMatchId: 'm1',
      arenaId: 'carnival',
      lastTagAtMs: 0,
      processedCommandIds: new Set(),
      bots: [behindCover],
    });
    expect(missBehind.result).toBe('miss');

    const poppedUp: BotEntity = { ...behindCover, popProgress: 0.70, popPhase: 'exposed' };
    const hitPopped = evaluateTagCommand({
      seatId: 's1',
      matchId: 'm1',
      commandId: 'c2',
      x: 0.5,
      y: 0.5,
      nowMs: 5400,
      phase: 'playing',
      activeMatchId: 'm1',
      arenaId: 'carnival',
      lastTagAtMs: 0,
      processedCommandIds: new Set(),
      bots: [poppedUp],
    });
    expect(hitPopped.result).toBe('hit');
    expect(hitPopped.targetBot?.id).toBe('slot_hidden');

    // Overlapping front depthLayer (layer 2) wins over rear depthLayer (layer 0)
    const rearTarget: BotEntity = { ...poppedUp, id: 'rear_0', laneId: 0, depthLayer: 0 };
    const frontTarget: BotEntity = { ...poppedUp, id: 'front_2', laneId: 2, depthLayer: 2, type: 'range_duck' };
    const layerHit = evaluateTagCommand({
      seatId: 's1',
      matchId: 'm1',
      commandId: 'c3',
      x: 0.5,
      y: 0.5,
      nowMs: 5800,
      phase: 'playing',
      activeMatchId: 'm1',
      arenaId: 'carnival',
      lastTagAtMs: 0,
      processedCommandIds: new Set(),
      bots: [rearTarget, frontTarget],
    });
    expect(layerHit.result).toBe('hit');
    expect(layerHit.targetBot?.id).toBe('front_2');
  });

  it('handles range_armored 2-hit crack/break and range_civilian, range_mascot, range_bomb penalties', () => {
    const armored: BotEntity = {
      id: 'plate_1',
      type: 'range_armored',
      laneId: 1,
      x: 0.35,
      y: 0.52,
      vx: 0,
      facing: 1,
      state: 'active',
      spawnSeq: 10,
      hp: 2,
      maxHp: 2,
      popProgress: 1,
      popPhase: 'exposed',
      popDirection: 'up',
      popScale: 1,
      depthLayer: 1,
    };

    const crackRes = evaluateTagCommand({
      seatId: 's1',
      matchId: 'm1',
      commandId: 'armor_1',
      x: 0.35,
      y: 0.52,
      nowMs: 6000,
      phase: 'playing',
      activeMatchId: 'm1',
      arenaId: 'tactical',
      lastTagAtMs: 0,
      processedCommandIds: new Set(),
      bots: [armored],
    });
    expect(crackRes.result).toBe('hit');
    expect(crackRes.cracked).toBe(true);
    expect(crackRes.pointsDelta).toBe(0);

    const breakRes = evaluateTagCommand({
      seatId: 's1',
      matchId: 'm1',
      commandId: 'armor_2',
      x: 0.35,
      y: 0.52,
      nowMs: 6400,
      phase: 'playing',
      activeMatchId: 'm1',
      arenaId: 'tactical',
      lastTagAtMs: 0,
      processedCommandIds: new Set(),
      bots: [{ ...armored, hp: 1 }],
    });
    expect(breakRes.result).toBe('hit');
    expect(breakRes.cracked).toBeFalsy();
    expect(breakRes.pointsDelta).toBe(3);

    const civRes = evaluateTagCommand({
      seatId: 's1',
      matchId: 'm1',
      commandId: 'civ_1',
      x: 0.5,
      y: 0.5,
      nowMs: 6800,
      phase: 'playing',
      activeMatchId: 'm1',
      arenaId: 'tactical',
      lastTagAtMs: 0,
      processedCommandIds: new Set(),
      bots: [{ ...armored, id: 'civ', type: 'range_civilian', hp: 1, maxHp: 1, x: 0.5, y: 0.5 }],
    });
    expect(civRes.result).toBe('hit');
    expect(civRes.pointsDelta).toBe(-1);

    const mascotRes = evaluateTagCommand({
      seatId: 's1',
      matchId: 'm1',
      commandId: 'mascot_1',
      x: 0.5,
      y: 0.5,
      nowMs: 7200,
      phase: 'playing',
      activeMatchId: 'm1',
      arenaId: 'carnival',
      lastTagAtMs: 0,
      processedCommandIds: new Set(),
      bots: [{ ...armored, id: 'mascot', type: 'range_mascot', hp: 1, maxHp: 1, x: 0.5, y: 0.5 }],
    });
    expect(mascotRes.result).toBe('hit');
    expect(mascotRes.pointsDelta).toBe(-2);

    const bombRes = evaluateTagCommand({
      seatId: 's1',
      matchId: 'm1',
      commandId: 'bomb_1',
      x: 0.5,
      y: 0.5,
      nowMs: 7600,
      phase: 'playing',
      activeMatchId: 'm1',
      arenaId: 'pirate',
      lastTagAtMs: 0,
      processedCommandIds: new Set(),
      bots: [{ ...armored, id: 'bomb', type: 'range_bomb', hp: 1, maxHp: 1, x: 0.5, y: 0.5 }],
    });
    expect(bombRes.result).toBe('hit');
    expect(bombRes.pointsDelta).toBe(0);
    expect(bombRes.jamDurationMs).toBe(EMP_JAM_DURATION_MS);

    // Subsequent shot within EMP_JAM_DURATION_MS is jammed
    const jammedRes = evaluateTagCommand({
      seatId: 's1',
      matchId: 'm1',
      commandId: 'after_bomb',
      x: 0.5,
      y: 0.5,
      nowMs: 7600 + EMP_JAM_DURATION_MS - 100,
      phase: 'playing',
      activeMatchId: 'm1',
      arenaId: 'pirate',
      lastTagAtMs: 0,
      jammedUntilMs: 7600 + EMP_JAM_DURATION_MS,
      processedCommandIds: new Set(),
      bots: [{ ...armored, id: 'valid', type: 'range_bullseye', hp: 1, maxHp: 1, x: 0.5, y: 0.5 }],
    });
    expect(jammedRes.result).toBe('jammed');
  });

  it('runs Range pop-up lifecycle, time_freeze dwell pause, high_noon 2x, and parabolic clay arcs', () => {
    // 1) Simulation pop-up lifecycle (rising -> exposed -> ducking) & time_freeze dwell pause
    let t = 50_000;
    const sim = new MatchSimulation(t, 42);
    sim.setArena('saloon');
    sim.startCountdown(t, true, 42);
    t += COUNTDOWN_MS + 10;
    sim.step(t);
    expect(sim.getPhase()).toBe('playing');

    let exposedBot: BotEntity | undefined;
    for (let stepIdx = 0; stepIdx < 35; stepIdx++) {
      t += 80;
      sim.step(t);
      exposedBot = sim.getBots().find((b) => b.popPhase === 'exposed');
      if (exposedBot) break;
    }
    expect(exposedBot).toBeDefined();
    const targetId = exposedBot!.id;

    // Trigger time_freeze while exposed and step for 1.2s — target remains exposed instead of ducking early
    sim.activateTimeFreeze(t);
    for (let k = 0; k < 12; k++) {
      t += 100;
      sim.step(t);
    }
    const stillThere = sim.getBots().find((b) => b.id === targetId);
    expect(stillThere).toBeDefined();

    // Advance without time_freeze until a target transitions through ducking or a clay arc spawns
    let sawDucking = false;
    let sawClay = false;
    t += 5500;
    for (let stepIdx = 0; stepIdx < 160; stepIdx++) {
      t += 120;
      sim.step(t);
      for (const b of sim.getBots()) {
        if (b.popPhase === 'ducking') sawDucking = true;
        if (b.type === 'range_clay' && b.arcVy !== undefined) {
          sawClay = true;
          expect(b.y).toBeGreaterThanOrEqual(0.01);
          expect(b.y).toBeLessThanOrEqual(0.98);
        }
      }
      if (sawDucking && sawClay) break;
    }
    expect(sawDucking).toBe(true);
    expect(sawClay).toBe(true);

    // 2) Verify High Noon (2x points) stage event on Saloon in RoomManager.processTag
    const rm = new RoomManager();
    const room = rm.createRoom(100_000);
    rm.setRoomOptions(room.roomCode, { themeId: 'range', arenaId: 'saloon', tournamentMode: false });
    const p1 = rm.joinOrResumeSeat(room.roomCode, 'Cowboy', 'mouse', undefined, 100_050);
    const p2 = rm.joinOrResumeSeat(room.roomCode, 'Deputy', 'trackpad', undefined, 100_050);
    if ('errorCode' in p1 || 'errorCode' in p2) throw new Error('Join failed');
    rm.setSeatReady(room.roomCode, p1.seat.seatId, true);
    rm.setSeatReady(room.roomCode, p2.seat.seatId, true);
    rm.startMatch(room.roomCode, false, 100_100);

    let simT = 100_100 + COUNTDOWN_MS + 10;
    room.simulation.step(simT);
    room.simulation.triggerStageEvent(simT);
    expect(room.simulation.getActiveEvent(simT)?.kind).toBe('high_noon');
    expect(room.simulation.isOverclockFever(simT)).toBe(true);

    // Step until any 1-HP positive-point range target is exposed enough (>= 0.65) during High Noon
    let hitTarget: BotEntity | undefined;
    for (let k = 0; k < 40; k++) {
      simT += 80;
      room.simulation.step(simT);
      hitTarget = room.simulation.getBots().find((b) => {
        const cfg = BOT_CONFIGS[b.type];
        return (
          b.popProgress !== undefined &&
          b.popProgress >= 0.65 &&
          (cfg.maxHp ?? 1) === 1 &&
          !cfg.isBooster &&
          cfg.points > 0
        );
      });
      if (hitTarget) break;
    }
    expect(hitTarget).toBeDefined();
    const expectedDoublePts = BOT_CONFIGS[hitTarget!.type].points * 2;
    const highNoonShot = rm.processTag(
      room.roomCode,
      p1.seat.seatId,
      room.matchId,
      'hn_shot_1',
      hitTarget!.x,
      hitTarget!.y,
      simT
    );
    expect(highNoonShot?.result).toBe('hit');
    expect(highNoonShot?.pointsDelta).toBe(expectedDoublePts);
  });
});
