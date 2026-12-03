export interface StrokeDetectorOptions {
  reverseMinPx?: number;
  straightPx?: number;
}

interface AxisState {
  dir: -1 | 0 | 1;
  dist: number;
  last: number;
}

const DEFAULT_REVERSE_MIN_PX = 3;
const DEFAULT_STRAIGHT_PX = 12;
const MIN_STEP_PX = 0.5;

export class StrokeDetector {
  private readonly reverseMinPx: number;
  private readonly straightPx: number;
  private initialized = false;
  private x: AxisState = { dir: 0, dist: 0, last: 0 };
  private y: AxisState = { dir: 0, dist: 0, last: 0 };

  constructor(opts: StrokeDetectorOptions = {}) {
    this.reverseMinPx = opts.reverseMinPx ?? DEFAULT_REVERSE_MIN_PX;
    this.straightPx = opts.straightPx ?? DEFAULT_STRAIGHT_PX;
  }

  reset(x: number, y: number): void {
    this.initialized = true;
    this.x = { dir: 0, dist: 0, last: x };
    this.y = { dir: 0, dist: 0, last: y };
  }

  move(x: number, y: number): boolean {
    if (!this.initialized) {
      this.reset(x, y);
      return false;
    }

    const hitX = this.updateAxis(this.x, x);
    const hitY = this.updateAxis(this.y, y);
    return hitX || hitY;
  }

  private updateAxis(axis: AxisState, pos: number): boolean {
    const delta = pos - axis.last;
    const step = Math.abs(delta);
    if (step < MIN_STEP_PX) {
      return false;
    }

    axis.last = pos;
    const dir: -1 | 1 = delta > 0 ? 1 : -1;
    let triggered = false;

    if (axis.dir !== 0 && axis.dir !== dir) {
      if (axis.dist >= this.reverseMinPx) {
        triggered = true;
      }
      axis.dir = dir;
      axis.dist = step;
    } else {
      axis.dir = dir;
      axis.dist += step;
    }

    if (axis.dist >= this.straightPx) {
      triggered = true;
      axis.dist = 0;
    }

    return triggered;
  }
}
