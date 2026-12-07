import crypto from 'node:crypto';
import {
  AERIAL_LANE_ID,
  ARENA_CONFIGS,
  BELT_REVERSE_DURATION_MS,
  BOT_CONFIGS,
  BREACH_DRILL_DURATION_MS,
  BROADSIDE_VOLLEY_DURATION_MS,
  CARNIVAL_FRENZY_DURATION_MS,
  COUNTDOWN_MS,
  CRYO_GUST_DURATION_MS,
  getLaneYAtX,
  HIGH_NOON_DURATION_MS,
  HOLO_OVERDRIVE_DURATION_MS,
  MAX_CONCURRENT_BOTS,
  MIDNIGHT_HAUNT_DURATION_MS,
  NEON_GLITCH_DURATION_MS,
  OVERCLOCK_FEVER_DURATION_MS,
  POLLEN_BLOOM_DURATION_MS,
  RECALLED_ANIM_DURATION_MS,
  ROUND_DURATION_MS,
  TIME_FREEZE_DURATION_MS,
  WAVE_DURATION_MS,
  ZERO_G_DRIFT_DURATION_MS,
  type ArenaId,
  type BotEntity,
  type BotType,
  type CalibrationTarget,
  type MatchPhase,
  type PopupSlot,
  type StageEvent,
} from '@bot-break/shared';

interface InternalBot extends BotEntity {
  windupStartedAtMs?: number;
  switchedLanes?: boolean;
  popExposedUntilMs?: number;
  hasSwappedSlot?: boolean;
}

export interface SimulationEvents {
  phaseChangedTo?: MatchPhase;
  waveChangedTo?: 1 | 2 | 3;
  announcement?: { text: string; tone: 'info' | 'priority' | 'cleaner' | 'emp' | 'boost' };
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class MatchSimulation {
  private bots: InternalBot[] = [];
  private nextSpawnSeq = 1;
  private lastStepMs = Date.now();
  private lastSpawnMs = 0;

  private phase: MatchPhase = 'warmup';
  private phaseStartedAtMs = Date.now();
  private phaseEndsAtMs: number | undefined = undefined;
  private wave: 1 | 2 | 3 = 1;
  private soloPractice = false;
  private arenaId: ArenaId = 'depot';
  private waveSeed: number;
  private rng: () => number;

  private goldSpawnedInRound = 0;
  private lastBoosterSpawnMs = 0;
  private activeEvent: StageEvent | undefined = undefined;
  private freezeUntilMs = 0;
  private beltDirectionSign: 1 | -1 = 1;
  private nextStageEventAtMs = 0;
  private calibrationTarget: CalibrationTarget = { x: 0.5, y: 0.58 };
  private readonly slotCooldownUntilMs = new Map<number, number>();

  constructor(nowMs: number = Date.now(), seed: number = crypto.randomInt(1, 2_000_000_000)) {
    this.lastStepMs = nowMs;
    this.phaseStartedAtMs = nowMs;
    this.waveSeed = seed;
    this.rng = mulberry32(seed);
    this.seedWarmupBots(nowMs);
  }

  private isPopupArena(): boolean {
    return ARENA_CONFIGS[this.arenaId].mode === 'popup';
  }

  getArenaId(): ArenaId {
    return this.arenaId;
  }

  setArena(arenaId: ArenaId): void {
    const changed = this.arenaId !== arenaId;
    this.arenaId = arenaId;
    if (changed && this.phase === 'warmup') {
      this.activeEvent = undefined;
      this.beltDirectionSign = 1;
      this.freezeUntilMs = 0;
      this.slotCooldownUntilMs.clear();
      this.bots = [];
      this.seedWarmupBots(this.lastStepMs);
    }
  }

  getActiveEvent(nowMs: number = Date.now()): StageEvent | undefined {
    if (nowMs < this.freezeUntilMs) return { kind: 'time_freeze', label: '❄ TIME FREEZE · SLOW-MO!', endsAtMs: this.freezeUntilMs };
    if (this.activeEvent && nowMs < this.activeEvent.endsAtMs) {
      return this.activeEvent;
    }
    return undefined;
  }

  getBeltDirectionSign(): 1 | -1 {
    return this.beltDirectionSign;
  }

  isOverclockFever(nowMs: number = Date.now()): boolean {
    return (
      (this.activeEvent?.kind === 'overclock_fever' ||
        this.activeEvent?.kind === 'high_noon') &&
      nowMs < this.activeEvent.endsAtMs
    );
  }

  getPhase(): MatchPhase {
    return this.phase;
  }

  getWave(): 1 | 2 | 3 {
    return this.wave;
  }

  getPhaseEndsAtMs(): number | undefined {
    return this.phaseEndsAtMs;
  }

  getRemainingMs(nowMs: number = Date.now()): number {
    if (this.phase === 'countdown' || this.phase === 'playing') {
      if (this.phaseEndsAtMs === undefined) return 0;
      return Math.max(0, Math.round(this.phaseEndsAtMs - nowMs));
    }
    return 0;
  }

  isSoloPractice(): boolean {
    return this.soloPractice;
  }

  getWaveSeed(): number {
    return this.waveSeed;
  }

  getCalibrationTarget(): CalibrationTarget | undefined {
    return this.phase === 'warmup' ? this.calibrationTarget : undefined;
  }

  touchCalibrationTarget(nowMs: number): void {
    this.calibrationTarget = { ...this.calibrationTarget, lastTaggedAtMs: nowMs };
  }

  startCountdown(nowMs: number, solo: boolean, newSeed?: number): void {
    this.soloPractice = solo;
    if (newSeed !== undefined) {
      this.waveSeed = newSeed;
      this.rng = mulberry32(newSeed);
    }
    this.bots = [];
    this.slotCooldownUntilMs.clear();
    this.goldSpawnedInRound = 0;
    this.activeEvent = undefined;
    this.beltDirectionSign = 1;
    this.freezeUntilMs = 0;
    this.wave = 1;
    this.phase = 'countdown';
    this.phaseStartedAtMs = nowMs;
    this.phaseEndsAtMs = nowMs + COUNTDOWN_MS;
    this.lastStepMs = nowMs;
    this.lastSpawnMs = nowMs;
    this.lastBoosterSpawnMs = nowMs;
  }

  resetToWarmup(nowMs: number, newSeed?: number): void {
    this.soloPractice = false;
    if (newSeed !== undefined) {
      this.waveSeed = newSeed;
      this.rng = mulberry32(newSeed);
    }
    this.bots = [];
    this.slotCooldownUntilMs.clear();
    this.goldSpawnedInRound = 0;
    this.activeEvent = undefined;
    this.beltDirectionSign = 1;
    this.freezeUntilMs = 0;
    this.wave = 1;
    this.phase = 'warmup';
    this.phaseStartedAtMs = nowMs;
    this.phaseEndsAtMs = undefined;
    this.lastStepMs = nowMs;
    this.lastSpawnMs = nowMs;
    this.seedWarmupBots(nowMs);
  }

  private seedWarmupBots(nowMs: number): void {
    const arenaCfg = ARENA_CONFIGS[this.arenaId];
    if (this.isPopupArena()) {
      const slots = arenaCfg.slots ?? [];
      const picks = [1, 3, Math.min(6, Math.max(0, slots.length - 1))];
      picks.forEach((slotIdx, i) => {
        const slot = slots[slotIdx];
        if (slot) {
          const targetType = i === 1 ? 'range_bullseye' : arenaCfg.warmupBeltBot;
          this.spawnPopupTarget(targetType, slot, true, nowMs);
        }
      });
      this.spawnArcTarget(arenaCfg.warmupAerialBot, true);
      this.lastSpawnMs = nowMs;
      return;
    }
    const warmupXs = [0.22, 0.78, 0.50];
    arenaCfg.lanes.forEach((lane, idx) => {
      const x = warmupXs[idx % warmupXs.length];
      this.spawnBot(arenaCfg.warmupBeltBot, lane.id, x, true);
    });
    this.spawnBot(arenaCfg.warmupAerialBot, AERIAL_LANE_ID, 0.14, true);
    this.lastSpawnMs = nowMs;
  }

  private getFreeSlots(nowMs: number): PopupSlot[] {
    const slots = ARENA_CONFIGS[this.arenaId].slots ?? [];
    const occupied = new Set(
      this.bots.filter((b) => b.slotId !== undefined).map((b) => b.slotId!)
    );
    return slots.filter(
      (s) => !occupied.has(s.id) && (this.slotCooldownUntilMs.get(s.id) ?? 0) <= nowMs
    );
  }

  private spawnPopupTarget(
    type: BotType,
    slot: PopupSlot,
    practice: boolean,
    nowMs: number
  ): InternalBot {
    const cfg = BOT_CONFIGS[type];
    const maxHp = cfg.maxHp ?? 1;
    const baseDwell = practice
      ? 4500
      : type === 'range_duck' ||
          type === 'range_outlaw' ||
          type === 'range_gold' ||
          type === 'range_holo'
        ? 1680
        : type === 'range_armored'
          ? 2550
          : 2150;
    const waveTrim = practice ? 0 : (this.wave - 1) * 165;
    const dwellMs = Math.max(1100, (baseDwell - waveTrim) * (0.90 + this.rng() * 0.24));

    const bot: InternalBot = {
      id: `bot_${crypto.randomUUID().slice(0, 8)}`,
      type,
      laneId: slot.depthLayer,
      x: slot.x,
      y: slot.y,
      vx: 0,
      facing: 1,
      state: 'active',
      hp: maxHp > 1 ? maxHp : undefined,
      maxHp: maxHp > 1 ? maxHp : undefined,
      spawnSeq: this.nextSpawnSeq++,
      practice: practice || undefined,
      slotId: slot.id,
      popProgress: 0,
      popPhase: 'rising',
      popDirection: slot.popDirection,
      popScale: slot.scale,
      depthLayer: slot.depthLayer,
      popExposedUntilMs: nowMs + dwellMs,
    };
    this.bots.push(bot);
    return bot;
  }

  private spawnArcTarget(type: BotType, practice: boolean): InternalBot {
    const cfg = BOT_CONFIGS[type];
    const arenaCfg = ARENA_CONFIGS[this.arenaId];
    const fromLeft = this.rng() < 0.5;
    const dir: 1 | -1 = fromLeft ? 1 : -1;
    const startX = fromLeft ? -0.04 : 1.04;
    const startY = 0.36 + this.rng() * 0.12;
    const speedX =
      (type === 'range_clay' ? 0.25 : 0.17) *
      arenaCfg.speedMultiplier *
      (0.94 + this.rng() * 0.16);
    const arcVy = -(0.31 + this.rng() * 0.08);
    const maxHp = cfg.maxHp ?? 1;

    const bot: InternalBot = {
      id: `bot_${crypto.randomUUID().slice(0, 8)}`,
      type,
      laneId: AERIAL_LANE_ID,
      x: startX,
      y: startY,
      vx: speedX * dir,
      facing: dir,
      state: 'active',
      hp: maxHp > 1 ? maxHp : undefined,
      maxHp: maxHp > 1 ? maxHp : undefined,
      spawnSeq: this.nextSpawnSeq++,
      practice: practice || undefined,
      depthLayer: 2,
      arcVy,
    };
    this.bots.push(bot);
    return bot;
  }

  private spawnBot(
    type: BotType,
    laneId: number,
    startX: number,
    practice: boolean,
    opts?: { overrideDirection?: 1 | -1; startY?: number; targetY?: number }
  ): InternalBot {
    const cfg = BOT_CONFIGS[type];
    const arenaCfg = ARENA_CONFIGS[this.arenaId];
    const lanes = arenaCfg.lanes;
    const jitter = 0.90 + this.rng() * 0.22;
    const speed = cfg.speedX * arenaCfg.speedMultiplier * jitter;
    const isAerial = Boolean(cfg.aerial) || laneId === AERIAL_LANE_ID;
    const laneObj = lanes.find((l) => l.id === laneId) ?? lanes[laneId % lanes.length];

    const baseDir: 1 | -1 = isAerial
      ? startX <= 0.5
        ? 1
        : -1
      : ((laneObj.direction * this.beltDirectionSign) as 1 | -1);
    const direction = opts?.overrideDirection ?? baseDir;
    const y =
      opts?.startY ?? (isAerial ? arenaCfg.aerialLaneY : getLaneYAtX(laneObj, startX));
    const maxHp = cfg.maxHp ?? 1;

    const bot: InternalBot = {
      id: `bot_${crypto.randomUUID().slice(0, 8)}`,
      type,
      laneId: isAerial ? AERIAL_LANE_ID : laneObj.id,
      x: startX,
      y,
      targetY: opts?.targetY,
      vx: speed * direction,
      facing: direction,
      state: 'active',
      hp: maxHp > 1 ? maxHp : undefined,
      maxHp: maxHp > 1 ? maxHp : undefined,
      spawnSeq: this.nextSpawnSeq++,
      practice: practice || undefined,
    };
    this.bots.push(bot);
    return bot;
  }

  triggerStageEvent(nowMs: number): SimulationEvents['announcement'] | undefined {
    if (this.arenaId === 'carnival') {
      const free = this.getFreeSlots(nowMs);
      let spawned = 0;
      for (const slot of free) {
        if (spawned >= 3) break;
        this.spawnPopupTarget('range_duck', slot, false, nowMs);
        spawned++;
      }
      if (free.length > spawned && this.goldSpawnedInRound < (BOT_CONFIGS.range_gold.maxPerRound ?? 2)) {
        this.spawnPopupTarget('range_gold', free[spawned], false, nowMs);
        this.goldSpawnedInRound++;
      }
      this.activeEvent = {
        kind: 'carnival_frenzy',
        label: '🎪 PRIZE FRENZY!',
        endsAtMs: nowMs + CARNIVAL_FRENZY_DURATION_MS,
      };
      return {
        text: '🎪 PRIZE FRENZY! Tin Duck & Golden Trophy popup spree!',
        tone: 'boost',
      };
    }

    if (this.arenaId === 'saloon') {
      const free = this.getFreeSlots(nowMs);
      for (let i = 0; i < Math.min(2, free.length); i++) {
        this.spawnPopupTarget('range_outlaw', free[i], false, nowMs);
      }
      this.activeEvent = {
        kind: 'high_noon',
        label: '🤠 2× HIGH NOON!',
        endsAtMs: nowMs + HIGH_NOON_DURATION_MS,
      };
      return {
        text: '🤠 HIGH NOON! Rapid-draw Outlaws & 2× points on all hits!',
        tone: 'priority',
      };
    }

    if (this.arenaId === 'tactical') {
      const free = this.getFreeSlots(nowMs);
      const roster: BotType[] = ['range_armored', 'range_bullseye', 'range_armored', 'range_bullseye'];
      for (let i = 0; i < Math.min(roster.length, free.length); i++) {
        this.spawnPopupTarget(roster[i], free[i], false, nowMs);
      }
      this.activeEvent = {
        kind: 'breach_drill',
        label: '🎯 BREACH DRILL!',
        endsAtMs: nowMs + BREACH_DRILL_DURATION_MS,
      };
      return {
        text: '🎯 BREACH DRILL! Synchronized 4-target Armor & Bullseye volley!',
        tone: 'boost',
      };
    }

    if (this.arenaId === 'haunted') {
      const free = this.getFreeSlots(nowMs);
      for (let i = 0; i < Math.min(3, free.length); i++) {
        this.spawnPopupTarget('range_ghost', free[i], false, nowMs);
      }
      if (free.length >= 4) {
        this.spawnPopupTarget('range_mascot', free[3], false, nowMs);
      }
      this.activeEvent = {
        kind: 'midnight_haunt',
        label: '👻 MIDNIGHT HAUNT!',
        endsAtMs: nowMs + MIDNIGHT_HAUNT_DURATION_MS,
      };
      return {
        text: '👻 MIDNIGHT HAUNT! Phantom Targets spotted — watch out for Mascots!',
        tone: 'boost',
      };
    }

    if (this.arenaId === 'pirate') {
      const free = this.getFreeSlots(nowMs);
      for (let i = 0; i < Math.min(2, free.length); i++) {
        this.spawnPopupTarget('range_pirate', free[i], false, nowMs);
      }
      this.spawnArcTarget('range_clay', false);
      this.spawnArcTarget('range_clay', false);
      this.activeEvent = {
        kind: 'broadside_volley',
        label: '🏴‍☠️ BROADSIDE VOLLEY!',
        endsAtMs: nowMs + BROADSIDE_VOLLEY_DURATION_MS,
      };
      return {
        text: '🏴‍☠️ BROADSIDE VOLLEY! Corsair Boards + Twin Sky Clay Pigeons!',
        tone: 'boost',
      };
    }

    if (this.arenaId === 'holodeck') {
      const slots = ARENA_CONFIGS.holodeck.slots ?? [];
      for (const b of this.bots) {
        if (b.popProgress !== undefined && b.state === 'active') {
          const freeNow = this.getFreeSlots(nowMs);
          if (freeNow.length > 0) {
            const nextSlot = freeNow[Math.floor(this.rng() * freeNow.length)];
            b.slotId = nextSlot.id;
            b.laneId = nextSlot.depthLayer;
            b.x = nextSlot.x;
            b.y = nextSlot.y;
            b.depthLayer = nextSlot.depthLayer;
            b.popScale = nextSlot.scale;
            b.popDirection = nextSlot.popDirection;
          }
        }
      }
      const freeAfter = this.getFreeSlots(nowMs);
      for (let i = 0; i < Math.min(3, freeAfter.length); i++) {
        this.spawnPopupTarget('range_holo', freeAfter[i], false, nowMs);
      }
      if (slots.length > 0) {
        this.activeEvent = {
          kind: 'holo_overdrive',
          label: '🔮 HOLO-OVERDRIVE!',
          endsAtMs: nowMs + HOLO_OVERDRIVE_DURATION_MS,
        };
      }
      return {
        text: '🔮 HOLO-OVERDRIVE! Targets phase-swapped & Holo-Reticles (+3) active!',
        tone: 'boost',
      };
    }

    if (this.arenaId === 'depot') {
      this.beltDirectionSign = -1;
      for (const b of this.bots) {
        if (b.laneId !== AERIAL_LANE_ID && b.vx !== 0) {
          b.vx = -b.vx;
          b.facing = b.vx >= 0 ? 1 : -1;
        }
      }
      this.activeEvent = {
        kind: 'belt_reverse',
        label: '⇄ BELT REVERSAL!',
        endsAtMs: nowMs + BELT_REVERSE_DURATION_MS,
      };
      return {
        text: '⇄ CONVEYOR REVERSAL! Belts running backwards!',
        tone: 'boost',
      };
    }

    if (this.arenaId === 'cryo') {
      this.activeEvent = {
        kind: 'cryo_gust',
        label: '❄ CRYO GUST + DRONES!',
        endsAtMs: nowMs + CRYO_GUST_DURATION_MS,
      };
      this.spawnBot('hover_drone', AERIAL_LANE_ID, -0.04, false);
      this.spawnBot('hover_drone', AERIAL_LANE_ID, 1.04, false);
      return {
        text: '❄ CRYO GUST! Belts frosted + Aerial Drone Flurry!',
        tone: 'boost',
      };
    }

    if (this.arenaId === 'foundry') {
      this.activeEvent = {
        kind: 'overclock_fever',
        label: '🔥 2× OVERCLOCK FEVER!',
        endsAtMs: nowMs + OVERCLOCK_FEVER_DURATION_MS,
      };
      return {
        text: '🔥 OVERCLOCK FEVER! All recalls worth 2× points!',
        tone: 'priority',
      };
    }

    if (this.arenaId === 'neon') {
      const lanes = ARENA_CONFIGS.neon.lanes;
      for (const b of this.bots) {
        if (b.laneId !== AERIAL_LANE_ID && b.state === 'active') {
          const nextLane = lanes[Math.floor(this.rng() * lanes.length)] ?? lanes[0];
          const nextX = 0.18 + this.rng() * 0.64;
          b.laneId = nextLane.id;
          b.x = nextX;
          b.y = getLaneYAtX(nextLane, nextX);
          b.targetY = undefined;
        }
      }
      this.spawnBot('cyber_orb', AERIAL_LANE_ID, this.rng() < 0.5 ? -0.04 : 1.04, false);
      this.activeEvent = {
        kind: 'neon_glitch',
        label: '⚡ QUANTUM GLITCH!',
        endsAtMs: nowMs + NEON_GLITCH_DURATION_MS,
      };
      return {
        text: '⚡ QUANTUM GLITCH! Bots warped lanes + Holo-Sphere (+3)!',
        tone: 'boost',
      };
    }

    if (this.arenaId === 'greenhouse') {
      const lanes = ARENA_CONFIGS.greenhouse.lanes;
      this.spawnBot('sprout_bot', lanes[0].id, 0.04, false, { overrideDirection: 1 });
      this.spawnBot('sprout_bot', lanes[lanes.length - 1].id, 0.96, false, { overrideDirection: -1 });
      this.spawnBot('hover_drone', AERIAL_LANE_ID, -0.04, false);
      this.activeEvent = {
        kind: 'pollen_bloom',
        label: '🌿 BIO-BLOOM SWARM!',
        endsAtMs: nowMs + POLLEN_BLOOM_DURATION_MS,
      };
      return {
        text: '🌿 BIO-BLOOM SWARM! Bonus Planter-Bots + Sky Drone!',
        tone: 'boost',
      };
    }

    this.spawnBot('cyber_orb', AERIAL_LANE_ID, -0.04, false);
    this.activeEvent = {
      kind: 'zero_g_drift',
      label: '🚀 ZERO-G DRIFT!',
      endsAtMs: nowMs + ZERO_G_DRIFT_DURATION_MS,
    };
    return {
      text: '🚀 ZERO-G DRIFT! Low gravity float + Orbital Holo-Sphere!',
      tone: 'boost',
    };
  }

  activateTimeFreeze(nowMs: number): void {
    this.freezeUntilMs = nowMs + TIME_FREEZE_DURATION_MS;
  }

  sweepAllRogueTargets(seatId: string, nowMs: number): number {
    let swept = 0;
    for (let i = 0; i < this.bots.length; i++) {
      const b = this.bots[i];
      if (b.state !== 'active' && b.state !== 'windup' && b.state !== 'cracked') {
        continue;
      }
      if (b.popProgress !== undefined && b.popProgress < 0.45) {
        continue;
      }
      const cfg = BOT_CONFIGS[b.type];
      if (cfg.isDistractor || cfg.isBooster) continue;
      this.bots[i] = {
        ...b,
        hp: 0,
        state: 'recalled',
        vx: 0,
        recalledAtMs: nowMs,
        recalledBySeatId: seatId,
      };
      swept++;
    }
    return swept;
  }

  triggerMysterySurprise(
    nowMs: number
  ): 'jackpot' | 'rapid_fire' | 'stampede' | 'cat_parade' {
    const r = this.rng();
    if (r < 0.28) return 'jackpot';
    if (r < 0.56) return 'rapid_fire';
    if (r < 0.80) {
      if (this.isPopupArena()) {
        const free = this.getFreeSlots(nowMs);
        for (let i = 0; i < Math.min(3, free.length); i++) {
          this.spawnPopupTarget('range_bullseye', free[i], false, nowMs);
        }
        this.lastSpawnMs = nowMs;
        return 'stampede';
      }
      const lanes = ARENA_CONFIGS[this.arenaId].lanes;
      for (let i = 0; i < 3; i++) {
        const lane = lanes[i % lanes.length];
        const edge = i % 2 === 0 ? 0.04 : 0.96;
        const dir: 1 | -1 = edge < 0.5 ? 1 : -1;
        this.spawnBot('runner', lane.id, edge, false, { overrideDirection: dir });
      }
      this.lastSpawnMs = nowMs;
      return 'stampede';
    }
    if (this.isPopupArena()) {
      const free = this.getFreeSlots(nowMs);
      for (let i = 0; i < Math.min(2, free.length); i++) {
        this.spawnPopupTarget('range_mascot', free[i], false, nowMs);
      }
      return 'cat_parade';
    }
    const lanes = ARENA_CONFIGS[this.arenaId].lanes;
    const lane0 = lanes[0];
    const lane1 = lanes[Math.min(1, lanes.length - 1)];
    this.spawnBot('depot_cat', lane0.id, 0.06, false, { overrideDirection: 1 });
    this.spawnBot('depot_cat', lane1.id, 0.94, false, { overrideDirection: -1 });
    return 'cat_parade';
  }

  step(nowMs: number): SimulationEvents {
    const events: SimulationEvents = {};
    const dt = Math.min(0.1, Math.max(0, (nowMs - this.lastStepMs) / 1000));
    this.lastStepMs = nowMs;

    // Handle countdown -> playing transition
    if (this.phase === 'countdown' && this.phaseEndsAtMs !== undefined && nowMs >= this.phaseEndsAtMs) {
      this.phase = 'playing';
      this.phaseStartedAtMs = nowMs;
      this.phaseEndsAtMs = nowMs + ROUND_DURATION_MS;
      this.wave = 1;
      this.goldSpawnedInRound = 0;
      this.activeEvent = undefined;
      this.beltDirectionSign = 1;
      this.freezeUntilMs = 0;
      this.nextStageEventAtMs = nowMs + 22000;
      this.lastBoosterSpawnMs = nowMs - 4000;
      this.bots = [];
      this.slotCooldownUntilMs.clear();
      const arenaCfg = ARENA_CONFIGS[this.arenaId];
      if (this.isPopupArena()) {
        const free = this.getFreeSlots(nowMs);
        if (free[1]) this.spawnPopupTarget(arenaCfg.warmupBeltBot, free[1], false, nowMs);
        const firstRangeDist = arenaCfg.featuredDistractors[0] ?? 'range_civilian';
        if (free[5] ?? free[2]) {
          this.spawnPopupTarget(firstRangeDist, free[5] ?? free[2], false, nowMs);
        }
        this.spawnArcTarget(arenaCfg.warmupAerialBot, false);
      } else {
        const lanes = arenaCfg.lanes;
        const firstDistractor =
          this.arenaId === 'depot' ? 'cleaner' : arenaCfg.featuredDistractors[0] ?? 'cleaner';
        this.spawnBot(arenaCfg.warmupBeltBot, lanes[0].id, 0.08, false);
        this.spawnBot(firstDistractor, lanes[lanes.length - 1].id, 0.90, false);
        this.spawnBot(arenaCfg.warmupAerialBot, AERIAL_LANE_ID, 0.06, false);
      }
      this.lastSpawnMs = nowMs;
      events.phaseChangedTo = 'playing';
      events.waveChangedTo = 1;
      events.announcement = {
        text: `${arenaCfg.name.toUpperCase()} · ${arenaCfg.mechanicName}!`,
        tone: 'info',
      };
      return events;
    }

    if (this.phase === 'countdown' || this.phase === 'results') {
      return events;
    }

    if (this.phase === 'playing') {
      if (this.activeEvent && nowMs >= this.activeEvent.endsAtMs) {
        if (this.activeEvent.kind === 'belt_reverse') {
          this.beltDirectionSign = 1;
          for (const b of this.bots) {
            if (b.laneId !== AERIAL_LANE_ID && b.vx !== 0) {
              b.vx = -b.vx;
              b.facing = b.vx >= 0 ? 1 : -1;
            }
          }
        } else if (this.activeEvent.kind === 'zero_g_drift') {
          const lanes = ARENA_CONFIGS[this.arenaId].lanes;
          for (const b of this.bots) {
            if (b.laneId !== AERIAL_LANE_ID) {
              const laneObj = lanes.find((l) => l.id === b.laneId) ?? lanes[0];
              b.targetY = getLaneYAtX(laneObj, b.x);
            }
          }
        }
        this.activeEvent = undefined;
      }

      if (nowMs >= this.nextStageEventAtMs && nowMs - this.phaseStartedAtMs < ROUND_DURATION_MS - 6000) {
        events.announcement = this.triggerStageEvent(nowMs);
        this.nextStageEventAtMs = nowMs + 25000;
      }

      const elapsed = nowMs - this.phaseStartedAtMs;
      if (elapsed >= ROUND_DURATION_MS) {
        this.phase = 'results';
        this.phaseEndsAtMs = nowMs;
        this.activeEvent = undefined;
        this.beltDirectionSign = 1;
        this.freezeUntilMs = 0;
        events.phaseChangedTo = 'results';
        events.announcement = {
          text: 'SHIFT COMPLETE · Locking depot scoreboard!',
          tone: 'info',
        };
        return events;
      }

      const nextWave: 1 | 2 | 3 =
        elapsed < WAVE_DURATION_MS ? 1 : elapsed < WAVE_DURATION_MS * 2 ? 2 : 3;
      if (nextWave !== this.wave) {
        this.wave = nextWave;
        events.waveChangedTo = nextWave;
        if (nextWave === 2) {
          events.announcement = {
            text: 'WAVE 2 · Boosters, Armored Crates, Cats & EMP Cells!',
            tone: 'info',
          };
        } else if (nextWave === 3) {
          events.announcement = {
            text: 'FINAL WAVE · Priority Gold Returns (+3) & Mystery Surprises!',
            tone: 'priority',
          };
        }
      }
    }

    const arenaCfg = ARENA_CONFIGS[this.arenaId];
    const activeEventKind = this.getActiveEvent(nowMs)?.kind;
    const globalSpeedScale =
      activeEventKind === 'time_freeze'
        ? 0.30
        : activeEventKind === 'overclock_fever' || activeEventKind === 'high_noon'
          ? 1.42
          : 1.0;

    // Advance bots & boosters
    const kept: InternalBot[] = [];
    for (const bot of this.bots) {
      if (bot.state === 'recalled' || bot.state === 'moping') {
        if (
          bot.recalledAtMs !== undefined &&
          nowMs - bot.recalledAtMs >= RECALLED_ANIM_DURATION_MS
        ) {
          if (bot.slotId !== undefined) {
            this.slotCooldownUntilMs.set(bot.slotId, nowMs + 700);
          }
          continue;
        }
        kept.push(bot);
        continue;
      }

      if (bot.arcVy !== undefined) {
        bot.x += bot.vx * dt * globalSpeedScale;
        bot.y += bot.arcVy * dt * globalSpeedScale;
        bot.arcVy += 0.32 * dt * globalSpeedScale;
        if (bot.x < -0.12 || bot.x > 1.12 || bot.y < 0.01 || bot.y > 0.98) {
          continue;
        }
        kept.push(bot);
        continue;
      }

      if (bot.popProgress !== undefined) {
        const popScale = activeEventKind === 'time_freeze' ? 0.35 : 1.0;
        if (bot.popPhase === 'rising') {
          bot.popProgress = Math.min(1, bot.popProgress + (dt / 0.24) * popScale);
          if (bot.popProgress >= 1) {
            bot.popPhase = 'exposed';
          }
        } else if (bot.popPhase === 'exposed') {
          if (activeEventKind === 'time_freeze' && bot.popExposedUntilMs !== undefined) {
            bot.popExposedUntilMs += dt * 650;
          } else if (
            this.arenaId === 'holodeck' &&
            activeEventKind === 'holo_overdrive' &&
            !bot.hasSwappedSlot &&
            this.rng() < dt * 0.45
          ) {
            const free = this.getFreeSlots(nowMs);
            if (free.length > 0) {
              const nextSlot = free[Math.floor(this.rng() * free.length)];
              if (bot.slotId !== undefined) {
                this.slotCooldownUntilMs.set(bot.slotId, nowMs + 600);
              }
              bot.slotId = nextSlot.id;
              bot.laneId = nextSlot.depthLayer;
              bot.x = nextSlot.x;
              bot.y = nextSlot.y;
              bot.depthLayer = nextSlot.depthLayer;
              bot.popScale = nextSlot.scale;
              bot.popDirection = nextSlot.popDirection;
              bot.hasSwappedSlot = true;
            }
          }
          if (bot.popExposedUntilMs !== undefined && nowMs >= bot.popExposedUntilMs) {
            bot.popPhase = 'ducking';
          }
        } else {
          bot.popProgress = Math.max(0, bot.popProgress - (dt / 0.22) * popScale);
          if (bot.popProgress <= 0) {
            if (bot.slotId !== undefined) {
              this.slotCooldownUntilMs.set(bot.slotId, nowMs + 1350);
            }
            continue;
          }
        }
        kept.push(bot);
        continue;
      }

      const isBeltBot = bot.laneId !== AERIAL_LANE_ID;
      const laneSpeedScale =
        isBeltBot && activeEventKind === 'cryo_gust'
          ? 0.45
          : isBeltBot && activeEventKind === 'zero_g_drift'
            ? 0.78
            : globalSpeedScale;

      if (bot.type === 'skipper') {
        const windupMs = BOT_CONFIGS.skipper.windupMs ?? 450;
        if (
          bot.state === 'active' &&
          !bot.switchedLanes &&
          ((bot.facing === 1 && bot.x >= 0.36 && bot.x <= 0.62) ||
            (bot.facing === -1 && bot.x <= 0.64 && bot.x >= 0.38))
        ) {
          if (this.rng() < dt * 2.2) {
            const otherLanes = arenaCfg.lanes.filter((l) => l.id !== bot.laneId);
            const nextLane =
              otherLanes[Math.floor(this.rng() * otherLanes.length)] ?? arenaCfg.lanes[0];
            bot.state = 'windup';
            bot.windupStartedAtMs = nowMs;
            bot.targetY = getLaneYAtX(nextLane, bot.x);
            bot.laneId = nextLane.id;
            bot.switchedLanes = true;
          }
        }

        if (bot.state === 'windup' && bot.windupStartedAtMs !== undefined) {
          if (nowMs - bot.windupStartedAtMs >= windupMs) {
            bot.state = 'active';
          } else {
            bot.x += bot.vx * dt * 0.35 * laneSpeedScale;
            kept.push(bot);
            continue;
          }
        }
      }

      bot.x += bot.vx * dt * laneSpeedScale;
      if (bot.x < -0.1 || bot.x > 1.1) {
        continue;
      }

      const laneObj = isBeltBot
        ? arenaCfg.lanes.find((l) => l.id === bot.laneId) ?? arenaCfg.lanes[0]
        : undefined;

      if (bot.targetY !== undefined && laneObj) {
        const destY = getLaneYAtX(laneObj, bot.x);
        bot.targetY = destY;
        const stepY = 0.78 * dt;
        if (Math.abs(bot.y - destY) <= 0.012) {
          bot.y = destY;
          bot.targetY = undefined;
        } else if (bot.y < destY) {
          bot.y = Math.min(destY, bot.y + stepY);
        } else {
          bot.y = Math.max(destY, bot.y - stepY);
        }
      } else if (isBeltBot && activeEventKind === 'zero_g_drift' && laneObj) {
        const tSec = nowMs / 1000;
        const laneY = getLaneYAtX(laneObj, bot.x);
        bot.y = Math.max(
          0.20,
          Math.min(0.86, laneY - 0.04 + Math.sin(tSec * 2.8 + bot.spawnSeq) * 0.045)
        );
      } else if (isBeltBot && laneObj) {
        bot.y = getLaneYAtX(laneObj, bot.x);
      } else if (
        bot.type === 'hover_drone' ||
        bot.type === 'cyber_orb' ||
        BOT_CONFIGS[bot.type].isBooster
      ) {
        const tSec = nowMs / 1000;
        const isBooster = Boolean(BOT_CONFIGS[bot.type].isBooster);
        const baseY = isBooster ? 0.28 : arenaCfg.aerialLaneY;
        const amp = isBooster ? 0.055 : bot.type === 'cyber_orb' ? 0.068 : 0.042;
        const freq = bot.type === 'cyber_orb' ? 4.2 : 3.6;
        bot.y = Math.max(
          0.14,
          Math.min(0.44, baseY + Math.sin(tSec * freq + bot.spawnSeq) * amp)
        );
      }
      kept.push(bot);
    }
    this.bots = kept;

    // Spawn logic
    const liveTargets = this.bots.filter(
      (b) => b.state === 'active' || b.state === 'windup' || b.state === 'cracked'
    );
    if (this.phase === 'warmup') {
      if (this.isPopupArena()) {
        const popupLive = liveTargets.filter((b) => b.popProgress !== undefined);
        const aerialLive = liveTargets.filter((b) => b.arcVy !== undefined);
        if (nowMs - this.lastSpawnMs >= 950) {
          if (aerialLive.length === 0) {
            this.spawnArcTarget(arenaCfg.warmupAerialBot, true);
            this.lastSpawnMs = nowMs;
          } else if (popupLive.length < 3) {
            const free = this.getFreeSlots(nowMs);
            if (free.length > 0) {
              const slot = free[Math.floor(this.rng() * free.length)];
              const type = this.rng() < 0.45 ? 'range_bullseye' : arenaCfg.warmupBeltBot;
              this.spawnPopupTarget(type, slot, true, nowMs);
              this.lastSpawnMs = nowMs;
            }
          }
        }
        return events;
      }

      const conveyorLive = liveTargets.filter((b) => b.laneId !== AERIAL_LANE_ID);
      const aerialLive = liveTargets.filter((b) => b.laneId === AERIAL_LANE_ID);
      if (nowMs - this.lastSpawnMs >= 1300) {
        if (aerialLive.length === 0) {
          const goRight = this.rng() < 0.5;
          this.spawnBot(arenaCfg.warmupAerialBot, AERIAL_LANE_ID, goRight ? -0.05 : 1.05, true);
          this.lastSpawnMs = nowMs;
        } else if (conveyorLive.length < arenaCfg.lanes.length) {
          let chosen = arenaCfg.lanes[0];
          let minCount = Infinity;
          for (const lane of arenaCfg.lanes) {
            const c = conveyorLive.filter((b) => b.laneId === lane.id).length;
            if (c < minCount) {
              minCount = c;
              chosen = lane;
            }
          }
          const dir = (chosen.direction * this.beltDirectionSign) as 1 | -1;
          const startX = dir === 1 ? -0.05 : 1.05;
          this.spawnBot(arenaCfg.warmupBeltBot, chosen.id, startX, true);
          this.lastSpawnMs = nowMs;
        }
      }
      return events;
    }

    // Playing phase booster spawning (1 floating booster every ~15s if none active)
    const liveBoosters = liveTargets.filter((b) => BOT_CONFIGS[b.type].isBooster).length;
    if (liveBoosters === 0 && nowMs - this.lastBoosterSpawnMs >= 15000) {
      const boosterTypes: BotType[] = [
        'boost_double',
        'boost_magnet',
        'boost_freeze',
        'mystery_box',
      ];
      const bType = boosterTypes[Math.floor(this.rng() * boosterTypes.length)];
      if (this.isPopupArena()) {
        this.spawnArcTarget(bType, false);
      } else {
        const goRight = this.rng() < 0.5;
        this.spawnBot(bType, AERIAL_LANE_ID, goRight ? -0.05 : 1.05, false);
      }
      this.lastBoosterSpawnMs = nowMs;
    }

    // Playing phase bot spawning
    const maxAllowed = (this.wave === 1 ? 3 : MAX_CONCURRENT_BOTS) + arenaCfg.maxConcurrentBonus;
    const spawnGapMs = this.wave === 1 ? 1150 : this.wave === 2 ? 960 : 860;

    if (liveTargets.length < maxAllowed && nowMs - this.lastSpawnMs >= spawnGapMs) {
      const botType = this.pickNextBotType(liveTargets, nowMs);
      const isAerial = Boolean(BOT_CONFIGS[botType].aerial);
      if (this.isPopupArena()) {
        if (isAerial) {
          this.spawnArcTarget(botType, false);
          this.lastSpawnMs = nowMs;
        } else {
          const free = this.getFreeSlots(nowMs);
          if (free.length > 0) {
            const slot = free[Math.floor(this.rng() * free.length)];
            this.spawnPopupTarget(botType, slot, false, nowMs);
            this.lastSpawnMs = nowMs;
          }
        }
      } else if (isAerial) {
        const goRight = this.rng() < 0.5;
        this.spawnBot(botType, AERIAL_LANE_ID, goRight ? -0.05 : 1.05, false);
        this.lastSpawnMs = nowMs;
      } else {
        const beltLive = liveTargets.filter((b) => b.laneId !== AERIAL_LANE_ID);
        let chosen = arenaCfg.lanes[0];
        let minCount = Infinity;
        for (const lane of arenaCfg.lanes) {
          const c = beltLive.filter((b) => b.laneId === lane.id).length;
          if (c < minCount) {
            minCount = c;
            chosen = lane;
          }
        }
        const ports = arenaCfg.launchPortsX;
        if (ports && ports.length > 0 && this.rng() < 0.36) {
          // Arena launch hatch / smelter shaft / quantum gate ejection from mid-arena port
          const shaftX = ports[Math.floor(this.rng() * ports.length)];
          const dir: 1 | -1 = this.rng() < 0.5 ? 1 : -1;
          this.spawnBot(botType, chosen.id, shaftX, false, {
            overrideDirection: dir,
            startY: arenaCfg.launchPortStartY ?? 0.58,
            targetY: getLaneYAtX(chosen, shaftX),
          });
        } else {
          const dir = (chosen.direction * this.beltDirectionSign) as 1 | -1;
          const startX = dir === 1 ? -0.05 : 1.05;
          this.spawnBot(botType, chosen.id, startX, false);
        }
        this.lastSpawnMs = nowMs;
      }

      if (botType === 'gold_return' || botType === 'range_gold') {
        this.goldSpawnedInRound++;
        events.announcement = {
          text:
            botType === 'range_gold'
              ? 'GOLDEN TROPHY TARGET (+3) POPPED UP!'
              : 'PRIORITY GOLD RETURN (+3) ON CONVEYOR!',
          tone: 'priority',
        };
      }
    }

    return events;
  }

  private pickNextBotType(liveTargets: readonly InternalBot[], nowMs: number): BotType {
    const arenaCfg = ARENA_CONFIGS[this.arenaId];
    const isPopup = this.isPopupArena();
    const distractorCount = liveTargets.filter((b) => BOT_CONFIGS[b.type].isDistractor).length;
    const liveDistractorTypes = new Set(
      liveTargets.filter((b) => BOT_CONFIGS[b.type].isDistractor).map((b) => b.type)
    );
    const goldType: BotType = isPopup ? 'range_gold' : 'gold_return';
    const armoredType: BotType = isPopup ? 'range_armored' : 'armored_crate';
    const goldCount = liveTargets.filter((b) => b.type === goldType).length;
    const aerialCount = liveTargets.filter(
      (b) => Boolean(BOT_CONFIGS[b.type].aerial) && !BOT_CONFIGS[b.type].isBooster
    ).length;
    const armoredCount = liveTargets.filter((b) => b.type === armoredType).length;
    const elapsed = nowMs - this.phaseStartedAtMs;

    // Guarantee up to 2 Gold targets in Wave 3
    if (
      this.wave === 3 &&
      goldCount === 0 &&
      this.goldSpawnedInRound < (BOT_CONFIGS[goldType].maxPerRound ?? 2)
    ) {
      if (
        (this.goldSpawnedInRound === 0 && elapsed >= 63000) ||
        (this.goldSpawnedInRound === 1 && elapsed >= 75000) ||
        this.rng() < 0.25
      ) {
        return goldType;
      }
    }

    const r = this.rng();

    // Distractor pool (keep at most 2 distractors live at once so screen stays target-rich)
    if (distractorCount < 2 && r < 0.27) {
      if (this.wave === 1) {
        const w1Type: BotType = isPopup
          ? this.arenaId === 'haunted'
            ? 'range_mascot'
            : 'range_civilian'
          : this.arenaId === 'greenhouse'
            ? 'depot_cat'
            : 'cleaner';
        if (!liveDistractorTypes.has(w1Type)) {
          return w1Type;
        }
      } else {
        const unused = arenaCfg.featuredDistractors.filter((d) => !liveDistractorTypes.has(d));
        const pool = unused.length > 0 ? unused : arenaCfg.featuredDistractors;
        return pool[Math.floor(this.rng() * pool.length)];
      }
    }

    // Arena-curated target roster (avoid duplicate armored targets in Wave 1 or >2 aerials simultaneously)
    const eligibleTargets = arenaCfg.featuredTargets.filter((t) => {
      if (this.wave === 1 && t === armoredType) return false;
      if (t === armoredType && armoredCount >= 2) return false;
      if (BOT_CONFIGS[t].aerial && aerialCount >= 2) return false;
      return true;
    });
    const targetPool = eligibleTargets.length > 0 ? eligibleTargets : [arenaCfg.warmupBeltBot];
    return targetPool[Math.floor(this.rng() * targetPool.length)];
  }

  markBotTagged(botId: string, seatId: string, nowMs: number): InternalBot | undefined {
    const idx = this.bots.findIndex(
      (b) =>
        b.id === botId &&
        (b.state === 'active' || b.state === 'windup' || b.state === 'cracked')
    );
    if (idx === -1) return undefined;
    const current = this.bots[idx];
    const currentHp = current.hp ?? 1;

    if (currentHp > 1) {
      const cracked: InternalBot = {
        ...current,
        hp: currentHp - 1,
        state: 'cracked',
      };
      this.bots[idx] = cracked;
      return cracked;
    }

    const isDistractor = Boolean(BOT_CONFIGS[current.type].isDistractor);
    const nextState = isDistractor ? 'moping' : 'recalled';
    const updated: InternalBot = {
      ...current,
      hp: 0,
      state: nextState,
      vx: 0,
      arcVy: undefined,
      recalledAtMs: nowMs,
      recalledBySeatId: seatId,
    };
    this.bots[idx] = updated;
    return updated;
  }

  getBots(): readonly BotEntity[] {
    return this.bots.map(
      ({
        windupStartedAtMs: _w,
        switchedLanes: _s,
        popExposedUntilMs: _p,
        hasSwappedSlot: _h,
        ...pub
      }) => pub
    );
  }
}
