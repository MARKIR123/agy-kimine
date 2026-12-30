import { describe,expect,it } from 'vitest';
import { Collision,type Joint } from '../src/renderer/actor/collision.js';
import type { Shape } from '../src/renderer/actor/collision-fit.js';
import type { ActorData } from '../src/renderer/actor/types.js';

// Small public fixture: a two-link tail, rigid chest and fixed base.
// The bind pose points away from the chest, so there is no rest allowance.
function rig() {
  const data={names:['chest','tail1','tail2'],parents:[-1,0,1],px:1,top:0,
    heads:[[0,0,0],[0,0,0],[0,7,0]]} as ActorData;
  const shapes:Shape[]=[
    {name:'chest',joint:0,a:[0,0,9],b:[0,0,9],radius:4,axes:[4,4,4]},
    {name:'tail1',joint:1,a:[0,0,0],b:[0,7,0],radius:1},
    {name:'tail2',joint:2,a:[0,7,0],b:[0,14,0],radius:1},
  ];
  return new Collision(data,shapes);
}
function pose(angle:number):Joint[] {
  const s=Math.sin(angle),c=Math.cos(angle);
  return [{r:[1,0,0,0,1,0,0,0,1],t:[0,0,0]},...Array.from({length:2},()=>
    ({r:[1,0,0,0,c,-s,0,s,c],t:[0,0,0]}))];
}
function drive(s:Collision,angle:number,now:number) {
  const m=pose(angle);
  s.solve(m,{collision:{now}});
  return s.volumes[2].b;
}
describe('posed collision volumes',()=>{
  it('leaves separated poses exactly unchanged',()=>{
    const s=rig(),raw=pose(.15);
    expect(s.solve(raw,{collision:{now:0}})).toEqual(pose(.15));
    expect(s.depths()).toEqual({});
  });
  it('does not retain interpolation bends after a fast unobstructed swing',()=>{
    const s=rig();
    drive(s,.35,0);
    const target=pose(-.55);
    expect(s.inspect(target,{})).toEqual({});
    const result=s.solve(target,{collision:{now:62.5}});
    expect(s.depths()).toEqual({});
    expect(result).toEqual(pose(-.55));
  });
  it('rotates out of an embedded target without stretching or moving the chest',()=>{
    const s=rig(),m=pose(1.46);
    expect(s.inspect(m,{})['tail2/chest']).toBeGreaterThan(3);
    s.solve(m,{collision:{now:0}});
    expect(m[0]).toEqual(pose(0)[0]);
    for(const {a,b} of s.volumes.slice(1))expect(Math.hypot(...a.map((x,i)=>x-b[i]))).toBeCloseTo(7,7);
    expect(s.volumes[1].b).toEqual(s.volumes[2].a);
    expect(Math.max(...Object.values(s.depths()))).toBeLessThan(2);
  });
  it('keeps the tail on the near side through a fast sweep',()=>{
    const s=rig();
    drive(s,.9,0);
    for(const [i,angle] of [1.22,1.56,1.72,1.84].entries()){
      const end=drive(s,angle,(i+1)*62.5);
      expect(end[1]).toBeGreaterThan(0);
      expect(Math.max(0,...Object.values(s.depths()))).toBeLessThan(2);
    }
  });
  it('settles at the same surface at 30, 60 and 144 Hz without jitter',()=>{
    const end=[30,60,144].map(hz=>{
      const s=rig();
      for(let i=0;i<hz*10;i++)drive(s,Math.min(1.48,i/hz*2),i*1000/hz);
      const a=drive(s,1.48,10000),b=drive(s,1.48,10000+1000/hz);
      expect(a.map(Math.round)).toEqual(b.map(Math.round));
      return a.map(Math.round);
    });
    expect(end[0]).toEqual(end[1]);
    expect(end[1]).toEqual(end[2]);
  });
});
