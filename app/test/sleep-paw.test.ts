import { expect,it } from 'vitest';
import { sleepFrame,type SleepFrame } from '../src/renderer/actor/sleep-pose.js';
import { composeBone,scaleLayers } from '../src/renderer/actor/rig.js';
import { inverse,product,rotations,type Quat } from '../src/renderer/actor/rotation.js';
import { Sleep } from '../src/renderer/stage/sleep.js';
import type { ActorData } from '../src/renderer/actor/types.js';

// Native-dot pivots for the sleeping rig. The mesh itself is a local art asset.
const heads:Record<string,number[]>={
  hips:[6.79,0,9.70],chest:[6.79,0,21.34],head:[6.79,0,40.74],
  armR:[7.28,-12.13,32.50],foreR:[7.28,-26.19,30.56],
  tail1:[4.67,.22,8.03],tail2:[-.91,1.35,1.55],tail3:[-5.55,4.51,-5.75],
  tail4:[-10.67,10.57,-10.31],tail5:[-15.85,18.28,-11.17],
  tail6:[-20.94,25.88,-11.03],tail7:[-26.55,32.30,-6.33],
};
const px=.01030848;
const data={px,names:[],heads:[]} as unknown as ActorData;
const dt=1000/60;
function matrix(q:Quat){
  const cols=[0,1,2].map(i=>{
    const axis:Quat=[0,0,0,0];
    axis[i]=1;
    return product(product(q,axis),inverse(q));
  });
  return [0,1,2].flatMap(i=>cols.map(c=>c[i]));
}
function measure(f:SleepFrame){
  const {turns,scales}=f.pose;
  const q=rotations([['foreR',0,7],['armR',0,63],['armR',1,-7],...turns!]);
  const scale=scaleLayers(scales);
  type Joint={r:number[];t:number[]};
  const bone=(name:string,parent?:Joint):Joint=>{
    const delta=[0,0,0];
    for(const [b,,,up=0,forward=0] of turns!)if(name===b){
      delta[0]+=forward/px;
      delta[2]+=up/px;
    }
    return composeBone(parent,heads[name],matrix(q.get(name)!),delta,scale.get(name));
  };
  const point=({r,t}:Joint,p:number[])=>t.map((v,i)=>v+p.reduce((s,x,j)=>s+x*r[3*i+j],0));
  const hips=bone('hips'),chest=bone('chest',hips),head=bone('head',chest);
  const arm=bone('armR',chest),fore=bone('foreR',arm);
  const shoulder=point(arm,heads.armR),elbow=point(fore,heads.foreR);
  const palm=point(fore,[7.45,-43,31]);
  const u=elbow.map((x,i)=>x-shoulder[i]),v=palm.map((x,i)=>x-elbow[i]);
  const bend=Math.acos(u.reduce((s,x,i)=>s+x*v[i],0)/Math.hypot(...u)/Math.hypot(...v))*180/Math.PI;
  const mouth=point(head,[.27/px,0,.463/px]);
  let tail=hips;
  for(let i=1;i<=7;i++)tail=bone('tail'+i,tail);
  const tip=point(tail,[-27.94,34.03,-1.40]);
  return {bend,reach:-palm[1]-f.x,gap:mouth[2]-Math.max(palm[2],elbow[2]),
    stretch:Math.max(Math.hypot(...u)/14.2,Math.hypot(...v)/16.81),
    clearance:tip[2]-point(head,[.065/px,0,.63/px])[2],fist:f.pose.fists?.[1]??0};
}

for(const pose of ['curl','side'] as const){
  function take(kind:'swat'|'push'|'rear'){
    const s=new Sleep();
    s.startAsleep(-1000,pose);
    sleepFrame(data,s,0,false);
    const start=kind==='push'?44:0;
    if(kind==='push'){
      s.since=-300000;
      s.poke(0,-1);
      for(let i=1;i<=start;i++)sleepFrame(data,s,i*dt,false);
    }
    expect(s.poke(start*dt,kind==='rear'?1:-1)).toBe(kind==='push'?'push':'swat');
    return Array.from({length:114},(_,i)=>measure(sleepFrame(data,s,(start+i+1)*dt,false)));
  }

  it.each(['swat','push'] as const)('keeps the '+pose+' %s paw under the mouth with a bent elbow',kind=>{
    const frames=take(kind);
    expect(Math.min(...frames.map(f=>f.gap))).toBeGreaterThan(6);
    expect(Math.min(...frames.map(f=>f.bend))).toBeGreaterThanOrEqual(40);
    expect(Math.max(...frames.map(f=>f.stretch))).toBeLessThanOrEqual(1.25);
    const first=frames[31].reach,second=frames[62].reach;
    expect(first).toBeGreaterThan(54);
    expect(second).toBeLessThan(first);
    expect(second).toBeGreaterThan(frames[47].reach+5);
    expect(Math.min(...frames.slice(16,71).map(f=>f.fist))).toBeGreaterThan(.95);
    expect(frames.at(-1)!.fist).toBe(0);
  });
  it('swings the '+pose+' tail twice and reaches the head centre',()=>{
    const frames=take('rear');
    const height=(a:number,b:number)=>Math.max(...frames.slice(a,b).map(f=>f.clearance));
    expect(height(0,30)).toBeGreaterThan(0);
    expect(height(40,60)).toBeLessThan(height(0,30));
    expect(height(40,60)).toBeGreaterThan(height(30,40)+5);
  });
}
