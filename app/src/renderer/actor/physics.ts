import type { ActorTurn } from './types.js';

// Targets are angular offsets (degrees) from the authored local pose.
// Stiffness in s^-2, damping in s^-1. Limits apply to each local joint.
// Hair and skirt use asymmetric stops on the side facing the body.
export const PHYSICS = {
  hz: 120,
  maxGap: .15,
  velocityResponse: 24,
  maxSpeed: 650,        // native dots/s
  maxAcceleration: 2800,
  yawDrag: .044,        // degrees of lag per degree/s
  lateral: .009,
  longitudinal: .006,
  vertical: .005,
  hair: { stiffness: 260, damping: 18, limit: 14, inward: 4 },
  tips: { stiffness: 175, damping: 13, limit: 16, inward: 7 },
  lock: { stiffness: 320, damping: 22, limit: 6, inward: 2 },
  ear: { stiffness: 440, damping: 25, limit: 5 },
  earPitch: { stiffness: 170, damping: 17, limit: 10 },
  lockPitch: { stiffness: 220, damping: 20, limit: 11 },
  ahoge: { stiffness: 210, damping: 13, limit: 18 },
  bow: { stiffness: 300, damping: 15, limit: 12 },
  skirt: { stiffness: 235, damping: 16, limit: 15 },
  tail: { stiffness: 350, damping: 23, limit: 8, falloff: .07, follow: .87 },
};

type Tuning = { stiffness: number; damping: number; limit: number };
type Axis = 0 | 1 | 2;
type Joint = {
  bone: string; axis: Axis; tuning: Tuning; min: number; max: number;
  value: number; velocity: number;
};

export interface Motion {
  walkWeight?: number;
  brush?: {left:number;right:number;tuft:number};
  bristle?: number; tailBristle?: number;
  yaw: number;             // continuous heading in degrees
  x: number; up: number;   // displacement since previous sample, native dots
  roll?: number; pitch?: number;
  bodyRoll?: number; bodyPitch?: number;
  sleeping?: boolean;
  continuous?: boolean;
  side?: number; back?: number; flare?: number;  // optional authored impulses
}

const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v));
const cfg = PHYSICS;
const dt = 1 / cfg.hz;

function advance(j: Joint, target: number, tension = 1) {
  const { stiffness, damping } = j.tuning;
  const goal = Math.max(j.min, Math.min(j.max, target));
  j.velocity += ((goal - j.value) * stiffness * tension - j.velocity * damping * Math.sqrt(tension)) * dt;
  j.value += j.velocity * dt;
  if (j.value < j.min || j.value > j.max) {
    j.value = Math.max(j.min, Math.min(j.max, j.value));
    j.velocity = 0;
  }
  if (Math.abs(goal - j.value) < .01 && Math.abs(j.velocity) < .1) {
    j.value = goal;
    j.velocity = 0;
  }
  return j.value;
}

export class BoneSprings {
  private readonly joints: Joint[] = [];
  private joint(bone: string, axis: Axis, tuning: Tuning, min = -tuning.limit, max = tuning.limit) {
    const j = { bone, axis, tuning, min, max, value: 0, velocity: 0 };
    this.joints.push(j);
    return j;
  }

  private readonly hair = ['hairC', 'hairL', 'hairR'].map((name, i) => {
    const sign = i === 1 ? 1 : i === 2 ? -1 : 0;
    const swing = (bone: string, p: typeof cfg.hair) =>
      this.joint(bone, 0, p, sign > 0 ? -p.inward : -p.limit, sign < 0 ? p.inward : p.limit);
    return {
      root: swing(name+'1', cfg.hair), tip: swing(name+'2', cfg.tips),
      back: this.joint(name+'1', 1, cfg.hair, -2),
      end: this.joint(name+'2', 1, cfg.tips, -3),
    };
  });
  private readonly sides = ['L', 'R'].map((s, i) => ({
    sign: i ? -1 : 1,
    lock: this.joint('lock'+s, 0, cfg.lock, i ? -cfg.lock.limit : -cfg.lock.inward,
      i ? cfg.lock.inward : cfg.lock.limit),
    ear: this.joint('ear'+s, 0, cfg.ear),
    earPitch: this.joint('ear'+s, 1, cfg.earPitch),
    lockPitch: this.joint('lock'+s, 1, cfg.lockPitch, 0),
    skirt: this.joint('skirt'+s, 0, cfg.skirt, i ? -cfg.skirt.limit : 0, i ? 0 : cfg.skirt.limit),
  }));
  private readonly front = this.joint('skirtF', 1, cfg.skirt, -cfg.skirt.limit, 0);
  private readonly back = this.joint('skirtB', 1, cfg.skirt, 0);
  private readonly ahoge = this.joint('ahoge', 0, cfg.ahoge);
  private readonly bow = this.joint('bow', 0, cfg.bow);
  private readonly tail = Array.from({ length: 7 }, (_, i) => {
    const speed = 1 - i * cfg.tail.falloff;
    const tuning = { ...cfg.tail, stiffness: cfg.tail.stiffness * speed ** 2,
      damping: cfg.tail.damping * speed };
    return { yaw: this.joint('tail'+(i+1), 2, tuning),
      lift: this.joint('tail'+(i+1), 1, tuning, -3, 4) };
  });

  private vx = 0;
  private vz = 0;
  private lastYaw?: number;
  private remainder = 0;
  private pendingTurn = 0;
  private pendingX = 0;
  private pendingUp = 0;

  reset() {
    for (const j of this.joints) j.value = j.velocity = 0;
    this.vx = this.vz = this.remainder = 0;
    this.lastYaw = undefined;
    this.pendingTurn = this.pendingX = this.pendingUp = 0;
  }

  step(seconds: number, m: Motion): ActorTurn[] {
    if (seconds > cfg.maxGap) this.reset();
    const turn = (m.yaw - (this.lastYaw ?? m.yaw)) % 360;
    this.lastYaw = m.yaw;
    if (seconds > 0 && seconds <= cfg.maxGap) {
      // Share each sample between overlapping fixed steps. Never drop a
      // pointer delta on a display that updates faster than the physics.
      const delta = turn > 180 ? turn-360 : turn < -180 ? turn+360 : turn;
      let left = seconds;
      while (left > 1e-10) {
        const slice = Math.min(left, dt - this.remainder);
        const fraction = slice / seconds;
        this.pendingTurn += delta * fraction;
        this.pendingX += m.x * fraction;
        this.pendingUp += m.up * fraction;
        left -= slice;
        this.remainder += slice;
        if (this.remainder + 1e-10 >= dt) {
          this.integrate(m, this.pendingTurn / dt, clamp(this.pendingX / dt, cfg.maxSpeed),
            clamp(this.pendingUp / dt, cfg.maxSpeed));
          this.remainder = this.pendingTurn = this.pendingX = this.pendingUp = 0;
        }
      }
    }
    // Preserve quiet quantization without stepping a moving silhouette.
    const turns: ActorTurn[] = [];
    for (const j of this.joints) {
      const angle = m.continuous ? j.value : Math.round(j.value);
      if (Math.abs(angle)>.001) turns.push([j.bone, j.axis, angle]);
    }
    return turns;
  }

  private integrate(m: Motion, yawRate: number, vx: number, vz: number) {
    // Smooth integer window positions before differentiating. Acceleration is
    // measured in screen space, then resolved along local left and forward.
    const ax = clamp((vx - this.vx) * cfg.velocityResponse, cfg.maxAcceleration);
    const az = clamp((vz - this.vz) * cfg.velocityResponse, cfg.maxAcceleration);
    this.vx += ax * dt;
    this.vz += az * dt;
    const yaw = m.yaw * Math.PI / 180;
    const inertia = -(ax * cfg.lateral + this.vx * .018) * Math.cos(yaw);
    const side = clamp((m.side ?? 0) - yawRate * cfg.yawDrag + inertia, 28);
    const rear = clamp((m.side ?? 0) + yawRate * cfg.yawDrag + inertia, 28);
    const back = (m.back ?? 0) + (ax * cfg.longitudinal + this.vx * .12) * Math.sin(yaw);
    const lift = -az * cfg.vertical;
    const flare = (m.flare ?? 0) + Math.abs(yawRate) * .018 + lift;
    // Gravity in the tilted head frame pulls hanging locks back to vertical.
    const gravity = -.65 * (m.roll ?? 0);
    const down = -Math.sin((m.bodyRoll ?? 0) * Math.PI / 180);
    const pitch = -.5 * (m.pitch ?? 0);
    // A resting strand slides across the cushion. Reduce heading drag so its
    // tip trails the head tilt rather than snapping ahead during a roll.
    const hair = (m.sleeping ? .4 : 1) + 1.4*(m.bristle ?? 0);
    const tail = 1 + 1.6*(m.tailBristle ?? m.bristle ?? 0);
    for (const [i,h] of this.hair.entries()) {
      const push = !m.brush || !i ? 0 : i===1 ? m.brush.left : m.brush.right;
      // Hair hangs behind the pivot. A positive turn sweeps its base
      // toward -Y, so inertia deflects the hanging section toward +Y.
      const root = advance(h.root, rear * (m.sleeping ? .1 : .55) + gravity + push, hair);
      advance(h.tip, root * .95, hair);
      const bend = advance(h.back, back * .55 + pitch + lift * .55, hair);
      advance(h.end, bend, hair);
    }
    // Drive pitch with filtered vertical velocity, not a phase track. Only
    // the walk loads these springs. The lock stop keeps tips behind the face.
    const walk = m.walkWeight ?? 0;
    const riseSpeed = clamp(this.vz, 10);
    for (const s of this.sides) {
      const push = !m.brush ? 0 : s.sign>0 ? m.brush.left : m.brush.right;
      advance(s.lock, side * .32 + gravity + push, hair);
      advance(s.ear, -side * .16 + s.sign * lift * .25 + (m.sleeping ? push : 0));
      advance(s.earPitch, walk * (-2.5 + .78 * riseSpeed));
      advance(s.lockPitch, walk * (7.4 - .39 * riseSpeed));
      advance(s.skirt, s.sign * flare + side * .24 + down * 12);
    }
    const hem = -Math.sin((m.bodyPitch ?? 0)*Math.PI/180)*8;
    advance(this.front, -flare + back * .3 + hem);
    advance(this.back, flare + back * .6 + hem);
    advance(this.ahoge, -side * .7 - gravity + (m.brush?.tuft ?? 0), hair);
    advance(this.bow, side * .55 + lift * .5);

    // Only the base gets the full impulse. A slower joint follows the
    // preceding joint's actual angle, not its target, down the tail.
    let twist = side * .42 - down * 6;
    let rise = lift * .55 + back * .25;
    for (const segment of this.tail) {
      twist = advance(segment.yaw, twist, tail) * cfg.tail.follow;
      rise = advance(segment.lift, rise, tail) * cfg.tail.follow;
    }
  }
}
