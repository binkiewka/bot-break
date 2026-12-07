import { ServerMessageSchema, type ClientMessage, type ServerMessage } from '@bot-break/shared';

export type WsListener = (msg: ServerMessage) => void;
export type StatusListener = (connected: boolean, rttMs: number | null) => void;

export class BotBreakWsClient {
  private ws: WebSocket | null = null;
  private readonly msgListeners = new Set<WsListener>();
  private readonly statusListeners = new Set<StatusListener>();
  private pingTimer: number | null = null;
  private openTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private disposed = false;
  private rttMs: number | null = null;
  private reconnectAttempt = 0;
  private lastPongMs = 0;
  private serverPerfOffsetMs: number | null = null;
  private bestRttMs = Infinity;
  private onOpenCallback: (() => void) | null = null;

  connect(onOpen?: () => void): void {
    if (onOpen) this.onOpenCallback = onOpen;
    this.disposed = false;
    if (this.ws && this.ws.readyState < WebSocket.CLOSING) return;
    if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
    this.openSocket();
  }

  private openSocket(): void {
    if (this.disposed) return;
    this.reconnectTimer = null;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    this.ws = ws;
    this.openTimer = window.setTimeout(() => this.abandonSocket(ws), 8000);

    ws.addEventListener('open', () => {
      if (this.ws !== ws || this.disposed) { ws.close(); return; }
      if (this.openTimer !== null) window.clearTimeout(this.openTimer);
      this.openTimer = null;
      this.lastPongMs = performance.now();
      this.bestRttMs = Infinity;
      this.notifyStatus(true);
      this.startPing();
      this.onOpenCallback?.();
    });
    ws.addEventListener('message', (ev) => {
      if (this.ws !== ws || this.disposed) return;
      let msg: ServerMessage;
      try {
        const parsed = ServerMessageSchema.safeParse(JSON.parse(String(ev.data)));
        if (!parsed.success) return;
        msg = parsed.data;
      } catch { return; }
      if (msg.type === 'pong') {
        const now = performance.now();
        this.rttMs = Math.max(0, Math.round(now - msg.clientTs));
        this.lastPongMs = now;
        this.reconnectAttempt = 0;
        if (this.rttMs <= this.bestRttMs) {
          this.bestRttMs = this.rttMs;
          this.serverPerfOffsetMs = msg.serverTs + this.rttMs / 2 - now;
        }
        this.notifyStatus(true);
      }
      for (const cb of this.msgListeners) {
        try { cb(msg); } catch (error) { console.error('BOT BREAK message handler failed', error); }
      }
    });
    ws.addEventListener('close', (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.stopPing();
      if (this.openTimer !== null) window.clearTimeout(this.openTimer);
      this.openTimer = null;
      this.notifyStatus(false);
      // 4000 indicates server explicitly closed an idle room; wait for user action instead of reconnecting.
      if (ev?.code === 4000) return;
      this.scheduleReconnect();
    });
    ws.addEventListener('error', () => ws.close());
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.reconnectTimer !== null) return;
    const delay = Math.min(15000, 500 * 2 ** Math.min(5, this.reconnectAttempt++));
    this.reconnectTimer = window.setTimeout(() => this.openSocket(), delay * (0.8 + Math.random() * 0.4));
  }

  private abandonSocket(ws: WebSocket): void {
    if (this.ws !== ws) return;
    // Browser close handshakes can wait on a dead network; do not wait for `close` to recover.
    this.ws = null;
    this.stopPing();
    if (this.openTimer !== null) window.clearTimeout(this.openTimer);
    this.openTimer = null;
    this.notifyStatus(false);
    ws.close();
    this.scheduleReconnect();
  }

  send(msg: ClientMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || this.ws.bufferedAmount > 128 * 1024) return false;
    try { this.ws.send(JSON.stringify(msg)); return true; } catch { return false; }
  }

  onMessage(cb: WsListener): () => void { this.msgListeners.add(cb); return () => this.msgListeners.delete(cb); }
  onStatus(cb: StatusListener): () => void { this.statusListeners.add(cb); return () => this.statusListeners.delete(cb); }
  getRttMs(): number | null { return this.rttMs; }

  /** Snapshot fallback until the first RTT-calibrated pong; independent of the device's wall clock. */
  observeServerTime(serverTs: number): void {
    if (this.serverPerfOffsetMs === null) this.serverPerfOffsetMs = serverTs - performance.now();
  }
  getServerNowMs(): number { return this.serverPerfOffsetMs === null ? Date.now() : performance.now() + this.serverPerfOffsetMs; }

  private startPing(): void {
    this.stopPing();
    const ping = () => {
      if (performance.now() - this.lastPongMs > 8000) {
        if (this.ws) this.abandonSocket(this.ws);
        return;
      }
      this.send({ type: 'ping', clientTs: performance.now() });
    };
    ping();
    this.pingTimer = window.setInterval(ping, 2000);
  }
  private stopPing(): void {
    if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
    this.pingTimer = null;
  }
  private notifyStatus(connected: boolean): void { for (const cb of this.statusListeners) cb(connected, this.rttMs); }
  dispose(): void {
    this.disposed = true;
    this.stopPing();
    if (this.openTimer !== null) window.clearTimeout(this.openTimer);
    if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
    this.openTimer = this.reconnectTimer = null;
    this.ws?.close();
  }
}
