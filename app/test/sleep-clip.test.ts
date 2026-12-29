import { expect, it, vi } from 'vitest';
import { sleepFrame } from '../src/renderer/actor/sleep-pose.js';
import { Sleep, SLEEP } from '../src/renderer/stage/sleep.js';
import type { ActorData } from '../src/renderer/actor/types.js';

vi.mock('../src/renderer/actor/library.js',async ()=>{
  const { BODY } = await import('../src/renderer/actor/clip.js');
  const fixture = {name:'nest',fps:24,start:'stand',end:'curl',bones:BODY,secondary:[],
    frames:Array.from({length:48},(_,i)=>[i/8,2,...Array(36).fill(0)]),
    tracks:{breath:Array(48).fill(1)},moods:[[0,'shut']],events:[]};
  const motion = (name:string)=>name==='nest' ? fixture : undefined;
  return {motion,rollMotion:()=>undefined,motionLength:(name:string,ms:number)=>
    motion(name) ? fixture.frames.length*1000/fixture.fps : ms};
});

it('ends nesting on asset time, keeps the curl and continues breathing',()=>{
  const s=new Sleep();
  const data={px:.01,names:[],heads:[]} as unknown as ActorData;
  const input={energy:20,idleMs:300000,blocked:false,grumpyMs:4000};
  s.update(-SLEEP.nod,input);
  s.update(0,input);
  expect(SLEEP.nesting).toBe(2000);
  expect(sleepFrame(data,s,1000,false).x).toBe(3);
  s.update(2000,input);
  expect(s.pose).toBe('curl');
  expect(s.sleeping).toBe(true);
  const rest=sleepFrame(data,s,2000,false);
  const next=sleepFrame(data,s,2200,false);
  expect(rest.x).toBe(47/8);
  expect(next.x).toBe(rest.x);
  expect(next.breath).toBeGreaterThan(rest.breath);
});
