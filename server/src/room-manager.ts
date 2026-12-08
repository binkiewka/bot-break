import crypto from 'node:crypto';
import {
  ARENA_CONFIGS,
  BOT_CONFIGS,
  DISCONNECT_GRACE_MS,
  DOUBLE_POINTS_DURATION_MS,
  MAX_PLAYERS,
  PAIR_TICKET_TTL_MS,
  PLAYER_IDENTITIES,
  RAPID_FIRE_COOLDOWN_MS,
  RAPID_FIRE_DURATION_MS,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  SHIFT_NICKNAMES,
  TAG_COOLDOWN_MS,
  THEME_ARENA_ORDER,
  type ArenaId,
  type BotEntity,
  type BotType,
  type CursorPosition,
  type InputMode,
  type PlayerIdentity,
  type PlayerResult,
  type PublicSeat,
  type RoomOptions,
  type SeatStats,
  type TagResult,
  type ThemeId,
} from '@bot-break/shared';
import { evaluateTagCommand } from './hit-resolver.js';
import { MatchSimulation } from './simulation.js';

export interface SeatRecord {
  readonly seatId: string;
  readonly seatToken: string;
  nickname: string;
  readonly identity: PlayerIdentity;
  inputMode: InputMode;
  pairedDisplayId?: string;
  connected: boolean;
  ready: boolean;
  score: number;
  tournamentScore: number;
  jammedUntilMs?: number;
  doublePointsUntilMs?: number;
  rapidFireUntilMs?: number;
  graceExpiresAtMs?: number;
  lastTagAtMs: number;
  lastSeenAtMs: number;
  cursor: CursorPosition;
  stats: SeatStats;
  readonly processedCommandIds: Set<string>;
}

export interface PairTicketRecord {
  readonly ticketId: string;
  readonly roomCode: string;
  readonly displayId: string;
  readonly expiresAtMs: number;
  status: 'open' | 'pending_confirm' | 'consumed';
  claimedNickname?: string;
  claimedInputMode?: 'motion' | 'trackpad';
  claimantSeatToken?: string;
}

export interface RoomRecord {
  readonly roomCode: string;
  readonly hostToken: string;
  matchId: string;
  readonly createdAtMs: number;
  lastActivityAtMs: number;
  options: RoomOptions;
  tournamentStage: number;
  readonly seats: SeatRecord[];
  readonly pairTickets: Map<string, PairTicketRecord>;
  readonly simulation: MatchSimulation;
  resultsFrozen?: PlayerResult[];
}

export interface JoinSeatResult {
  readonly seat: SeatRecord;
  readonly resumed: boolean;
}

export interface TagDispatchResult {
  readonly commandId: string;
  readonly seatId: string;
  readonly x: number;
  readonly y: number;
  readonly result: TagResult;
  readonly targetId?: string;
  readonly targetType?: BotType;
  readonly pointsDelta: number;
  readonly newScore: number;
  readonly cracked?: boolean;
  readonly jammedUntilMs?: number;
  readonly boosterLabel?: string;
  readonly practice: boolean;
  readonly serverTs: number;
  readonly hitBot?: BotEntity;
  readonly hitCalibrationTarget?: boolean;
}

export interface RoomManagerOptions {
  readonly idleRoomTtlMs?: number;
  readonly emptyRoomTtlMs?: number;
}

const DEFAULT_IDLE_ROOM_TTL_MS = 15 * 60 * 1000;
const DEFAULT_EMPTY_ROOM_TTL_MS = 5 * 60 * 1000;
const RATE_WINDOW_MS = 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 60;

export class RoomManager {
  private readonly rooms = new Map<string, RoomRecord>();
  private readonly ipHits = new Map<string, number[]>();
  private readonly idleRoomTtlMs: number;
  private readonly emptyRoomTtlMs: number;

  constructor(options: RoomManagerOptions = {}) {
    this.idleRoomTtlMs = options.idleRoomTtlMs ?? DEFAULT_IDLE_ROOM_TTL_MS;
    this.emptyRoomTtlMs = options.emptyRoomTtlMs ?? DEFAULT_EMPTY_ROOM_TTL_MS;
  }

  checkRateLimit(ipKey: string, nowMs: number = Date.now()): boolean {
    if (!this.ipHits.has(ipKey) && this.ipHits.size >= 10000) {
      this.pruneRateLimits(nowMs);
      if (this.ipHits.size >= 10000) return false;
    }
    const prev = this.ipHits.get(ipKey) ?? [];
    const recent = prev.filter((ts) => nowMs - ts < RATE_WINDOW_MS);
    if (recent.length >= MAX_REQUESTS_PER_WINDOW) {
      this.ipHits.set(ipKey, recent);
      return false;
    }
    recent.push(nowMs);
    this.ipHits.set(ipKey, recent);
    return true;
  }

  pruneRateLimits(nowMs: number = Date.now()): void {
    for (const [ip, hits] of this.ipHits) {
      if (hits.every(ts => nowMs - ts >= RATE_WINDOW_MS)) this.ipHits.delete(ip);
    }
  }

  private generateRoomCode(): string {
    for (let attempt = 0; attempt < 32; attempt++) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
        code += ROOM_CODE_ALPHABET[crypto.randomInt(0, ROOM_CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    throw new Error('Unable to allocate unique room code');
  }

  createRoom(nowMs: number = Date.now()): RoomRecord {
    const roomCode = this.generateRoomCode();
    const room: RoomRecord = {
      roomCode,
      hostToken: crypto.randomBytes(24).toString('base64url'),
      matchId: `m_${crypto.randomUUID().slice(0, 8)}`,
      createdAtMs: nowMs,
      lastActivityAtMs: nowMs,
      options: { themeId: 'depot', phonesOnly: false, arenaId: 'depot', tournamentMode: false },
      tournamentStage: 0,
      seats: [],
      pairTickets: new Map(),
      simulation: new MatchSimulation(nowMs),
    };
    this.rooms.set(roomCode, room);
    return room;
  }

  getRoom(roomCode: string): RoomRecord | undefined {
    return this.rooms.get(roomCode.trim().toUpperCase());
  }

  getRoomCount(): number {
    return this.rooms.size;
  }

  touchRoom(roomCode: string, nowMs: number = Date.now()): void {
    const room = this.getRoom(roomCode);
    if (room) room.lastActivityAtMs = Math.max(room.lastActivityAtMs, nowMs);
  }

  pruneExpiredRooms(
    nowMs: number = Date.now(),
    hasOpenSockets?: (roomCode: string) => boolean
  ): string[] {
    const expired: string[] = [];
    for (const [code, room] of this.rooms.entries()) {
      const occupied = hasOpenSockets
        ? hasOpenSockets(code)
        : room.seats.some((s) => s.connected);
      const phase = room.simulation.getPhase();
      // Keep active rounds alive while at least one client is connected,
      // but expire abandoned empty rooms after emptyRoomTtlMs regardless of phase.
      if (occupied && (phase === 'countdown' || phase === 'playing')) continue;
      const ttl = occupied ? this.idleRoomTtlMs : this.emptyRoomTtlMs;
      if (nowMs - room.lastActivityAtMs > ttl) {
        this.rooms.delete(code);
        expired.push(code);
      }
    }
    return expired;
  }

  joinOrResumeSeat(
    roomCode: string,
    nickname: string,
    inputMode: InputMode,
    seatToken?: string,
    nowMs: number = Date.now()
  ): JoinSeatResult | { errorCode: string; message: string } {
    const room = this.getRoom(roomCode);
    if (!room) {
      return { errorCode: 'ROOM_NOT_FOUND', message: 'Room not found or expired.' };
    }

    room.lastActivityAtMs = nowMs;

    if (room.options.phonesOnly && inputMode === 'mouse') {
      return {
        errorCode: 'PHONES_ONLY',
        message: 'Host enabled Phones Only for this room.',
      };
    }

    if (seatToken) {
      const existing = room.seats.find((s) => s.seatToken === seatToken);
      if (existing) {
        existing.cursor = { ...existing.cursor, seq: 0 };
        existing.connected = true;
        existing.graceExpiresAtMs = undefined;
        existing.inputMode = inputMode;
        const clean = sanitizeNickname(nickname);
        if (clean) existing.nickname = clean;
        existing.lastSeenAtMs = nowMs;
        return { seat: existing, resumed: true };
      }
    }

    if (room.seats.length >= MAX_PLAYERS) {
      return { errorCode: 'ROOM_FULL', message: 'Room is full (max 6 players).' };
    }

    const usedIds = new Set(room.seats.map((s) => s.identity.id));
    const identity =
      PLAYER_IDENTITIES.find((ident) => !usedIds.has(ident.id)) ??
      PLAYER_IDENTITIES[room.seats.length % PLAYER_IDENTITIES.length];

    const seatId = `seat_${crypto.randomUUID().slice(0, 8)}`;
    const cleanNick =
      sanitizeNickname(nickname) ||
      SHIFT_NICKNAMES[room.seats.length % SHIFT_NICKNAMES.length];

    const seat: SeatRecord = {
      seatId,
      seatToken: crypto.randomBytes(24).toString('base64url'),
      nickname: cleanNick,
      identity,
      inputMode,
      connected: true,
      ready: inputMode === 'mouse',
      score: 0,
      tournamentScore: 0,
      lastTagAtMs: 0,
      lastSeenAtMs: nowMs,
      cursor: { seatId, x: 0.5, y: 0.5, seq: 0 },
      stats: {
        shots: 0,
        successfulShots: 0,
        hits: 0,
        misses: 0,
        cleanerHits: 0,
        goldHits: 0,
        catHits: 0,
        empHits: 0,
        armoredHits: 0,
      },
      processedCommandIds: new Set<string>(),
    };

    room.seats.push(seat);
    return { seat, resumed: false };
  }

  markSeatDisconnected(
    roomCode: string,
    seatId: string,
    nowMs: number = Date.now()
  ): void {
    const room = this.getRoom(roomCode);
    if (!room) return;
    const seat = room.seats.find((s) => s.seatId === seatId);
    if (seat) {
      seat.connected = false;
      seat.graceExpiresAtMs = nowMs + DISCONNECT_GRACE_MS;
      seat.lastSeenAtMs = nowMs;
    }
  }

  /**
   * During warmup only, drop seats whose 30s disconnect grace window expired.
   * During playing/countdown/results, seats remain on the scoreboard per PRD.
   */
  pruneExpiredGraceSeats(room: RoomRecord, nowMs: number = Date.now()): boolean {
    if (room.simulation.getPhase() !== 'warmup') return false;
    let removed = false;
    for (let i = room.seats.length - 1; i >= 0; i--) {
      const s = room.seats[i];
      if (!s.connected && s.graceExpiresAtMs !== undefined && nowMs > s.graceExpiresAtMs) {
        room.seats.splice(i, 1);
        removed = true;
      }
    }
    return removed;
  }

  setSeatReady(
    roomCode: string,
    seatId: string,
    ready: boolean,
    nowMs: number = Date.now()
  ): SeatRecord | undefined {
    const room = this.getRoom(roomCode);
    if (!room) return undefined;
    const seat = room.seats.find((s) => s.seatId === seatId);
    if (!seat) return undefined;
    seat.ready = ready;
    seat.lastSeenAtMs = nowMs;
    room.lastActivityAtMs = Math.max(room.lastActivityAtMs, nowMs);
    return seat;
  }

  updateSeatInput(
    roomCode: string,
    seatId: string,
    inputMode: InputMode,
    nickname?: string,
    nowMs: number = Date.now()
  ): SeatRecord | { errorCode: string; message: string } | undefined {
    const room = this.getRoom(roomCode);
    if (!room) return undefined;
    if (room.options.phonesOnly && inputMode === 'mouse') {
      return {
        errorCode: 'PHONES_ONLY',
        message: 'Host enabled Phones Only for this room.',
      };
    }
    const seat = room.seats.find((s) => s.seatId === seatId);
    if (!seat) return undefined;
    seat.inputMode = inputMode;
    if (nickname) {
      const clean = sanitizeNickname(nickname);
      if (clean) seat.nickname = clean;
    }
    seat.lastSeenAtMs = nowMs;
    room.lastActivityAtMs = Math.max(room.lastActivityAtMs, nowMs);
    return seat;
  }

  setRoomOptions(
    roomCode: string,
    patch: Partial<{ themeId: ThemeId; phonesOnly: boolean; arenaId: ArenaId; tournamentMode: boolean }>,
    nowMs: number = Date.now()
  ): RoomRecord | undefined {
    const room = this.getRoom(roomCode);
    if (!room) return undefined;
    if (room.simulation.getPhase() !== 'warmup') return undefined;
    let nextThemeId = room.options.themeId;
    let nextArenaId = room.options.arenaId;
    if (patch.arenaId) {
      nextArenaId = patch.arenaId;
      nextThemeId = ARENA_CONFIGS[patch.arenaId].theme;
    } else if (patch.themeId && patch.themeId !== room.options.themeId) {
      nextThemeId = patch.themeId;
      nextArenaId = THEME_ARENA_ORDER[nextThemeId][0];
    }
    room.options = {
      themeId: nextThemeId,
      phonesOnly: patch.phonesOnly ?? room.options.phonesOnly,
      arenaId: nextArenaId,
      tournamentMode: patch.tournamentMode ?? room.options.tournamentMode,
    };
    if ((patch.arenaId || patch.themeId) && room.simulation.getPhase() === 'warmup') {
      room.simulation.setArena(nextArenaId);
    }
    room.lastActivityAtMs = Math.max(room.lastActivityAtMs, nowMs);
    return room;
  }

  createPairTicket(
    roomCode: string,
    displayId: string,
    nowMs: number = Date.now()
  ): PairTicketRecord | undefined {
    const room = this.getRoom(roomCode);
    if (!room) return undefined;
    room.lastActivityAtMs = Math.max(room.lastActivityAtMs, nowMs);
    // Prune stale tickets
    for (const [tid, t] of room.pairTickets.entries()) {
      if (nowMs > t.expiresAtMs || t.status === 'consumed' || t.displayId === displayId) {
        room.pairTickets.delete(tid);
      }
    }
    const ticket: PairTicketRecord = {
      ticketId: crypto.randomBytes(16).toString('base64url'),
      roomCode: room.roomCode,
      displayId,
      expiresAtMs: nowMs + PAIR_TICKET_TTL_MS,
      status: 'open',
    };
    room.pairTickets.set(ticket.ticketId, ticket);
    return ticket;
  }

  claimPairTicket(
    roomCode: string,
    ticketId: string,
    nickname: string,
    inputMode: 'motion' | 'trackpad',
    nowMs: number = Date.now()
  ): PairTicketRecord | { errorCode: string; message: string } {
    const room = this.getRoom(roomCode);
    if (!room) {
      return { errorCode: 'ROOM_NOT_FOUND', message: 'Room not found or expired.' };
    }
    const ticket = room.pairTickets.get(ticketId);
    if (!ticket) {
      return { errorCode: 'PAIR_INVALID', message: 'Pairing ticket is invalid or expired.' };
    }
    if (nowMs > ticket.expiresAtMs) {
      room.pairTickets.delete(ticketId);
      return { errorCode: 'PAIR_EXPIRED', message: 'Pairing QR expired. Generate a new one on that display.' };
    }
    if (ticket.status !== 'open') {
      return {
        errorCode: 'PAIR_USED',
        message: 'Pairing ticket was already used. Ask the display for a new pair QR.',
      };
    }
    ticket.status = 'pending_confirm';
    ticket.claimedNickname = sanitizeNickname(nickname) || 'Remote Phone';
    ticket.claimedInputMode = inputMode;
    room.lastActivityAtMs = Math.max(room.lastActivityAtMs, nowMs);
    return ticket;
  }

  confirmPairTicket(
    roomCode: string,
    displayId: string,
    ticketId: string,
    approve: boolean,
    nowMs: number = Date.now()
  ):
    | { approved: false; ticket: PairTicketRecord }
    | { approved: true; ticket: PairTicketRecord; seat: SeatRecord }
    | { errorCode: string; message: string } {
    const room = this.getRoom(roomCode);
    if (!room) {
      return { errorCode: 'ROOM_NOT_FOUND', message: 'Room not found.' };
    }
    const ticket = room.pairTickets.get(ticketId);
    if (!ticket || ticket.displayId !== displayId) {
      return { errorCode: 'PAIR_FORBIDDEN', message: 'Only the originating display can confirm pairing.' };
    }
    if (ticket.status !== 'pending_confirm' || nowMs > ticket.expiresAtMs) {
      ticket.status = 'consumed';
      return { errorCode: 'PAIR_EXPIRED', message: 'Pairing ticket expired.' };
    }

    ticket.status = 'consumed';
    if (!approve) {
      return { approved: false, ticket };
    }

    const joined = this.joinOrResumeSeat(
      roomCode,
      ticket.claimedNickname ?? 'Remote Phone',
      ticket.claimedInputMode ?? 'motion',
      undefined,
      nowMs
    );
    if ('errorCode' in joined) {
      return joined;
    }
    joined.seat.pairedDisplayId = ticket.displayId;
    return { approved: true, ticket, seat: joined.seat };
  }

  updateAim(
    roomCode: string,
    seatId: string,
    x: number,
    y: number,
    seq: number,
    nowMs: number = Date.now()
  ): void {
    const room = this.getRoom(roomCode);
    if (!room) return;
    const seat = room.seats.find((s) => s.seatId === seatId);
    if (!seat) return;
    if (seq < seat.cursor.seq) return;
    seat.cursor = { seatId, x, y, seq };
    seat.lastSeenAtMs = nowMs;
    room.lastActivityAtMs = nowMs;
  }

  startMatch(
    roomCode: string,
    solo: boolean,
    nowMs: number = Date.now()
  ): { ok: true } | { errorCode: string; message: string } {
    const room = this.getRoom(roomCode);
    if (!room) {
      return { errorCode: 'ROOM_NOT_FOUND', message: 'Room not found.' };
    }
    if (room.simulation.getPhase() !== 'warmup') {
      return { errorCode: 'INVALID_PHASE', message: 'Return to warmup before starting a new match.' };
    }
    const readyCount = room.seats.filter((s) => s.connected && s.ready).length;
    if (!solo && readyCount < 2) {
      return {
        errorCode: 'NEED_PLAYERS',
        message: 'At least 2 ready players are required to start a party match (or use Solo Practice).',
      };
    }
    if (solo && room.seats.filter((s) => s.connected).length < 1) {
      return {
        errorCode: 'NEED_PLAYERS',
        message: 'Join with mouse or phone first to start Solo Practice.',
      };
    }

    this.resetRoundCounters(room, true);
    room.tournamentStage = room.options.tournamentMode ? 1 : 0;
    const themeOrder = THEME_ARENA_ORDER[room.options.themeId];
    const arenaId = room.options.tournamentMode
      ? themeOrder[0]
      : room.options.arenaId;
    room.options = { ...room.options, arenaId };
    room.simulation.setArena(arenaId);
    room.matchId = `m_${crypto.randomUUID().slice(0, 8)}`;
    room.resultsFrozen = undefined;
    room.simulation.startCountdown(nowMs, solo, crypto.randomInt(1, 2_000_000_000));
    room.lastActivityAtMs = nowMs;
    return { ok: true };
  }

  advanceTournamentShift(
    roomCode: string,
    nowMs: number = Date.now()
  ): { ok: true; arenaId: ArenaId; stage: number } | { errorCode: string; message: string } {
    const room = this.getRoom(roomCode);
    if (!room) {
      return { errorCode: 'ROOM_NOT_FOUND', message: 'Room not found.' };
    }
    if (room.simulation.getPhase() !== 'results') {
      return { errorCode: 'INVALID_PHASE', message: 'Finish the current shift before advancing.' };
    }
    const themeOrder = THEME_ARENA_ORDER[room.options.themeId];
    if (!room.options.tournamentMode || room.tournamentStage <= 0 || room.tournamentStage >= themeOrder.length) {
      return { errorCode: 'NO_NEXT_SHIFT', message: 'Tournament has already completed.' };
    }
    this.freezeMatchResults(room);
    const nextStage = room.tournamentStage + 1;
    const nextArenaId = themeOrder[nextStage - 1];
    room.tournamentStage = nextStage;
    room.options = { ...room.options, arenaId: nextArenaId };
    this.resetRoundCounters(room, false);
    room.matchId = `m_${crypto.randomUUID().slice(0, 8)}`;
    room.resultsFrozen = undefined;
    room.simulation.setArena(nextArenaId);
    room.simulation.startCountdown(
      nowMs,
      room.simulation.isSoloPractice(),
      crypto.randomInt(1, 2_000_000_000)
    );
    room.lastActivityAtMs = nowMs;
    return { ok: true, arenaId: nextArenaId, stage: nextStage };
  }

  rematch(roomCode: string, nowMs: number = Date.now()): boolean {
    const room = this.getRoom(roomCode);
    if (!room || room.simulation.getPhase() !== 'results') return false;
    const solo = room.simulation.isSoloPractice();
    this.resetRoundCounters(room, true);
    room.tournamentStage = room.options.tournamentMode ? 1 : 0;
    const themeOrder = THEME_ARENA_ORDER[room.options.themeId];
    const arenaId = room.options.tournamentMode
      ? themeOrder[0]
      : room.options.arenaId;
    room.options = { ...room.options, arenaId };
    room.simulation.setArena(arenaId);
    room.matchId = `m_${crypto.randomUUID().slice(0, 8)}`;
    room.resultsFrozen = undefined;
    room.simulation.startCountdown(nowMs, solo, crypto.randomInt(1, 2_000_000_000));
    room.lastActivityAtMs = nowMs;
    return true;
  }

  returnToWarmup(roomCode: string, nowMs: number = Date.now()): boolean {
    const room = this.getRoom(roomCode);
    if (!room) return false;
    this.resetRoundCounters(room, true);
    room.tournamentStage = 0;
    for (const s of room.seats) {
      if (s.inputMode !== 'mouse') s.ready = false;
    }
    room.matchId = `m_${crypto.randomUUID().slice(0, 8)}`;
    room.resultsFrozen = undefined;
    room.simulation.setArena(room.options.arenaId);
    room.simulation.resetToWarmup(nowMs, crypto.randomInt(1, 2_000_000_000));
    room.lastActivityAtMs = nowMs;
    return true;
  }

  private resetRoundCounters(room: RoomRecord, resetTournament: boolean): void {
    for (const seat of room.seats) {
      seat.score = 0;
      if (resetTournament) {
        seat.tournamentScore = 0;
      }
      seat.jammedUntilMs = undefined;
      seat.doublePointsUntilMs = undefined;
      seat.rapidFireUntilMs = undefined;
      seat.lastTagAtMs = 0;
      seat.processedCommandIds.clear();
      seat.stats = {
        shots: 0,
        successfulShots: 0,
        hits: 0,
        misses: 0,
        cleanerHits: 0,
        goldHits: 0,
        catHits: 0,
        empHits: 0,
        armoredHits: 0,
      };
    }
  }

  processTag(
    roomCode: string,
    seatId: string,
    matchId: string,
    commandId: string,
    x: number,
    y: number,
    nowMs: number = Date.now()
  ): TagDispatchResult | undefined {
    const room = this.getRoom(roomCode);
    if (!room) return undefined;
    const seat = room.seats.find((s) => s.seatId === seatId);
    if (!seat) return undefined;

    room.lastActivityAtMs = nowMs;
    seat.lastSeenAtMs = nowMs;

    const scoreMultiplier =
      (seat.doublePointsUntilMs && seat.doublePointsUntilMs > nowMs ? 2 : 1) *
      (room.simulation.isOverclockFever(nowMs) ? 2 : 1);
    const cooldownMs =
      seat.rapidFireUntilMs && seat.rapidFireUntilMs > nowMs
        ? RAPID_FIRE_COOLDOWN_MS
        : TAG_COOLDOWN_MS;

    const evalRes = evaluateTagCommand({
      seatId,
      matchId,
      commandId,
      x,
      y,
      nowMs,
      phase: room.simulation.getPhase(),
      activeMatchId: room.matchId,
      arenaId: room.simulation.getArenaId(),
      lastTagAtMs: seat.lastTagAtMs,
      jammedUntilMs: seat.jammedUntilMs,
      cooldownMs,
      scoreMultiplier,
      processedCommandIds: seat.processedCommandIds,
      bots: room.simulation.getBots(),
      calibrationTarget: room.simulation.getCalibrationTarget(),
    });

    if (evalRes.result !== 'rejected' && evalRes.result !== 'cooldown' && evalRes.result !== 'jammed') {
      seat.processedCommandIds.add(commandId);
      if (seat.processedCommandIds.size > 500) {
        const first = seat.processedCommandIds.values().next().value;
        if (first !== undefined) seat.processedCommandIds.delete(first);
      }
    }

    if (evalRes.countCooldown && !evalRes.practice) {
      seat.stats.shots = (seat.stats.shots ?? 0) + 1;
      if (evalRes.result === 'hit' && evalRes.targetBot && !BOT_CONFIGS[evalRes.targetBot.type].isDistractor) {
        seat.stats.successfulShots = (seat.stats.successfulShots ?? 0) + 1;
      }
    }

    if (evalRes.countCooldown) {
      seat.lastTagAtMs = nowMs;
    }

    let hitBot: BotEntity | undefined;
    let jammedUntilMs = seat.jammedUntilMs && seat.jammedUntilMs > nowMs ? seat.jammedUntilMs : undefined;
    let pointsDelta = 0;
    let boosterLabel: string | undefined;

    if (evalRes.result === 'hit') {
      if (evalRes.hitCalibrationTarget) {
        room.simulation.touchCalibrationTarget(nowMs);
      } else if (evalRes.targetBot) {
        hitBot = room.simulation.markBotTagged(evalRes.targetBot.id, seatId, nowMs);
        if (hitBot && !evalRes.practice) {
          pointsDelta = evalRes.pointsDelta;
          if (hitBot.type === 'boost_double') {
            seat.doublePointsUntilMs = nowMs + DOUBLE_POINTS_DURATION_MS;
            boosterLabel = '★ 2× POINTS (8s)!';
          } else if (hitBot.type === 'boost_magnet') {
            const swept = room.simulation.sweepAllRogueTargets(seatId, nowMs);
            pointsDelta = Math.max(2, swept) * scoreMultiplier;
            seat.stats.hits += swept;
            boosterLabel = `🧲 MAGNET SWEEP +${pointsDelta}!`;
          } else if (hitBot.type === 'boost_freeze') {
            room.simulation.activateTimeFreeze(nowMs);
            boosterLabel = '❄ TIME FREEZE (5s)!';
          } else if (hitBot.type === 'mystery_box') {
            const outcome = room.simulation.triggerMysterySurprise(nowMs);
            if (outcome === 'jackpot') {
              pointsDelta = 4 * scoreMultiplier;
              boosterLabel = `🎁 JACKPOT +${pointsDelta}!`;
            } else if (outcome === 'rapid_fire') {
              seat.rapidFireUntilMs = nowMs + RAPID_FIRE_DURATION_MS;
              boosterLabel = '⚡ RAPID FIRE (7s)!';
            } else if (outcome === 'stampede') {
              boosterLabel = '📦 PARCEL STAMPEDE!';
            } else {
              boosterLabel = '🐱 CAT PARADE!';
            }
          }

          seat.score = Math.max(0, seat.score + pointsDelta);
          if (evalRes.jamDurationMs && evalRes.jamDurationMs > 0) {
            jammedUntilMs = nowMs + evalRes.jamDurationMs;
            seat.jammedUntilMs = jammedUntilMs;
            seat.stats.empHits++;
          } else if (hitBot.type === 'cleaner' || hitBot.type === 'range_civilian') {
            seat.stats.cleanerHits++;
          } else if (hitBot.type === 'depot_cat' || hitBot.type === 'range_mascot') {
            seat.stats.catHits++;
          } else if (
            !evalRes.cracked &&
            hitBot.type !== 'boost_double' &&
            hitBot.type !== 'boost_magnet' &&
            hitBot.type !== 'boost_freeze' &&
            hitBot.type !== 'mystery_box'
          ) {
            seat.stats.hits++;
            if (hitBot.type === 'gold_return' || hitBot.type === 'range_gold') {
              seat.stats.goldHits++;
            } else if (hitBot.type === 'armored_crate' || hitBot.type === 'range_armored') {
              seat.stats.armoredHits++;
            }
          }
        }
      }
    } else if (evalRes.result === 'miss' && !evalRes.practice) {
      seat.stats.misses++;
    }

    return {
      commandId,
      seatId,
      x,
      y,
      result: evalRes.result,
      targetId: evalRes.targetBot?.id,
      targetType: evalRes.targetBot?.type,
      pointsDelta: hitBot && !evalRes.practice ? pointsDelta : 0,
      newScore: seat.score,
      cracked: evalRes.cracked || undefined,
      jammedUntilMs,
      boosterLabel,
      practice: evalRes.practice,
      serverTs: nowMs,
      hitBot,
      hitCalibrationTarget: evalRes.hitCalibrationTarget,
    };
  }

  freezeMatchResults(room: RoomRecord): PlayerResult[] {
    if (room.resultsFrozen) return room.resultsFrozen;

    if (room.tournamentStage > 0) {
      for (const s of room.seats) {
        s.tournamentScore += s.score;
      }
    }

    const sorted = [...room.seats].sort((a, b) =>
      room.tournamentStage === THEME_ARENA_ORDER[room.options.themeId].length
        ? b.tournamentScore - a.tournamentScore || b.score - a.score
        : b.score - a.score
    );
    const maxGold = Math.max(0, ...sorted.map((s) => s.stats.goldHits));
    const maxArmored = Math.max(0, ...sorted.map((s) => s.stats.armoredHits));
    const maxCleanerOrCat = Math.max(0, ...sorted.map((s) => s.stats.cleanerHits + s.stats.catHits));
    const maxEmp = Math.max(0, ...sorted.map((s) => s.stats.empHits));

    const results: PlayerResult[] = sorted.map((s) => {
      const higherCount = sorted.filter((o) => o.score > s.score).length;
      const sameCount = sorted.filter((o) => o.score === s.score).length;
      const tHigherCount =
        room.tournamentStage > 0
          ? sorted.filter((o) => o.tournamentScore > s.tournamentScore).length
          : 0;
      const tSameCount =
        room.tournamentStage > 0
          ? sorted.filter((o) => o.tournamentScore === s.tournamentScore).length
          : 0;

      const totalShots = s.stats.shots ?? 0;
      const acc = totalShots > 0 ? (s.stats.successfulShots ?? 0) / totalShots : 0;

      let awardTitle: string | undefined;
      if (maxGold > 0 && s.stats.goldHits === maxGold) {
        awardTitle = 'Priority Express';
      } else if (maxArmored > 0 && s.stats.armoredHits === maxArmored) {
        awardTitle = 'Armor Breaker';
      } else if (s.stats.catHits === 0 && s.stats.cleanerHits === 0 && s.stats.hits >= 3) {
        awardTitle = 'Cat & Cleaner Pal';
      } else if (maxEmp > 0 && s.stats.empHits === maxEmp) {
        awardTitle = 'Short-Circuited!';
      } else if (maxCleanerOrCat > 0 && s.stats.cleanerHits + s.stats.catHits === maxCleanerOrCat) {
        awardTitle = 'Oops, Sorry Team!';
      } else if (totalShots >= 5 && acc >= 0.65) {
        awardTitle = 'Sharpest Scanner';
      } else if (totalShots >= 10) {
        awardTitle = 'Trigger Happy';
      }

      return {
        seatId: s.seatId,
        nickname: s.nickname,
        identity: s.identity,
        inputMode: s.inputMode,
        score: s.score,
        rank: 1 + higherCount,
        tied: sameCount > 1,
        awardTitle,
        tournamentScore: room.tournamentStage > 0 ? s.tournamentScore : undefined,
        tournamentRank: room.tournamentStage > 0 ? 1 + tHigherCount : undefined,
        tournamentTied: room.tournamentStage > 0 ? tSameCount > 1 : undefined,
        stats: { ...s.stats },
      };
    });

    room.resultsFrozen = results;
    return results;
  }

  getPublicSeats(room: RoomRecord, nowMs: number = Date.now()): PublicSeat[] {
    return room.seats.map((s) => ({
      seatId: s.seatId,
      nickname: s.nickname,
      identity: s.identity,
      inputMode: s.inputMode,
      connected: s.connected,
      ready: s.ready,
      score: s.score,
      tournamentScore: room.tournamentStage > 0 ? s.tournamentScore : undefined,
      jammedUntilMs:
        s.jammedUntilMs && s.jammedUntilMs > nowMs ? s.jammedUntilMs : undefined,
      doublePointsUntilMs:
        s.doublePointsUntilMs && s.doublePointsUntilMs > nowMs ? s.doublePointsUntilMs : undefined,
      rapidFireUntilMs:
        s.rapidFireUntilMs && s.rapidFireUntilMs > nowMs ? s.rapidFireUntilMs : undefined,
      graceExpiresAtMs:
        !s.connected && s.graceExpiresAtMs && s.graceExpiresAtMs > nowMs
          ? s.graceExpiresAtMs
          : undefined,
      stats: { ...s.stats },
    }));
  }

  getScoreMap(room: RoomRecord): Record<string, number> {
    const out: Record<string, number> = {};
    for (const s of room.seats) {
      out[s.seatId] = s.score;
    }
    return out;
  }

  getAllRooms(): IterableIterator<RoomRecord> {
    return this.rooms.values();
  }
}

function sanitizeNickname(raw: string): string {
  return raw.replace(/[\r\n\t<>]/g, '').trim().slice(0, 18);
}
