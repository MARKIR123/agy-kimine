import { unfoldSit } from './cheer-sit.js';
import { angles, identity, product, rotations, slerp } from './rotation.js';
import type { ActorPose, ActorTurn } from './types.js';

export const HANDOFF_MS = 420;
export const handoffDuration = (from: ActorPose) => from.chinRest || from.seated ? HANDOFF_MS : 240;

// Use the displayed pose, including a partially folded elbow. Interpolate
// rotations on the sphere: adjacent Euler representations can differ by 360°.
export function blendFromPose(from: ActorPose, target: ActorPose, ms: number) {
  const duration = handoffDuration(from);
  if (ms >= duration) return;
  const t = Math.max(0,ms/duration);
  const k = t*t*(3-2*t);
  const mix = (a=0,b=0)=>a+(b-a)*k;
  const start = rotations(from.turns), end = rotations(target.turns);
  const seat=from.seated && k>0 ? unfoldSit(from.seated.frame,k) : undefined;
  const legs=seat && rotations(seat.turns);
  const turns: ActorTurn[] = [];
  for (const bone of new Set([...start.keys(),...end.keys()])) {
    const dest=end.get(bone)??identity;
    const r = legs && /^(hips|thigh[LR]|shin[LR])$/.test(bone)
      ? product(slerp(identity,dest,k),legs.get(bone)!)
      : slerp(start.get(bone)??identity,dest,k);
    angles(r).forEach((angle,i)=>turns.push([bone,i as 0|1|2,angle]));
  }
  const scales: NonNullable<ActorPose['scales']> = [];
  for (const [pose,w] of [[from,1-k],[target,k]] as const) {
    for (const [bone,, ,up,fwd] of pose.turns??[]) {
      if (seat && pose===from && bone==='root' && up) {
        turns.push([bone,0,0,seat.z*from.seated!.px]);
        continue;
      }
      if (up||fwd) turns.push([bone,0,0,(up??0)*w,(fwd??0)*w]);
    }
    for (const [bone,factors,weight=1] of pose.scales??[]) scales.push([bone,factors,w*weight]);
  }
  target.turns=turns;
  target.scales=scales;
  target.yaw=mix(from.yaw,target.yaw);
  target.look=mix(from.look,target.look);
  if(from.crouch || target.crouch)target.crouch=mix(from.crouch,target.crouch);
  if(from.air || target.air)target.air=mix(from.air,target.air);
  target.t=mix(from.t,target.t);
  if (from.seated) target.seated=seat ? {...from.seated,frame:seat.at} : from.seated;
  if (seat) {
    target.ankles=[seat.ankleL+k*(target.ankles?.[0]??0),seat.ankleR+k*(target.ankles?.[1]??0)];
  } else if (from.yawn===undefined || target.ankles) {
    target.ankles=[mix(from.ankles?.[0],target.ankles?.[0]),mix(from.ankles?.[1],target.ankles?.[1])];
  }
  if (from.phone && !target.phone && ms<150) {
    target.phone={...from.phone,fade:(from.phone.fade??1)*(1-ms/150)};
  }
  if (target.phone) {
    const fade=target.phone.fade??1;
    const reach=target.phone.reach?.map((v,i)=>v.map((b,j)=>
      1+(mix(from.phone?.reach?.[i][j]??1,b)-1)*fade) as [number,number,number]);
    target.phone={...target.phone,reach};
  }
  if (from.fists || target.fists) {
    target.fists=[mix(from.fists?.[0],target.fists?.[0]),mix(from.fists?.[1],target.fists?.[1])];
  }
  if(from.wrists || target.wrists){
    const hand=(i:number)=>{
      const a=from.wrists?.[i], b=target.wrists?.[i];
      if(a && b)return k<.5?a:b;
      const pose=a??b, weight=a ? 1-k : k;
      if(!pose || weight<.15)return null;
      const start=pose.shape==='wave' ? .63 : .85;
      return {...pose,size:start+((pose.size??1)-start)*weight};
    };
    target.wrists=[hand(0),hand(1)];
  }
  if (from.chinRest || target.chinRest) {
    target.chinRest=true;
    target.downGaze=mix(from.downGaze,target.downGaze);
    target.sideGaze=mix(from.sideGaze,target.sideGaze);
  }
  if (from.yawn!==undefined && k<.5) {
    target.yawn=from.yawn;
    if (!target.phone?.reveal) delete target.phone;
  }
  if (from.tidying && k<.7) target.tidying=true;
  if (ms<65) {
    target.eye=from.eye;
    target.mood=from.mood;
  }
  // The pocket pass removes the palm outline even before the device appears.
  // Keep the displayed hand material until the arms have dropped.
  if (from.raisedSleeves && k<.65 && !target.phone?.reveal) {
    target.raisedSleeves=true;
    if (from.stretch) target.stretch=true;
    delete target.phone;
    delete target.chinRest;
  }
  delete target.loopKey;
}
