import type http from 'node:http';
import type { WebSocket } from 'ws';

/** Per-connection token bucket: bounded memory, permits short device/network bursts. */
export class TokenBucket {
  private tokens: number;
  private updatedAtMs: number;
  constructor(private readonly capacity: number, private readonly perSecond: number, nowMs = Date.now()) {
    this.tokens = capacity;
    this.updatedAtMs = nowMs;
  }
  take(cost = 1, nowMs = Date.now()): boolean {
    this.tokens = Math.min(this.capacity, this.tokens + Math.max(0, nowMs - this.updatedAtMs) * this.perSecond / 1000);
    this.updatedAtMs = Math.max(this.updatedAtMs, nowMs);
    if (cost > this.tokens) return false;
    this.tokens -= cost;
    return true;
  }
}

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly retryAfterSec: number;
}

/** Bounded sliding-window rate limiter keyed by client IP (or custom bucket key). */
export class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly windowMs: number,
    private readonly maxRequests: number,
    private readonly maxKeys = 10000
  ) {}

  take(key: string, nowMs = Date.now()): RateLimitDecision {
    if (!this.hits.has(key) && this.hits.size >= this.maxKeys) {
      this.prune(nowMs);
      if (this.hits.size >= this.maxKeys) {
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(this.windowMs / 1000)) };
      }
    }
    const prev = this.hits.get(key) ?? [];
    const recent = prev.filter((ts) => nowMs - ts < this.windowMs);
    if (recent.length >= this.maxRequests) {
      this.hits.set(key, recent);
      const oldest = recent[0] ?? nowMs;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      return { allowed: false, retryAfterSec };
    }
    recent.push(nowMs);
    this.hits.set(key, recent);
    return { allowed: true, retryAfterSec: 0 };
  }

  prune(nowMs = Date.now()): void {
    for (const [key, timestamps] of this.hits) {
      const recent = timestamps.filter((ts) => nowMs - ts < this.windowMs);
      if (recent.length === 0) this.hits.delete(key);
      else if (recent.length !== timestamps.length) this.hits.set(key, recent);
    }
  }
}

export interface ClientIpOptions {
  readonly trustProxyHops: number;
  readonly trustCfConnectingIp: boolean;
}

function normalizeIp(raw: string | undefined): string {
  if (!raw) return 'unknown';
  const trimmed = raw.trim();
  if (!trimmed) return 'unknown';
  return trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
}

function sanitizeHeaderIp(raw: string | string[] | undefined): string | undefined {
  const first = Array.isArray(raw) ? raw[0] : raw;
  if (!first) return undefined;
  const trimmed = first.trim();
  if (!trimmed || trimmed.length > 64 || /[\s,]/.test(trimmed)) return undefined;
  return normalizeIp(trimmed);
}

/**
 * Resolves the client IP consistently across HTTP requests and raw WebSocket upgrades.
 * Only trusts forwarded headers for the configured number of reverse-proxy hops.
 */
export function resolveClientIp(req: http.IncomingMessage, options: ClientIpOptions): string {
  if (options.trustCfConnectingIp) {
    const cfIp = sanitizeHeaderIp(req.headers['cf-connecting-ip']);
    if (cfIp) return cfIp;
  }

  const remote = normalizeIp(req.socket?.remoteAddress);
  if (options.trustProxyHops > 0) {
    const rawXff = req.headers['x-forwarded-for'];
    const joined = Array.isArray(rawXff) ? rawXff.join(',') : rawXff;
    if (joined) {
      const forwarded = joined
        .split(',')
        .map((part) => normalizeIp(part))
        .filter((part) => part !== 'unknown' && part.length <= 64 && !/\s/.test(part));
      if (forwarded.length > 0) {
        const chain = remote !== 'unknown' ? [...forwarded, remote] : forwarded;
        const idx = Math.max(0, chain.length - 1 - options.trustProxyHops);
        return chain[idx] ?? remote;
      }
    }
  }
  return remote;
}

export function parseIntEnv(
  name: string,
  fallback: number,
  min: number,
  max: number = Number.MAX_SAFE_INTEGER
): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) return fallback;
  if (parsed < min || parsed > max) return fallback;
  return parsed;
}

export function parseBooleanEnv(name: string, fallback = false): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const lower = raw.trim().toLowerCase();
  if (lower === '1' || lower === 'true' || lower === 'yes') return true;
  if (lower === '0' || lower === 'false' || lower === 'no') return false;
  return fallback;
}

/** Replaceable telemetry is dropped before it queues; slow clients never retain unbounded output. */
export function sendBounded(ws: WebSocket, raw: string, replaceable = false): void {
  if (ws.readyState !== 1) return;
  if (ws.bufferedAmount > 1024 * 1024) {
    ws.terminate();
    return;
  }
  if (replaceable && ws.bufferedAmount > 128 * 1024) return;
  try {
    ws.send(raw, (error) => { if (error) ws.terminate(); });
  } catch {
    ws.terminate();
  }
}
