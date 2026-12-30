import { expect,it } from 'vitest';
import { CuffSprings } from '../src/renderer/actor/cuffs.js';
import { Actor3dController, type Actor3dFrameInput } from '../src/renderer/actor/controller.js';
import { blendFromPose } from '../src/renderer/actor/think-transition.js';
import { rotations } from '../src/renderer/actor/rotation.js';
import type { ActorPose } from '../src/renderer/actor/types.js';
import { foreshorten, reorient, composeBone } from '../src/renderer/actor/rig.js';

function arms(lift:number){
  return [lift,-lift].map(s=>{
    const c=Math.sqrt(1-s*s);
    return {r:[1,0,0,0,c,-s,0,s,c],t:[0,0,0]};
  });
}

it('keeps the displayed waving arm on interruption and pickup, even mid-hop',()=>{
  const c=new Actor3dController({random:()=>.5});
  const poses:ActorPose[]=[];
  const frame={draw(p:ActorPose){poses.push(p);return {} as ImageData;}};
  const input:Actor3dFrameInput={anim:'wave_oh',now:0,cursor:null,reducedMotion:false,
    light:{mode:'off',hour:12},bigNativeSize:{w:89,h:130},bigLightPad:{x:0,top:0}};
  c.render(frame,input);
  c.render(frame,{...input,now:250});
  const held:ActorPose={t:0,yaw:0,hanging:true};
  const from=c.pickupPose!;
  expect(from).toBe(poses.at(-1));
  blendFromPose(from,held,0);
  c.render(frame,{...input,anim:'think',now:300});
  for(const bone of ['armL','foreL','armR']){
    const start=rotations(from.turns).get(bone)!;
    for(const p of [held,poses.at(-1)!]){
      const q=rotations(p.turns).get(bone)!;
      expect(Math.abs(start.reduce((v,n,i)=>v+n*q[i],0))).toBeCloseTo(1,6);
    }
  }
});

it('leaves the entire hanging gait alone and has a continuous horizontal crossing',()=>{
  const cuffs=new CuffSprings();
  for(let i=0;i<90;i++){
    const [a,b]=cuffs.drape(arms(-.82+.15*Math.sin(i)),i*16);
    expect(a).toEqual({coverage:0,rise:0,travel:0});
    expect(a).toEqual(b);
    expect(cuffs.moving).toBe(false);
  }
  for(const h of [-.6,-.14,0]){
    const a=cuffs.drape(arms(h-.0001),0,true)[0];
    const b=cuffs.drape(arms(h+.0001),0,true)[0];
    expect(Math.abs(a.coverage-b.coverage)+Math.abs(a.rise-b.rise)).toBeLessThan(.001);
  }
});

it.each([24,60])('trails a quick raise and settles after one visible rebound at %i fps',fps=>{
  const cuffs=new CuffSprings();
  const frame=(i:number,h:number)=>cuffs.drape(arms(h),i*1000/fps)[0];
  frame(0,-1);
  const raised=frame(1,1);
  expect(raised.rise).toBeLessThan(.4);
  expect(raised.travel).toBeGreaterThan(0);
  for(let i=2;i<=fps;i++)frame(i,1);
  expect(cuffs.moving).toBe(false);
  const drop=Array.from({length:fps},(_,i)=>frame(i+fps+1,-1).travel);
  expect(drop[0]).toBeLessThan(-1);
  expect(Math.max(...drop.map(Math.abs))).toBeLessThanOrEqual(2);
  expect(Math.max(...drop)).toBeGreaterThan(.5);
  expect(drop.filter((v,i)=>v>.1 && drop[i-1]<=.1)).toHaveLength(1);
  expect(Math.min(...drop.slice(drop.indexOf(Math.max(...drop))))).toBeGreaterThan(-.1);
  expect(cuffs.moving).toBe(false);
  expect(new Set(drop.slice(-6))).toEqual(new Set([0]));
});

it('integrates the same moving forearm at 24 and 60 fps',()=>{
  const run=(fps:number)=>{
    const cuffs=new CuffSprings(),samples=[];
    for(let i=0;i<=fps;i++){
      const pose=arms(1-3*Math.abs(i/fps-.5));
      const [a,b]=cuffs.drape(pose,i*1000/fps);
      expect(a).toEqual(b);
      if(i%(fps/12)===0)samples.push(a);
    }
    return samples;
  };
  const a=run(24),b=run(60);
  a.forEach((v,i)=>{
    expect(v.travel).toBeCloseTo(b[i].travel,8);
    expect(v.rise).toBeCloseTo(b[i].rise,8);
  });
});

it('settles on reduction, gaps, backwards seeks and explicit reset',()=>{
  const cuffs=new CuffSprings();
  for(const mode of ['reduced','gap','seek','reset','undated']){
    cuffs.reset();
    cuffs.drape(arms(-1),0);
    cuffs.drape(arms(.9),20);
    expect(cuffs.moving).toBe(true);
    if(mode==='reset')cuffs.reset();
    const now=mode==='gap'?1100:mode==='seek'?0:mode==='undated'?undefined:40;
    const [a]=cuffs.drape(arms(1),now,mode==='reduced');
    expect(a).toEqual({coverage:1,rise:1,travel:0});
    expect(cuffs.moving).toBe(false);
  }
});

it('preserves bone length when the torso squashes and the grip moves toward the camera',()=>{
  const id=[1,0,0,0,1,0,0,0,1],zero=[0,0,0],pivot=[7.28,26.19,30.56];
  const torso=composeBone(null,zero,id,zero,[.9,.9,1.12]);
  const joint=reorient(torso,pivot,id);
  const point=(j:typeof joint)=>j.t.map((t:number,i:number)=>t+pivot.reduce((a,n,k)=>a+j.r[3*i+k]*n,0));
  for(const side of [-1,1])for(const reach of [.59,.67,.9,1]){
    const palm=[pivot[0],pivot[1]+side*17.8,pivot[2]];
    const arm=foreshorten(joint,pivot,palm,[1,reach,1]);
    point(arm).forEach((n:number,k:number)=>expect(n).toBeCloseTo(point(torso)[k]));
    const r=arm.r;
    expect(Math.hypot(r[1],r[4],r[7])).toBeCloseTo(1);
    expect(r[4]).toBeCloseTo(reach);
  }
});
