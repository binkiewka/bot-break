// Numerical/contract coverage; deliberately not a frame-rate or visual benchmark.
import assert from 'node:assert/strict';
import { ARENA_CONFIGS, ServerMessageSchema } from '../shared/dist/index.js';
import { MatchSimulation } from '../server/dist/simulation.js';
let snapshots = 0;
for (const arenaId of Object.keys(ARENA_CONFIGS)) for (const seed of [1, 42, 1729]) {
  const sim = new MatchSimulation(1000, seed); sim.setArena(arenaId); sim.startCountdown(1000, true, seed);
  let freezeInjected = false;
  for (let now = 4000; now <= 95000; now += 33) {
    sim.step(now);
    if (now >= 27000 && !freezeInjected) { sim.activateTimeFreeze(now); freezeInjected = true; }
    const parsed = ServerMessageSchema.safeParse({ type: 'snapshot', serverTs: now, matchId: 'probe', phase: sim.getPhase(),
      remainingMs: sim.getRemainingMs(now), wave: sim.getWave(), soloPractice: true, arenaId,
      tournamentStage: 0, tournamentTotalStages: 6, activeEvent: sim.getActiveEvent(now),
      beltDirectionSign: sim.getBeltDirectionSign(), bots: sim.getBots(), scores: {}, calibrationTarget: sim.getCalibrationTarget() });
    assert.ok(parsed.success, `${arenaId}/${seed}/${now}: ${parsed.error}`); snapshots++;
  }
  assert.equal(sim.getPhase(), 'results');
  assert.equal(sim.getBeltDirectionSign(), 1);
}
console.log(JSON.stringify({ arenas: 12, seeds: 3, snapshots, freezeOverlapIncluded: true, passed: true }, null, 2));
