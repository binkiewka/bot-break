import {
  assetUrl,
  AERIAL_LANE_ID,
  ARENA_CONFIGS,
  BOT_CONFIGS,
  getLaneYAtX,
  RECALLED_ANIM_DURATION_MS,
  STAGE_HEIGHT,
  STAGE_WIDTH,
  THEME_ARENA_ORDER,
  type ArenaId,
  type BotEntity,
  type BotType,
  type CalibrationTarget,
  type PlayerIdentity,
  type StageEvent,
  type ThemeId,
} from '@bot-break/shared';
import { DepotAtmosphere } from './DepotAtmosphere.js';
import { t } from '../shared/i18n.js';
import { renderCursors, type RenderCursor } from './CursorLayer.js';

export interface ActiveVfxEffect {
  id: string;
  kind:
    | 'pulse'
    | 'hit'
    | 'miss'
    | 'taken'
    | 'cleaner_mope'
    | 'armor_crack'
    | 'emp_jam'
    | 'boost_pop';
  x: number;
  y: number;
  color: string;
  startedAtMs: number;
  durationMs: number;
  label?: string;
}

interface SheetAnimDef {
  start: number;
  count: number;
  fps: number;
  loop?: boolean;
}

interface BotSheetMeta {
  frameWidth: number;
  frameHeight: number;
  cols: number;
  rows: number;
  animations: Record<string, SheetAnimDef>;
}

interface LoadedBotSheet {
  image: HTMLImageElement;
  meta: BotSheetMeta;
}

interface LoadedArenaImages {
  base: HTMLImageElement;
  mid?: HTMLImageElement;
  fg: HTMLImageElement;
}

export class ArenaRenderer {
  private readonly arenas = new Map<ArenaId, LoadedArenaImages>();
  private currentArenaId: ArenaId = 'depot';
  private readonly botSheets = new Map<BotType, LoadedBotSheet>();
  private vfxPulse: HTMLImageElement | null = null;
  private vfxHit: HTMLImageElement | null = null;
  private vfxMiss: HTMLImageElement | null = null;
  private vfxGoldAura: HTMLImageElement | null = null;
  private vfxCleanerMope: HTMLImageElement | null = null;
  private readonly tintedPulseCache = new Map<string, HTMLCanvasElement>();
  private readonly loadedThemes = new Set<ThemeId>();
  private readonly themePromises = new Map<ThemeId, Promise<void>>();
  private readonly arenaPromises = new Map<ArenaId, Promise<void>>();
  private commonPromise: Promise<void> | null = null;
  private loadError: string | null = null;
  private readonly readyListeners = new Set<() => void>();

  onReadyChange(cb: () => void): () => void {
    this.readyListeners.add(cb);
    return () => this.readyListeners.delete(cb);
  }

  private notifyReadyChange(): void {
    for (const cb of this.readyListeners) {
      try {
        cb();
      } catch {
        // ignore listener errors
      }
    }
  }

  isArenaReady(arenaId: ArenaId = this.currentArenaId): boolean {
    return this.arenas.has(arenaId) && this.loadedThemes.has(ARENA_CONFIGS[arenaId].theme);
  }

  getLoadError(): string | null { return this.loadError; }
  async retryAssets(): Promise<void> {
    try {
      await this.loadAssets(this.currentArenaId);
      this.loadError = null;
      this.notifyReadyChange();
    } catch (error) {
      this.loadError = String(error);
      this.notifyReadyChange();
      throw error;
    }
  }

  private readonly atmosphere = new DepotAtmosphere();

  setArena(arenaId: ArenaId): void {
    const changed = this.currentArenaId !== arenaId;
    if (changed) this.loadError = null;
    this.currentArenaId = arenaId;
    if (changed) this.notifyReadyChange();
    if (this.loadError) return; // A failed request is retried by the user, not at snapshot frequency.
    void this.loadAssets(arenaId)
      .then(() => {
        this.notifyReadyChange();
      })
      .catch(error => {
        if (this.currentArenaId === arenaId) {
          this.loadError = String(error);
          this.notifyReadyChange();
        }
      });
  }

  /** Preload an upcoming arena (e.g. next tour shift) without switching active arena or surfacing preload errors. */
  preloadArena(arenaId: ArenaId): void {
    if (this.isArenaReady(arenaId)) return;
    void this.loadAssets(arenaId)
      .then(() => {
        this.notifyReadyChange();
      })
      .catch(() => {
        // Silent background preload failure: selecting the arena later retries and surfaces errors cleanly.
      });
  }

  private loadImage(src: string): Promise<HTMLImageElement> {
    return new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Failed to load ${src}`));
      img.src = src;
    });
  }

  private async loadBotSheet(type: BotType): Promise<[BotType, LoadedBotSheet]> {
    const stem = type === 'runner' ? 'runner_expressive' : type;
    const [image, meta] = await Promise.all([
      this.loadImage(assetUrl(`/assets/${stem}_sheet.png`)),
      fetch(assetUrl(`/assets/${stem}_sheet.json`)).then((r) => {
        if (!r.ok) throw new Error(`Failed to load ${stem} metadata`);
        return r.json() as Promise<BotSheetMeta>;
      }),
    ]);
    return [type, { image, meta }];
  }

  private async loadArenaImages(id: ArenaId): Promise<[ArenaId, LoadedArenaImages]> {
    const cfg = ARENA_CONFIGS[id];
    const [base, mid, fg] = await Promise.all([
      this.loadImage(cfg.baseAsset),
      cfg.midAsset ? this.loadImage(cfg.midAsset) : Promise.resolve(undefined),
      this.loadImage(cfg.fgAsset),
    ]);
    return [id, { base, mid, fg }];
  }

  async ensureThemeLoaded(themeId: ThemeId): Promise<void> {
    if (this.loadedThemes.has(themeId)) return;
    const existing = this.themePromises.get(themeId);
    if (existing) return existing;

    const promise = (async () => {
      const botTypes: readonly BotType[] =
        themeId === 'depot'
          ? [
              'runner',
              'skipper',
              'hover_drone',
              'armored_crate',
              'gold_return',
              'cryo_bot',
              'forge_bot',
              'cyber_orb',
              'sprout_bot',
              'cleaner',
              'depot_cat',
              'battery_bot',
              'boost_double',
              'boost_magnet',
              'boost_freeze',
              'mystery_box',
            ]
          : [
              'range_bullseye',
              'range_duck',
              'range_outlaw',
              'range_armored',
              'range_clay',
              'range_gold',
              'range_ghost',
              'range_pirate',
              'range_holo',
              'range_civilian',
              'range_mascot',
              'range_bomb',
              'boost_double',
              'boost_magnet',
              'boost_freeze',
              'mystery_box',
            ];

      // Commit each sprite as it arrives; a retry requests only the failed files.
      await Promise.all(botTypes.filter(bt => !this.botSheets.has(bt)).map(async bt => {
        const [type, sheet] = await this.loadBotSheet(bt);
        this.botSheets.set(type, sheet);
      }));
      this.loadedThemes.add(themeId);
    })().catch((err) => {
      this.themePromises.delete(themeId);
      throw err;
    });

    this.themePromises.set(themeId, promise);
    return promise;
  }

  private ensureArenaLoaded(arenaId: ArenaId): Promise<void> {
    if (this.arenas.has(arenaId)) return Promise.resolve();
    const existing = this.arenaPromises.get(arenaId);
    if (existing) return existing;
    const promise = this.loadArenaImages(arenaId).then(([id, images]) => {
      this.arenas.set(id, images);
    }).catch(error => { this.arenaPromises.delete(arenaId); throw error; });
    this.arenaPromises.set(arenaId, promise);
    return promise;
  }

  async loadAssets(arenaId: ArenaId = this.currentArenaId): Promise<void> {
    const themeId = ARENA_CONFIGS[arenaId].theme;
    if (!this.commonPromise) {
      // Optional decoration must never gate the lobby or playable arena.
      const optional = async (src: string, assign: (image: HTMLImageElement) => void) => {
        try { assign(await this.loadImage(src)); } catch { /* optional VFX */ }
      };
      this.commonPromise = Promise.all([
        optional(assetUrl('/assets/vfx_recall_pulse.png'), img => { this.vfxPulse = img; }),
        optional(assetUrl('/assets/vfx_hit_burst.png'), img => { this.vfxHit = img; }),
        optional(assetUrl('/assets/vfx_miss_ring.png'), img => { this.vfxMiss = img; }),
        optional(assetUrl('/assets/vfx_gold_aura.png'), img => { this.vfxGoldAura = img; }),
        optional(assetUrl('/assets/vfx_cleaner_mope.png'), img => { this.vfxCleanerMope = img; }),
        this.atmosphere.load(),
      ]).then(() => undefined);
    }
    if (themeId === 'range') void this.atmosphere.loadRangeVfx();
    await Promise.all([this.ensureThemeLoaded(themeId), this.ensureArenaLoaded(arenaId)]);
  }

  private getTintedPulseSheet(color: string): HTMLCanvasElement | null {
    if (!this.vfxPulse) return null;
    const cached = this.tintedPulseCache.get(color);
    if (cached) return cached;

    const canvas = document.createElement('canvas');
    canvas.width = this.vfxPulse.width;
    canvas.height = this.vfxPulse.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(this.vfxPulse, 0, 0);
    ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.72;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;

    this.tintedPulseCache.set(color, canvas);
    return canvas;
  }

  render(
    ctx: CanvasRenderingContext2D,
    nowMs: number,
    bots: readonly BotEntity[],
    cursors: readonly RenderCursor[],
    effects: readonly ActiveVfxEffect[],
    reducedEffects: boolean,
    calibrationTarget?: CalibrationTarget,
    beltDirectionSign: 1 | -1 = 1,
    activeEvent?: StageEvent
  ): void {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);

    if (!this.isArenaReady()) {
      ctx.fillStyle = '#0B132B';
      ctx.fillRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);
      ctx.fillStyle = '#A6B7DD';
      ctx.font = '700 28px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(t(this.loadError ? 'canvas.failed' : 'canvas.loading'), STAGE_WIDTH / 2, STAGE_HEIGHT / 2);
      return;
    }

    const arenaCfg = ARENA_CONFIGS[this.currentArenaId];
    const isPopup = arenaCfg.mode === 'popup';

    // 1. Blender 3D Arena Base
    const arenaImgs = this.arenas.get(this.currentArenaId) ?? this.arenas.get('depot');
    if (arenaImgs) {
      ctx.drawImage(arenaImgs.base, 0, 0, STAGE_WIDTH, STAGE_HEIGHT);
    }

    this.atmosphere.draw(ctx, this.currentArenaId, nowMs, reducedEffects, activeEvent);

    // 2. Lower-layer animated conveyor chevrons (conveyor theme only)
    if (!reducedEffects && !isPopup) {
      this.drawConveyorChevrons(ctx, nowMs, beltDirectionSign, 0);
    }

    // 3. Warm-up calibration bullseye target
    if (calibrationTarget) {
      this.drawCalibrationTarget(ctx, calibrationTarget, nowMs);
    }

    // 4. Split bots/targets by cover depth layer
    const lanes = arenaCfg.lanes;
    const getLayer = (b: BotEntity): number => {
      if (b.depthLayer !== undefined) return b.depthLayer;
      const cfg = BOT_CONFIGS[b.type];
      if (Boolean(cfg.aerial) || Boolean(cfg.isBooster) || b.laneId === AERIAL_LANE_ID) {
        return 2;
      }
      const lane = lanes.find((l) => l.id === b.laneId);
      return lane?.renderLayer === 1 ? 1 : 0;
    };

    const byDepth = (a: BotEntity, b: BotEntity) =>
      getLayer(a) !== getLayer(b)
        ? getLayer(a) - getLayer(b)
        : a.y !== b.y
          ? a.y - b.y
          : a.spawnSeq - b.spawnSeq;

    const lowerBots = bots.filter((b) => getLayer(b) === 0).sort(byDepth);
    const upperBots = bots.filter((b) => getLayer(b) >= 1).sort(byDepth);

    for (const bot of lowerBots) {
      this.drawBot(ctx, bot, nowMs, reducedEffects);
    }

    // 5. Blender 3D Mid Holdout Layer (Tunnels / Overpasses / Shooting Range Mid Cover)
    if (arenaImgs?.mid) {
      ctx.drawImage(arenaImgs.mid, 0, 0, STAGE_WIDTH, STAGE_HEIGHT);
    }

    // 6. Upper overpass chevrons + front-tier/aerial targets
    if (!reducedEffects && !isPopup) {
      this.drawConveyorChevrons(ctx, nowMs, beltDirectionSign, 1);
    }

    for (const bot of upperBots) {
      this.drawBot(ctx, bot, nowMs, reducedEffects);
    }

    // 7. Godot shader VFX (draw before FG in conveyor, after FG in popup so front cover doesn't clip score numbers)
    if (!isPopup) {
      this.drawEffects(ctx, nowMs, effects, reducedEffects);
    }

    // 8. Blender 3D Foreground Framing / Front Cover Holdout + Godot outer-fixture bloom
    if (arenaImgs) {
      ctx.drawImage(arenaImgs.fg, 0, 0, STAGE_WIDTH, STAGE_HEIGHT);
      this.atmosphere.drawForeground(ctx, this.currentArenaId, nowMs, reducedEffects);
    }

    if (isPopup) {
      this.drawEffects(ctx, nowMs, effects, reducedEffects);
    }

    // 9. Active Stage Event atmospheric frame overlay
    if (activeEvent && !reducedEffects) {
      this.drawStageEventOverlay(ctx, activeEvent, nowMs);
    }

    // 10. Player cursors on top
    renderCursors(ctx, cursors, STAGE_WIDTH, STAGE_HEIGHT, reducedEffects);
  }

  private drawCalibrationTarget(
    ctx: CanvasRenderingContext2D,
    target: CalibrationTarget,
    nowMs: number
  ): void {
    const px = target.x * STAGE_WIDTH;
    const py = target.y * STAGE_HEIGHT;
    const hitAge =
      target.lastTaggedAtMs !== undefined ? nowMs - target.lastTaggedAtMs : 9999;
    const pop = hitAge < 300 ? 1 + (1 - hitAge / 300) * 0.22 : 1;

    ctx.save();
    ctx.translate(px, py);
    ctx.scale(pop, pop);

    ctx.beginPath();
    ctx.arc(0, 0, 62, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(11, 19, 43, 0.85)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#00E5FF';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, 38, 0, Math.PI * 2);
    ctx.strokeStyle = '#FF6B2B';
    ctx.lineWidth = 5;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.fillStyle = '#A3FF12';
    ctx.fill();

    ctx.font = '800 18px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#F4F7FF';
    ctx.fillText(t('canvas.testTarget'), 0, 86);
    ctx.restore();
  }

  private drawConveyorChevrons(
    ctx: CanvasRenderingContext2D,
    nowMs: number,
    beltDirectionSign: 1 | -1,
    targetLayer: 0 | 1
  ): void {
    const arenaCfg = ARENA_CONFIGS[this.currentArenaId];
    ctx.save();
    for (const lane of arenaCfg.lanes) {
      if ((lane.renderLayer ?? 0) !== targetLayer) continue;

      const effectiveDir = (lane.direction * beltDirectionSign) as 1 | -1;
      const speedPx = 115 * effectiveDir * arenaCfg.speedMultiplier;
      const spacing = 140;
      const offset = ((nowMs / 1000) * speedPx) % spacing;
      const dy = ((lane.yEnd ?? lane.y) - (lane.yStart ?? lane.y)) * STAGE_HEIGHT;
      const slopeAngle = Math.atan2(dy, STAGE_WIDTH);

      ctx.strokeStyle =
        beltDirectionSign === -1 ? 'rgba(255, 184, 0, 0.45)' : arenaCfg.chevronColor;
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (let x = -spacing; x < STAGE_WIDTH + spacing; x += spacing) {
        const px = x + offset;
        const u = px / STAGE_WIDTH;
        const cy = getLaneYAtX(lane, u) * STAGE_HEIGHT;
        ctx.save();
        ctx.translate(px, cy);
        ctx.rotate(slopeAngle);
        ctx.beginPath();
        ctx.moveTo(-effectiveDir * 10, -8);
        ctx.lineTo(effectiveDir * 10, 0);
        ctx.lineTo(-effectiveDir * 10, 8);
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.restore();
  }

  private drawStageEventOverlay(
    ctx: CanvasRenderingContext2D,
    event: StageEvent,
    nowMs: number
  ): void {
    const pulse = 0.65 + 0.12 * Math.sin(nowMs / 600);
    ctx.save();
    if (event.kind === 'cryo_gust' || event.kind === 'time_freeze') {
      ctx.strokeStyle = `rgba(0, 229, 255, ${0.42 * pulse})`;
      ctx.lineWidth = 14;
      ctx.strokeRect(7, 7, STAGE_WIDTH - 14, STAGE_HEIGHT - 14);
    } else if (event.kind === 'overclock_fever') {
      ctx.strokeStyle = `rgba(255, 140, 24, ${0.52 * pulse})`;
      ctx.lineWidth = 16;
      ctx.strokeRect(8, 8, STAGE_WIDTH - 16, STAGE_HEIGHT - 16);
    } else if (event.kind === 'belt_reverse') {
      ctx.strokeStyle = `rgba(255, 184, 0, ${0.46 * pulse})`;
      ctx.lineWidth = 12;
      ctx.strokeRect(6, 6, STAGE_WIDTH - 12, STAGE_HEIGHT - 12);
    } else if (event.kind === 'neon_glitch') {
      ctx.strokeStyle = `rgba(216, 75, 255, ${0.50 * pulse})`;
      ctx.lineWidth = 14;
      ctx.strokeRect(7, 7, STAGE_WIDTH - 14, STAGE_HEIGHT - 14);
    } else if (event.kind === 'pollen_bloom') {
      ctx.strokeStyle = `rgba(45, 227, 139, ${0.46 * pulse})`;
      ctx.lineWidth = 14;
      ctx.strokeRect(7, 7, STAGE_WIDTH - 14, STAGE_HEIGHT - 14);
    } else if (event.kind === 'zero_g_drift') {
      ctx.strokeStyle = `rgba(64, 214, 255, ${0.48 * pulse})`;
      ctx.lineWidth = 14;
      ctx.strokeRect(7, 7, STAGE_WIDTH - 14, STAGE_HEIGHT - 14);
    } else if (event.kind === 'carnival_frenzy' || event.kind === 'high_noon') {
      ctx.strokeStyle = `rgba(255, 196, 48, ${0.52 * pulse})`;
      ctx.lineWidth = 14;
      ctx.strokeRect(7, 7, STAGE_WIDTH - 14, STAGE_HEIGHT - 14);
    } else if (event.kind === 'breach_drill' || event.kind === 'broadside_volley') {
      ctx.strokeStyle = `rgba(255, 118, 42, ${0.48 * pulse})`;
      ctx.lineWidth = 14;
      ctx.strokeRect(7, 7, STAGE_WIDTH - 14, STAGE_HEIGHT - 14);
    } else if (event.kind === 'midnight_haunt') {
      ctx.strokeStyle = `rgba(110, 245, 165, ${0.46 * pulse})`;
      ctx.lineWidth = 14;
      ctx.strokeRect(7, 7, STAGE_WIDTH - 14, STAGE_HEIGHT - 14);
    } else if (event.kind === 'holo_overdrive') {
      ctx.strokeStyle = `rgba(225, 75, 255, ${0.50 * pulse})`;
      ctx.lineWidth = 14;
      ctx.strokeRect(7, 7, STAGE_WIDTH - 14, STAGE_HEIGHT - 14);
    }
    ctx.restore();
  }

  private drawBot(
    ctx: CanvasRenderingContext2D,
    bot: BotEntity,
    nowMs: number,
    reducedEffects: boolean
  ): void {
    const loaded = this.botSheets.get(bot.type);
    if (!loaded) return;
    const { image, meta } = loaded;

    const isPopup = bot.popProgress !== undefined;
    const isBooster = Boolean(BOT_CONFIGS[bot.type].isBooster);
    const isAerial =
      bot.laneId === AERIAL_LANE_ID ||
      bot.type === 'hover_drone' ||
      bot.type === 'cyber_orb' ||
      bot.type === 'range_clay' ||
      isBooster;
    const lanes = ARENA_CONFIGS[this.currentArenaId].lanes;
    const laneCount = lanes.length;
    const laneObj = lanes.find((l) => l.id === bot.laneId);
    const laneScale = isPopup
      ? bot.popScale ?? 1.0
      : isBooster
        ? 0.88
        : isAerial
          ? 0.94
          : laneCount >= 3
            ? bot.laneId === 0
              ? 0.88
              : bot.laneId === 1
                ? 0.98
                : 1.08
            : laneObj?.renderLayer === 1
              ? 1.06
              : bot.laneId === 1
                ? 1.10
                : 0.96;
    const baseSize =
      bot.type === 'gold_return'
        ? 248
        : bot.type === 'armored_crate'
          ? 246
          : bot.type === 'range_gold' || bot.type === 'range_armored'
            ? 236
            : bot.type === 'range_clay'
              ? 188
              : isPopup
                ? 220
                : bot.type === 'cyber_orb'
                  ? 204
                  : bot.type === 'hover_drone'
                    ? 210
                    : isBooster
                      ? 200
                      : bot.type === 'skipper'
                        ? 202
                        : bot.type === 'cryo_bot' ||
                            bot.type === 'forge_bot' ||
                            bot.type === 'sprout_bot'
                          ? 224
                          : 226;
    const drawSize = baseSize * laneScale;
    let px = bot.x * STAGE_WIDTH;
    let py = bot.y * STAGE_HEIGHT;
    if (isPopup) {
      const p = Math.max(0, Math.min(1, bot.popProgress ?? 1));
      const ease = 1 - Math.pow(1 - p, 3);
      const dir = bot.popDirection ?? 'up';
      if (dir === 'up') {
        py += (1 - ease) * drawSize * 0.92;
      } else if (dir === 'left') {
        px += (1 - ease) * drawSize * 0.85;
      } else {
        px -= (1 - ease) * drawSize * 0.85;
      }
    }

    let animKey = 'travel';
    if (bot.state === 'windup' && meta.animations.windup) {
      animKey = 'windup';
    } else if (bot.state === 'cracked' && meta.animations.cracked) {
      animKey = 'cracked';
    } else if (bot.state === 'moping' && meta.animations.mope) {
      animKey = 'mope';
    } else if (bot.state === 'recalled' && meta.animations.recall) {
      animKey = 'recall';
    }

    const anim = meta.animations[animKey] ?? meta.animations.travel;
    let frameIdx = anim.start;
    if ((bot.state === 'recalled' || bot.state === 'moping') && bot.recalledAtMs !== undefined) {
      const elapsed = Math.max(0, nowMs - bot.recalledAtMs);
      const frac = Math.min(0.999, elapsed / RECALLED_ANIM_DURATION_MS);
      frameIdx = anim.start + Math.floor(frac * anim.count);
    } else {
      frameIdx =
        anim.start +
        (Math.floor((nowMs / 1000) * anim.fps + bot.spawnSeq * 2) % anim.count);
    }

    const col = frameIdx % meta.cols;
    const row = Math.floor(frameIdx / meta.cols);
    const sx = col * meta.frameWidth;
    const sy = row * meta.frameHeight;

    ctx.save();

    // Glow halo behind boosters, Cyber Orb, or Gold Return
    if (
      isBooster &&
      bot.state === 'active' &&
      !reducedEffects
    ) {
      const pulse = 0.9 + 0.14 * Math.sin(nowMs / 150);
      ctx.beginPath();
      ctx.arc(px, py - drawSize * 0.24, drawSize * 0.38 * pulse, 0, Math.PI * 2);
      ctx.fillStyle =
        bot.type === 'boost_double'
          ? 'rgba(255, 200, 40, 0.24)'
          : bot.type === 'boost_magnet'
            ? 'rgba(255, 70, 90, 0.24)'
            : bot.type === 'boost_freeze'
              ? 'rgba(0, 229, 255, 0.24)'
              : 'rgba(200, 90, 255, 0.26)';
      ctx.fill();
    } else if (
      (bot.type === 'cyber_orb' || bot.type === 'range_holo') &&
      bot.state === 'active' &&
      !reducedEffects
    ) {
      const pulse = 0.92 + 0.12 * Math.sin(nowMs / 140);
      ctx.beginPath();
      ctx.arc(px, py - drawSize * 0.23, drawSize * 0.34 * pulse, 0, Math.PI * 2);
      ctx.fillStyle = bot.type === 'range_holo' ? 'rgba(0, 229, 255, 0.22)' : 'rgba(220, 70, 255, 0.20)';
      ctx.fill();
    } else if (
      (bot.type === 'gold_return' || bot.type === 'range_gold') &&
      bot.state === 'active' &&
      this.vfxGoldAura &&
      !reducedEffects
    ) {
      const auraFrame = Math.floor((nowMs / 1000) * 10) % 8;
      const auraSize = drawSize * 1.15;
      ctx.drawImage(
        this.vfxGoldAura,
        auraFrame * 256,
        0,
        256,
        256,
        px - auraSize / 2,
        py - drawSize * 0.28 - auraSize / 2,
        auraSize,
        auraSize
      );
    }

    // Contact shadow on conveyor belt (skip for pop-up range cutouts tucked behind cover)
    if (!isPopup) {
      ctx.beginPath();
      ctx.ellipse(
        px,
        isAerial ? py + drawSize * 0.42 : py + drawSize * 0.13,
        drawSize * (isAerial ? 0.19 : 0.27),
        drawSize * (isAerial ? 0.05 : 0.075),
        0,
        0,
        Math.PI * 2
      );
      ctx.fillStyle = isAerial ? 'rgba(4, 8, 20, 0.24)' : 'rgba(4, 8, 20, 0.48)';
      ctx.fill();
    }

    // Windup telegraph arrow for Skipper
    if (bot.state === 'windup' && bot.targetY !== undefined) {
      const dirY = bot.targetY > bot.y ? 1 : -1;
      ctx.save();
      ctx.strokeStyle = '#FFB800';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(px, py + dirY * 18);
      ctx.lineTo(px, py + dirY * 54);
      ctx.lineTo(px - 12, py + dirY * 40);
      ctx.moveTo(px, py + dirY * 54);
      ctx.lineTo(px + 12, py + dirY * 40);
      ctx.stroke();
      ctx.restore();
    }

    ctx.translate(px, py - drawSize * 0.23);
    if (bot.facing === -1 && !isBooster) {
      ctx.scale(-1, 1);
    }

    if ((bot.state === 'recalled' || bot.state === 'moping') && bot.recalledAtMs !== undefined) {
      const fadeStart = RECALLED_ANIM_DURATION_MS * 0.72;
      const elapsed = nowMs - bot.recalledAtMs;
      if (isPopup) {
        const knockFrac = Math.min(1, elapsed / (RECALLED_ANIM_DURATION_MS * 0.65));
        ctx.scale(1, Math.max(0.28, 1 - 0.52 * knockFrac));
      }
      if (elapsed > fadeStart) {
        ctx.globalAlpha = Math.max(
          0,
          1 - (elapsed - fadeStart) / (RECALLED_ANIM_DURATION_MS - fadeStart)
        );
      }
    }

    ctx.drawImage(
      image,
      sx,
      sy,
      meta.frameWidth,
      meta.frameHeight,
      -drawSize / 2,
      -drawSize / 2,
      drawSize,
      drawSize
    );
    ctx.restore();

    // 2-segment armor pip bar above Armored targets
    if (
      (bot.type === 'armored_crate' || bot.type === 'range_armored') &&
      (bot.state === 'active' || bot.state === 'cracked') &&
      (bot.maxHp ?? 2) > 1
    ) {
      const hp = bot.hp ?? (bot.state === 'cracked' ? 1 : 2);
      ctx.save();
      const barY = py - drawSize * 0.58;
      const segW = 24;
      const gap = 5;
      const startX = px - (segW * 2 + gap) * 0.5;
      for (let i = 0; i < 2; i++) {
        ctx.fillStyle = i < hp ? '#FFB800' : 'rgba(20, 30, 56, 0.85)';
        ctx.strokeStyle = '#0B132B';
        ctx.lineWidth = 2;
        ctx.fillRect(startX + i * (segW + gap), barY, segW, 8);
        ctx.strokeRect(startX + i * (segW + gap), barY, segW, 8);
      }
      ctx.restore();
    }
  }

  private drawEffects(
    ctx: CanvasRenderingContext2D,
    nowMs: number,
    effects: readonly ActiveVfxEffect[],
    reducedEffects: boolean
  ): void {
    for (const fx of effects) {
      const elapsed = nowMs - fx.startedAtMs;
      if (elapsed < 0 || elapsed >= fx.durationMs) continue;
      const t = elapsed / fx.durationMs;
      const px = fx.x * STAGE_WIDTH;
      const py = fx.y * STAGE_HEIGHT;

      if (reducedEffects) {
        ctx.save();
        ctx.globalAlpha = 1 - t;
        ctx.strokeStyle = fx.color;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(px, py, 32 + t * 36, 0, Math.PI * 2);
        ctx.stroke();
        if (fx.label) {
          ctx.fillStyle = fx.label.startsWith('-') ? '#FF6B4A' : '#FFFFFF';
          ctx.font = '900 32px Inter, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(fx.label, px, py - 24 - t * 22);
        }
        ctx.restore();
        continue;
      }

      const frame = Math.min(7, Math.floor(t * 8));
      const sx = frame * 256;

      if (fx.kind === 'pulse') {
        const tinted = this.getTintedPulseSheet(fx.color);
        if (tinted) {
          const size = 210;
          ctx.drawImage(tinted, sx, 0, 256, 256, px - size / 2, py - size / 2, size, size);
        }
      } else if (fx.kind === 'hit' && this.vfxHit) {
        const size = 260;
        ctx.drawImage(this.vfxHit, sx, 0, 256, 256, px - size / 2, py - size / 2, size, size);
      } else if (fx.kind === 'armor_crack' && this.vfxHit) {
        const size = 190;
        ctx.drawImage(this.vfxHit, sx, 0, 256, 256, px - size / 2, py - size / 2, size, size);
      } else if (fx.kind === 'emp_jam') {
        ctx.save();
        ctx.globalAlpha = 1 - t;
        ctx.strokeStyle = '#FFD84D';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.arc(px, py, 26 + t * 88, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (fx.kind === 'boost_pop') {
        if (this.vfxHit) {
          const size = 250;
          ctx.drawImage(this.vfxHit, sx, 0, 256, 256, px - size / 2, py - size / 2, size, size);
        }
      } else if (fx.kind === 'cleaner_mope' && this.vfxCleanerMope) {
        const size = 220;
        ctx.drawImage(
          this.vfxCleanerMope,
          sx,
          0,
          256,
          256,
          px - size / 2,
          py - size / 2 - 40,
          size,
          size
        );
      } else if ((fx.kind === 'miss' || fx.kind === 'taken') && this.vfxMiss) {
        const size = 170;
        ctx.drawImage(this.vfxMiss, sx, 0, 256, 256, px - size / 2, py - size / 2, size, size);
      }

      if (fx.label) {
        ctx.save();
        ctx.globalAlpha = 1 - Math.pow(t, 1.8);
        ctx.font = '900 38px Inter, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.lineWidth = 6;
        ctx.strokeStyle = '#0B132B';
        const floatY = py - 44 - t * 58;
        ctx.strokeText(fx.label, px, floatY);
        ctx.fillStyle = fx.label.startsWith('-')
          ? '#FF6B4A'
          : fx.kind === 'hit'
            ? '#A3FF12'
            : '#D2DDF5';
        ctx.fillText(fx.label, px, floatY);
        ctx.restore();
      }
    }
  }
}

export function getIdentityColor(
  identities: Map<string, PlayerIdentity>,
  seatId: string
): string {
  return identities.get(seatId)?.color ?? '#00E5FF';
}
