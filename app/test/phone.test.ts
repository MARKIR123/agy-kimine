import {it,expect} from 'vitest';
import { phonePose,PHONE_HOLD,PHONE_RELEASE,PHONE_END } from '../src/renderer/actor/phone.js';
import { leaveThinking } from '../src/renderer/actor/think-transition.js';
import { rotations } from '../src/renderer/actor/rotation.js';
import type {ActorPose} from '../src/renderer/actor/types.js';

const sample=(ms:number)=>phonePose({ms,lookUp:0},.01);
it('reveals once, holds a five second loop and slips the same case back first',()=>{
  expect(PHONE_RELEASE-PHONE_HOLD).toBeCloseTo(5000);
  const a=sample(PHONE_HOLD), b=sample(PHONE_RELEASE);
  expect(a.phone).toEqual(b.phone);
  expect(a.phone?.reveal).toBe(1);
  for(const [j,t] of a.turns.entries())expect(Math.abs(t[2]-b.turns[j][2])).toBeLessThan(1);
  let transitions=0,visible=false;
  for(let t=0;t<=PHONE_END;t+=1000/60){
    const next=sample(t).phone!.reveal>.01;
    if(next!==visible)transitions++;
    visible=next;
  }
  expect(transitions).toBe(2);
  expect(sample(PHONE_END).phone!.reveal).toBe(0);
});

it('interrupts a swipe from its current pose, then clears the prop before the arms settle',()=>{
  const from=sample(2400);
  const start=phonePose({ms:PHONE_RELEASE,from:2400,blend:0,lookUp:0},.01);
  expect(start.phone!.point).toBeCloseTo(from.phone!.point);
  const r=rotations(from.turns);
  for(const [bone,q] of rotations(start.turns)){
    expect(Math.abs(q.reduce((n,x,i)=>n+x*r.get(bone)![i],0))).toBeCloseTo(1);
  }
  const pose:ActorPose={t:0,turns:from.turns,phone:from.phone,fists:from.fists};
  for(const ms of [0,60,145,170,421]){
    const target:ActorPose={t:0};
    leaveThinking(pose,target,ms);
    expect(target.phone?.fade??0).toBeCloseTo(Math.max(0,1-ms/150));
  }
});
