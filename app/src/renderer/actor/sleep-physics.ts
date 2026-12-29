import { BoneSprings, PHYSICS } from './physics.js';
import type { SleepFrame } from './sleep-pose.js';
import type { ActorTurn } from './types.js';
import type { Sleep } from '../stage/sleep.js';

const rad = Math.PI/180;
const limit = (angle:number,stop:number)=>Math.max(-stop,Math.min(stop,angle));
export const HEM_LIMIT = 4;

type Sample = { now:number; x:number; y:number; yaw:number; roll:number; pitch:number; body:number };
const origin = {x:0,y:0,roll:0,follow:0};

// This state belongs to the sleep session, including the grab and soft landing.
// Read the first (world-space) goal for each axis, before inverse parent turns.
export class SleepPhysics {
  private springs = new BoneSprings();
  private last?:Sample;
  reset() {
    this.last = undefined;
    this.springs.reset();
  }

  step(f:SleepFrame, sleep:Sleep, now:number, motion=origin):ActorTurn[] {
    const goal=(name:string,axis:number)=>f.pose.turns?.find(t=>t[0]===name && t[1]===axis)?.[2]??0;
    const roll=goal('head',0)+motion.roll+motion.follow*.65;
    const pitch=goal('head',1);
    const body=goal('hips',0)+motion.roll;
    const yaw=goal('head',2)+goal('chest',2)*.6;
    // Approximate the head pivot displacement along the two torso links.
    const sample={now,yaw,roll,pitch,body,
      x:f.x+motion.x-11*Math.sin(body*rad)-20*Math.sin((goal('chest',0)+motion.roll)*rad),
      y:f.y+motion.y-11*Math.cos(body*rad)*Math.cos(goal('hips',1)*rad)
        -20*Math.cos(goal('chest',0)*rad)*Math.cos(goal('chest',1)*rad)};
    if(this.last && now<this.last.now)this.reset();
    const before=this.last??sample;
    this.last=sample;
    const elapsed=Math.min(.6,(now-before.now)/1000);
    const count=Math.max(1,Math.ceil(elapsed/PHYSICS.maxGap));
    let turns:ActorTurn[]=[];
    for(let i=1;i<=count;i++) {
      const t=i/count;
      const at=now-(1-t)*elapsed*1000;
      const age=sleep.last?(at-sleep.last.at)/1000:Infinity;
      const kick=age>=0 && age<.22 ? Math.sin(age*Math.PI/.22)*7:0;
      const lerp=(key:keyof Sample)=>before[key]+t*(sample[key]-before[key]);
      const breath=f.breath;
      const tilt=lerp('roll')*rad;
      const lean=lerp('pitch')*rad;
      turns=this.springs.step(elapsed/count,{
        x:(sample.x-before.x)/count,up:(before.y-sample.y)/count,yaw:lerp('yaw'),
        roll:Math.sin(tilt)*Math.cos(lean)*30,pitch:Math.sin(lean)*22,
        bodyRoll:lerp('body'),bodyPitch:goal('hips',1),
        side:motion.follow*.7+breath*3,back:breath*3,flare:breath*3,
        brush:{left:sleep.last?.side===1?kick:0,right:sleep.last?.side===-1?-kick:0,tuft:0},
        sleeping:true,
      });
    }
    // The authored sitting hem already covers bent legs. Only allow a small
    // extra flare, even when the pointer accelerates at the top of a swing.
    return turns.map(([name,axis,d]):ActorTurn=>[name,axis,
      name.startsWith('skirt') ? limit(Math.round(d*.48),HEM_LIMIT) :
      name.startsWith('tail') ? Math.round(d*.52) : d]).filter(t=>t[2]!==0);
  }
}
