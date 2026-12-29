import { expect, it } from 'vitest';
import { sleepFrame, type SleepFrame } from '../src/renderer/actor/sleep-pose.js';
import { identity, inverse, product, rotations, type Quat } from '../src/renderer/actor/rotation.js';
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
