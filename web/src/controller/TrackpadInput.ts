import { clamp01 } from '@bot-break/shared';

export class TrackpadInput {
  private readonly el: HTMLElement;
  private readonly onDeltaAim: (x: number, y: number) => void;
  private activePointerId: number | null = null;
  private lastClientX = 0;
  private lastClientY = 0;
  private curX = 0.5;
  private curY = 0.5;
  private sensitivity = 1.0;

  constructor(
    el: HTMLElement,
    onAim: (x: number, y: number) => void
  ) {
    this.el = el;
    this.onDeltaAim = onAim;

    this.el.addEventListener('pointerdown', (ev) => {
      if (this.activePointerId !== null) return;
      this.activePointerId = ev.pointerId;
      this.lastClientX = ev.clientX;
      this.lastClientY = ev.clientY;
      this.el.setPointerCapture?.(ev.pointerId);
    });

    this.el.addEventListener('pointermove', (ev) => {
      if (ev.pointerId !== this.activePointerId) return;
      const dx = ev.clientX - this.lastClientX;
      const dy = ev.clientY - this.lastClientY;
      this.lastClientX = ev.clientX;
      this.lastClientY = ev.clientY;

      const rect = this.el.getBoundingClientRect();
      const scaleX = (1.35 * this.sensitivity) / Math.max(180, rect.width);
      const scaleY = (1.35 * this.sensitivity) / Math.max(150, rect.height);

      this.curX = clamp01(this.curX + dx * scaleX);
      this.curY = clamp01(this.curY + dy * scaleY);
      this.onDeltaAim(this.curX, this.curY);
    });

    const endPointer = (ev: PointerEvent) => {
      if (ev.pointerId === this.activePointerId) {
        this.activePointerId = null;
      }
    };
    this.el.addEventListener('pointerup', endPointer);
    this.el.addEventListener('pointercancel', endPointer);
  }

  setPosition(x: number, y: number): void {
    this.curX = clamp01(x);
    this.curY = clamp01(y);
  }

  setSensitivity(mult: number): void {
    this.sensitivity = Math.max(0.5, Math.min(2.2, mult));
  }
}
