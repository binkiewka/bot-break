import {
  clamp01,
  createMotionReference,
  projectOrientationToStage,
  type MotionReference,
} from '@bot-break/shared';
import { t } from '../shared/i18n.js';
import { OneEuroFilter } from '../shared/OneEuroFilter.js';

export type MotionStatus =
  | { state: 'idle' }
  | { state: 'pending' }
  | { state: 'active' }
  | { state: 'error'; reason: string };

export class MotionInput {
  // Tuned for silky-smooth normalized [0, 1] tracking without jitter or drag
  private readonly filterX = new OneEuroFilter(2.8, 22.0, 1.0);
  private readonly filterY = new OneEuroFilter(2.8, 22.0, 1.0);
  private lastOutX = 0.5;
  private lastOutY = 0.5;

  private listening = false;
  private hasData = false;
  private sensitivity = 1.0;

  private lastAlpha = 0;
  private lastBeta = 30;
  private lastGamma = 0;
  private lastScreenAngle = 0;
  private ref: MotionReference | null = null;

  private timeoutId: number | null = null;
  private readonly onAim: (x: number, y: number, force?: boolean) => void;
  private readonly onStatus: (status: MotionStatus) => void;

  private readonly boundOrientation = (ev: DeviceOrientationEvent) =>
    this.handleOrientation(ev);

  constructor(
    onAim: (x: number, y: number, force?: boolean) => void,
    onStatus: (status: MotionStatus) => void
  ) {
    this.onAim = onAim;
    this.onStatus = onStatus;
  }

  setSensitivity(mult: number): void {
    this.sensitivity = Math.max(0.5, Math.min(2.2, mult));
  }

  async enableFromGesture(): Promise<void> {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      this.onStatus({
        state: 'error',
        reason: t('motion.unavailable'),
      });
      return;
    }

    if (!window.isSecureContext) {
      this.onStatus({
        state: 'error',
        reason: t('motion.https'),
      });
      return;
    }

    this.hasData = false;

    const DevOrient = window.DeviceOrientationEvent as typeof DeviceOrientationEvent & {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };

    if (typeof DevOrient.requestPermission === 'function') {
      try {
        const perm = await DevOrient.requestPermission();
        if (perm !== 'granted') {
          this.onStatus({
            state: 'error',
            reason: deniedMessageForBrowser(),
          });
          return;
        }
      } catch {
        this.onStatus({
          state: 'error',
          reason: deniedMessageForBrowser(),
        });
        return;
      }
    }

    this.onStatus({ state: 'pending' });
    this.attachListener();
  }

  private attachListener(): void {
    if (!this.listening) {
      window.addEventListener('deviceorientation', this.boundOrientation);
      this.listening = true;
    }

    if (this.timeoutId !== null) window.clearTimeout(this.timeoutId);
    this.timeoutId = window.setTimeout(() => {
      if (!this.hasData && this.listening) {
        this.onStatus({
          state: 'error',
          reason: t('motion.noData'),
        });
      }
    }, 1500);
  }

  centre(): void {
    this.ref = createMotionReference(
      this.lastAlpha,
      this.lastBeta,
      this.lastGamma,
      this.lastScreenAngle
    );
    this.filterX.reset();
    this.filterY.reset();
    this.onAim(0.5, 0.5, true);
  }

  private handleOrientation(ev: DeviceOrientationEvent): void {
    if (ev.alpha === null || ev.beta === null || ev.gamma === null) return;

    const screenAngleDeg =
      typeof window.screen?.orientation?.angle === 'number'
        ? window.screen.orientation.angle
        : typeof (window as unknown as { orientation?: number }).orientation === 'number'
          ? (window as unknown as { orientation: number }).orientation
          : 0;

    this.lastAlpha = ev.alpha;
    this.lastBeta = ev.beta;
    this.lastGamma = ev.gamma;
    this.lastScreenAngle = screenAngleDeg;

    if (!this.hasData) {
      this.hasData = true;
      if (this.timeoutId !== null) {
        window.clearTimeout(this.timeoutId);
        this.timeoutId = null;
      }
      this.ref = createMotionReference(
        ev.alpha,
        ev.beta,
        ev.gamma,
        screenAngleDeg
      );
      this.onStatus({ state: 'active' });
    }

    if (!this.ref) {
      this.ref = createMotionReference(
        ev.alpha,
        ev.beta,
        ev.gamma,
        screenAngleDeg
      );
    }

    const raw = projectOrientationToStage(
      this.ref,
      ev.alpha,
      ev.beta,
      ev.gamma,
      screenAngleDeg,
      this.sensitivity
    );

    const nowMs = performance.now();
    const smoothX = clamp01(this.filterX.filter(raw.x, nowMs));
    const smoothY = clamp01(this.filterY.filter(raw.y, nowMs));
    if (Math.hypot(smoothX - this.lastOutX, smoothY - this.lastOutY) < 0.0012) {
      return;
    }
    this.lastOutX = smoothX;
    this.lastOutY = smoothY;
    this.onAim(smoothX, smoothY, false);
  }

  disable(): void {
    if (this.timeoutId !== null) {
      window.clearTimeout(this.timeoutId);
      this.timeoutId = null;
    }
    if (this.listening) {
      window.removeEventListener('deviceorientation', this.boundOrientation);
      this.listening = false;
    }
    this.hasData = false;
    this.ref = null;
    this.filterX.reset();
    this.filterY.reset();
    this.onStatus({ state: 'idle' });
  }
}

function deniedMessageForBrowser(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isIos = /iPad|iPhone|iPod/.test(ua);
  if (isIos) {
    return t('motion.deniedIos');
  }
  return t('motion.deniedOther');
}
