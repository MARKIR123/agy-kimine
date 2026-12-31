import type { SleepFrame } from './sleep-pose.js';
import type { ActorScale, ActorTurn } from './types.js';
import { nearKnot, identity, inverse, power, product, rotations, slerp, type Quat } from './rotation.js';

export function speedLimit(name:string) {
  const limit = /^(fore|shin)/.test(name) ? 13 : /^(arm|thigh)/.test(name) ? 11 :
    /^(root|hips|chest|head)$/.test(name) ? 8 : 24;
  return limit*24*1.5/1000; // degrees/ms
}

type Sample = { time:number; frame:SleepFrame };
function channels({frame}:Sample) {
  const {turns,scales} = frame.pose;
  const offsets = new Map<string,number[]>();
  for (const [bone,,,up=0,forward=0] of turns??[]) {
    const [u,v] = offsets.get(bone)??[0,0];
    offsets.set(bone,[u+up,v+forward]);
  }
  const factors = new Map<string,number[]>();
  for (const [bone,scale,w=1] of scales??[]) {
    const prev = factors.get(bone)??[1,1,1];
    factors.set(bone,scale.map((v,i)=>prev[i]*(1+(v-1)*w)));
  }
  return {rot:rotations(turns),offsets,factors};
}

function arc(a:Quat,b:Quat) {
  const delta = product(inverse(a),b);
  return Math.atan2(Math.hypot(delta[0],delta[1],delta[2]),Math.abs(delta[3]))*360/Math.PI;
}

// Keep the two displayed samples, even if they belong to an unfinished blend.
// Extrapolate the outgoing velocity with a short exponential decay. Smoothstep
// gives the incoming motion zero weight and zero derivative at the cut.
export class PoseTransition {
  private previous?:Sample;
  private last?:Sample;
  private source?: { a:Sample; b:Sample; before:ReturnType<typeof channels>; from:ReturnType<typeof channels> };
  private key?:string;
  get active() { return !!this.source; }
  get lastWrists() { return this.last?.frame.pose.wrists; }

  step(time:number,key:string,goal:SleepFrame,directFrom?:string) {
    const last = this.last;
    if (!last || time<last.time || time-last.time>500) {
      this.source = this.previous = undefined;
    } else if (key!==this.key && (this.source || this.key!==directFrom)) {
      // A reaction authored relative to this exact rest pose needs no fade-in.
      // Keep inertia for cuts made during an earlier reaction or transition.
      const a = this.previous??last;
      this.source = {a,b:last,before:channels(a),from:channels(last)};
    }
    this.key = key;
    let frame = goal;
    if (this.source && last) {
      const {a,b,before,from} = this.source;
      const age = time-b.time, interval = b.time-a.time;
      const u = Math.min(1,age/360);
      const weight = u*u*(3-2*u);
      const coast = interval>0 ? -55*Math.expm1(-age/55)/interval : 0;
      function mix(x:number,y:number,z:number) {
        return (1-weight)*(y+(y-x)*coast)+weight*z;
      }
      const next = channels({time,frame:goal});
      const current = rotations(last.frame.pose.turns);
      const turns:ActorTurn[] = [];
      const scales:ActorScale[] = [];
      let limited = false;
      for (const name of new Set([...from.rot.keys(),...next.rot.keys(),...current.keys()])) {
        const q = from.rot.get(name)??identity;
        const start = slerp(before.rot.get(name)??q,q,1+coast);
        const target = next.rot.get(name)??identity;
        const cur = current.get(name)??identity;
        let value = slerp(start,target,weight);
        const max = speedLimit(name)*(time-last.time);
        const distance = arc(cur,value);
        // Very large cuts can require longer than 360 ms at the joint limit.
        if (distance>max+1e-7) {
          limited = true;
          value = product(cur,power(product(inverse(cur),value),max/distance));
        }
        const axes = last.frame.pose.turns?.filter(turn=>turn[0]===name);
        const reference = [0,1,2].map(axis=>axes?.find(t=>t[1]===axis)?.[2]??0);
        const d = nearKnot(value,reference,0);
        const offset = (i:number)=>mix(before.offsets.get(name)?.[i]??0,from.offsets.get(name)?.[i]??0,next.offsets.get(name)?.[i]??0);
        turns.push([name,0,d[0],offset(0),offset(1)],[name,1,d[1]],[name,2,d[2]]);
      }
      for (const name of new Set([...from.factors.keys(),...next.factors.keys()])) {
        const factor = (i:number)=>Math.max(.01,mix(before.factors.get(name)?.[i]??1,
          from.factors.get(name)?.[i]??1,next.factors.get(name)?.[i]??1));
        scales.push([name,[factor(0),factor(1),factor(2)]]);
      }
      if (u===1 && !limited) this.source=undefined;
      else {
        const f = a.frame, g = b.frame;
        const fist = (i:number)=>Math.max(0,Math.min(1,mix(f.pose.fists?.[i]??0,g.pose.fists?.[i]??0,goal.pose.fists?.[i]??0)));
        const nest = goal.nest && g.nest ? {...goal.nest,
          x:mix(f.nest?.x??g.nest.x,g.nest.x,goal.nest.x),y:mix(f.nest?.y??g.nest.y,g.nest.y,goal.nest.y)} : goal.nest;
        frame = {...goal, nest, x:mix(f.x,g.x,goal.x),y:mix(f.y,g.y,goal.y),
          side:mix(f.side,g.side,goal.side),prone:mix(f.prone,g.prone,goal.prone),
          pose:{...goal.pose,turns,scales,fists:[fist(0),fist(1)],
            tailWidth:mix(f.pose.tailWidth??1,g.pose.tailWidth??1,goal.pose.tailWidth??1)}};
      }
    }
    if (last && time>last.time && time-last.time<=500) this.previous = last;
    this.last = {time,frame};
    return frame;
  }
}
