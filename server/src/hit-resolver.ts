import {
  AERIAL_LANE_ID,
  ARENA_CONFIGS,
  aspectCorrectedDistance,
  BOT_CONFIGS,
  isLaneOccludedAtX,
  RECALLED_TAKEN_WINDOW_MS,
  TAG_COOLDOWN_MS,
  type ArenaId,
  type BotEntity,
  type CalibrationTarget,
  type MatchPhase,
  type TagResult,
} from '@bot-break/shared';

export interface HitEvalInput {
  readonly seatId: string;
  readonly matchId: string;
  readonly commandId: string;
  readonly x: number;
  readonly y: number;
  readonly nowMs: number;
  readonly phase: MatchPhase;
  readonly activeMatchId: string;
  readonly arenaId?: ArenaId;
  readonly lastTagAtMs: number;
  readonly jammedUntilMs?: number;
  readonly cooldownMs?: number;
  readonly scoreMultiplier?: number;
  readonly processedCommandIds: Set<string>;
  readonly bots: readonly BotEntity[];
  readonly calibrationTarget?: CalibrationTarget;
}

export interface HitEvalOutput {
  readonly result: TagResult;
  readonly targetBot?: BotEntity;
  readonly hitCalibrationTarget?: boolean;
  readonly cracked?: boolean;
  readonly jamDurationMs?: number;
  readonly pointsDelta: number;
  readonly practice: boolean;
  readonly countCooldown: boolean;
}

function getBotRenderLayer(bot: BotEntity, arenaId: ArenaId): number {
  if (bot.depthLayer !== undefined) {
    return bot.depthLayer;
  }
  const cfg = BOT_CONFIGS[bot.type];
  if (Boolean(cfg.aerial) || Boolean(cfg.isBooster) || bot.laneId === AERIAL_LANE_ID) {
    return 2;
  }
  const lane = ARENA_CONFIGS[arenaId].lanes.find((l) => l.id === bot.laneId);
  return lane?.renderLayer ?? 0;
}

function isBotOccluded(bot: BotEntity, arenaId: ArenaId): boolean {
  if (bot.popProgress !== undefined) {
    return bot.popProgress < 0.45;
  }
  const cfg = BOT_CONFIGS[bot.type];
  if (Boolean(cfg.aerial) || Boolean(cfg.isBooster) || bot.laneId === AERIAL_LANE_ID) {
    return false;
  }
  const lane = ARENA_CONFIGS[arenaId].lanes.find((l) => l.id === bot.laneId);
  return lane ? isLaneOccludedAtX(lane, bot.x) : false;
}

/**
 * Pure, deterministic front-to-back hit resolver for a single Tag command.
 * Higher renderLayer (upper crossing overpass / aerial) wins ties, then higher Y, then newer spawnSeq.
 */
export function evaluateTagCommand(input: HitEvalInput): HitEvalOutput {
  if (input.matchId !== input.activeMatchId) {
    return { result: 'rejected', pointsDelta: 0, practice: false, countCooldown: false };
  }

  if (input.phase !== 'warmup' && input.phase !== 'playing') {
    return { result: 'rejected', pointsDelta: 0, practice: false, countCooldown: false };
  }

  if (
    !Number.isFinite(input.x) ||
    !Number.isFinite(input.y) ||
    input.x < 0 ||
    input.x > 1 ||
    input.y < 0 ||
    input.y > 1
  ) {
    return { result: 'rejected', pointsDelta: 0, practice: false, countCooldown: false };
  }

  if (input.processedCommandIds.has(input.commandId)) {
    return { result: 'rejected', pointsDelta: 0, practice: false, countCooldown: false };
  }

  if (input.jammedUntilMs !== undefined && input.nowMs < input.jammedUntilMs) {
    return { result: 'jammed', pointsDelta: 0, practice: false, countCooldown: false };
  }

  const effectiveCooldown = input.cooldownMs ?? TAG_COOLDOWN_MS;
  if (input.nowMs - input.lastTagAtMs < effectiveCooldown) {
    return { result: 'cooldown', pointsDelta: 0, practice: false, countCooldown: false };
  }

  const isWarmup = input.phase === 'warmup';
  const mult = Math.max(1, input.scoreMultiplier ?? 1);
  const arenaId: ArenaId = input.arenaId ?? 'depot';

  // Deterministic front-to-back ordering: higher renderLayer first, then higher Y, then newer spawnSeq
  const ordered = [...input.bots].sort((a, b) => {
    const layerDiff = getBotRenderLayer(b, arenaId) - getBotRenderLayer(a, arenaId);
    if (layerDiff !== 0) return layerDiff;
    if (b.y !== a.y) return b.y - a.y;
    return b.spawnSeq - a.spawnSeq;
  });

  // 1. Check targetable bots ('active', 'windup', or 'cracked')
  for (const bot of ordered) {
    if (bot.state !== 'active' && bot.state !== 'windup' && bot.state !== 'cracked') {
      continue;
    }
    if (isBotOccluded(bot, arenaId)) {
      continue;
    }
    const cfg = BOT_CONFIGS[bot.type];
    const dist = aspectCorrectedDistance(input.x, input.y, bot.x, bot.y);
    const hitRadius = cfg.hitRadiusY * (bot.popScale ?? 1.0);
    if (dist <= hitRadius) {
      if (cfg.isBooster) {
        return {
          result: 'hit',
          targetBot: bot,
          pointsDelta: 0,
          practice: isWarmup,
          countCooldown: true,
        };
      }
      const currentHp = bot.hp ?? cfg.maxHp ?? 1;
      if ((cfg.maxHp ?? 1) > 1 && currentHp > 1) {
        return {
          result: 'hit',
          targetBot: bot,
          cracked: true,
          pointsDelta: 0,
          practice: isWarmup,
          countCooldown: true,
        };
      }
      const jamDurationMs =
        !isWarmup && cfg.jamDurationMs ? cfg.jamDurationMs : undefined;
      const basePts = isWarmup ? 0 : cfg.points;
      const scaledPts = basePts > 0 ? basePts * mult : basePts;
      return {
        result: 'hit',
        targetBot: bot,
        jamDurationMs,
        pointsDelta: scaledPts,
        practice: isWarmup,
        countCooldown: true,
      };
    }
  }

  // 2. Check warm-up calibration bullseye target if present
  if (isWarmup && input.calibrationTarget) {
    const dist = aspectCorrectedDistance(
      input.x,
      input.y,
      input.calibrationTarget.x,
      input.calibrationTarget.y
    );
    if (dist <= 0.072) {
      return {
        result: 'hit',
        hitCalibrationTarget: true,
        pointsDelta: 0,
        practice: true,
        countCooldown: true,
      };
    }
  }

  // 3. Check recently recalled/moping bots so racing players get 'taken' (0 penalty, even on Cleaner!)
  for (const bot of ordered) {
    if (bot.state !== 'recalled' && bot.state !== 'moping') continue;
    if (isBotOccluded(bot, arenaId)) continue;
    if (bot.recalledAtMs === undefined) continue;
    if (input.nowMs - bot.recalledAtMs > RECALLED_TAKEN_WINDOW_MS) continue;
    const cfg = BOT_CONFIGS[bot.type];
    const dist = aspectCorrectedDistance(input.x, input.y, bot.x, bot.y);
    if (dist <= cfg.hitRadiusY * (bot.popScale ?? 1.0) * 1.15) {
      return {
        result: 'taken',
        targetBot: bot,
        pointsDelta: 0,
        practice: isWarmup,
        countCooldown: true,
      };
    }
  }

  return {
    result: 'miss',
    pointsDelta: 0,
    practice: isWarmup,
    countCooldown: true,
  };
}
