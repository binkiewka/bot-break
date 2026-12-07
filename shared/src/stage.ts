import { STAGE_ASPECT } from './constants.js';

export interface LetterboxRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface StagePoint {
  readonly x: number;
  readonly y: number;
  readonly inside: boolean;
}

export interface CanvasPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * Computes the centered 16:9 stage rectangle inside an arbitrary viewport.
 */
export function computeLetterboxRect(
  viewportW: number,
  viewportH: number
): LetterboxRect {
  if (viewportW <= 0 || viewportH <= 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }

  const currentAspect = viewportW / viewportH;
  if (currentAspect > STAGE_ASPECT) {
    const height = viewportH;
    const width = height * STAGE_ASPECT;
    const x = (viewportW - width) / 2;
    return { x, y: 0, width, height };
  }

  const width = viewportW;
  const height = width / STAGE_ASPECT;
  const y = (viewportH - height) / 2;
  return { x: 0, y, width, height };
}

/**
 * Maps client pixel coordinates into normalized [0, 1] x [0, 1] stage coordinates.
 * Reports whether the pointer fell inside the letterboxed 16:9 stage.
 */
export function clientToStageNormalized(
  clientX: number,
  clientY: number,
  rect: LetterboxRect
): StagePoint {
  if (rect.width <= 0 || rect.height <= 0) {
    return { x: 0.5, y: 0.5, inside: false };
  }
  const rawX = (clientX - rect.x) / rect.width;
  const rawY = (clientY - rect.y) / rect.height;
  const inside = rawX >= 0 && rawX <= 1 && rawY >= 0 && rawY <= 1;
  return {
    x: clamp01(rawX),
    y: clamp01(rawY),
    inside,
  };
}

/**
 * Converts normalized [0, 1] stage coordinates to canvas pixel coordinates.
 */
export function stageNormalizedToCanvas(
  nx: number,
  ny: number,
  canvasW: number,
  canvasH: number
): CanvasPoint {
  return {
    x: clamp01(nx) * canvasW,
    y: clamp01(ny) * canvasH,
  };
}

/**
 * Computes Euclidean distance in stage-Y units so circular targets stay
 * geometrically circular on a 16:9 screen.
 */
export function aspectCorrectedDistance(
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = (ax - bx) * STAGE_ASPECT;
  const dy = ay - by;
  return Math.hypot(dx, dy);
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}
