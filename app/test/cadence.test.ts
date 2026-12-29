import { it, expect } from 'vitest';
import { Cadence } from '../src/renderer/actor/cadence.js';

it.each([60,90,120,144,240])('keeps the deadline across fractional %i Hz display frames',hz=>{
  for(const rate of [30,60]) {
    const clock = new Cadence();
    let count=0;
    for(let i=0;i<hz*5;i++){
      const t=Math.round(i*10000/hz)/10;
      if(clock.due(t,rate)) { count++; clock.mark(t,rate); }
    }
    expect(count).toBe(rate*5);
  }
});
