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
  tips: { stiffness: 175, damping: 13, limit: 24, inward: 7 },
  lock: { stiffness: 185, damping: 14, limit: 9, inward: 2 },
  ear: { stiffness: 185, damping: 14, limit: 8 },
  earPitch: { stiffness: 170, damping: 12, limit: 12 },
  lockPitch: { stiffness: 170, damping: 12, limit: 14 },
  ahoge: { stiffness: 210, damping: 13, limit: 18 },
  bow: { stiffness: 300, damping: 15, limit: 12 },
  skirt: { stiffness: 215, damping: 14, limit: 18 },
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
  strideRoll?: number; strideHeight?: number;
  brush?: {left:number;right:number;tuft:number};
  bristle?: number; tailBristle?: number;
  yaw: number;             // continuous heading in degrees
  x: number; up: number;   // displacement since previous sample, native dots
  roll?: number; pitch?: number; look?: number;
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
    lockPitch: this.joint('lock'+s, 1, cfg.lockPitch, -2),
    skirtPitch: this.joint('skirt'+s, 1, cfg.skirt),
    skirt: this.joint('skirt'+s, 0, cfg.skirt, i ? -cfg.skirt.limit : 0, i ? 0 : cfg.skirt.limit),
  }));
  private readonly front = this.joint('skirtF', 1, cfg.skirt, -cfg.skirt.limit, 0);
  private readonly back = this.joint('skirtB', 1, cfg.skirt, 0);
  private readonly ahoge = this.joint('ahoge', 0, cfg.ahoge);
  private readonly tuftPitch = this.joint('ahoge', 1, cfg.earPitch, -14, 16);
  private readonly ribbon = this.joint('bow', 1, cfg.bow);
  private readonly bow = this.joint('bow', 0, cfg.bow);
  private readonly tail = Array.from({ length: 7 }, (_, i) => {
    const speed = 1 - i * cfg.tail.falloff;
    const tuning = { ...cfg.tail, stiffness: cfg.tail.stiffness * speed ** 2,
      damping: cfg.tail.damping * speed };
    // The reference starts at the relaxed sideways curve of the standing tail.
    const k=i+1;
    return { rest:(3.2+.9*k)*Math.sin(-k*.075*2*Math.PI),
      curl:this.joint('tail'+k,0,tuning),
      yaw: this.joint('tail'+k, 2, tuning),
      lift: this.joint('tail'+(i+1), 1, tuning, -3, 7) };
  });

  private lastPitch?:number;
  private nod=0;
  private sway=0;
  private bounce=0;
  private vx = 0;
  private vz = 0;
  private lastYaw?: number;
  private remainder = 0;
  private pendingTurn = 0;
  private pendingX = 0;
  private pendingUp = 0;

  reset() {
    for (const j of this.joints) j.value = j.velocity = 0;
    this.lastPitch=undefined;
    this.nod=this.sway=this.bounce=0;
    this.vx = this.vz = this.remainder = 0;
    this.lastYaw = undefined;
    this.pendingTurn = this.pendingX = this.pendingUp = 0;
  }

  step(seconds: number, m: Motion): ActorTurn[] {
    if (seconds > cfg.maxGap) this.reset();
    const heading=m.yaw+(m.look??0);
    const turn=(heading-(this.lastYaw??heading))%360;
    this.lastYaw=heading;
    const pitch=m.pitch??0;
    const nod=(pitch-(this.lastPitch??pitch)) / Math.max(dt,seconds);
    this.lastPitch=pitch;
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
          this.nod+=.2*(clamp(nod,240)-this.nod);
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
    if(m.walkWeight)for(const segment of this.tail){
      const bias=segment.rest*m.walkWeight;
      const yaw=turns.find(t=>t[0]===segment.yaw.bone && t[1]===2);
      if(yaw)yaw[2]+=bias;
      else turns.push([segment.yaw.bone,2,bias]);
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
    // Excite the springs with the actual pelvic roll and vertical excursion.
    // Both already include the start/stop envelope, and stop with the feet.
    const walk=m.walkWeight??0;
    this.sway+=.23*((walk ? (m.strideRoll??0)/2 : 0)-this.sway);
    this.bounce+=.25*(((m.strideHeight??0)+.8*walk)/.74-this.bounce);
    const sway=this.sway,bounce=this.bounce;
    const air=back*(1-walk);
    for (const [i,h] of this.hair.entries()) {
      const push = !m.brush || !i ? 0 : i===1 ? m.brush.left : m.brush.right;
      // Hair hangs behind the pivot. A positive turn sweeps its base
      // toward -Y, so inertia deflects the hanging section toward +Y.
      const wind=(i===1?1.5:i===2?-1.5:0)*walk;
      const root=advance(h.root,rear*(m.sleeping?.1:.55)+gravity+push+wind+(i?4.5:5)*sway,hair);
      advance(h.tip,root*(.95+.38*walk)+(i?0:2.15*sway),hair);
      const bend=advance(h.back,air*.55+pitch*(1-walk)+lift*.55+6.3*walk+3.45*bounce,hair);
      advance(h.end,bend*(1+.22*walk)+5.1*walk+1.6*bounce,hair);
    }
    // A change of gaze, a nod or a landing carries the tips past rest.
    // Use velocities for transients so a held pose can fully settle.
    const impact=clamp(.036*this.nod+.29*lift+.045*this.vz,8);
    const reaction=(1-walk)*(m.sleeping?.55:1);
    for (const s of this.sides) {
      const push = !m.brush ? 0 : s.sign>0 ? m.brush.left : m.brush.right;
      const sign=s.sign;
      advance(s.lock,side*.32+gravity+push+sign*(2.8*walk+(sign>0?3.3:2.35)*sway+bounce),hair);
      advance(s.ear,-side*.16+sign*(lift*.25+1.2*walk+3.3*sway+1.15*bounce)+(m.sleeping?push:0));
      const turn=sign*clamp(.012*yawRate+.12*(m.roll??0)+.24*side,5);
      const tug=Math.abs(push);
      advance(s.earPitch,-2*walk+5.65*bounce+reaction*(-impact+turn+.4*tug-.12*back));
      advance(s.lockPitch,5.4*walk+4.45*bounce+sign*1.45*sway+
        reaction*(.73*impact-.72*turn+.16*(m.pitch??0)+.35*tug+.36*back));
      advance(s.skirt,sign*(flare+5.2*walk-2.7*bounce)+side*.24+down*12+(sign>0?3.4:.8)*sway);
      advance(s.skirtPitch,sign>0?.5*walk+7.4*sway:-2*walk+3.45*sway+2.2*bounce);
    }
    const hem = -Math.sin((m.bodyPitch ?? 0)*Math.PI/180)*8;
    const spread=9.5*walk-7.35*bounce;
    advance(this.front,-flare+air*.3+hem-spread+1.8*sway);
    advance(this.back,flare+air*.6+hem+spread+1.6*sway);
    advance(this.ahoge,-side*.7-gravity+(m.brush?.tuft??0)+9.65*sway,hair);
    advance(this.tuftPitch,1.5*walk+7.2*bounce,hair);
    advance(this.ribbon,2.9*walk-2.65*bounce);
    advance(this.bow, side * .55 + lift * .5);

    // Only the base gets the full impulse. A slower joint follows the
    // preceding joint's actual angle, not its target, down the tail.
    let twist=side*.42-down*6-3.9*sway;
    let rise=lift*.55+air*.25-.95*bounce;
    for(const [i,segment] of this.tail.entries()){
      const liftBias=[4.5,2.8,1.8,1,.5,0,0][i]*walk;
      advance(segment.curl,1.6*Math.sin(-(i+1)*.2*Math.PI)*walk,tail);
      twist=advance(segment.yaw,twist,tail)*(cfg.tail.follow-.34*walk)-(2.7+i*.25)*sway;
      rise=(advance(segment.lift,rise+liftBias,tail)-liftBias)*cfg.tail.follow-.28*bounce;
    }
  }
}
