import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import {
  ARENA_CONFIGS,
  APP_VERSION,
  ASSET_CACHE_VERSION,
  ClientMessageSchema,
  MAX_PLAYERS,
  MAX_VOICE_PEERS,
  RoomCodeSchema,
  SNAPSHOT_HZ,
  THEME_ARENA_ORDER,
  VoiceConfigResponseSchema,
  type ServerMessage,
  type VoiceConfigResponse,
  type VoicePeer,
} from '@bot-break/shared';
import { RoomManager, type RoomRecord, type SeatRecord } from './room-manager.js';
import {
  SlidingWindowLimiter,
  TokenBucket,
  parseBooleanEnv,
  parseIntEnv,
  resolveClientIp,
  sendBounded,
  type ClientIpOptions,
} from './connection-limits.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIST_DIR = path.resolve(__dirname, '../../web/dist');

const DEFAULT_ICE_SERVERS: VoiceConfigResponse['iceServers'] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

function getVoiceIceServers(): VoiceConfigResponse['iceServers'] {
  const rawJson = process.env.VOICE_ICE_SERVERS_JSON;
  if (rawJson) {
    try {
      const parsed = VoiceConfigResponseSchema.shape.iceServers.safeParse(JSON.parse(rawJson));
      if (parsed.success && parsed.data.length > 0) {
        return parsed.data;
      }
    } catch {
      // Fall back to default STUN/TURN env vars
    }
  }
  const servers: VoiceConfigResponse['iceServers'] = [...DEFAULT_ICE_SERVERS];
  if (process.env.TURN_URL) {
    servers.push({
      urls: process.env.TURN_URL,
      ...(process.env.TURN_USERNAME ? { username: process.env.TURN_USERNAME } : {}),
      ...(process.env.TURN_CREDENTIAL ? { credential: process.env.TURN_CREDENTIAL } : {}),
    });
  }
  return servers;
}

export interface ClientMeta {
  role: 'unknown' | 'display' | 'seat' | 'pending_pair';
  displayId?: string;
  roomCode?: string;
  seatId?: string;
  isHost?: boolean;
  hostRoomCode?: string;
  pendingTicketId?: string;
  voicePeerId?: string;
}

export interface BotBreakLimitsConfig {
  readonly maxRooms: number;
  readonly maxWsClients: number;
  readonly maxWsPerIp: number;
  readonly maxRoomCreatesPerMin: number;
  readonly maxSummaryRequestsPerMin: number;
  readonly maxWsUpgradesPerMin: number;
  readonly idleRoomTtlMs: number;
  readonly emptyRoomTtlMs: number;
  readonly trustProxyHops: number;
  readonly trustCfConnectingIp: boolean;
}

export interface BotBreakServerOptions {
  port?: number;
  host?: string;
  serveStatic?: boolean;
  heartbeatIntervalMs?: number;
  cleanupIntervalMs?: number;
  maxRooms?: number;
  maxWsClients?: number;
  maxWsPerIp?: number;
  maxRoomCreatesPerMin?: number;
  maxSummaryRequestsPerMin?: number;
  maxWsUpgradesPerMin?: number;
  idleRoomTtlMs?: number;
  emptyRoomTtlMs?: number;
  trustProxyHops?: number;
  trustCfConnectingIp?: boolean;
}

export interface BotBreakApp {
  app: express.Express;
  server: http.Server;
  wss: WebSocketServer;
  roomManager: RoomManager;
  limits: BotBreakLimitsConfig;
  closeAll: () => Promise<void>;
}

function resolveLimitsConfig(options: BotBreakServerOptions): BotBreakLimitsConfig {
  const maxRooms = options.maxRooms ?? parseIntEnv('MAX_ROOMS', 64, 1, 2048);
  const maxWsClients = options.maxWsClients ?? parseIntEnv('MAX_WS_CLIENTS', 256, 1, 4096);
  const maxWsPerIp = options.maxWsPerIp ?? parseIntEnv('MAX_WS_PER_IP', 16, 1, 256);
  const maxRoomCreatesPerMin =
    options.maxRoomCreatesPerMin ?? parseIntEnv('MAX_ROOM_CREATES_PER_MIN', 10, 1, 600);
  const maxSummaryRequestsPerMin =
    options.maxSummaryRequestsPerMin ?? parseIntEnv('MAX_SUMMARY_REQUESTS_PER_MIN', 60, 1, 1200);
  const maxWsUpgradesPerMin =
    options.maxWsUpgradesPerMin ??
    parseIntEnv('MAX_WS_UPGRADES_PER_MIN', Math.max(60, maxWsPerIp * 6), 1, 2400);
  const idleRoomTtlMs =
    options.idleRoomTtlMs ?? parseIntEnv('IDLE_ROOM_TTL_MS', 15 * 60 * 1000, 1000, 24 * 60 * 60 * 1000);
  const emptyRoomTtlMs =
    options.emptyRoomTtlMs ?? parseIntEnv('EMPTY_ROOM_TTL_MS', 5 * 60 * 1000, 1000, 24 * 60 * 60 * 1000);
  const trustProxyHops = options.trustProxyHops ?? parseIntEnv('TRUST_PROXY_HOPS', 1, 0, 10);
  const trustCfConnectingIp =
    options.trustCfConnectingIp ?? parseBooleanEnv('TRUST_CF_CONNECTING_IP', false);

  return {
    maxRooms,
    maxWsClients,
    maxWsPerIp,
    maxRoomCreatesPerMin,
    maxSummaryRequestsPerMin,
    maxWsUpgradesPerMin,
    idleRoomTtlMs,
    emptyRoomTtlMs,
    trustProxyHops,
    trustCfConnectingIp,
  };
}

export function createBotBreakApp(options: BotBreakServerOptions = {}): BotBreakApp {
  const limits = resolveLimitsConfig(options);
  const ipOptions: ClientIpOptions = {
    trustProxyHops: limits.trustProxyHops,
    trustCfConnectingIp: limits.trustCfConnectingIp,
  };

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', limits.trustProxyHops);
  app.use(express.json({ limit: '8kb' }));

  const roomManager = new RoomManager({
    idleRoomTtlMs: limits.idleRoomTtlMs,
    emptyRoomTtlMs: limits.emptyRoomTtlMs,
  });
  const roomCreateLimiter = new SlidingWindowLimiter(60 * 1000, limits.maxRoomCreatesPerMin);
  const summaryLimiter = new SlidingWindowLimiter(60 * 1000, limits.maxSummaryRequestsPerMin);
  const wsUpgradeLimiter = new SlidingWindowLimiter(60 * 1000, limits.maxWsUpgradesPerMin);
  const wsCountByIp = new Map<string, number>();
  let activeWsCount = 0;

  const clientMeta = new WeakMap<WebSocket, ClientMeta>();
  const roomSockets = new Map<string, Set<WebSocket>>();
  const seatSockets = new Map<string, WebSocket>();
  const aliveSockets = new WeakSet<WebSocket>();
  const displaySockets = new Map<string, WebSocket>();
  const pendingPairSockets = new Map<string, WebSocket>();
  const roomVoicePeers = new Map<string, Map<string, VoicePeer>>();
  const voiceSockets = new Map<string, WebSocket>();
  const lastCursorBroadcastMs = new Map<string, number>();
  const pendingCursorTimers = new Map<string, NodeJS.Timeout>();

  function getRoomVoicePeersList(roomCode: string): VoicePeer[] {
    const peers = roomVoicePeers.get(roomCode);
    return peers ? [...peers.values()] : [];
  }

  function broadcastVoicePeers(roomCode: string): void {
    broadcastRoom(roomCode, {
      type: 'voice_peers',
      peers: getRoomVoicePeersList(roomCode),
    });
  }

  function removeVoicePeer(ws: WebSocket, meta: ClientMeta | undefined): void {
    if (!meta?.voicePeerId) return;
    const peerId = meta.voicePeerId;
    meta.voicePeerId = undefined;
    if (voiceSockets.get(peerId) !== ws) return;
    voiceSockets.delete(peerId);
    if (meta.roomCode) {
      const peersMap = roomVoicePeers.get(meta.roomCode);
      if (peersMap && peersMap.delete(peerId)) {
        if (peersMap.size === 0) {
          roomVoicePeers.delete(meta.roomCode);
        }
        broadcastVoicePeers(meta.roomCode);
      }
    }
  }

  function attachToRoom(roomCode: string, ws: WebSocket): void {
    let set = roomSockets.get(roomCode);
    if (!set) {
      set = new Set<WebSocket>();
      roomSockets.set(roomCode, set);
    }
    set.add(ws);
  }

  function detachFromRoom(roomCode: string | undefined, ws: WebSocket): void {
    if (!roomCode) return;
    const set = roomSockets.get(roomCode);
    if (!set) return;
    set.delete(ws);
    if (set.size === 0) {
      roomSockets.delete(roomCode);
      // Anchor emptyRoomTtlMs to when the last client disconnected so mid-round reconnects get the full grace window.
      roomManager.touchRoom(roomCode, Date.now());
    }
  }

  function releaseSeat(ws: WebSocket, meta: ClientMeta): void {
    if (!meta.seatId || !meta.roomCode) return;
    if (seatSockets.get(meta.seatId) === ws) {
      seatSockets.delete(meta.seatId);
      roomManager.markSeatDisconnected(meta.roomCode, meta.seatId);
      broadcastRoomState(meta.roomCode);
    }
    meta.seatId = undefined;
  }

  function releaseBinding(ws: WebSocket, meta: ClientMeta): void {
    removeVoicePeer(ws, meta);
    releaseSeat(ws, meta);
    if (meta.pendingTicketId && pendingPairSockets.get(meta.pendingTicketId) === ws) {
      pendingPairSockets.delete(meta.pendingTicketId);
      const ticket = meta.roomCode && roomManager.getRoom(meta.roomCode)?.pairTickets.get(meta.pendingTicketId);
      if (ticket) ticket.status = 'consumed';
    }
    if (meta.displayId && displaySockets.get(meta.displayId) === ws) {
      displaySockets.delete(meta.displayId);
      const room = meta.roomCode && roomManager.getRoom(meta.roomCode);
      if (room) for (const ticket of room.pairTickets.values()) {
        if (ticket.displayId === meta.displayId) ticket.status = 'consumed';
      }
    }
    detachFromRoom(meta.roomCode, ws);
    Object.assign(meta, { role: 'unknown', roomCode: undefined, displayId: undefined,
      isHost: false, hostRoomCode: undefined, pendingTicketId: undefined });
  }

  function bindSeat(ws: WebSocket, meta: ClientMeta, room: RoomRecord, seat: SeatRecord): void {
    const previous = seatSockets.get(seat.seatId);
    if (previous && previous !== ws) {
      const oldMeta = clientMeta.get(previous);
      if (oldMeta) {
        if (!oldMeta.displayId) removeVoicePeer(previous, oldMeta);
        oldMeta.seatId = undefined;
      }
      sendMsg(previous, { type: 'error', code: 'SEAT_REPLACED', message: 'This player is now controlled from another connection. Reload to take control again.' });
    }
    seat.connected = true;
    seat.graceExpiresAtMs = undefined;
    seatSockets.set(seat.seatId, ws);
    meta.roomCode = room.roomCode;
    meta.seatId = seat.seatId;
    meta.role = meta.displayId ? 'display' : 'seat';
    attachToRoom(room.roomCode, ws);
  }

  function isRoomHost(meta: ClientMeta): boolean {
    return Boolean(meta.isHost && meta.displayId && meta.roomCode && meta.hostRoomCode === meta.roomCode);
  }

  function sendMsg(ws: WebSocket, msg: ServerMessage): void {
    sendBounded(ws, JSON.stringify(msg), msg.type === 'snapshot' || msg.type === 'cursor_batch');
  }

  function broadcastRoom(roomCode: string, msg: ServerMessage): void {
    const set = roomSockets.get(roomCode);
    if (!set || set.size === 0) return;
    const raw = JSON.stringify(msg);
    const replaceable = msg.type === 'snapshot' || msg.type === 'cursor_batch';
    for (const sock of set) sendBounded(sock, raw, replaceable);
  }

  function syncClient(ws: WebSocket, room: RoomRecord, nowMs: number): void {
    sendMsg(ws, buildSnapshotMsg(room, nowMs));
    sendMsg(ws, { type: 'voice_peers', peers: getRoomVoicePeersList(room.roomCode) });
    sendMsg(ws, { type: 'cursor_batch', serverTs: nowMs, cursors: room.seats.filter(s => s.connected).map(s => s.cursor) });
    if (room.simulation.getPhase() === 'results') sendMsg(ws, buildMatchResultsMsg(room));
  }

  function broadcastRoomState(roomCode: string, nowMs: number = Date.now()): void {
    const room = roomManager.getRoom(roomCode);
    if (!room) return;
    const totalStages = THEME_ARENA_ORDER[room.options.themeId].length;
    broadcastRoom(roomCode, {
      type: 'room_state',
      serverTs: nowMs,
      roomCode: room.roomCode,
      matchId: room.matchId,
      phase: room.simulation.getPhase(),
      phaseEndsAtMs: room.simulation.getPhaseEndsAtMs(),
      remainingMs: room.simulation.getRemainingMs(nowMs),
      wave: room.simulation.getWave(),
      soloPractice: room.simulation.isSoloPractice(),
      arenaId: room.simulation.getArenaId(),
      tournamentStage: room.tournamentStage,
      tournamentTotalStages: totalStages,
      options: room.options,
      seats: roomManager.getPublicSeats(room, nowMs),
    });
  }

  function buildSnapshotMsg(room: RoomRecord, nowMs: number): ServerMessage {
    const totalStages = THEME_ARENA_ORDER[room.options.themeId].length;
    return {
      type: 'snapshot',
      serverTs: nowMs,
      matchId: room.matchId,
      phase: room.simulation.getPhase(),
      remainingMs: room.simulation.getRemainingMs(nowMs),
      wave: room.simulation.getWave(),
      soloPractice: room.simulation.isSoloPractice(),
      arenaId: room.simulation.getArenaId(),
      tournamentStage: room.tournamentStage,
      tournamentTotalStages: totalStages,
      activeEvent: room.simulation.getActiveEvent(nowMs),
      beltDirectionSign: room.simulation.getBeltDirectionSign(),
      bots: [...room.simulation.getBots()],
      scores: roomManager.getScoreMap(room),
      calibrationTarget: room.simulation.getCalibrationTarget(),
    };
  }

  function buildMatchResultsMsg(room: RoomRecord): ServerMessage {
    const results = roomManager.freezeMatchResults(room);
    const themeOrder = THEME_ARENA_ORDER[room.options.themeId];
    const totalStages = themeOrder.length;
    const tournamentComplete =
      !room.options.tournamentMode ||
      room.tournamentStage <= 0 ||
      room.tournamentStage >= totalStages;
    const nextArenaId = !tournamentComplete
      ? themeOrder[room.tournamentStage]
      : undefined;
    return {
      type: 'match_results',
      matchId: room.matchId,
      solo: room.simulation.isSoloPractice(),
      arenaId: room.simulation.getArenaId(),
      tournamentMode: room.options.tournamentMode,
      tournamentStage: room.tournamentStage,
      tournamentComplete,
      nextArenaId,
      results,
    };
  }

  function broadcastSnapshot(roomCode: string, nowMs: number = Date.now()): void {
    const room = roomManager.getRoom(roomCode);
    if (!room) return;
    broadcastRoom(roomCode, buildSnapshotMsg(room, nowMs));
  }

  function flushRoomCursors(roomCode: string, nowMs: number = Date.now()): void {
    const room = roomManager.getRoom(roomCode);
    if (!room) return;
    const cursors = room.seats.filter((s) => s.connected).map((s) => s.cursor);
    if (cursors.length === 0) return;
    lastCursorBroadcastMs.set(roomCode, nowMs);
    broadcastRoom(roomCode, {
      type: 'cursor_batch',
      serverTs: nowMs,
      cursors,
    });
  }

  function scheduleCursorBroadcast(roomCode: string, nowMs: number = Date.now()): void {
    const last = lastCursorBroadcastMs.get(roomCode) ?? 0;
    const elapsed = nowMs - last;
    if (elapsed >= 16) {
      const existing = pendingCursorTimers.get(roomCode);
      if (existing) {
        clearTimeout(existing);
        pendingCursorTimers.delete(roomCode);
      }
      flushRoomCursors(roomCode, nowMs);
      return;
    }
    if (!pendingCursorTimers.has(roomCode)) {
      const timer = setTimeout(() => {
        pendingCursorTimers.delete(roomCode);
        flushRoomCursors(roomCode, Date.now());
      }, 16 - elapsed);
      pendingCursorTimers.set(roomCode, timer);
    }
  }

  app.get('/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      version: APP_VERSION,
      cacheVersion: ASSET_CACHE_VERSION,
      ok: true,
      service: 'bot-break',
      uptimeSec: Math.floor(process.uptime()),
    });
  });

  app.get('/api/voice/config', (_req, res) => {
    res.json({
      iceServers: getVoiceIceServers(),
    });
  });

  function evictExpiredRooms(nowMs: number = Date.now()): void {
    const expiredCodes = roomManager.pruneExpiredRooms(nowMs, (code) => {
      const set = roomSockets.get(code);
      return Boolean(set && [...set].some((ws) => ws.readyState === WebSocket.OPEN));
    });
    for (const code of expiredCodes) {
      const pendingTimer = pendingCursorTimers.get(code);
      if (pendingTimer) {
        clearTimeout(pendingTimer);
        pendingCursorTimers.delete(code);
      }
      lastCursorBroadcastMs.delete(code);
      const sockets = [...(roomSockets.get(code) ?? [])];
      for (const ws of sockets) {
        sendMsg(ws, {
          type: 'error',
          code: 'ROOM_IDLE_EXPIRED',
          message: 'Room closed due to inactivity. Start a new room to play again.',
        });
        const meta = clientMeta.get(ws);
        if (meta) releaseBinding(ws, meta);
        try {
          ws.close(4000, 'Room expired due to inactivity');
        } catch {
          ws.terminate();
        }
      }
      roomSockets.delete(code);
      roomVoicePeers.delete(code);
    }
  }

  const logEvents = !process.env.VITEST;

  app.post('/api/rooms', (req, res) => {
    const ip = resolveClientIp(req, ipOptions);
    const rate = roomCreateLimiter.take(ip);
    if (!rate.allowed) {
      if (logEvents) {
        console.warn(`[bot-break] /api/rooms rejected=RATE_LIMITED ip=${ip} retryAfter=${rate.retryAfterSec}s`);
      }
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({
        error: 'RATE_LIMITED',
        message: 'Too many room requests. Try again shortly.',
        retryAfterSec: rate.retryAfterSec,
      });
      return;
    }
    const nowMs = Date.now();
    evictExpiredRooms(nowMs);
    if (roomManager.getRoomCount() >= limits.maxRooms) {
      if (logEvents) {
        console.warn(`[bot-break] /api/rooms rejected=SERVER_FULL ip=${ip} rooms=${roomManager.getRoomCount()}/${limits.maxRooms}`);
      }
      res.setHeader('Retry-After', '15');
      res.status(503).json({
        error: 'SERVER_FULL',
        message: 'Live server is at room capacity right now. Try again shortly.',
        retryAfterSec: 15,
      });
      return;
    }
    const room = roomManager.createRoom(nowMs);
    if (logEvents) {
      console.log(`[bot-break] room=${room.roomCode} created ip=${ip} rooms=${roomManager.getRoomCount()}/${limits.maxRooms}`);
    }
    res.status(201).json({
      roomCode: room.roomCode,
      hostToken: room.hostToken,
      matchId: room.matchId,
    });
  });

  app.get('/api/rooms/:code/summary', (req, res) => {
    const ip = resolveClientIp(req, ipOptions);
    const rate = summaryLimiter.take(ip);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({
        error: 'RATE_LIMITED',
        message: 'Too many requests.',
        retryAfterSec: rate.retryAfterSec,
      });
      return;
    }
    const parsedCode = RoomCodeSchema.safeParse(req.params.code);
    if (!parsedCode.success) {
      res.status(400).json({ error: 'INVALID_CODE', message: 'Invalid room code.' });
      return;
    }
    const room = roomManager.getRoom(parsedCode.data);
    if (!room) {
      res.status(404).json({ error: 'ROOM_NOT_FOUND', message: 'Room not found or expired.' });
      return;
    }
    res.json({
      roomCode: room.roomCode,
      playerCount: room.seats.length,
      maxPlayers: MAX_PLAYERS,
      phase: room.simulation.getPhase(),
      phonesOnly: room.options.phonesOnly,
    });
  });

  if (options.serveStatic !== false) {
    app.use(
      express.static(WEB_DIST_DIR, {
        setHeaders: (res, filePath) => {
          if (
            filePath.endsWith('.html') ||
            filePath.endsWith('.png') ||
            filePath.endsWith('.webp') ||
            filePath.endsWith('.json')
          ) {
            res.setHeader('Cache-Control', 'no-cache, must-revalidate');
          } else if (/\.(js|css)$/.test(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get(['/', '/display', '/controller', '/r/:code'], (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(WEB_DIST_DIR, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 65536,
  });

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    let reqUrl: URL;
    try { reqUrl = new URL(req.url ?? '/', 'http://localhost'); } catch { socket.destroy(); return; }
    if (reqUrl.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    const origin = req.headers.origin;
    const host = req.headers.host;
    if (origin && host) {
      try {
        const originHost = new URL(origin).host;
        if (originHost !== host) {
          socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }
      } catch {
        socket.destroy();
        return;
      }
    }

    if (activeWsCount >= limits.maxWsClients) {
      if (logEvents) {
        console.warn(`[bot-break] /ws rejected=503 activeWs=${activeWsCount}/${limits.maxWsClients}`);
      }
      socket.write('HTTP/1.1 503 Service Unavailable\r\nRetry-After: 15\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const ip = resolveClientIp(req, ipOptions);
    const upgradeRate = wsUpgradeLimiter.take(ip);
    if (!upgradeRate.allowed) {
      if (logEvents) {
        console.warn(`[bot-break] /ws rejected=429_RATE ip=${ip} retryAfter=${upgradeRate.retryAfterSec}s`);
      }
      socket.write(
        `HTTP/1.1 429 Too Many Requests\r\nRetry-After: ${upgradeRate.retryAfterSec}\r\nConnection: close\r\n\r\n`
      );
      socket.destroy();
      return;
    }

    const ipCurrent = wsCountByIp.get(ip) ?? 0;
    if (ipCurrent >= limits.maxWsPerIp) {
      if (logEvents) {
        console.warn(`[bot-break] /ws rejected=429_IP_CAP ip=${ip} ipWs=${ipCurrent}/${limits.maxWsPerIp}`);
      }
      socket.write('HTTP/1.1 429 Too Many Requests\r\nRetry-After: 15\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    activeWsCount++;
    wsCountByIp.set(ip, ipCurrent + 1);
    let slotReleased = false;
    const releaseIpSlot = () => {
      if (slotReleased) return;
      slotReleased = true;
      activeWsCount = Math.max(0, activeWsCount - 1);
      const count = (wsCountByIp.get(ip) ?? 1) - 1;
      if (count <= 0) wsCountByIp.delete(ip);
      else wsCountByIp.set(ip, count);
    };
    socket.once('close', releaseIpSlot);

    try {
      wss.handleUpgrade(req, socket, head, (ws) => {
        ws.once('close', releaseIpSlot);
        wss.emit('connection', ws, req);
      });
    } catch {
      releaseIpSlot();
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    clientMeta.set(ws, { role: 'unknown' });
    aliveSockets.add(ws);
    ws.on('pong', () => aliveSockets.add(ws));
    ws.on('error', () => ws.terminate());
    const messages = new TokenBucket(240, 120);
    const bytes = new TokenBucket(256 * 1024, 128 * 1024);
    const actions = new TokenBucket(40, 20);
    const tags = new TokenBucket(15, 10);
    const signalling = new TokenBucket(120, 60);
    const helloDeadline = setTimeout(() => {
      if (clientMeta.get(ws)?.role === 'unknown') ws.close(1008, 'Join a room first');
    }, 10000);

    ws.on('message', (rawBuf) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const byteLength = Array.isArray(rawBuf) ? rawBuf.reduce((n, b) => n + b.length, 0) : rawBuf.byteLength;
      if (!messages.take() || !bytes.take(byteLength)) { ws.close(1008, 'Rate limit exceeded'); return; }
      let json: unknown;
      try {
        json = JSON.parse(rawBuf.toString('utf8'));
      } catch {
        sendMsg(ws, { type: 'error', code: 'BAD_JSON', message: 'Malformed JSON.' });
        return;
      }

      const parsed = ClientMessageSchema.safeParse(json);
      if (!parsed.success) {
        sendMsg(ws, {
          type: 'error',
          code: 'INVALID_SCHEMA',
          message: 'Message failed validation.',
        });
        return;
      }

      const msg = parsed.data;
      const meta = clientMeta.get(ws) ?? { role: 'unknown' };
      const nowMs = Date.now();
      if ((msg.type === 'tag' && !tags.take()) ||
          (msg.type === 'voice_signal' && !signalling.take()) ||
          (!['aim', 'ping', 'tag', 'voice_signal'].includes(msg.type) && !actions.take())) {
        ws.close(1008, 'Action rate limit exceeded'); return;
      }
      if (meta.seatId && seatSockets.get(meta.seatId) !== ws) meta.seatId = undefined;

      if (msg.type === 'ping') {
        sendMsg(ws, { type: 'pong', clientTs: msg.clientTs, serverTs: nowMs });
        return;
      }

      if (msg.type === 'hello_display') {
        const room = roomManager.getRoom(msg.roomCode);
        if (!room) {
          sendMsg(ws, {
            type: 'error',
            code: 'ROOM_NOT_FOUND',
            message: 'Room not found or expired.',
          });
          return;
        }
        releaseBinding(ws, meta);

        const displayId = `disp_${crypto.randomUUID().slice(0, 8)}`;
        const isHost = Boolean(msg.hostToken && msg.hostToken === room.hostToken);
        meta.role = 'display';
        meta.displayId = displayId;
        meta.roomCode = room.roomCode;
        meta.isHost = isHost;
        meta.hostRoomCode = isHost ? room.roomCode : undefined;
        meta.seatId = undefined;
        clientMeta.set(ws, meta);
        displaySockets.set(displayId, ws);
        attachToRoom(room.roomCode, ws);
        roomManager.touchRoom(room.roomCode, nowMs);

        sendMsg(ws, {
          type: 'welcome_display',
          displayId,
          roomCode: room.roomCode,
          matchId: room.matchId,
          isHost,
        });
        broadcastRoomState(room.roomCode, nowMs);
        syncClient(ws, room, nowMs);
        return;
      }

      if (msg.type === 'join_seat') {
        const joined = roomManager.joinOrResumeSeat(
          msg.roomCode,
          msg.nickname,
          msg.inputMode,
          msg.seatToken ?? (meta.roomCode === msg.roomCode && meta.seatId
            ? roomManager.getRoom(msg.roomCode)?.seats.find(s => s.seatId === meta.seatId)?.seatToken : undefined),
          nowMs
        );
        if ('errorCode' in joined) {
          sendMsg(ws, {
            type: 'error',
            code: joined.errorCode,
            message: joined.message,
          });
          return;
        }

        const room = roomManager.getRoom(msg.roomCode)!;
        if (meta.roomCode && meta.roomCode !== room.roomCode) releaseBinding(ws, meta);
        else if (meta.seatId && meta.seatId !== joined.seat.seatId) {
          if (!meta.displayId) removeVoicePeer(ws, meta);
          releaseSeat(ws, meta);
        }
        bindSeat(ws, meta, room, joined.seat);
        clientMeta.set(ws, meta);

        sendMsg(ws, {
          type: 'welcome_seat',
          seatId: joined.seat.seatId,
          seatToken: joined.seat.seatToken,
          identity: joined.seat.identity,
          nickname: joined.seat.nickname,
          roomCode: room.roomCode,
          matchId: room.matchId,
          inputMode: joined.seat.inputMode,
          ready: joined.seat.ready,
          score: joined.seat.score,
        });
        broadcastRoomState(room.roomCode, nowMs);
        syncClient(ws, room, nowMs);

        const existingVoice = meta.voicePeerId
          ? roomVoicePeers.get(room.roomCode)?.get(meta.voicePeerId)
          : undefined;
        if (existingVoice) {
          existingVoice.seatId = joined.seat.seatId;
          existingVoice.pairedDisplayId = joined.seat.pairedDisplayId;
          existingVoice.label = joined.seat.nickname;
          existingVoice.color = joined.seat.identity.color;
          broadcastVoicePeers(room.roomCode);
        } else {
          sendMsg(ws, {
            type: 'voice_peers',
            peers: getRoomVoicePeersList(room.roomCode),
          });
        }
        return;
      }

      if (msg.type === 'create_pair_ticket') {
        if (!meta.displayId || !meta.roomCode) return;
        const ticket = roomManager.createPairTicket(meta.roomCode, meta.displayId, nowMs);
        if (!ticket) return;
        sendMsg(ws, {
          type: 'pair_ticket_created',
          ticketId: ticket.ticketId,
          expiresAtMs: ticket.expiresAtMs,
        });
        return;
      }

      if (msg.type === 'claim_pair_ticket') {
        const res = roomManager.claimPairTicket(
          msg.roomCode,
          msg.ticketId,
          msg.nickname,
          msg.inputMode,
          nowMs
        );
        if ('errorCode' in res) {
          sendMsg(ws, { type: 'error', code: res.errorCode, message: res.message });
          return;
        }
        releaseBinding(ws, meta);
        meta.role = 'pending_pair';
        meta.roomCode = res.roomCode;
        meta.pendingTicketId = res.ticketId;
        clientMeta.set(ws, meta);
        pendingPairSockets.set(res.ticketId, ws);

        const targetDisp = displaySockets.get(res.displayId);
        if (targetDisp) {
          sendMsg(targetDisp, {
            type: 'pair_confirmation_requested',
            ticketId: res.ticketId,
            nickname: res.claimedNickname ?? msg.nickname,
            inputMode: res.claimedInputMode ?? msg.inputMode,
          });
        } else {
          sendMsg(ws, {
            type: 'error',
            code: 'DISPLAY_GONE',
            message: 'Originating display disconnected.',
          });
        }
        return;
      }

      if (msg.type === 'confirm_pair_ticket') {
        if (!meta.displayId || !meta.roomCode) return;
        const pending = pendingPairSockets.get(msg.ticketId);
        const pendingMeta = pending && clientMeta.get(pending);
        if (!pending || pending.readyState !== WebSocket.OPEN || pendingMeta?.pendingTicketId !== msg.ticketId) {
          sendMsg(ws, { type: 'error', code: 'PAIR_EXPIRED', message: 'Pairing phone disconnected or ticket expired.' });
          return;
        }
        const res = roomManager.confirmPairTicket(
          meta.roomCode,
          meta.displayId,
          msg.ticketId,
          msg.approve,
          nowMs
        );
        if ('errorCode' in res) {
          sendMsg(ws, { type: 'error', code: res.errorCode, message: res.message });
          return;
        }

        const claimantWs = pendingPairSockets.get(msg.ticketId);
        pendingPairSockets.delete(msg.ticketId);

        if (!res.approved) {
          sendMsg(ws, { type: 'pair_confirmed', ticketId: msg.ticketId, approved: false });
          if (claimantWs) {
            sendMsg(claimantWs, {
              type: 'pair_confirmed',
              ticketId: msg.ticketId,
              approved: false,
            });
            sendMsg(claimantWs, {
              type: 'error',
              code: 'PAIR_DECLINED',
              message: 'Display declined pairing request.',
            });
          }
          return;
        }

        const room = roomManager.getRoom(meta.roomCode)!;
        sendMsg(ws, {
          type: 'pair_confirmed',
          ticketId: msg.ticketId,
          seatId: res.seat.seatId,
          approved: true,
        });

        if (claimantWs) {
          const cMeta = clientMeta.get(claimantWs) ?? { role: 'seat' };
          bindSeat(claimantWs, cMeta, room, res.seat);
          cMeta.pendingTicketId = undefined;
          clientMeta.set(claimantWs, cMeta);
          attachToRoom(room.roomCode, claimantWs);

          sendMsg(claimantWs, {
            type: 'pair_confirmed',
            ticketId: msg.ticketId,
            seatId: res.seat.seatId,
            approved: true,
          });
          sendMsg(claimantWs, {
            type: 'welcome_seat',
            seatId: res.seat.seatId,
            seatToken: res.seat.seatToken,
            identity: res.seat.identity,
            nickname: res.seat.nickname,
            roomCode: room.roomCode,
            matchId: room.matchId,
            inputMode: res.seat.inputMode,
            ready: res.seat.ready,
            score: res.seat.score,
          });
          syncClient(claimantWs, room, nowMs);
        }

        broadcastRoomState(room.roomCode, nowMs);
        return;
      }

      if (msg.type === 'update_input_mode') {
        if (!meta.roomCode || !meta.seatId) {
          sendMsg(ws, { type: 'error', code: 'NO_SEAT', message: 'Join a seat first.' });
          return;
        }
        const updated = roomManager.updateSeatInput(
          meta.roomCode,
          meta.seatId,
          msg.inputMode,
          msg.nickname,
          nowMs
        );
        if (updated && 'errorCode' in updated) {
          sendMsg(ws, { type: 'error', code: updated.errorCode, message: updated.message });
          return;
        }
        if (updated) {
          broadcastRoomState(meta.roomCode, nowMs);
        }
        return;
      }

      if (msg.type === 'set_ready') {
        if (!meta.roomCode || !meta.seatId) return;
        const seat = roomManager.setSeatReady(meta.roomCode, meta.seatId, msg.ready, nowMs);
        if (seat) broadcastRoomState(meta.roomCode, nowMs);
        return;
      }

      if (msg.type === 'set_room_options') {
        if (!meta.roomCode || !isRoomHost(meta)) return;
        const room = roomManager.setRoomOptions(
          meta.roomCode,
          {
            themeId: msg.themeId,
            phonesOnly: msg.phonesOnly,
            arenaId: msg.arenaId,
            tournamentMode: msg.tournamentMode,
          },
          nowMs
        );
        if (room) {
          broadcastRoomState(meta.roomCode, nowMs);
          broadcastSnapshot(meta.roomCode, nowMs);
        }
        return;
      }

      if (msg.type === 'start_match') {
        if (!meta.roomCode || !isRoomHost(meta)) {
          sendMsg(ws, { type: 'error', code: 'HOST_ONLY', message: 'Only the host can start the match.' });
          return;
        }
        const started = roomManager.startMatch(meta.roomCode, Boolean(msg.solo), nowMs);
        if ('errorCode' in started) {
          sendMsg(ws, { type: 'error', code: started.errorCode, message: started.message });
          return;
        }
        broadcastRoomState(meta.roomCode, nowMs);
        broadcastSnapshot(meta.roomCode, nowMs);
        const room = roomManager.getRoom(meta.roomCode);
        const arenaLabel = room ? ARENA_CONFIGS[room.simulation.getArenaId()].name.toUpperCase() : 'DEPOT';
        const totalStages = room ? THEME_ARENA_ORDER[room.options.themeId].length : 6;
        broadcastRoom(meta.roomCode, {
          type: 'pa_announcement',
          text: msg.solo
            ? `SOLO PRACTICE · ${arenaLabel}`
            : room?.options.tournamentMode
              ? `SHIFT 1/${totalStages} · ${arenaLabel} · Starts in 3…`
              : `GET READY · ${arenaLabel} starts in 3…`,
          tone: 'info',
          serverTs: nowMs,
        });
        return;
      }

      if (msg.type === 'next_shift') {
        if (!meta.roomCode || !isRoomHost(meta)) return;
        const nextRes = roomManager.advanceTournamentShift(meta.roomCode, nowMs);
        if ('errorCode' in nextRes) {
          sendMsg(ws, { type: 'error', code: nextRes.errorCode, message: nextRes.message });
          return;
        }
        broadcastRoomState(meta.roomCode, nowMs);
        broadcastSnapshot(meta.roomCode, nowMs);
        const room = roomManager.getRoom(meta.roomCode);
        const totalStages = room ? THEME_ARENA_ORDER[room.options.themeId].length : 6;
        broadcastRoom(meta.roomCode, {
          type: 'pa_announcement',
          text: `SHIFT ${nextRes.stage}/${totalStages} · ${ARENA_CONFIGS[nextRes.arenaId].name.toUpperCase()}!`,
          tone: 'priority',
          serverTs: nowMs,
        });
        return;
      }

      if (msg.type === 'rematch') {
        if (!meta.roomCode || !isRoomHost(meta)) return;
        if (roomManager.rematch(meta.roomCode, nowMs)) {
          broadcastRoomState(meta.roomCode, nowMs);
          broadcastSnapshot(meta.roomCode, nowMs);
          broadcastRoom(meta.roomCode, {
            type: 'pa_announcement',
            text: 'REMATCH · Fresh conveyor wave queued!',
            tone: 'info',
            serverTs: nowMs,
          });
        }
        return;
      }

      if (msg.type === 'return_warmup' || msg.type === 'reset_spike') {
        if (!meta.roomCode || !isRoomHost(meta)) return;
        if (roomManager.returnToWarmup(meta.roomCode, nowMs)) {
          broadcastRoomState(meta.roomCode, nowMs);
          broadcastSnapshot(meta.roomCode, nowMs);
        }
        return;
      }

      if (msg.type === 'voice_join') {
        if (!meta.roomCode || (!meta.displayId && !meta.seatId)) {
          sendMsg(ws, {
            type: 'error',
            code: 'NO_ROOM',
            message: 'Join a display or controller seat first.',
          });
          return;
        }
        const peerId = meta.displayId ?? meta.seatId!;
        let peersMap = roomVoicePeers.get(meta.roomCode);
        if (!peersMap) {
          peersMap = new Map<string, VoicePeer>();
          roomVoicePeers.set(meta.roomCode, peersMap);
        }
        if (!peersMap.has(peerId) && peersMap.size >= MAX_VOICE_PEERS) {
          sendMsg(ws, {
            type: 'error',
            code: 'VOICE_FULL',
            message: `Voice channel is full (max ${MAX_VOICE_PEERS} participants).`,
          });
          return;
        }
        const room = roomManager.getRoom(meta.roomCode);
        const seat = meta.seatId
          ? room?.seats.find((s) => s.seatId === meta.seatId)
          : undefined;
        const kind = meta.displayId ? 'display' : 'controller';
        const defaultLabel = seat?.nickname ?? (meta.isHost ? 'Host Screen' : 'Remote Screen');
        const peer: VoicePeer = {
          peerId,
          label: msg.label ?? defaultLabel,
          kind,
          seatId: seat?.seatId,
          pairedDisplayId: seat?.pairedDisplayId,
          color: seat?.identity.color,
          muted: Boolean(msg.muted),
          listenOnly: msg.listenOnly ? true : undefined,
          speaking: false,
        };
        peersMap.set(peerId, peer);
        voiceSockets.set(peerId, ws);
        meta.voicePeerId = peerId;
        clientMeta.set(ws, meta);
        roomManager.touchRoom(meta.roomCode, nowMs);

        sendMsg(ws, {
          type: 'voice_joined',
          peerId,
          peers: getRoomVoicePeersList(meta.roomCode),
        });
        broadcastVoicePeers(meta.roomCode);
        return;
      }

      if (msg.type === 'voice_leave') {
        removeVoicePeer(ws, meta);
        return;
      }

      if (msg.type === 'voice_state') {
        if (!meta.roomCode || !meta.voicePeerId) return;
        const peer = roomVoicePeers.get(meta.roomCode)?.get(meta.voicePeerId);
        if (!peer) return;
        roomManager.touchRoom(meta.roomCode, nowMs);
        if (msg.muted !== undefined) peer.muted = msg.muted;
        if (msg.listenOnly !== undefined) {
          peer.listenOnly = msg.listenOnly ? true : undefined;
        }
        if (msg.speaking !== undefined) {
          peer.speaking = peer.muted || peer.listenOnly ? false : msg.speaking;
        } else if (peer.muted || peer.listenOnly) {
          peer.speaking = false;
        }
        broadcastVoicePeers(meta.roomCode);
        return;
      }

      if (msg.type === 'voice_signal') {
        if (!meta.roomCode || !meta.voicePeerId) return;
        if (msg.toPeerId === meta.voicePeerId) return;
        const peersMap = roomVoicePeers.get(meta.roomCode);
        if (!peersMap || !peersMap.has(msg.toPeerId)) return;
        const targetWs = voiceSockets.get(msg.toPeerId);
        if (targetWs) {
          sendMsg(targetWs, {
            type: 'voice_signal',
            fromPeerId: meta.voicePeerId,
            signalType: msg.signalType,
            sdp: msg.sdp,
            candidate: msg.candidate,
          });
        }
        return;
      }

      if (msg.type === 'aim') {
        if (!meta.roomCode || !meta.seatId) return;
        roomManager.updateAim(meta.roomCode, meta.seatId, msg.x, msg.y, msg.seq, nowMs);
        scheduleCursorBroadcast(meta.roomCode, nowMs);
        return;
      }

      if (msg.type === 'tag') {
        if (!meta.roomCode || !meta.seatId) {
          sendMsg(ws, {
            type: 'error',
            code: 'NO_SEAT',
            message: 'Join a seat before tagging.',
          });
          return;
        }
        const res = roomManager.processTag(
          meta.roomCode,
          meta.seatId,
          msg.matchId,
          msg.commandId,
          msg.x,
          msg.y,
          nowMs
        );
        if (!res) return;

        const receipt: ServerMessage = {
          type: 'tag_receipt',
          commandId: res.commandId,
          seatId: res.seatId,
          x: res.x,
          y: res.y,
          result: res.result,
          targetId: res.targetId,
          targetType: res.targetType,
          pointsDelta: res.pointsDelta,
          newScore: res.newScore,
          cracked: res.cracked,
          jammedUntilMs: res.jammedUntilMs,
          boosterLabel: res.boosterLabel,
          practice: res.practice || undefined,
          serverTs: res.serverTs,
        };
        if (res.result === 'rejected' || res.result === 'cooldown' || res.result === 'jammed') sendMsg(ws, receipt);
        else broadcastRoom(meta.roomCode, receipt);

        if (res.hitBot) {
          broadcastSnapshot(meta.roomCode, nowMs);
          broadcastRoomState(meta.roomCode, nowMs);
          if (!res.practice) {
            if (res.boosterLabel) {
              broadcastRoom(meta.roomCode, {
                type: 'pa_announcement',
                text: res.boosterLabel,
                tone: 'boost',
                serverTs: nowMs,
              });
            } else if (res.hitBot.type === 'cleaner') {
              broadcastRoom(meta.roomCode, {
                type: 'pa_announcement',
                text: 'Please leave Cleaner #04 alone! (-1 pt)',
                tone: 'cleaner',
                serverTs: nowMs,
              });
            } else if (res.hitBot.type === 'range_civilian') {
              broadcastRoom(meta.roomCode, {
                type: 'pa_announcement',
                text: 'Friendly Civilian Cutout! Hold your fire! (-1 pt)',
                tone: 'cleaner',
                serverTs: nowMs,
              });
            } else if (res.hitBot.type === 'depot_cat') {
              broadcastRoom(meta.roomCode, {
                type: 'pa_announcement',
                text: "MEOW! Don't zap the Depot Cat! (-2 pts)",
                tone: 'cleaner',
                serverTs: nowMs,
              });
            } else if (res.hitBot.type === 'range_mascot') {
              broadcastRoom(meta.roomCode, {
                type: 'pa_announcement',
                text: "Hey! Don't shoot the Range Mascot! (-2 pts)",
                tone: 'cleaner',
                serverTs: nowMs,
              });
            } else if (res.hitBot.type === 'battery_bot') {
              broadcastRoom(meta.roomCode, {
                type: 'pa_announcement',
                text: '⚡ EMP SURGE! Trigger jammed for 1.5s!',
                tone: 'emp',
                serverTs: nowMs,
              });
            } else if (res.hitBot.type === 'range_bomb') {
              broadcastRoom(meta.roomCode, {
                type: 'pa_announcement',
                text: '💥 FLASH BOMB! Trigger jammed for 1.5s!',
                tone: 'emp',
                serverTs: nowMs,
              });
            }
          }
        }
      }
    });

    ws.on('close', () => {
      clearTimeout(helloDeadline);
      const meta = clientMeta.get(ws);
      if (meta) releaseBinding(ws, meta);
    });
  });

  const heartbeatTimer = setInterval(() => {
    for (const ws of wss.clients) {
      if (!aliveSockets.has(ws)) { ws.terminate(); continue; }
      aliveSockets.delete(ws);
      ws.ping(undefined, false, error => { if (error) ws.terminate(); });
    }
  }, options.heartbeatIntervalMs ?? 15000);

  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    evictExpiredRooms(now);
    roomCreateLimiter.prune(now);
    summaryLimiter.prune(now);
    wsUpgradeLimiter.prune(now);
    roomManager.pruneRateLimits(now);
    for (const [ticketId, ws] of pendingPairSockets) {
      const meta = clientMeta.get(ws);
      const room = meta?.roomCode && roomManager.getRoom(meta.roomCode);
      const ticket = room && room.pairTickets.get(ticketId);
      if (!ticket || ticket.status === 'consumed' || now > ticket.expiresAtMs) {
        pendingPairSockets.delete(ticketId);
        if (meta?.pendingTicketId === ticketId) meta.pendingTicketId = undefined;
        sendMsg(ws, { type: 'error', code: 'PAIR_EXPIRED', message: 'Pairing expired. Generate a new QR.' });
      }
    }
    for (const room of roomManager.getAllRooms()) {
      for (const [id, ticket] of room.pairTickets) if (now > ticket.expiresAtMs || ticket.status === 'consumed') room.pairTickets.delete(id);
    }
    for (const code of lastCursorBroadcastMs.keys()) if (!roomManager.getRoom(code)) lastCursorBroadcastMs.delete(code);
  }, options.cleanupIntervalMs ?? 1000);

  const tickIntervalMs = Math.round(1000 / SNAPSHOT_HZ);
  const simTimer = setInterval(() => {
    const nowMs = Date.now();
    for (const room of roomManager.getAllRooms()) {
      const set = roomSockets.get(room.roomCode);
      if (!set || set.size === 0) continue;

      if (roomManager.pruneExpiredGraceSeats(room, nowMs)) {
        broadcastRoomState(room.roomCode, nowMs);
      }

      const events = room.simulation.step(nowMs);
      if (events.announcement) {
        broadcastRoom(room.roomCode, {
          type: 'pa_announcement',
          text: events.announcement.text,
          tone: events.announcement.tone,
          serverTs: nowMs,
        });
      }

      if (events.phaseChangedTo) {
        roomManager.touchRoom(room.roomCode, nowMs);
        broadcastRoomState(room.roomCode, nowMs);
        if (events.phaseChangedTo === 'results') {
          broadcastRoom(room.roomCode, buildMatchResultsMsg(room));
        }
      }

      broadcastSnapshot(room.roomCode, nowMs);
    }
  }, tickIntervalMs);

  const closeAll = async () => {
    clearInterval(simTimer);
    clearInterval(heartbeatTimer);
    clearInterval(cleanupTimer);
    for (const ws of wss.clients) ws.terminate();
    for (const t of pendingCursorTimers.values()) clearTimeout(t);
    pendingCursorTimers.clear();
    roomVoicePeers.clear();
    voiceSockets.clear();
    await new Promise<void>((resolve) => {
      wss.close(() => {
        server.close(() => resolve());
      });
    });
  };

  return { app, server, wss, roomManager, limits, closeAll };
}

const isEntrypoint =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  const port = Number(process.env.PORT ?? 8080);
  const host = process.env.HOST ?? '0.0.0.0';
  const { server, limits } = createBotBreakApp();
  server.listen(port, host, () => {
    console.log(
      `[bot-break] listening on http://${host}:${port} (maxRooms=${limits.maxRooms}, maxWs=${limits.maxWsClients}, maxWsPerIp=${limits.maxWsPerIp}, roomCreates/min=${limits.maxRoomCreatesPerMin}, idleRoomMs=${limits.idleRoomTtlMs}, emptyRoomMs=${limits.emptyRoomTtlMs}, trustProxy=${limits.trustProxyHops}, trustCfIp=${limits.trustCfConnectingIp})`
    );
  });
}
