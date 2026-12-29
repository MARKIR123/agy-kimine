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

it('uses P95 over full seconds, ignores isolated spikes and recovers at 30 Hz',()=>{
  const budget=new FrameBudget();
  for(let i=0;i<=60;i++)budget.record(i*1000/60,i<3?100:8);
  expect(budget.rate).toBe(60);
  for(let i=1;i<60;i++)budget.record(1000+i*1000/60,i<=4?9:3);
  expect(budget.rate).toBe(60);
  budget.record(2000,4);
  expect(budget.rate).toBe(30);
  for(let i=1;i<=30;i++)budget.record(2000+i*1000/30,7);
  expect(budget.rate).toBe(60);
  budget.record(10000,20);
  expect(budget.rate).toBe(60);
});
