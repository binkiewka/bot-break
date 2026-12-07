import type { BotEntity } from '@bot-break/shared';

/** One-snapshot render delay. Never extrapolate authoritative targets through cover/effects. */
export class SnapshotBuffer {
  private previous = new Map<string, BotEntity>();
  private latest: readonly BotEntity[] = [];
  private receivedAtMs = 0;
  private intervalMs = 33;
  private streamId = '';

  push(bots: readonly BotEntity[], receivedAtMs: number, streamId: string): void {
    const gap = receivedAtMs - this.receivedAtMs;
    const reset = streamId !== this.streamId || gap > 250 || gap <= 0;
    this.previous = reset ? new Map() : new Map(this.latest.map(b => [b.id, b]));
    this.intervalMs = reset ? 33 : Math.max(16, Math.min(100, gap));
    this.latest = bots;
    this.receivedAtMs = receivedAtMs;
    this.streamId = streamId;
  }

  sample(nowMs: number): readonly BotEntity[] {
    const alpha = Math.max(0, Math.min(1, (nowMs - this.receivedAtMs) / this.intervalMs));
    return this.latest.map(bot => {
      const before = this.previous.get(bot.id);
      if (!before || before.state !== bot.state || before.slotId !== bot.slotId ||
          Math.hypot(before.x - bot.x, before.y - bot.y) > 0.12) return bot;
      return { ...bot, x: before.x + (bot.x - before.x) * alpha,
        y: before.y + (bot.y - before.y) * alpha,
        popProgress: bot.popProgress !== undefined && before.popProgress !== undefined
          ? before.popProgress + (bot.popProgress - before.popProgress) * alpha : bot.popProgress };
    });
  }

  isStale(nowMs: number): boolean {
    return this.receivedAtMs > 0 && nowMs - this.receivedAtMs > 2000;
  }
}
