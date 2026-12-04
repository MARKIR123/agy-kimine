import type { Rect, TaskbarSide } from '../../shared/types.js';

const TICK_MS = 1000 / 60;
const TICK_SECONDS = 1 / 60;
const SPRING_MS = 250;
const MIN_THROW_SPEED = 20;
const MIN_SLIDE_SPEED = 5;
const SWING_LENGTH = 300;
const MAX_SHEAR_PER_ROW = 0.16;
const SWING_OMEGA = 14;
const SWING_ZETA = 0.28;
const SWING_STIFFNESS = SWING_OMEGA * SWING_OMEGA;
const SWING_DAMPING = 2 * SWING_ZETA * SWING_OMEGA;
const SWING_REST_ANGLE = 0.003;
const SWING_REST_VELOCITY = 0.03;
export const DRAG_RELEASE_MS = 100;
export const DEFAULT_GRAVITY = 1800;
/**
 * Landing speed threshold (px/s) for a dizzy hard landing.
 * Under DEFAULT_GRAVITY (1800 px/s^2), continuous free fall from 200 screen pixels
 * reaches sqrt(2 * 1800 * 200) ≈ 848.5 px/s; 60 Hz discrete ticks reach 840 px/s
 * at 200 px and 870 px/s at 204 px.
 */
export const DIZZY_LANDING_SPEED = 850;

export function isDizzyLanding(
  landedSpeed: number | undefined,
  threshold = DIZZY_LANDING_SPEED,
): boolean {
  return (
    typeof landedSpeed === 'number' &&
    Number.isFinite(landedSpeed) &&
    landedSpeed >= threshold
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export interface DragSample {
  x: number;
  y: number;
  at: number;
}

export function dragReleaseVelocity(samples: readonly DragSample[]): { vx: number; vy: number } {
  const end = samples.at(-1);
  if (!end || samples.length < 2) return { vx: 0, vy: 0 };

  const startAt = Math.max(samples[0].at, end.at - DRAG_RELEASE_MS);
  const duration = (end.at - startAt) / 1000;
  if (duration <= 0) return { vx: 0, vy: 0 };

  const nextIndex = samples.findIndex((sample, i) => i > 0 && sample.at > startAt);
  const before = samples[nextIndex - 1];
  const after = samples[nextIndex];
  const fraction = (startAt - before.at) / (after.at - before.at);
  const startX = before.x + (after.x - before.x) * fraction;
  const startY = before.y + (after.y - before.y) * fraction;
  return { vx: (end.x - startX) / duration, vy: (end.y - startY) / duration };
}

export interface BodyDeform {
  /** Negative values delete rows, positive values duplicate rows. */
  squashRows: number;
  shearPerRow: number;
  pivotRow: number;
}

export function rowShearOffset(
  row: number,
  deform: Pick<BodyDeform, 'shearPerRow' | 'pivotRow'>,
): number {
  if (deform.shearPerRow === 0) return 0;
  return Math.round((row - deform.pivotRow) * deform.shearPerRow) || 0;
}

interface BodyPhysicsOptions {
  x: number;
  y: number;
  width: number;
  footOffsetY: number;
  workArea: Rect;
  gravity?: number;
  dnd?: () => boolean;
}

export interface BodyFrame {
  x: number;
  y: number;
  airborne: boolean;
  deform: BodyDeform;
  landedSpeed?: number;
}

export class BodyPhysics {
  private x: number;
  private y: number;
  private width: number;
  private footOffsetY: number;
  private workArea: Rect;
  private readonly gravity: number;
  private readonly dnd: () => boolean;
  private vx = 0;
  private vy = 0;
  private elapsedMs = 0;
  private squash = 0;
  private springMs = 0;
  private grabbed = false;
  private pivotRow = 0;
  private swingAngle = 0;
  private swingVelocity = 0;

  constructor(opts: BodyPhysicsOptions) {
    this.x = opts.x;
    this.y = opts.y;
    this.width = opts.width;
    this.footOffsetY = opts.footOffsetY;
    this.workArea = { ...opts.workArea };
    this.gravity = opts.gravity ?? DEFAULT_GRAVITY;
    this.dnd = opts.dnd ?? (() => false);
    this.clampPosition();
  }

  private get right(): number {
    return Math.max(this.workArea.x, this.workArea.x + this.workArea.width - this.width);
  }

  private get ground(): number {
    return Math.max(this.workArea.y, this.workArea.y + this.workArea.height - this.footOffsetY);
  }

  private get airborne(): boolean {
    return !this.grabbed && (this.y < this.ground || this.vy < 0);
  }

  private get swinging(): boolean {
    return this.swingAngle !== 0 || this.swingVelocity !== 0;
  }

  get settled(): boolean {
    return !this.airborne && this.vx === 0 && this.vy === 0 && this.squash === 0 && !this.swinging;
  }

  setWorkArea(r: Rect, _taskbarSide: TaskbarSide): void {
    // All taskbar edges are already accounted for by the work area.
    this.workArea = { ...r };
    if (!this.grabbed) this.clampPosition();
  }

  setStageGeometry(width: number, footOffsetY: number): void {
    this.y += this.footOffsetY - footOffsetY;
    this.width = width;
    this.footOffsetY = footOffsetY;
    if (!this.grabbed) this.clampPosition();
  }

  grab(pivot: { x: number; y: number }, _now: number): void {
    this.grabbed = true;
    this.pivotRow = Number.isFinite(pivot.y) ? Math.round(pivot.y) : 0;
    this.vx = 0;
    this.vy = 0;
    this.squash = 0;
    this.springMs = 0;
    this.swingAngle = 0;
    this.swingVelocity = 0;
    this.elapsedMs = 0;
  }

  drag(dx: number, dy: number, _now: number): void {
    if (!this.grabbed) return;
    if (Number.isFinite(dx)) this.x += dx;
    if (Number.isFinite(dy)) this.y += dy;
    if (!Number.isFinite(dx) || dx === 0) return;
    this.swingAngle = clamp(
      this.swingAngle - dx / SWING_LENGTH,
      -MAX_SHEAR_PER_ROW,
      MAX_SHEAR_PER_ROW,
    );
  }

  reset(): void {
    this.grabbed = false;
    this.vx = 0;
    this.vy = 0;
    this.squash = 0;
    this.springMs = 0;
    this.swingAngle = 0;
    this.swingVelocity = 0;
    this.pivotRow = 0;
    this.elapsedMs = 0;
    this.clampPosition();
  }

  release(vx: number, vy: number, _now: number): void {
    this.grabbed = false;
    this.swingAngle = 0;
    this.swingVelocity = 0;
    this.pivotRow = 0;
    const throws = !this.dnd() && Number.isFinite(vx) && Number.isFinite(vy)
      && Math.hypot(vx, vy) >= MIN_THROW_SPEED;
    this.vx = throws ? vx : 0;
    this.vy = throws ? vy : 0;
    this.squash = 0;
    this.elapsedMs = 0;
    this.clampPosition();
  }

  click(_now: number): void {
    this.grabbed = false;
    this.swingAngle = 0;
    this.swingVelocity = 0;
    this.pivotRow = 0;
    this.startSpring(2);
  }

  step(dtMs: number): BodyFrame {
    this.elapsedMs += Math.min(Math.max(dtMs, 0), 100);
    let landedSpeed: number | undefined;
    while (this.elapsedMs >= TICK_MS && !this.settled) {
      this.elapsedMs -= TICK_MS;
      landedSpeed = this.tick() ?? landedSpeed;
    }
    if (this.settled) this.elapsedMs = 0;

    let squashRows = 0;
    if (this.squash !== 0) {
      const t = this.springMs / SPRING_MS;
      const displacement = -this.squash * Math.exp(-2.25 * t) * Math.cos(2 * Math.PI * t);
      squashRows = Math.sign(displacement) * Math.round(Math.abs(displacement)) || 0;
    }
    return {
      x: this.x,
      y: this.y,
      airborne: this.airborne,
      deform: {
        squashRows,
        shearPerRow: this.swingAngle || 0,
        pivotRow: this.grabbed || this.swinging ? this.pivotRow : 0,
      },
      ...(landedSpeed === undefined ? {} : { landedSpeed }),
    };
  }

  private clampPosition(): void {
    this.x = Math.min(Math.max(this.x, this.workArea.x), this.right);
    this.y = Math.min(Math.max(this.y, this.workArea.y), this.ground);
  }

  private startSpring(rows: number): void {
    this.squash = rows;
    this.springMs = 0;
  }

  private tick(): number | undefined {
    if (this.swinging) {
      const accel = -SWING_STIFFNESS * this.swingAngle - SWING_DAMPING * this.swingVelocity;
      this.swingVelocity += accel * TICK_SECONDS;
      const nextAngle = this.swingAngle + this.swingVelocity * TICK_SECONDS;
      if (nextAngle >= MAX_SHEAR_PER_ROW) {
        this.swingAngle = MAX_SHEAR_PER_ROW;
        if (this.swingVelocity > 0) this.swingVelocity = 0;
      } else if (nextAngle <= -MAX_SHEAR_PER_ROW) {
        this.swingAngle = -MAX_SHEAR_PER_ROW;
        if (this.swingVelocity < 0) this.swingVelocity = 0;
      } else {
        this.swingAngle = nextAngle;
      }
      if (
        Math.abs(this.swingAngle) < SWING_REST_ANGLE &&
        Math.abs(this.swingVelocity) < SWING_REST_VELOCITY
      ) {
        this.swingAngle = 0;
        this.swingVelocity = 0;
      }
    }
    if (this.grabbed) return;

    if (this.squash !== 0) {
      this.springMs += TICK_MS;
      if (this.springMs + 1e-9 >= SPRING_MS) this.squash = 0;
    }

    const inFlight = this.airborne;
    this.x += this.vx * TICK_SECONDS;
    if (this.right === this.workArea.x) {
      this.x = this.right;
      this.vx = 0;
    } else if (this.vx > 0 && this.x >= this.right) {
      this.x = this.right;
      this.vx *= -0.5;
    } else if (this.vx < 0 && this.x <= this.workArea.x) {
      this.x = this.workArea.x;
      this.vx *= -0.5;
    }
    if (!inFlight) {
      this.vx *= 0.86;
      if (Math.abs(this.vx) < MIN_SLIDE_SPEED) this.vx = 0;
    }

    if (!inFlight && this.vy === 0) return;
    this.vy += this.gravity * TICK_SECONDS;
    this.y += this.vy * TICK_SECONDS;
    if (this.y >= this.ground && this.vy >= 0) {
      const speed = this.vy;
      this.y = this.ground;
      this.vy = 0;
      this.startSpring(Math.min(4, Math.max(1, Math.ceil(speed / 300))));
      return speed;
    }
    if (this.y <= this.workArea.y) {
      this.y = this.workArea.y;
      this.vy = 0;
    }
  }
}
