import { describe, expect, it } from 'vitest';
import { ARENA_CONFIGS } from '@bot-break/shared';
import { MatchSimulation } from '../src/simulation.js';
import { evaluateTagCommand } from '../src/hit-resolver.js';

describe('Killhouse lower-row exposure', () => {
  it('keeps lower aim anchors above the baked sandbag tops, with two distinct rows', () => {
    const slots = ARENA_CONFIGS.tactical.slots!;
    const rear = slots.filter(s => s.depthLayer === 0), front = slots.filter(s => s.depthLayer === 1);
    expect(front).toHaveLength(4);
    for (const s of front) {
      expect(s.y).toBeLessThan(.655); // Real foreground alpha starts near 0.655H at these slots.
      expect(s.y).toBeGreaterThan(.62); // Preserve the front row below the mid-wall top/target row.
      expect(s.y - Math.max(...rear.map(s => s.y))).toBeGreaterThan(.2);
      expect(s.popDirection).toBe('up');
    }
  });
  it('spawns the actual simulation at the same raised coordinates and still accepts face hits', () => {
    const sim = new MatchSimulation(1000, 42); sim.setArena('tactical');
    const hidden = sim.getBots().find(b => b.slotId === 6)!;
    expect(hidden.popProgress).toBe(0);
    for (const time of [1100, 1200, 1300]) sim.step(time);
    const exposed = sim.getBots().find(b => b.slotId === 6)!;
    const slot = ARENA_CONFIGS.tactical.slots!.find(s => s.id === 6)!;
    expect(exposed.popProgress).toBe(1); expect(exposed.y).toBe(slot.y); expect(exposed.depthLayer).toBe(1);
    const args = { seatId: 'test', matchId: 'm', commandId: 'face-hit', x: exposed.x,
      y: exposed.y - 236 * slot.scale * .23 / 1080, nowMs: 2000, phase: 'playing' as const,
      activeMatchId: 'm', arenaId: 'tactical' as const, lastTagAtMs: 0, processedCommandIds: new Set<string>() };
    expect(evaluateTagCommand({ ...args, bots: [exposed] }).result).toBe('hit');
    expect(evaluateTagCommand({ ...args, bots: [hidden] }).result).toBe('miss');
  });
});
