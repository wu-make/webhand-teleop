import type { Vec3 } from '../types';

/**
 * One-Euro Filter (Casiez et al., CHI 2012)
 * Adaptive low-pass filter widely used in VR and robot teleoperation:
 * strong jitter suppression at low speed, minimal phase lag at high speed.
 */
export class OneEuroFilter {
  private minCutoff: number;
  private beta: number;
  private dCutoff: number;
  private xPrev: number | null = null;
  private dxPrev = 0;
  private tPrev: number | null = null;

  constructor(minCutoff = 1.4, beta = 0.08, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  public setParams(minCutoff: number, beta: number): void {
    this.minCutoff = Math.max(0.1, minCutoff);
    this.beta = Math.max(0.0, beta);
  }

  public reset(value?: number): void {
    this.xPrev = value ?? null;
    this.dxPrev = 0;
    this.tPrev = null;
  }

  private alpha(cutoff: number, dt: number): number {
    const tau = 1.0 / (2.0 * Math.PI * cutoff);
    return 1.0 / (1.0 + tau / dt);
  }

  public filter(x: number, timestampSec: number): number {
    if (this.xPrev === null || this.tPrev === null) {
      this.xPrev = x;
      this.tPrev = timestampSec;
      this.dxPrev = 0;
      return x;
    }

    const dt = Math.max(1e-4, Math.min(0.25, timestampSec - this.tPrev));
    this.tPrev = timestampSec;

    const dx = (x - this.xPrev) / dt;
    const aD = this.alpha(this.dCutoff, dt);
    const dxHat = aD * dx + (1.0 - aD) * this.dxPrev;
    this.dxPrev = dxHat;

    // Reject sensor noise before raising bandwidth on purposeful movement.
    const speed = Math.abs(dxHat);
    const cutoff =
      this.minCutoff + Math.min(32, this.beta * (this.beta > 5 ? Math.max(0, speed - 0.045) : speed));
    const aX = this.alpha(cutoff, dt);
    const xHat = aX * x + (1.0 - aX) * this.xPrev;
    this.xPrev = xHat;

    return xHat;
  }
}

export class OneEuroVec3Filter {
  private fx: OneEuroFilter;
  private fy: OneEuroFilter;
  private fz: OneEuroFilter;

  constructor(minCutoff = 1.4, beta = 0.12) {
    this.fx = new OneEuroFilter(minCutoff, beta);
    this.fy = new OneEuroFilter(minCutoff, beta);
    this.fz = new OneEuroFilter(minCutoff, beta);
  }

  public setParams(minCutoff: number, beta: number): void {
    this.fx.setParams(minCutoff, beta);
    this.fy.setParams(minCutoff, beta);
    this.fz.setParams(minCutoff, beta);
  }

  public reset(v?: Vec3): void {
    this.fx.reset(v?.x);
    this.fy.reset(v?.y);
    this.fz.reset(v?.z);
  }

  public filter(v: Vec3, timestampSec: number): Vec3 {
    return {
      x: this.fx.filter(v.x, timestampSec),
      y: this.fy.filter(v.y, timestampSec),
      z: this.fz.filter(v.z, timestampSec),
    };
  }
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothStep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}
