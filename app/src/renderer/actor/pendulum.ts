// Native dots, seconds, degrees. In screen space positive roll swings feet right.
export const SWING = {
  hz: 120, stiffness: 164, damping: 4.85, drive: .98, velocityResponse: 34,
  maxAngle: 50, maxSpeed: 820, maxAcceleration: 15000,
  shakeSpeed: 185, shakeSeconds: 2.5, quietSeconds: 6,
  follow: 8, releaseStiffness: 230, releaseDamping: 28,
};
const dt = 1 / SWING.hz;
const bound = (v: number, limit: number) => Math.min(limit, Math.max(-limit, v));
export type Point = { x: number; y: number };

export class Pendulum {
  angle = 0;
  omega = 0;
  follow = 0;
  dizzy = false;
  quiet = 0;
  private vigorous = 0;
  private grace = 0;
  private vx = 0;
  private vy = 0;
  private ticks = 0;
  private last = 0;
  private previous: Point;
  private sampled: Point;
  private released = false;

  constructor(readonly rest: number, origin: Point, private supported = false) {
    this.previous = this.sampled = origin;
  }

  release() { this.released = true; }

  // Interpolate pointer position at fixed instants, including display rates
  // above 120 Hz. Only the outer renderer quantizes the resulting angles.
  advance(seconds: number, point: Point) {
    if (!Number.isFinite(seconds + point.x + point.y) || seconds <= this.last) return;
    if (seconds - this.last > .5) {
      this.ticks = Math.floor(seconds * SWING.hz);
      this.vx = this.vy = this.omega = this.follow = 0;
      this.angle = this.released ? 0 : this.rest;
      this.sampled = point;
      this.vigorous = this.grace = 0;
    }
    while ((this.ticks + 1) * dt <= seconds + 1e-9) {
      const f = (++this.ticks * dt - this.last) / (seconds - this.last);
      const x = this.previous.x + (point.x - this.previous.x) * f;
      const y = this.previous.y + (point.y - this.previous.y) * f;
      this.tick((x-this.sampled.x)/dt, (y-this.sampled.y)/dt);
      this.sampled = { x, y };
    }
    this.previous = point;
    this.last = seconds;
  }

  private tick(dx: number, dy: number) {
    const p = SWING;
    const ax = bound((bound(dx,p.maxSpeed)-this.vx)*p.velocityResponse, p.maxAcceleration);
    const ay = bound((bound(dy,p.maxSpeed)-this.vy)*p.velocityResponse, p.maxAcceleration);
    this.vx += ax * dt;
    this.vy += ay * dt;
    const speed = Math.hypot(this.vx, this.vy);
    if (!this.released) {
      this.quiet = speed < 12 ? this.quiet + dt : 0;
      // A reversal passes through zero speed. Allow that short pause, but
      // don't add up unrelated throws or a single long, steady translation.
      if (speed > p.shakeSpeed && Math.hypot(ax,ay) > 600) this.grace = .23;
      this.grace -= dt;
      this.vigorous = this.grace > 0 ? this.vigorous + dt : 0;
      if (this.vigorous >= p.shakeSeconds) this.dizzy = true;
    }

    const a = this.angle * Math.PI / 180;
    const limit = this.supported ? 25 : p.maxAngle;
    const drive = (this.supported ? .46 : 1) * p.drive * (-ax*Math.cos(a) + ay*Math.sin(a));
    const goal = this.released ? 0 : this.rest;
    const torque = this.released
      ? -p.releaseStiffness*this.angle - p.releaseDamping*this.omega
      : p.stiffness*(goal-this.angle) - p.damping*this.omega + drive;
    this.omega += torque * dt;
    this.angle += this.omega * dt;
    if (Math.abs(this.angle) > limit) {
      this.angle = bound(this.angle, limit);
      this.omega = 0;
    }
    this.follow += (bound(-this.omega*.024,p.follow) - this.follow) * dt*22;
    if (Math.abs(this.angle-goal)<.27 && Math.abs(this.omega)<3 && speed<1) {
      this.angle = goal;
      this.omega = this.follow = 0;
    }
  }
}
