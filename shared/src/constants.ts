import { assetUrl } from './release.js';

export const STAGE_WIDTH = 1920;
export const STAGE_HEIGHT = 1080;
export const STAGE_ASPECT = 16 / 9;
export const TAG_COOLDOWN_MS = 300;
export const AIM_SEND_HZ = 50;
export const MAX_PLAYERS = 6;
export const MAX_VOICE_PEERS = 8;
export const SNAPSHOT_HZ = 30;
export const RECALLED_TAKEN_WINDOW_MS = 600;
export const RECALLED_ANIM_DURATION_MS = 1100;

export const COUNTDOWN_MS = 3000;
export const ROUND_DURATION_MS = 90000;
export const WAVE_DURATION_MS = 30000;
export const DISCONNECT_GRACE_MS = 30000;
export const PAIR_TICKET_TTL_MS = 300000;
export const MAX_CONCURRENT_BOTS = 4;
export const AERIAL_LANE_Y = 0.24;
export const AERIAL_LANE_ID = 9;
export const EMP_JAM_DURATION_MS = 1500;
export const DOUBLE_POINTS_DURATION_MS = 8000;
export const TIME_FREEZE_DURATION_MS = 5000;
export const RAPID_FIRE_DURATION_MS = 7000;
export const RAPID_FIRE_COOLDOWN_MS = 110;
export const OVERCLOCK_FEVER_DURATION_MS = 7000;
export const CRYO_GUST_DURATION_MS = 5500;
export const BELT_REVERSE_DURATION_MS = 7500;
export const NEON_GLITCH_DURATION_MS = 6000;
export const POLLEN_BLOOM_DURATION_MS = 6500;
export const ZERO_G_DRIFT_DURATION_MS = 6500;
export const CARNIVAL_FRENZY_DURATION_MS = 6500;
export const HIGH_NOON_DURATION_MS = 7000;
export const BREACH_DRILL_DURATION_MS = 6000;
export const MIDNIGHT_HAUNT_DURATION_MS = 6500;
export const BROADSIDE_VOLLEY_DURATION_MS = 6500;
export const HOLO_OVERDRIVE_DURATION_MS = 6500;

export interface OcclusionSpan {
  readonly minX: number;
  readonly maxX: number;
}

export interface ConveyorLane {
  readonly id: number;
  readonly y: number;
  readonly yStart?: number;
  readonly yEnd?: number;
  readonly direction: 1 | -1;
  readonly renderLayer?: 0 | 1;
  readonly occludedSpans?: readonly OcclusionSpan[];
}

export function getLaneYAtX(lane: ConveyorLane, x: number): number {
  const startY = lane.yStart ?? lane.y;
  const endY = lane.yEnd ?? lane.y;
  const clamped = Math.max(0, Math.min(1, x));
  return startY + (endY - startY) * clamped;
}

export function isLaneOccludedAtX(lane: ConveyorLane, x: number): boolean {
  if (!lane.occludedSpans || lane.occludedSpans.length === 0) return false;
  for (const span of lane.occludedSpans) {
    if (x >= span.minX && x <= span.maxX) return true;
  }
  return false;
}

export const CONVEYOR_LANES: readonly ConveyorLane[] = [
  { id: 0, y: 0.46, direction: 1 },
  { id: 1, y: 0.70, direction: -1 },
] as const;

export type ThemeId = 'depot' | 'range';
export type ArenaMode = 'conveyor' | 'popup';
export type PopupDirection = 'up' | 'left' | 'right';

export interface PopupSlot {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly depthLayer: 0 | 1;
  readonly scale: number;
  readonly popDirection: PopupDirection;
}

export type ArenaId =
  | 'depot'
  | 'cryo'
  | 'foundry'
  | 'neon'
  | 'greenhouse'
  | 'orbital'
  | 'carnival'
  | 'saloon'
  | 'tactical'
  | 'haunted'
  | 'pirate'
  | 'holodeck';

export interface ArenaConfig {
  readonly id: ArenaId;
  readonly theme: ThemeId;
  readonly mode: ArenaMode;
  readonly name: string;
  readonly shortName: string;
  readonly tagline: string;
  readonly mechanicName: string;
  readonly lanes: readonly ConveyorLane[];
  readonly slots?: readonly PopupSlot[];
  readonly aerialLaneY: number;
  readonly launchPortsX?: readonly number[];
  readonly launchPortStartY?: number;
  readonly speedMultiplier: number;
  readonly maxConcurrentBonus: number;
  readonly thumbAsset: string;
  readonly baseAsset: string;
  readonly midAsset?: string;
  readonly fgAsset: string;
  readonly chevronColor: string;
  readonly warmupBeltBot: BotTypeId;
  readonly warmupAerialBot: BotTypeId;
  readonly signatureBot: BotTypeId;
  readonly signatureLabel: string;
  readonly featuredTargets: readonly BotTypeId[];
  readonly featuredDistractors: readonly BotTypeId[];
}

export const THEME_ARENA_ORDER: Record<ThemeId, readonly ArenaId[]> = {
  depot: ['depot', 'cryo', 'foundry', 'neon', 'greenhouse', 'orbital'],
  range: ['carnival', 'saloon', 'tactical', 'haunted', 'pirate', 'holodeck'],
} as const;

export const TOURNAMENT_ARENA_ORDER: readonly ArenaId[] = THEME_ARENA_ORDER.depot;

export const ARENA_CONFIGS: Record<ArenaId, ArenaConfig> = {
  depot: {
    id: 'depot',
    theme: 'depot',
    mode: 'conveyor',
    name: 'Night Shift Depot',
    shortName: 'Depot',
    tagline: 'Balanced dual-belt floor with sudden Belt Reversals',
    mechanicName: 'Belt Reversals',
    lanes: [
      { id: 0, y: 0.46, direction: 1 },
      { id: 1, y: 0.70, direction: -1 },
    ],
    aerialLaneY: 0.24,
    speedMultiplier: 1.0,
    maxConcurrentBonus: 0,
    thumbAsset: assetUrl('/assets/thumbs/depot.webp'),
    baseAsset: assetUrl('/assets/arena_base.webp'),
    fgAsset: assetUrl('/assets/arena_fg.webp'),
    chevronColor: 'rgba(255, 107, 43, 0.28)',
    warmupBeltBot: 'runner',
    warmupAerialBot: 'hover_drone',
    signatureBot: 'runner',
    signatureLabel: 'Classic Crew',
    featuredTargets: ['runner', 'runner', 'skipper', 'armored_crate', 'hover_drone'],
    featuredDistractors: ['cleaner', 'depot_cat', 'battery_bot'],
  },
  cryo: {
    id: 'cryo',
    theme: 'depot',
    mode: 'conveyor',
    name: 'Cold Storage Bay',
    shortName: 'Cryo Bay',
    tagline: '3 frost tiers with Freezer Tunnels (+15% speed) & Cryo Gusts',
    mechanicName: '3-Tier Tunnels & Cryo Gusts',
    lanes: [
      {
        id: 0,
        y: 0.34,
        direction: 1,
        renderLayer: 0,
        occludedSpans: [{ minX: 0.38, maxX: 0.62 }],
      },
      { id: 1, y: 0.56, direction: -1, renderLayer: 0 },
      {
        id: 2,
        y: 0.77,
        direction: 1,
        renderLayer: 0,
        occludedSpans: [
          { minX: 0.18, maxX: 0.34 },
          { minX: 0.66, maxX: 0.82 },
        ],
      },
    ],
    aerialLaneY: 0.17,
    speedMultiplier: 1.15,
    maxConcurrentBonus: 0,
    thumbAsset: assetUrl('/assets/thumbs/cryo.webp'),
    baseAsset: assetUrl('/assets/arena_cryo_base.webp'),
    midAsset: assetUrl('/assets/arena_cryo_mid.webp'),
    fgAsset: assetUrl('/assets/arena_cryo_fg.webp'),
    chevronColor: 'rgba(0, 229, 255, 0.30)',
    warmupBeltBot: 'cryo_bot',
    warmupAerialBot: 'hover_drone',
    signatureBot: 'cryo_bot',
    signatureLabel: 'Frost Glider +2',
    featuredTargets: ['cryo_bot', 'cryo_bot', 'cryo_bot', 'hover_drone', 'skipper'],
    featuredDistractors: ['cleaner', 'battery_bot'],
  },
  foundry: {
    id: 'foundry',
    theme: 'depot',
    mode: 'conveyor',
    name: 'Overclock Foundry',
    shortName: 'Foundry',
    tagline: 'Diagonal Brass Overpass, Smelter Shafts & 2× Overclock Fever',
    mechanicName: 'Brass Overpass & 2× Overclock',
    lanes: [
      {
        id: 0,
        y: 0.58,
        direction: -1,
        renderLayer: 0,
        occludedSpans: [{ minX: 0.42, maxX: 0.58 }],
      },
      {
        id: 1,
        y: 0.58,
        yStart: 0.38,
        yEnd: 0.78,
        direction: 1,
        renderLayer: 1,
      },
    ],
    aerialLaneY: 0.21,
    launchPortsX: [0.32, 0.68],
    launchPortStartY: 0.58,
    speedMultiplier: 1.08,
    maxConcurrentBonus: 1,
    thumbAsset: assetUrl('/assets/thumbs/foundry.webp'),
    baseAsset: assetUrl('/assets/arena_foundry_base.webp'),
    midAsset: assetUrl('/assets/arena_foundry_mid.webp'),
    fgAsset: assetUrl('/assets/arena_foundry_fg.webp'),
    chevronColor: 'rgba(255, 184, 0, 0.32)',
    warmupBeltBot: 'forge_bot',
    warmupAerialBot: 'hover_drone',
    signatureBot: 'forge_bot',
    signatureLabel: 'Magma Hopper +2',
    featuredTargets: [
      'forge_bot',
      'forge_bot',
      'forge_bot',
      'armored_crate',
      'armored_crate',
      'skipper',
    ],
    featuredDistractors: ['battery_bot', 'battery_bot', 'cleaner'],
  },
  neon: {
    id: 'neon',
    theme: 'depot',
    mode: 'conveyor',
    name: 'Cyber Neon Lab',
    shortName: 'Neon Lab',
    tagline: '3D X-Crossing cyber rails, Quantum Gate & Teleport Glitch surges',
    mechanicName: 'X-Crossing Rails & Glitch Surges',
    lanes: [
      { id: 0, y: 0.33, direction: -1, renderLayer: 0 },
      {
        id: 1,
        y: 0.63,
        yStart: 0.48,
        yEnd: 0.78,
        direction: 1,
        renderLayer: 0,
        occludedSpans: [{ minX: 0.42, maxX: 0.58 }],
      },
      {
        id: 2,
        y: 0.63,
        yStart: 0.78,
        yEnd: 0.48,
        direction: -1,
        renderLayer: 1,
      },
    ],
    aerialLaneY: 0.18,
    launchPortsX: [0.50],
    launchPortStartY: 0.48,
    speedMultiplier: 1.18,
    maxConcurrentBonus: 1,
    thumbAsset: assetUrl('/assets/thumbs/neon.webp'),
    baseAsset: assetUrl('/assets/arena_neon_base.webp'),
    midAsset: assetUrl('/assets/arena_neon_mid.webp'),
    fgAsset: assetUrl('/assets/arena_neon_fg.webp'),
    chevronColor: 'rgba(210, 85, 255, 0.32)',
    warmupBeltBot: 'skipper',
    warmupAerialBot: 'cyber_orb',
    signatureBot: 'cyber_orb',
    signatureLabel: 'Holo-Sphere +3',
    featuredTargets: [
      'cyber_orb',
      'cyber_orb',
      'skipper',
      'skipper',
      'cryo_bot',
      'runner',
    ],
    featuredDistractors: ['battery_bot', 'battery_bot', 'cleaner'],
  },
  greenhouse: {
    id: 'greenhouse',
    theme: 'depot',
    mode: 'conveyor',
    name: 'Bio-Dome Nursery',
    shortName: 'Bio-Dome',
    tagline: 'Sloped Sun-Terrace Ramp, Ivy Tunnel & Bio-Bloom Swarms',
    mechanicName: 'Sun-Terrace Ramp & Ivy Tunnel',
    lanes: [
      {
        id: 0,
        y: 0.75,
        direction: -1,
        renderLayer: 0,
        occludedSpans: [{ minX: 0.28, maxX: 0.52 }],
      },
      {
        id: 1,
        y: 0.57,
        yStart: 0.48,
        yEnd: 0.66,
        direction: 1,
        renderLayer: 1,
      },
    ],
    aerialLaneY: 0.24,
    speedMultiplier: 1.04,
    maxConcurrentBonus: 1,
    thumbAsset: assetUrl('/assets/thumbs/greenhouse.webp'),
    baseAsset: assetUrl('/assets/arena_greenhouse_base.webp'),
    midAsset: assetUrl('/assets/arena_greenhouse_mid.webp'),
    fgAsset: assetUrl('/assets/arena_greenhouse_fg.webp'),
    chevronColor: 'rgba(45, 227, 139, 0.30)',
    warmupBeltBot: 'sprout_bot',
    warmupAerialBot: 'hover_drone',
    signatureBot: 'sprout_bot',
    signatureLabel: 'Planter-Bot +2',
    featuredTargets: [
      'sprout_bot',
      'sprout_bot',
      'sprout_bot',
      'hover_drone',
      'hover_drone',
      'skipper',
    ],
    featuredDistractors: ['depot_cat', 'depot_cat', 'cleaner'],
  },
  orbital: {
    id: 'orbital',
    theme: 'depot',
    mode: 'conveyor',
    name: 'Orbital Cargo Deck',
    shortName: 'Orbital',
    tagline: 'X-Crossing Mag-Bridges, Dual Airlocks & Zero-G Drift waves',
    mechanicName: 'X-Crossing Mag-Bridges & Zero-G',
    lanes: [
      {
        id: 0,
        y: 0.59,
        yStart: 0.72,
        yEnd: 0.46,
        direction: 1,
        renderLayer: 0,
        occludedSpans: [{ minX: 0.42, maxX: 0.58 }],
      },
      {
        id: 1,
        y: 0.59,
        yStart: 0.46,
        yEnd: 0.72,
        direction: -1,
        renderLayer: 1,
      },
    ],
    aerialLaneY: 0.22,
    launchPortsX: [0.22, 0.78],
    launchPortStartY: 0.58,
    speedMultiplier: 1.12,
    maxConcurrentBonus: 1,
    thumbAsset: assetUrl('/assets/thumbs/orbital.webp'),
    baseAsset: assetUrl('/assets/arena_orbital_base.webp'),
    midAsset: assetUrl('/assets/arena_orbital_mid.webp'),
    fgAsset: assetUrl('/assets/arena_orbital_fg.webp'),
    chevronColor: 'rgba(0, 229, 255, 0.34)',
    warmupBeltBot: 'cryo_bot',
    warmupAerialBot: 'cyber_orb',
    signatureBot: 'cyber_orb',
    signatureLabel: 'Orbital Fleet +2/+3',
    featuredTargets: [
      'cyber_orb',
      'cyber_orb',
      'hover_drone',
      'cryo_bot',
      'armored_crate',
      'forge_bot',
    ],
    featuredDistractors: ['battery_bot', 'cleaner'],
  },
  carnival: {
    id: 'carnival',
    theme: 'range',
    mode: 'popup',
    name: 'Carnival Midway',
    shortName: 'Carnival',
    tagline: 'Dual wooden wave rows with Spring Pop-Ups & Prize Frenzy volleys',
    mechanicName: 'Prize Frenzy & Duck Gallery',
    lanes: [],
    slots: [
      { id: 0, x: 0.14, y: 0.42, depthLayer: 0, scale: 0.80, popDirection: 'up' },
      { id: 1, x: 0.32, y: 0.42, depthLayer: 0, scale: 0.80, popDirection: 'up' },
      { id: 2, x: 0.50, y: 0.42, depthLayer: 0, scale: 0.80, popDirection: 'up' },
      { id: 3, x: 0.68, y: 0.42, depthLayer: 0, scale: 0.80, popDirection: 'up' },
      { id: 4, x: 0.86, y: 0.42, depthLayer: 0, scale: 0.80, popDirection: 'up' },
      { id: 5, x: 0.20, y: 0.71, depthLayer: 1, scale: 1.02, popDirection: 'up' },
      { id: 6, x: 0.40, y: 0.71, depthLayer: 1, scale: 1.02, popDirection: 'up' },
      { id: 7, x: 0.60, y: 0.71, depthLayer: 1, scale: 1.02, popDirection: 'up' },
      { id: 8, x: 0.80, y: 0.71, depthLayer: 1, scale: 1.02, popDirection: 'up' },
    ],
    aerialLaneY: 0.24,
    speedMultiplier: 1.0,
    maxConcurrentBonus: 1,
    thumbAsset: assetUrl('/assets/thumbs/carnival.webp'),
    baseAsset: assetUrl('/assets/arena_carnival_base.webp'),
    midAsset: assetUrl('/assets/arena_carnival_mid.webp'),
    fgAsset: assetUrl('/assets/arena_carnival_fg.webp'),
    chevronColor: 'rgba(255, 198, 70, 0.28)',
    warmupBeltBot: 'range_duck',
    warmupAerialBot: 'range_clay',
    signatureBot: 'range_duck',
    signatureLabel: 'Tin Duck +2',
    featuredTargets: ['range_bullseye', 'range_duck', 'range_duck', 'range_clay', 'range_bullseye'],
    featuredDistractors: ['range_civilian', 'range_mascot', 'range_bomb'],
  },
  saloon: {
    id: 'saloon',
    theme: 'range',
    mode: 'popup',
    name: 'Wild West Saloon',
    shortName: 'Saloon',
    tagline: 'Porch post peeks, whiskey-barrel cover & 2× High Noon showdown',
    mechanicName: 'Porch Peeks & 2× High Noon',
    lanes: [],
    slots: [
      { id: 0, x: 0.16, y: 0.42, depthLayer: 0, scale: 0.80, popDirection: 'right' },
      { id: 1, x: 0.33, y: 0.42, depthLayer: 0, scale: 0.80, popDirection: 'up' },
      { id: 2, x: 0.50, y: 0.42, depthLayer: 0, scale: 0.80, popDirection: 'up' },
      { id: 3, x: 0.67, y: 0.42, depthLayer: 0, scale: 0.80, popDirection: 'up' },
      { id: 4, x: 0.84, y: 0.42, depthLayer: 0, scale: 0.80, popDirection: 'left' },
      { id: 5, x: 0.18, y: 0.71, depthLayer: 1, scale: 1.00, popDirection: 'up' },
      { id: 6, x: 0.39, y: 0.71, depthLayer: 1, scale: 1.00, popDirection: 'up' },
      { id: 7, x: 0.61, y: 0.71, depthLayer: 1, scale: 1.00, popDirection: 'up' },
      { id: 8, x: 0.82, y: 0.71, depthLayer: 1, scale: 1.00, popDirection: 'up' },
    ],
    aerialLaneY: 0.24,
    speedMultiplier: 1.1,
    maxConcurrentBonus: 1,
    thumbAsset: assetUrl('/assets/thumbs/saloon.webp'),
    baseAsset: assetUrl('/assets/arena_saloon_base.webp'),
    midAsset: assetUrl('/assets/arena_saloon_mid.webp'),
    fgAsset: assetUrl('/assets/arena_saloon_fg.webp'),
    chevronColor: 'rgba(255, 165, 65, 0.30)',
    warmupBeltBot: 'range_outlaw',
    warmupAerialBot: 'range_clay',
    signatureBot: 'range_outlaw',
    signatureLabel: 'Outlaw +2',
    featuredTargets: ['range_outlaw', 'range_outlaw', 'range_bullseye', 'range_clay', 'range_armored'],
    featuredDistractors: ['range_civilian', 'range_mascot', 'range_bomb'],
  },
  tactical: {
    id: 'tactical',
    theme: 'range',
    mode: 'popup',
    name: 'Tactical Killhouse',
    shortName: 'Killhouse',
    tagline: 'Breach-wall doorway peeks, sandbags & Armored Plate Breach Drills',
    mechanicName: 'Breach Peeks & Steel Plates',
    lanes: [],
    slots: [
      { id: 0, x: 0.13, y: 0.43, depthLayer: 0, scale: 0.82, popDirection: 'up' },
      { id: 1, x: 0.35, y: 0.43, depthLayer: 0, scale: 0.82, popDirection: 'right' },
      { id: 2, x: 0.50, y: 0.43, depthLayer: 0, scale: 0.82, popDirection: 'up' },
      { id: 3, x: 0.65, y: 0.43, depthLayer: 0, scale: 0.82, popDirection: 'left' },
      { id: 4, x: 0.87, y: 0.43, depthLayer: 0, scale: 0.82, popDirection: 'up' },
      // Baked sandbag tops reach ~0.655H, above the old 0.71H slot anchors.
      // Lift the authoritative lower row so faces and aim centres clear the cover.
      { id: 5, x: 0.17, y: 0.645, depthLayer: 1, scale: 1.02, popDirection: 'up' },
      { id: 6, x: 0.38, y: 0.645, depthLayer: 1, scale: 1.02, popDirection: 'up' },
      { id: 7, x: 0.62, y: 0.645, depthLayer: 1, scale: 1.02, popDirection: 'up' },
      { id: 8, x: 0.83, y: 0.645, depthLayer: 1, scale: 1.02, popDirection: 'up' },
    ],
    aerialLaneY: 0.22,
    speedMultiplier: 1.15,
    maxConcurrentBonus: 1,
    thumbAsset: assetUrl('/assets/thumbs/tactical.webp'),
    baseAsset: assetUrl('/assets/arena_tactical_base.webp'),
    midAsset: assetUrl('/assets/arena_tactical_mid.webp'),
    fgAsset: assetUrl('/assets/arena_tactical_fg.webp'),
    chevronColor: 'rgba(255, 148, 36, 0.32)',
    warmupBeltBot: 'range_armored',
    warmupAerialBot: 'range_clay',
    signatureBot: 'range_armored',
    signatureLabel: 'Steel Plate +3 (2×)',
    featuredTargets: ['range_armored', 'range_armored', 'range_bullseye', 'range_clay', 'range_outlaw'],
    featuredDistractors: ['range_civilian', 'range_bomb', 'range_bomb'],
  },
  haunted: {
    id: 'haunted',
    theme: 'range',
    mode: 'popup',
    name: 'Haunted Mansion',
    shortName: 'Haunted',
    tagline: 'Graveyard wall, pillar peeks & Midnight Haunt Phantom waves',
    mechanicName: 'Pillar Peeks & Midnight Haunt',
    lanes: [],
    slots: [
      { id: 0, x: 0.16, y: 0.43, depthLayer: 0, scale: 0.80, popDirection: 'right' },
      { id: 1, x: 0.33, y: 0.43, depthLayer: 0, scale: 0.80, popDirection: 'up' },
      { id: 2, x: 0.50, y: 0.43, depthLayer: 0, scale: 0.80, popDirection: 'up' },
      { id: 3, x: 0.67, y: 0.43, depthLayer: 0, scale: 0.80, popDirection: 'up' },
      { id: 4, x: 0.84, y: 0.43, depthLayer: 0, scale: 0.80, popDirection: 'left' },
      { id: 5, x: 0.20, y: 0.71, depthLayer: 1, scale: 1.00, popDirection: 'up' },
      { id: 6, x: 0.40, y: 0.71, depthLayer: 1, scale: 1.00, popDirection: 'up' },
      { id: 7, x: 0.60, y: 0.71, depthLayer: 1, scale: 1.00, popDirection: 'up' },
      { id: 8, x: 0.80, y: 0.71, depthLayer: 1, scale: 1.00, popDirection: 'up' },
    ],
    aerialLaneY: 0.23,
    speedMultiplier: 1.12,
    maxConcurrentBonus: 1,
    thumbAsset: assetUrl('/assets/thumbs/haunted.webp'),
    baseAsset: assetUrl('/assets/arena_haunted_base.webp'),
    midAsset: assetUrl('/assets/arena_haunted_mid.webp'),
    fgAsset: assetUrl('/assets/arena_haunted_fg.webp'),
    chevronColor: 'rgba(120, 245, 165, 0.30)',
    warmupBeltBot: 'range_ghost',
    warmupAerialBot: 'range_clay',
    signatureBot: 'range_ghost',
    signatureLabel: 'Phantom +2',
    featuredTargets: ['range_ghost', 'range_ghost', 'range_ghost', 'range_bullseye', 'range_clay'],
    featuredDistractors: ['range_mascot', 'range_mascot', 'range_bomb'],
  },
  pirate: {
    id: 'pirate',
    theme: 'range',
    mode: 'popup',
    name: 'Pirate Cove',
    shortName: 'Pirate Cove',
    tagline: 'Galleon bulwark peeks, rum barrels & Broadside Clay Volleys',
    mechanicName: 'Bulwark Peeks & Broadside Volley',
    lanes: [],
    slots: [
      { id: 0, x: 0.16, y: 0.42, depthLayer: 0, scale: 0.80, popDirection: 'right' },
      { id: 1, x: 0.33, y: 0.42, depthLayer: 0, scale: 0.80, popDirection: 'up' },
      { id: 2, x: 0.50, y: 0.42, depthLayer: 0, scale: 0.80, popDirection: 'up' },
      { id: 3, x: 0.67, y: 0.42, depthLayer: 0, scale: 0.80, popDirection: 'up' },
      { id: 4, x: 0.84, y: 0.42, depthLayer: 0, scale: 0.80, popDirection: 'left' },
      { id: 5, x: 0.18, y: 0.71, depthLayer: 1, scale: 1.02, popDirection: 'up' },
      { id: 6, x: 0.39, y: 0.71, depthLayer: 1, scale: 1.02, popDirection: 'up' },
      { id: 7, x: 0.61, y: 0.71, depthLayer: 1, scale: 1.02, popDirection: 'up' },
      { id: 8, x: 0.82, y: 0.71, depthLayer: 1, scale: 1.02, popDirection: 'up' },
    ],
    aerialLaneY: 0.23,
    speedMultiplier: 1.14,
    maxConcurrentBonus: 1,
    thumbAsset: assetUrl('/assets/thumbs/pirate.webp'),
    baseAsset: assetUrl('/assets/arena_pirate_base.webp'),
    midAsset: assetUrl('/assets/arena_pirate_mid.webp'),
    fgAsset: assetUrl('/assets/arena_pirate_fg.webp'),
    chevronColor: 'rgba(255, 196, 72, 0.32)',
    warmupBeltBot: 'range_pirate',
    warmupAerialBot: 'range_clay',
    signatureBot: 'range_pirate',
    signatureLabel: 'Corsair Board +2',
    featuredTargets: ['range_pirate', 'range_pirate', 'range_clay', 'range_clay', 'range_armored'],
    featuredDistractors: ['range_civilian', 'range_bomb', 'range_mascot'],
  },
  holodeck: {
    id: 'holodeck',
    theme: 'range',
    mode: 'popup',
    name: 'Space Holo-Deck',
    shortName: 'Holo-Deck',
    tagline: 'Dual holo barriers, Holo-Reticles (+3) & Holo-Overdrive slot swaps',
    mechanicName: 'Holo-Overdrive & Slot Swaps',
    lanes: [],
    slots: [
      { id: 0, x: 0.15, y: 0.41, depthLayer: 0, scale: 0.80, popDirection: 'up' },
      { id: 1, x: 0.32, y: 0.41, depthLayer: 0, scale: 0.80, popDirection: 'up' },
      { id: 2, x: 0.50, y: 0.41, depthLayer: 0, scale: 0.80, popDirection: 'up' },
      { id: 3, x: 0.68, y: 0.41, depthLayer: 0, scale: 0.80, popDirection: 'up' },
      { id: 4, x: 0.85, y: 0.41, depthLayer: 0, scale: 0.80, popDirection: 'up' },
      { id: 5, x: 0.20, y: 0.70, depthLayer: 1, scale: 1.02, popDirection: 'up' },
      { id: 6, x: 0.40, y: 0.70, depthLayer: 1, scale: 1.02, popDirection: 'up' },
      { id: 7, x: 0.60, y: 0.70, depthLayer: 1, scale: 1.02, popDirection: 'up' },
      { id: 8, x: 0.80, y: 0.70, depthLayer: 1, scale: 1.02, popDirection: 'up' },
    ],
    aerialLaneY: 0.21,
    speedMultiplier: 1.2,
    maxConcurrentBonus: 2,
    thumbAsset: assetUrl('/assets/thumbs/holodeck.webp'),
    baseAsset: assetUrl('/assets/arena_holodeck_base.webp'),
    midAsset: assetUrl('/assets/arena_holodeck_mid.webp'),
    fgAsset: assetUrl('/assets/arena_holodeck_fg.webp'),
    chevronColor: 'rgba(0, 229, 255, 0.34)',
    warmupBeltBot: 'range_holo',
    warmupAerialBot: 'range_clay',
    signatureBot: 'range_holo',
    signatureLabel: 'Holo-Reticle +3',
    featuredTargets: ['range_holo', 'range_holo', 'range_armored', 'range_clay', 'range_bullseye'],
    featuredDistractors: ['range_bomb', 'range_civilian', 'range_mascot'],
  },
} as const;

export type PlayerShape =
  | 'circle'
  | 'diamond'
  | 'triangle'
  | 'square'
  | 'hex'
  | 'star';

export interface PlayerIdentity {
  readonly id: number;
  readonly name: string;
  readonly color: string;
  readonly glowColor: string;
  readonly shape: PlayerShape;
}

export const PLAYER_IDENTITIES: readonly PlayerIdentity[] = [
  {
    id: 0,
    name: 'Cyan',
    color: '#00E5FF',
    glowColor: 'rgba(0, 229, 255, 0.35)',
    shape: 'circle',
  },
  {
    id: 1,
    name: 'Hot Pink',
    color: '#FF3D9A',
    glowColor: 'rgba(255, 61, 154, 0.35)',
    shape: 'diamond',
  },
  {
    id: 2,
    name: 'Lime',
    color: '#A3FF12',
    glowColor: 'rgba(163, 255, 18, 0.35)',
    shape: 'triangle',
  },
  {
    id: 3,
    name: 'Amber',
    color: '#FFB800',
    glowColor: 'rgba(255, 184, 0, 0.35)',
    shape: 'square',
  },
  {
    id: 4,
    name: 'Violet',
    color: '#B37BFF',
    glowColor: 'rgba(179, 123, 255, 0.35)',
    shape: 'hex',
  },
  {
    id: 5,
    name: 'Coral',
    color: '#FF6B4A',
    glowColor: 'rgba(255, 107, 74, 0.35)',
    shape: 'star',
  },
] as const;

export type BotTypeId =
  | 'runner'
  | 'skipper'
  | 'hover_drone'
  | 'armored_crate'
  | 'gold_return'
  | 'cryo_bot'
  | 'forge_bot'
  | 'cyber_orb'
  | 'sprout_bot'
  | 'cleaner'
  | 'depot_cat'
  | 'battery_bot'
  | 'boost_double'
  | 'boost_magnet'
  | 'boost_freeze'
  | 'mystery_box'
  | 'range_bullseye'
  | 'range_duck'
  | 'range_outlaw'
  | 'range_armored'
  | 'range_clay'
  | 'range_gold'
  | 'range_ghost'
  | 'range_pirate'
  | 'range_holo'
  | 'range_civilian'
  | 'range_mascot'
  | 'range_bomb';

export interface BotConfig {
  readonly type: BotTypeId;
  readonly points: number;
  readonly hitRadiusY: number;
  readonly speedX: number;
  readonly windupMs?: number;
  readonly maxPerRound?: number;
  readonly maxHp?: number;
  readonly jamDurationMs?: number;
  readonly aerial?: boolean;
  readonly isDistractor?: boolean;
  readonly isBooster?: boolean;
}

export const BOT_CONFIGS: Record<BotTypeId, BotConfig> = {
  runner: {
    type: 'runner',
    points: 1,
    hitRadiusY: 0.076,
    speedX: 0.145,
    maxHp: 1,
  },
  skipper: {
    type: 'skipper',
    points: 2,
    hitRadiusY: 0.070,
    speedX: 0.215,
    windupMs: 450,
    maxHp: 1,
  },
  hover_drone: {
    type: 'hover_drone',
    points: 2,
    hitRadiusY: 0.074,
    speedX: 0.185,
    maxHp: 1,
    aerial: true,
  },
  armored_crate: {
    type: 'armored_crate',
    points: 3,
    hitRadiusY: 0.088,
    speedX: 0.098,
    maxHp: 2,
  },
  gold_return: {
    type: 'gold_return',
    points: 3,
    hitRadiusY: 0.084,
    speedX: 0.105,
    maxPerRound: 2,
    maxHp: 1,
  },
  cryo_bot: {
    type: 'cryo_bot',
    points: 2,
    hitRadiusY: 0.074,
    speedX: 0.190,
    maxHp: 1,
  },
  forge_bot: {
    type: 'forge_bot',
    points: 2,
    hitRadiusY: 0.078,
    speedX: 0.155,
    maxHp: 1,
  },
  cyber_orb: {
    type: 'cyber_orb',
    points: 3,
    hitRadiusY: 0.070,
    speedX: 0.205,
    maxHp: 1,
    aerial: true,
  },
  sprout_bot: {
    type: 'sprout_bot',
    points: 2,
    hitRadiusY: 0.076,
    speedX: 0.140,
    maxHp: 1,
  },
  cleaner: {
    type: 'cleaner',
    points: -1,
    hitRadiusY: 0.076,
    speedX: 0.095,
    maxHp: 1,
    isDistractor: true,
  },
  depot_cat: {
    type: 'depot_cat',
    points: -2,
    hitRadiusY: 0.074,
    speedX: 0.115,
    maxHp: 1,
    isDistractor: true,
  },
  battery_bot: {
    type: 'battery_bot',
    points: 0,
    hitRadiusY: 0.074,
    speedX: 0.125,
    maxHp: 1,
    jamDurationMs: EMP_JAM_DURATION_MS,
    isDistractor: true,
  },
  boost_double: {
    type: 'boost_double',
    points: 0,
    hitRadiusY: 0.075,
    speedX: 0.135,
    maxHp: 1,
    aerial: true,
    isBooster: true,
  },
  boost_magnet: {
    type: 'boost_magnet',
    points: 0,
    hitRadiusY: 0.075,
    speedX: 0.135,
    maxHp: 1,
    aerial: true,
    isBooster: true,
  },
  boost_freeze: {
    type: 'boost_freeze',
    points: 0,
    hitRadiusY: 0.075,
    speedX: 0.135,
    maxHp: 1,
    aerial: true,
    isBooster: true,
  },
  mystery_box: {
    type: 'mystery_box',
    points: 0,
    hitRadiusY: 0.078,
    speedX: 0.128,
    maxHp: 1,
    aerial: true,
    isBooster: true,
  },
  range_bullseye: {
    type: 'range_bullseye',
    points: 1,
    hitRadiusY: 0.082,
    speedX: 0,
    maxHp: 1,
  },
  range_duck: {
    type: 'range_duck',
    points: 2,
    hitRadiusY: 0.076,
    speedX: 0,
    maxHp: 1,
  },
  range_outlaw: {
    type: 'range_outlaw',
    points: 2,
    hitRadiusY: 0.078,
    speedX: 0,
    maxHp: 1,
  },
  range_armored: {
    type: 'range_armored',
    points: 3,
    hitRadiusY: 0.086,
    speedX: 0,
    maxHp: 2,
  },
  range_clay: {
    type: 'range_clay',
    points: 2,
    hitRadiusY: 0.074,
    speedX: 0.26,
    maxHp: 1,
    aerial: true,
  },
  range_gold: {
    type: 'range_gold',
    points: 3,
    hitRadiusY: 0.082,
    speedX: 0,
    maxPerRound: 2,
    maxHp: 1,
  },
  range_ghost: {
    type: 'range_ghost',
    points: 2,
    hitRadiusY: 0.078,
    speedX: 0,
    maxHp: 1,
  },
  range_pirate: {
    type: 'range_pirate',
    points: 2,
    hitRadiusY: 0.078,
    speedX: 0,
    maxHp: 1,
  },
  range_holo: {
    type: 'range_holo',
    points: 3,
    hitRadiusY: 0.076,
    speedX: 0,
    maxHp: 1,
  },
  range_civilian: {
    type: 'range_civilian',
    points: -1,
    hitRadiusY: 0.078,
    speedX: 0,
    maxHp: 1,
    isDistractor: true,
  },
  range_mascot: {
    type: 'range_mascot',
    points: -2,
    hitRadiusY: 0.078,
    speedX: 0,
    maxHp: 1,
    isDistractor: true,
  },
  range_bomb: {
    type: 'range_bomb',
    points: 0,
    hitRadiusY: 0.076,
    speedX: 0,
    maxHp: 1,
    jamDurationMs: EMP_JAM_DURATION_MS,
    isDistractor: true,
  },
} as const;

export const RUNNER_CONFIG = BOT_CONFIGS.runner;

export const SHIFT_NICKNAMES: readonly string[] = [
  'Parcel Pal',
  'Tape Ninja',
  'Box Wrangler',
  'Scanner Ace',
  'Forklift Hero',
  'Dock Star',
  'Label Wiz',
  'Pallet Pro',
  'Shift Lead',
  'Magnet Kid',
  'Crate Champ',
  'Return Ranger',
];

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 4;
