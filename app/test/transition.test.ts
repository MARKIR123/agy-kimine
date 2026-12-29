import { existsSync } from 'node:fs';
import { it, expect } from 'vitest';
import { take2 } from '../scripts/actor-preview/take2.mjs';
import { BODY, readClip, sampleClip, durationMs } from '../src/renderer/actor/clip.js';
import { PoseTransition, speedLimit } from '../src/renderer/actor/transition.js';
import { rotations, inverse, product, identity } from '../src/renderer/actor/rotation.js';
import { sleepFrame, type SleepFrame } from '../src/renderer/actor/sleep-pose.js';
import { Sleep } from '../src/renderer/stage/sleep.js';
import type { ActorData } from '../src/renderer/actor/types.js';

const data = {px:.01,heads:[],names:[]} as unknown as ActorData;
const trial = 'X:/agy-mocap/take2.json';
const dt = 1000/60;

it('carries outgoing velocity through a cut and can be interrupted again',()=>{
  const p = new PoseTransition();
  const goal = sleepFrame(data,new Sleep(),0,false);
  p.step(0,'a',{...goal,x:0});
  p.step(10,'a',{...goal,x:1});
  const f = p.step(10.001,'b',{...goal,x:-30});
  expect((f.x-1)/.001).toBeCloseTo(.1,3);
  expect(p.step(10.001,'c',goal).x).toBe(f.x);
  expect(p.step(480,'c',goal)).toEqual(goal);
});

it.skipIf(!existsSync(trial))('interrupts take 2 at 20 instants into sleep and lift at 60 Hz',()=>{
  const clip = readClip(take2(trial));
  for (const lift of [false,true]) for (let i=0;i<20;i++) {
    const p = new PoseTransition();
    const sleep = new Sleep();
    sleep.startAsleep(0,'side');
    if (lift) sleep.lift(0);
    const start = (i+.5)*durationMs(clip)/20;
    const frame = (ms:number):SleepFrame=>{
      const s = sampleClip(clip,start+ms);
      return {...sleepFrame(data,new Sleep(),0,false),x:s.x,y:-s.z,pose:{turns:s.turns,scales:s.scales}};
    };
    p.step(-dt,'nest',frame(-dt));
    let prev = rotations(p.step(0,'nest',frame(0)).pose.turns);
    for(let j=1;j<=65;j++) {
      const goal = sleepFrame(data,sleep,j*dt,false);
      const next = rotations(p.step(j*dt,'target',goal).pose.turns);
      for (const bone of BODY) {
        const q = product(inverse(prev.get(bone)??identity),next.get(bone)??identity);
        const degrees = Math.atan2(Math.hypot(q[0],q[1],q[2]),Math.abs(q[3]))*360/Math.PI;
        if (degrees>speedLimit(bone)*dt+1e-5) throw Error([i,j,bone,degrees].join(' '));
      }
      prev = next;
    }
    expect(p.active).toBe(false);
  }
});
