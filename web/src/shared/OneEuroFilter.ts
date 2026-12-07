/**
 * 1-Euro adaptive low-pass filter (Casiez et al.) for smooth cursor hover
 * combined with zero-lag fast flicks.
 */
export class OneEuroFilter {
  private readonly minCutoff: number;
  private readonly beta: number;
  private readonly dCutoff: number;
  private xPrev: number | null = null;
  private dxPrev = 0;
  private tPrevMs: number | null = null;

  constructor(minCutoff = 1.6, beta = 0.04, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  reset(): void {
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrevMs = null;
  }

  filter(x: number, timestampMs: number): number {
    if (this.xPrev === null || this.tPrevMs === null) {
      this.xPrev = x;
      this.tPrevMs = timestampMs;
      return x;
    }

    const dt = Math.max(0.004, Math.min(0.2, (timestampMs - this.tPrevMs) / 1000));
    this.tPrevMs = timestampMs;

    const dx = (x - this.xPrev) / dt;
    const alphaD = smoothingFactor(dt, this.dCutoff);
    const dxHat = alphaD * dx + (1 - alphaD) * this.dxPrev;
    this.dxPrev = dxHat;

    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const alpha = smoothingFactor(dt, cutoff);
    const xHat = alpha * x + (1 - alpha) * this.xPrev;
    this.xPrev = xHat;
    return xHat;
  }
}

function smoothingFactor(dt: number, cutoff: number): number {
  const r = 2 * Math.PI * cutoff * dt;
  return r / (r + 1);
}
