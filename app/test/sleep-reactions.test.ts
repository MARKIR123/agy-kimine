import { expect, it } from 'vitest';
import { sleepFrame, type SleepFrame } from '../src/renderer/actor/sleep-pose.js';
import { axisAngle, identity, inverse, product, rotations, type Quat } from '../src/renderer/actor/rotation.js';
import { BODY } from '../src/renderer/actor/clip.js';
import { speedLimit } from '../src/renderer/actor/transition.js';
import { Sleep, type SleepPose } from '../src/renderer/stage/sleep.js';
import type { ActorData } from '../src/renderer/actor/types.js';

const data={px:.01,names:[],heads:[]} as unknown as ActorData;
const poses:SleepPose[]=['curl','side','prone'];
const dt=1000/60;
const input={energy:20,idleMs:300000,blocked:false,grumpyMs:6000};
const joints=(f:SleepFrame)=>rotations(f.pose.turns);
function angle(a:Quat=identity,b:Quat=identity) {
  const q=product(inverse(a),b);
  return Math.atan2(Math.hypot(q[0],q[1],q[2]),Math.abs(q[3]))*360/Math.PI;
}
function sample(s:Sleep,i:number) {
  s.update(i*dt,input);
  return sleepFrame(data,s,i*dt,false);
}

it.each(poses)('keeps %s planted through both poke directions, push and glare',pose=>{
  for(const reaction of ['front','rear','push','glare','nuzzle','notice']){
    const s=new Sleep();
    s.startAsleep(-1000,pose);
    if(reaction==='push')s.since=-300000;
    const rest=sample(s,0),start=joints(rest);
    if(reaction==='push'||reaction==='glare')s.poke(0,-1);
    if(reaction==='nuzzle')s.stroke(0,1);
    else if(reaction==='notice')s.notice(0);
    else expect(s.poke(0,reaction==='rear'?1:-1)).toBe(
      reaction==='push'||reaction==='glare'?reaction:'swat');
    let hips=0,step=0,ear=0,tail=0,hand=0,prev=start;
    for(let i=1;i<=240;i++){
      const f=sample(s,i),q=joints(f);
      const change=(bone:string)=>angle(start.get(bone),q.get(bone));
      hips=Math.max(hips,change('hips'),change('thighL'),change('thighR'));
      for(const b of ['hips','chest'])step=Math.max(step,angle(prev.get(b),q.get(b)));
      if(i<=5)ear=Math.max(ear,change('earL'),change('earR'));
      if(i<=25)tail=Math.max(tail,change('tail1'));
      if(i<=25||reaction==='rear')hand=Math.max(hand,change('armR'),change('foreR'),change('armL'),change('foreL'));
      if(pose!=='prone' && Math.hypot(f.x-rest.x,f.y-rest.y)>1e-5)throw Error('root shifted');
      prev=q;
    }
    expect(hips).toBeLessThan(12);
    expect(step).toBeLessThan(8*24/60);
    if(reaction==='front'||reaction==='rear'){
      expect(ear).toBeGreaterThan(5);
      if(reaction==='rear'){
        expect(tail).toBeGreaterThan(5);
        expect(hand).toBeLessThan(.01);
      }else expect(hand).toBeGreaterThan(3);
    }
    for(const b of ['hips','chest','armR','foreR','tail1'])
      expect(angle(prev.get(b),start.get(b))).toBeLessThan(.01);
  }
});

it.each(poses)('wakes in %s before sitting up without first rolling prone',pose=>{
  for(const grumpy of [false,true]){
    const s=new Sleep();
    s.startAsleep(-1000,pose);
    const first=sample(s,0),start=joints(first);
    if(grumpy)for(let i=0;i<3;i++)s.poke(0,1);
    else s.update(0,{...input,energy:90});
    let prev=start,peak=0,early=0,ear=0,begin=0,finish=0;
    const moods=new Set<string>();
    for(let i=1;i<300;i++){
      const f=sample(s,i),q=joints(f);
      if(i<=110){
        early=Math.max(early,angle(start.get('hips'),q.get('hips')));
        ear=Math.max(ear,angle(start.get('earR'),q.get('earR')));
        moods.add(f.mood);
      }
      for(const b of ['hips','chest'])peak=Math.max(peak,angle(prev.get(b),q.get(b)));
      if(!begin && angle(start.get('hips'),q.get('hips'))>.2)begin=i;
      if(!finish && angle(identity,q.get('hips'))<.2)finish=i;
      prev=q;
    }
    expect(early).toBeLessThan(.01);
    expect(ear).toBeGreaterThan(4);
    expect(moods.has(grumpy?'annoyed':'smile')).toBe(true);
    expect(peak).toBeLessThanOrEqual(8*24/60);
    expect((finish-begin)*dt).toBeGreaterThanOrEqual(grumpy?600:800);
    expect(angle(prev.get('hips'))).toBeLessThan(.01);
  }
});

it.each(['L','R'] as const)('keeps the lifted %s fist oblique during both reaches',hand=>{
  const s=new Sleep();
  s.startAsleep(-1000);
  sample(s,0);
  s.lift(0);
  const sign=hand==='L'?1:-1;
  const arm=product(axisAngle(1,-7),axisAngle(0,-63*sign));
  const fore=axisAngle(0,-7*sign);
  let peak=0,closed=0;
  for(let i=1;i<=170;i++){
    const f=sleepFrame(data,s,i*dt,false,hand);
    if(i<30 || (f.pose.fists?.[hand==='L'?0:1]??0)<.9)continue;
    closed++;
    const q=joints(f);
    // Include the arm rotations applied by live.js stand() before pose.turns.
    const world=[q.get('hips')!,q.get('chest')!,q.get('arm'+hand)!,arm,
      q.get('fore'+hand)!,fore].reduce(product);
    const axis=product(product(world,[0,sign,0,0]),inverse(world));
    peak=Math.max(peak,axis[0]);
  }
  expect(closed).toBeGreaterThan(40);
  expect(peak).toBeLessThan(.8);
});

it.each(poses)('limits interrupted reaches, rolls, lifts and releases from %s',pose=>{
  const s=new Sleep();
  s.startAsleep(-1000,pose);
  s.since=-300000;
  let prev=joints(sample(s,0));
  for(let i=1;i<240;i++){
    if(i===1||i===37||i===64)s.poke(i*dt,i===37?1:-1);
    if(i===98)s.lift(i*dt);
    if(i===142)s.putDown(i*dt,false);
    if(i===171)s.poke(i*dt,-1);
    const next=joints(sample(s,i));
    for(const bone of BODY){
      const degrees=angle(prev.get(bone),next.get(bone));
      if(degrees>speedLimit(bone)*dt+1e-5)throw Error([i,bone,degrees].join(' '));
    }
    prev=next;
  }
});
