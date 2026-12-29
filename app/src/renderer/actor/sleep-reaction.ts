import { durationMs, sampleClip, type MotionClip } from './clip.js';
import { angles, axisAngle, identity, inverse, power, product, rotations, slerp, type Quat } from './rotation.js';
import { smooth } from '../stage/petting.js';
import type { Sleep } from '../stage/sleep.js';
import type { ActorTurn } from './types.js';

type Sample = ReturnType<typeof sampleClip>;
const ramp = (t:number,a:number,b:number)=>smooth((t-a)/(b-a));

// The clip contains local rotations, not displacements from the bind pose.
// Apply only the change since its first sample in the parent joint's space.
function overlay(base:Sample, first:Sample, frame:Sample, weight:(name:string)=>number) {
  const origin = rotations(first.turns);
  for (const [name,q] of rotations(frame.turns)) {
    const k = weight(name);
    if (!k) continue;
    const delta = product(q,inverse(origin.get(name)??identity));
    append(base.turns,name,power(delta,k));
  }
}

function append(turns:ActorTurn[],name:string,q:Quat) {
  const [x,y,z] = angles(q);
  turns.push([name,0,x],[name,1,y],[name,2,z]);
}

// Lift the tip in screen space, independent of whether the pelvis is on its
// side or face down. Only the first tail link inherits the pelvis rotation.
function flick(base:Sample,lift:number) {
  const hips = rotations(base.turns).get('hips')??identity;
  append(base.turns,'tail1',product(inverse(hips),product(axisAngle(0,lift),hips)));
}

// The right arm is trapped under the cheek in both curls. Transfer the clip's
// reach to the free arm, aiming across the body in camera space.
function reach(base:Sample,first:Sample,frame:Sample,k:number) {
  const start=rotations(first.turns),current=rotations(frame.turns);
  const pose=rotations(base.turns);
  let parent=product(pose.get('hips')!,pose.get('chest')!);
  for (const part of ['arm','fore']) {
    const arm=part==='arm',src=part+'R',name=part+'L';
    const delta=product(current.get(src)!,inverse(start.get(src)!));
    const rest=pose.get(name)!;
    const target=product(axisAngle(2,arm?-110:-161),axisAngle(0,arm?-9:21));
    const local=slerp(rest,product(inverse(parent),target),k);
    const q=product(power(delta,arm ? .33 : .15),local);
    append(base.turns,name,product(q,inverse(rest)));
    parent=product(parent,q);
    const scale=base.scales.find(([b])=>b===name);
    if(scale)scale[1][1]+=(arm ? .68 : .61)*k;
  }
}

export function react(base:Sample, swat:MotionClip, s:Sleep, now:number):[number,number]|undefined {
  const last=s.last;
  if (s.roused) {
    base.mood='sleepy';
    base.turns.push(['head',1,-5]);
  }
  if (!last || last.kind==='roll' || last.at<s.rolledAt || last.at<s.liftedAt) return;
  const age=now-last.at;
  const t=age/1000;
  const pulse=(a:number,b:number,c:number,d:number)=>ramp(t,a,b)*(1-ramp(t,c,d));
  const strength=1-.36*s.depth+.26*s.pokes/s.pokesNeeded;
  if (last.kind==='nuzzle') {
    base.turns.push(['head',0,8*last.side*pulse(0,.15,.24,.94)]);
    return;
  }
  // All three approved poses face left. The right side is behind the head.
  const rear=last.side>0;
  if (last.kind==='swat'||last.kind==='push') {
    if (age>=durationMs(swat)) return;
    const amount=strength*(last.kind==='push' ? .85 : 1);
    if (!rear && s.pose==='prone') {
      Object.assign(base,sampleClip(swat,age,{strength:amount}));
      return [0,amount<.95 ? pulse(.28,.48,1.78,2.2) : 0];
    }
    const frame=sampleClip(swat,age);
    const first=sampleClip(swat,0);
    overlay(base,first,frame,name=>{
      if (name.startsWith('ear')||name==='ahoge') return amount;
      if (name==='chest') return .16*amount;
      if (name==='head') return .55*amount;
      if (name.startsWith('tail')) return (rear && s.pose==='prone' ? .87 : .18)*amount;
      return 0;
    });
    if (rear) {
      const up=pulse(.07,.29,.34,.68)-.25*pulse(.45,.74,.8,1.24);
      flick(base,(s.pose==='prone'?0:45)*strength*up);
      base.turns.push(['earL',2,24*pulse(0,.1,.32,.65)],['head',1,-7*pulse(.04,.32,.5,.94)]);
    } else {
      const extend=pulse(.35,.79,1.53,2.13)-.22*pulse(.93,1.14,1.19,1.42);
      reach(base,first,frame,Math.min(1,amount*extend));
      return [0,0];
    }
  } else {
    base.turns.push(['earL',0,13*pulse(0,.08,.1,.32)],['earR',0,-8*pulse(0,.1,.12,.36)]);
    if (last.kind==='glare') {
      if (t>.12 && t<1.46) base.mood='sleepy';
      base.turns.push(['head',2,12*last.side*pulse(.02,.49,1.44,1.95)]);
      flick(base,16*pulse(.1,.48,.64,1.15));
    }
  }
}

/** Look up in place, then join the supporting arms late in the rise. Interpolating
 * immediately toward the live clip would route the pelvis through prone first. */
export function riseFrom(base:Sample, clip:MotionClip, age:number) {
  const grumpy=clip.name==='grumpy';
  const end=grumpy?82:69;
  const frame=age*clip.fps/1000;
  const u=ramp(frame,end-(grumpy?19:23),end);
  const live=sampleClip(clip,age);
  if (u===1) return live;
  // Once the original spine starts rising, its local neck counter-rotation
  // no longer applies to the still horizontal body.
  const limit=grumpy?50:45;
  const look=frame<=limit ? live : sampleClip(clip,limit*1000/clip.fps);
  base.mood=live.mood;
  overlay(base,sampleClip(clip,0),look,name=>{
    if (name.startsWith('ear')||name==='ahoge')return 1;
    if (name==='head')return grumpy ? .57 : .8;
    return 0;
  });
  if (u===0)return base;
  // Keep the seat and hands moving towards the seated section, even while the
  // source is still lying down. The last few frames follow the original curve.
  const join=end-4+Math.max(0,frame-end+8)**2/16;
  const target=sampleClip(clip,join*1000/clip.fps);
  const rest=rotations(base.turns),goal=rotations(target.turns);
  base.turns=[];
  for (const name of new Set([...rest.keys(),...goal.keys()])) {
    append(base.turns,name,slerp(rest.get(name)??identity,goal.get(name)??identity,u));
  }
  const mix=(a:number,b:number)=>a+(b-a)*u;
  for(const [bone,scale] of base.scales){
    const next=target.scales.find(([n])=>n===bone);
    for(let i=0;i<3;i++)scale[i]=mix(scale[i],next?.[1][i]??1);
  }
  for(const name of ['x','z','bedX','side','prone','seated','breath'] as const)
    base[name]=mix(base[name],target[name]);
  return base;
}
