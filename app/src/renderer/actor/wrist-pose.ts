import type { ActorPose, WristPose } from './types.js';

// Wrist keys use the fitted clips' 24 fps clock. The same grip channel
// that lifts the cuff also brings the curled hand up to its full size.
export function motionWrists(anim:string|null, pose:ActorPose, frame:number):ActorPose['wrists'] {
  if(pose.wave!=null)return [{shape:'open',wave:true,size:.96},null];
  if(!pose.fists || pose.phone || pose.chinRest)return;
  const ramp=(a:number,b:number)=>Math.max(0,Math.min(1,(frame-a)/(b-a)));
  let twist=0,bend=0,small=.86,full=1,start=.22;
  if(anim==='idle_act_stretch'){
    const tuck=1-ramp(24,34),release=ramp(48,60);
    twist=8+82*tuck-13*release;
    bend=-18*tuck-5*release;
  }else if(anim==='cheer@big'){
    const rise=ramp(11,19);
    twist=-84+130*rise;
    bend=24-39*ramp(7,11)+rise;
    small=.96;
    start=.01;
  }else if(anim==='cheer'){
    twist=90;
    bend=-25;
    start=.1;
    small=.95;
    full=1.07;
  }else if(anim==='tidy-nest'){
    twist=42;
    small=.91;
  }else return;
  const hand=(grip:number):WristPose|null=>grip>start
    ? {shape:'fist',twist,bend,size:small+(full-small)*grip}
    : null;
  const [left,right]=pose.fists.map(hand);
  return left||right ? [left,right] : undefined;
}
