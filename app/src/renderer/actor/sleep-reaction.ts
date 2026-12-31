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

// As she sits up, the chest rotates from face down through a quarter turn.
// Open the arms in world space so both fists clear the cuffs and hair.
export function wakeReach(frame:Sample,age:number) {
  const t=age/1000;
  const spread=ramp(t,2.12,2.55)*(1-ramp(t,4.12,4.78));
  if(!spread)return;
  const lift=ramp(t,2.6,3.39)*(1-ramp(t,4,4.66));
  const pose=rotations(frame.turns);
  const chest=product(pose.get('root')!,product(pose.get('hips')!,pose.get('chest')!));
  for(const side of [1,-1]){
    const suffix=side>0?'L':'R';
    let original=chest,parent=chest;
    for(const bone of ['arm','fore']){
      const name=bone+suffix,local=pose.get(name)!;
      original=product(original,local);
      const pitch=bone==='arm' ? -10+48*lift : -1+47*lift;
      const target=product(axisAngle(2,-side*(24-10*lift)),axisAngle(0,side*pitch));
      const aimed=slerp(original,target,spread);
      append(frame.turns,name,product(inverse(parent),product(aimed,inverse(local))));
      parent=aimed;
    }
  }
}

// Lift the tip in screen space, independent of whether the pelvis is on its
// side or face down. Only the first tail link inherits the pelvis rotation.
function flick(base:Sample,lift:number) {
  const hips = rotations(base.turns).get('hips')??identity;
  append(base.turns,'tail1',product(inverse(hips),product(axisAngle(0,lift),hips)));
}

// Rotate each link in the camera plane. Subtract the parent's swing so the
// lag travels down the tail without adding up seven rotations at the tip.
function swish(base:Sample,side:boolean,t:number) {
  const rest=rotations(base.turns);
  let parent=rest.get('hips')!,swing=0;
  const bends=side ? [18,31,69,108,180,214,220] : [24,57,56,60,101,136,159];
  for(const [i,bend] of bends.entries()){
    const time=t-i*.022;
    const second=side ? .93 : .58;
    const up=ramp(time,0,.21)-.60*ramp(time,.21,.49)
      +(second-.40)*ramp(time,.49,.74)-second*ramp(time,.74,1.21);
    const name='tail'+(i+1);
    const angle=bend*up;
    append(base.turns,name,product(inverse(parent),product(axisAngle(0,angle-swing),parent)));
    parent=product(parent,rest.get(name)??identity);
    swing=angle;
  }
}

// Raise the cheek first, then slide the shoulder forward as the paw comes
// out from under it. The wrist dips just after each outward stroke.
function paw(base:Sample,t:number,push:boolean,side:boolean,px:number):[number,number] {
  const reach=ramp(t,.06,.51)-.46*ramp(t,.51,.79)+.32*ramp(t,.79,1.04)-.86*ramp(t,1.04,1.68);
  const tap=ramp(t,.32,.57)-ramp(t,.57,.8)+.72*(ramp(t,.86,1.1)-ramp(t,1.1,1.46));
  const k=reach*(push ? 1 : .94);
  const pose=rotations(base.turns);
  const hips=pose.get('hips')!;
  const chest=product(hips,pose.get('chest')!);
  const early=ramp(t,0,.24)-ramp(t,1.17,1.53);
  const lift=axisAngle(0,side ? -18*early-6*k : -10*k);
  append(base.turns,'chest',product(inverse(hips),product(lift,hips)));
  base.turns.push(['chest',0,0,px*(push ? 13 : 11)*k],
    ['armR',0,0,px*(side ? 20 : 16)*k,px*(side ? -6 : 18)*k],
    ['head',1,(push ? 15 : 4)*tap-4*k]);

  // Aim in camera space. Undo the moving parent separately at each joint
  // so the elbow stays folded and the paw passes below the mouth.
  let parent=product(lift,chest),original=chest;
  for(const name of ['armR','foreR']){
    const arm=name==='armR';
    const local=pose.get(name)!;
    original=product(original,local);
    // Swing the shoulder farther out to reach the same point at bind length.
    const yaw=arm ? (side ? 56 : 60) : 4;
    const pitch=arm ? (side ? -5 : 32) : (side ? -15 : -26)+38*tap;
    const target=product(axisAngle(2,yaw),axisAngle(0,pitch));
    const aimed=slerp(original,target,reach);
    append(base.turns,name,product(inverse(parent),product(aimed,inverse(local))));
    parent=aimed;
  }
  return [0,ramp(t,.14,.27)-ramp(t,1.18,1.36)];
}

export function react(base:Sample, swat:MotionClip, s:Sleep, now:number,px:number):[number,number]|undefined {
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
    const fade=rear || s.pose==='prone' ? 1 : 1-ramp(t,1.42,1.68);
    const amount=strength*(last.kind==='push' ? .85 : 1)*fade;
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
      if (name.startsWith('tail')) {
        if (rear) return s.pose==='prone' ? .87*amount : 0;
        return s.pose==='curl' ? .18*amount : 0;
      }
      return 0;
    });
    if (rear) {
      if(s.pose!=='prone')swish(base,s.pose==='side',t);
      base.turns.push(['earL',2,24*pulse(0,.1,.32,.65)],['head',1,-7*pulse(.04,.32,.5,.94)]);
    } else {
      return paw(base,t,last.kind==='push',s.pose==='side',px);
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
