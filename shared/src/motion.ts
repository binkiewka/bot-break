import { clamp01 } from './stage.js';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface MotionReference {
  readonly localAxis: Vec3;
  readonly hRefX: number;
  readonly hRefY: number;
  readonly hRightX: number;
  readonly hRightY: number;
  readonly pitchRef: number;
}

/**
 * Builds world rotation R = Rz(alpha) * Rx(beta) * Ry(gamma) * Rz(-screenAngle)
 * and transforms a local device unit vector v into world coordinates.
 */
export function rotateDeviceVector(
  alphaDeg: number,
  betaDeg: number,
  gammaDeg: number,
  screenAngleDeg: number,
  localVec: Vec3
): Vec3 {
  const d2r = Math.PI / 180;
  const a = alphaDeg * d2r;
  const b = betaDeg * d2r;
  const g = gammaDeg * d2r;
  const s = -screenAngleDeg * d2r;

  const cs = Math.cos(s);
  const ss = Math.sin(s);
  const lx = cs * localVec.x - ss * localVec.y;
  const ly = ss * localVec.x + cs * localVec.y;
  const lz = localVec.z;

  const cg = Math.cos(g);
  const sg = Math.sin(g);
  const yx = cg * lx + sg * lz;
  const yy = ly;
  const yz = -sg * lx + cg * lz;

  const cb = Math.cos(b);
  const sb = Math.sin(b);
  const xx = yx;
  const xy = cb * yy - sb * yz;
  const xz = sb * yy + cb * yz;

  const ca = Math.cos(a);
  const sa = Math.sin(a);
  return normalizeVec3({
    x: ca * xx - sa * xy,
    y: sa * xx + ca * xy,
    z: xz,
  });
}

/**
 * Captures a natural reference pointing vector when Centre is tapped.
 * Uses the top edge of the phone (+Y_screen) for typical remote grips (0..64 deg tilt)
 * so wrist roll produces 0 cross-talk, and switches to -Z_screen only if held nearly vertical.
 */
export function createMotionReference(
  alphaDeg: number,
  betaDeg: number,
  gammaDeg: number,
  screenAngleDeg: number
): MotionReference {
  const topCandidate = rotateDeviceVector(
    alphaDeg,
    betaDeg,
    gammaDeg,
    screenAngleDeg,
    { x: 0, y: 1, z: 0 }
  );
  const localAxis: Vec3 =
    Math.abs(topCandidate.z) >= 0.9 ? { x: 0, y: 0, z: -1 } : { x: 0, y: 1, z: 0 };

  const fRef =
    localAxis.y > 0
      ? topCandidate
      : rotateDeviceVector(alphaDeg, betaDeg, gammaDeg, screenAngleDeg, localAxis);

  const hLen = Math.hypot(fRef.x, fRef.y);
  const hRefX = hLen > 1e-5 ? fRef.x / hLen : 0;
  const hRefY = hLen > 1e-5 ? fRef.y / hLen : 1;

  const hRightX = hRefY;
  const hRightY = -hRefX;
  const pitchRef = Math.asin(Math.max(-1, Math.min(1, fRef.z)));

  return {
    localAxis,
    hRefX,
    hRefY,
    hRightX,
    hRightY,
    pitchRef,
  };
}

/**
 * Projects current device orientation onto normalized [0, 1] x [0, 1] TV stage coords.
 * Turning right increases x; tilting nose up decreases y (toward top of screen).
 */
export function projectOrientationToStage(
  ref: MotionReference,
  alphaDeg: number,
  betaDeg: number,
  gammaDeg: number,
  screenAngleDeg: number,
  sensitivity: number
): { x: number; y: number } {
  const f = rotateDeviceVector(
    alphaDeg,
    betaDeg,
    gammaDeg,
    screenAngleDeg,
    ref.localAxis
  );

  const dFwd = f.x * ref.hRefX + f.y * ref.hRefY;
  const dRight = f.x * ref.hRightX + f.y * ref.hRightY;
  const deltaYaw = Math.atan2(dRight, dFwd);
  const deltaPitch = Math.asin(Math.max(-1, Math.min(1, f.z))) - ref.pitchRef;

  const halfFovX = ((16 * Math.PI) / 180) / Math.max(0.5, sensitivity);
  const halfFovY = ((11 * Math.PI) / 180) / Math.max(0.5, sensitivity);

  return {
    x: clamp01(0.5 + deltaYaw / (2 * halfFovX)),
    y: clamp01(0.5 - deltaPitch / (2 * halfFovY)),
  };
}

function normalizeVec3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-6) return { x: 0, y: 1, z: 0 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}
