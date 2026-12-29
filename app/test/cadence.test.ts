import { it, expect } from 'vitest';
import { Cadence, FrameBudget } from '../src/renderer/actor/cadence.js';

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

it('stays at 60 through 13 ms and isolated spikes, drops after a full slow second',()=>{
  const budget=new FrameBudget();
  for(let i=0;i<=60;i++)budget.record(i*1000/60,i<3?100:13);
  expect(budget.rate).toBe(60);
  for(let i=1;i<60;i++)budget.record(1000+i*1000/60,i<=4?13.01:3);
  expect(budget.rate).toBe(60);
  budget.record(2000,4);
  expect(budget.rate).toBe(30);
});

it.each(['slow','gap','rewind'])('requires two consecutive seconds at or below 10 ms after %s',reason=>{
  const budget=new FrameBudget();
  let t=0;
  budget.record(t,14);
  function second(ms:number){
    const start=t,rate=budget.rate;
    for(let i=1;i<=rate;i++)budget.record(t=start+i*1000/rate,ms);
  }
  second(14);
  second(10);
  expect(budget.rate).toBe(30);
  if(reason==='slow')second(10.01);
  else budget.record(t=reason==='gap'?t+500:0,9);
  second(10);
  expect(budget.rate).toBe(30);
  second(10);
  expect(budget.rate).toBe(60);
});
