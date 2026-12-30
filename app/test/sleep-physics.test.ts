import {describe,it,expect,vi} from 'vitest';
import {SleepPhysics,HEM_LIMIT} from '../src/renderer/actor/sleep-physics.js';
import {sleepFrame} from '../src/renderer/actor/sleep-pose.js';
import {CuffSprings} from '../src/renderer/actor/cuffs.js';
import {Sleep,SLEEP} from '../src/renderer/stage/sleep.js';
import type {ActorData,ActorTurn} from '../src/renderer/actor/types.js';

vi.mock('../src/renderer/actor/library.js',()=>({
  motion:()=>undefined, rollMotion:()=>undefined, motionLength:(_:string,ms:number)=>ms,
}));

const data={px:.01,names:[],heads:[]} as unknown as ActorData;
function setup(){
  const sleep=new Sleep(()=>.5);
  sleep.startAsleep(0,'curl');
  return {sleep,physics:new SleepPhysics()};
}
function angle(turns:ActorTurn[],name:string){
  return turns.find(([n,a])=>n===name && a===0)?.[2]??0;
}
describe('sleep secondary motion',()=>{
  it.each([16,30,60,144])('lets hair tips trail the head during a roll at %i Hz',(hz)=>{
    const {sleep,physics}=setup();
    sleep.roll(0);
    const samples:number[][]=[];
    for(let i=0;i<4*hz;i++){
      const now=i*1000/hz;
      const f=sleepFrame(data,sleep,now,false);
      const d=physics.step(f,sleep,now);
      if(now>1500 && now<2700)
        samples.push([now,angle(f.pose.turns!,'head'),angle(d,'hairC2')]);
    }
    // The rolled-up head reaches its most upright position first. The free
    // tip only then catches up with the change of the gravity vector.
    const peak=(key:number,sign:number)=>samples.reduce((a,b)=>sign*b[key]>sign*a[key]?b:a)[0];
    const lag=peak(2,1)-peak(1,-1);
    expect(lag).toBeGreaterThanOrEqual(150);
    expect(lag).toBeLessThanOrEqual(300);
  });
  it('converges and stays still for a frozen pose at all display rates',()=>{
    const outputs=[30,60,144].map(hz=>{
      const {sleep,physics}=setup();
      const f=sleepFrame(data,sleep,0,false);
      let turns:ActorTurn[]=[];
      for(let i=0;i<=10*hz;i++)turns=physics.step(f,sleep,1000*i/hz);
      expect(physics.step(f,sleep,10000+1000/hz)).toEqual(turns);
      return turns;
    });
    expect(outputs[0]).toEqual(outputs[1]);
    expect(outputs[1]).toEqual(outputs[2]);
  });
  it('retains the current spring output on lift and release',()=>{
    const {sleep,physics}=setup();
    let last:ActorTurn[]=[];
    for(let t=0;t<=1000;t+=62.5)last=physics.step(sleepFrame(data,sleep,t,false),sleep,t);
    expect(last.length).toBeGreaterThan(0);
    sleep.lift(1000);
    expect(physics.step(sleepFrame(data,sleep,1000,false),sleep,1000)).toEqual(last);
    for(let t=1062.5;t<=2000;t+=62.5)last=physics.step(sleepFrame(data,sleep,t,false),sleep,t);
    sleep.putDown(2000,false);
    expect(physics.step(sleepFrame(data,sleep,2000,false),sleep,2000)).toEqual(last);
  });
  it('caps hem flare during both pulls, settling, turning and stretching',()=>{
    const physics=new SleepPhysics(),sleep=new Sleep(()=>.5);
    let hem=0;
    for(let t=0;t<=110000;t+=62.5){
      sleep.update(t,{idleMs:SLEEP.drowsyIdle,energy:t<99000?35:95,blocked:false,grumpyMs:0});
      if(t===94000)sleep.roll(t);
      const turns=physics.step(sleepFrame(data,sleep,t,false),sleep,t);
      for(const [name,,d] of turns)if(name.startsWith('skirt'))hem=Math.max(hem,Math.abs(d));
    }
    expect(hem).toBeGreaterThan(0);
    expect(hem).toBeLessThanOrEqual(HEM_LIMIT);
  });
  it('hangs both cuff rims downward and disables them with reduced motion',()=>{
    const springs=new CuffSprings();
    const arms=Array(2).fill({r:[1,0,0,0,1,0,0,0,1],t:[0,0,0]});
    for(let i=0;i<100;i++)springs.step(arms,i*16);
    expect(springs.step(arms,1600)).toEqual([-6,6]);
    expect(springs.step(arms,1616,true)).toEqual([0,0]);
  });
});
