import { describe, it, expect } from 'vitest';
import { Actor3dController, type Actor3dFrameInput } from '../src/renderer/actor/controller.js';
import { evaluateActorMove } from '../src/renderer/actor/moves-ext.js';
import type { ActorPose } from '../src/renderer/actor/types.js';

const sample=(elapsedMs:number,reducedMotion=false)=>
  evaluateActorMove('cry',{elapsedMs,reducedMotion,idleClock:0}).output;
const input=(anim:string,now:number,reducedMotion=false):Actor3dFrameInput=>({
  now,anim,reducedMotion,cursor:null,light:{mode:'off',hour:12},
  bigNativeSize:{w:89,h:130},bigLightPad:{x:0,top:0},walkDeltaNative:1,
});

describe('quit plea',()=>{
  it('opens looking up, hitches in groups and pauses to glance up again',()=>{
    const peaks:number[]=[],lips=new Set<number>();
    const pose=sample(0);
    expect(pose.turns.find(t=>t[0]==='head'&&t[1]===1)?.[2]).toBe(-5.5);
    expect(pose.fists).toEqual([1,1]);
    let high=false;
    for(let i=0;i<10000;i+=10){
      const c=sample(i).cry!;
      if(c.rise>1 && !high)peaks.push(i);
      high=c.rise>1;
      lips.add(c.lip);
    }
    const groups:number[][]=[];
    for(const t of peaks){
      if(!groups.length || t-groups.at(-1)!.at(-1)!>700)groups.push([]);
      groups.at(-1)!.push(t);
    }
    expect(groups.map(g=>g.length)).toEqual([2,3,2,3,2]);
    expect(lips.size).toBe(3);
    expect([0,2000,4100,5700,8100].map(t=>sample(t).cry!.lower)).toEqual([0,1,0,1,0]);
    expect(sample(2130).cry!.tears[0]).not.toEqual(sample(2130).cry!.tears[1]);
    expect(sample(5690,true)).toEqual(sample(0,true));
  });

  it('blends from the displayed pose, supports quick cancellation and releases the idle cache',()=>{
    for(const anim of ['idle','walk_l','phone','think']){
      const controller=new Actor3dController({random:()=>.99});
      const poses:ActorPose[]=[];
      const frame={draw(p:ActorPose){poses.push(p);return {} as ImageData;}};
      for(let i=0;i<70;i++)controller.render(frame,input(anim,20*i));
      const before=poses.at(-1)!;
      controller.render(frame,input('cry',1400));
      expect(poses.at(-1)?.yaw).toBeCloseTo(before.yaw!);
      controller.render(frame,input('idle',1460));
      for(let i=0;i<60;i++)controller.render(frame,input('cry',1500+i*1000/60));
      expect(poses.at(-1)?.fists).toEqual([1,1]);
      expect(poses.at(-1)?.phone).toBeUndefined();
      controller.render(frame,input('idle',2500));
      expect(poses.at(-1)?.fists).toEqual([1,1]);
      for(let i=1;i<=150;i++)controller.render(frame,input('idle',2500+i*20));
      const count=poses.length;
      for(let i=1;i<=60;i++)controller.render(frame,input('idle',5500+i*1000/60));
      expect(poses.length-count).toBeLessThan(20);
      expect(poses.at(-1)?.chinRest).toBeFalsy();
      expect(poses.at(-1)?.fists).toBeUndefined();
    }
  });
});
