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
