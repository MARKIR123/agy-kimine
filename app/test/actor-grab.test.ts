import { describe, expect, it } from 'vitest';
import { anchorGrabResize, cursorToBigNative } from '../src/main/window-geometry.js';
import { GrabPlayer, performancePose, pin } from '../src/renderer/actor/grab.js';
import { Pendulum, SWING } from '../src/renderer/actor/pendulum.js';
import { GRAB_NAMES, pick, project, type Anchor, type GrabKind } from '../src/renderer/actor/pickup.js';
import type { ActorData, ActorFrameInstance, ActorPose } from '../src/renderer/actor/types.js';
import { BigCatBrain } from '../src/renderer/stage/bigcat.js';

const origin = {x:0,y:0};
const kinds = Object.keys(GRAB_NAMES) as GrabKind[];
const data = {
  px:.01, top:1, names:['hips','head','earL','earR'],
  heads:[[0,0,.1],[0,0,.42],[0,.16,.78],[0,-.16,.78]],
  G:{ear:5},
} as unknown as ActorData;
const identity = [1,0,0,0,0,1,0,0,0,0,1,0];
function surface() {
  const bone = new Float32Array(Array(4).fill(identity).flat());
  const image = {width:224,height:224,data:new Uint8ClampedArray(224*224*4)};
  const calls:ActorPose[]=[];
  const frame = {
    W:128,H:144,LM:{bone},moods:['open','annoyed','shy','dizzy'],
    sample:()=>({part:5,depth:3,yaw:0}),
    draw:(p:ActorPose)=>{calls.push(p); return image;},
  } as unknown as ActorFrameInstance;
  return {bone,frame,calls};
}

describe('grab attachment',()=>{
  it('picks a visible ear by depth and preserves the clicked point through roll and scale',()=>{
    const {bone,frame}=surface();
    const anchor=pick(data,frame,{x:80.25,y:31.5})!;
    expect(anchor.kind).toBe('earL');
    const wide={...frame,W:224,H:224};
    for (let d=-50;d<=50;d++) {
      const a=d*Math.PI/180, c=Math.cos(a),s=Math.sin(a);
      bone.set([1,0,0,0,0,c,-s*1.35,.1,0,s,c*1.35,-.08],24);
      const projected=project(data,wide,anchor);
      const {dx,dy}=pin(anchor,projected);
      expect(Math.hypot(projected.x+dx-anchor.x,projected.y+dy-anchor.y)).toBeLessThan(1e-8);
    }
  });

  it('keeps screen coordinates through expansion and collapse at either display edge',()=>{
    for (const x of [-1900,1850]) {
      const old={x,y:0}, mouse={x:x+84,y:62};
      const expanded=anchorGrabResize(old,284,508,0,256);
      expect(cursorToBigNative(mouse,expanded,2,{x:148,top:124}))
        .toEqual(cursorToBigNative(mouse,old,2,{x:20,top:12}));
      expect(anchorGrabResize(expanded,508,284,256,0)).toEqual(old);
    }
  });

  it('transfers the held offset exactly once when the window starts falling',()=>{
    const {frame}=surface();
    const a=pick(data,frame,{x:80,y:33})!;
    const player=new GrabPlayer(data,a,0,origin);
    const held=player.render({...frame,W:224,H:224},400,origin);
    const old={x:held.dx,y:held.dy};
    const shift=player.release(415);
    const drop=player.render({...frame,W:224,H:224},415,origin);
    expect(shift.x+drop.dx).toBe(old.x);
    expect(shift.y+drop.dy).toBe(old.y);
    expect(player.release(416)).toEqual(origin);
  });

  it('renders only the static hanging pose for reduced motion',()=>{
    const {frame,calls}=surface();
    const a=pick(data,frame,{x:80,y:33})!;
    const player=new GrabPlayer(data,a,0,origin);
    for(let t=0;t<8000;t+=40)player.render(frame,t,{x:t,y:0},true);
    expect(calls).toHaveLength(1);
    expect(player.swing.dizzy).toBe(false);
  });

  it('keeps acting while still and skips repeated frames during a held beat',()=>{
    for(const kind of kinds) {
      const a=performancePose(kind,.82,.4,false);
      const b=performancePose(kind,2.65,.4,false);
      expect(a.turns,kind).not.toEqual(b.turns);
    }
    const {frame,calls}=surface();
    const a:Anchor={kind:'head',joint:1,bind:data.heads[1],x:64,y:32,rest:0};
    const p=new GrabPlayer(data,a,0,origin,.7);
    for(let t=0;t<=3000;t+=10)p.render(frame,t,origin);
    expect(calls.length).toBeGreaterThan(100);
    expect(calls.length).toBeLessThanOrEqual(181);
    const count=calls.length;
    for(let t=3010;t<3750;t+=10)p.render(frame,t,origin);
    expect(calls).toHaveLength(count);
  });
});

describe('grab choreography',()=>{
  it.each(['L','R'] as const)('lifts the held shoulder without scaling the %s arm',side=>{
    const px=.01031;
    for(let frame=0;frame<=120;frame++){
      const {turns,scales,fists}=performancePose(`hand${side}`,frame/60,.4,false,1,px);
      expect(scales.some(([bone])=>/^(arm|fore)/.test(bone))).toBe(false);
      const shoulder=turns.find(([bone,k])=>bone==='arm'+side && k===0)!;
      const rise=(shoulder[3]??0)/px;
      expect(rise).toBeLessThanOrEqual(5);
      if(frame>=26){
        expect(rise).toBeCloseTo(5);
        expect(fists).toEqual(side==='L'?[1,0]:[0,1]);
        const elbow=turns.find(([bone,k])=>bone==='fore'+side && k===0)!;
        expect(Math.abs(elbow[2])).toBeLessThanOrEqual(5);
      }
    }
  });

  function angle(kind: GrabKind, t: number, bone: string, axis: number, weight=1) {
    const {turns}=performancePose(kind,t,.36,false,weight);
    return weight*(turns.find(([b,k])=>b===bone && k===axis)?.[2]??0);
  }

  it('crosses the sleeves below the bow on the way up and down',()=>{
    for (const side of ['L','R']) {
      const arm='arm'+side, fore='fore'+side;
      const halfway=angle('head',.21,arm,1);
      expect(halfway).toBeGreaterThan(40);
      expect(angle('head',1,arm,1,.5)).toBeCloseTo(halfway);
      expect(angle('head',1,arm,1)).toBe(0);
      expect(Math.abs(angle('head',1,arm,2)+angle('head',1,fore,2))).toBeGreaterThan(180);
      for (const kind of ['ahoge',side==='L'?'earL':'earR'] as const) {
        expect(Math.abs(angle(kind,.19,arm,2))).toBeGreaterThan(40);
        expect(Math.abs(angle(kind,.19,fore,0))).toBeGreaterThan(45);
      }
    }
  });

  it('leads kicks with the thigh, varies the rhythm and rests asymmetrically',()=>{
    const counts: Record<GrabKind,number>={head:1,ahoge:10,earL:2,earR:2,
      handL:3,handR:3,waist:3,tail:10,leg:3};
    for (const kind of kinds) {
      let kicks=0;
      for (const side of ['L','R']) {
        const times=Array.from({length:162},(_,i)=>.42+i/60);
        const thigh=times.map(t=>-angle(kind,t,'thigh'+side,1));
        const shin=times.map(t=>angle(kind,t,'shin'+side,1));
        expect(Math.max(...thigh)).toBeLessThanOrEqual(40);
        for(let i=1;i<times.length-1;i++){
          if(thigh[i]<25 || thigh[i]<=thigh[i-1] || thigh[i]<thigh[i+1])continue;
          kicks++;
          expect(shin[i+4]).toBeGreaterThan(shin[i]);
        }
      }
      expect(kicks,kind).toBe(counts[kind]);
      expect(angle(kind,3,'shinL',1)).not.toBe(angle(kind,3,'shinR',1));
    }
  });
});

describe('fixed-step pendulum',()=>{
  function swing(fps:number) {
    const p=new Pendulum(0,origin);
    let stop=0,crossings=0,last=0;
    const angles:number[]=[];
    for(let i=1;i<=fps*4;i++){
      const t=i/fps;
      p.advance(t,{x:t<=.5 ? 55*Math.sin(4*Math.PI*t) : 0,y:0});
      if(i%(fps/2)===0)angles.push(p.angle);
      if(t>.5 && p.angle!==0) {
        if(p.angle*last<0)crossings++;
        stop=t-.5;
        last=p.angle;
      }
    }
    return {angles,stop,crossings};
  }

  it('matches 30/60/144 Hz within one degree and rings down over 3–5 cycles',()=>{
    const ref=swing(60);
    for(const fps of [30,60,144]) {
      const {angles,stop,crossings}=swing(fps);
      expect(stop).toBeGreaterThan(1.5);
      expect(stop).toBeLessThan(2.5);
      expect(crossings).toBeGreaterThanOrEqual(6);
      expect(crossings).toBeLessThanOrEqual(10);
      angles.forEach((angle,i)=>expect(Math.abs(angle-ref.angles[i])).toBeLessThan(1));
    }
  });

  it('bounds extreme impulses and keeps the head pivot above hips in every performance',()=>{
    const p=new Pendulum(25,origin);
    for(let i=1;i<=400;i++) {
      p.advance(i/60,{x:1e12*Math.sin(i*.4),y:1e12*Math.cos(i*.7)});
      expect(Math.abs(p.angle)).toBeLessThanOrEqual(SWING.maxAngle);
      expect(Math.abs(p.follow)).toBeLessThanOrEqual(8);
      for(const kind of kinds) {
        const {turns}=performancePose(kind,i/60,.2,false);
        const pitch=turns.find(([b,k])=>b==='chest'&&k===1)?.[2]??0;
        // Bind vectors hips->chest and chest->head are vertical (0.12 and 0.20 m).
        const rise=(.12+.20*Math.cos(pitch*Math.PI/180))*Math.cos(p.angle*Math.PI/180);
        expect(rise).toBeGreaterThan(.18);
      }
    }
    const before=p.omega;
    p.release();
    expect(p.omega).toBe(before);
    for(let i=401;i<470;i++)p.advance(i/60,origin);
    expect(p.angle).toBe(0);
  });

  it('hands sustained shaking to the existing landing and dizzy phases',()=>{
    const p=new Pendulum(0,origin);
    for(let i=1;i<=180;i++){
      p.advance(i/60,{x:56*Math.sin(i*Math.PI/15),y:0});
      if (i===120)expect(p.dizzy).toBe(false);
    }
    expect(p.dizzy).toBe(true);
    const pose={frames:['f0'],ms:200,loop:true};
    const brain=new BigCatBrain({now:0,atlas:{image:'test',nativeSize:{w:89,h:130},baseline:129,
      frames:{f0:{x:0,y:0,w:1,h:1}},anims:{idle:pose,land_0:pose,dizzy:pose,pet_annoyed:pose}}});
    brain.setBodyMotion(false,true,3000,10,{shaken:p.dizzy,tail:false});
    brain.update(3200);
    expect(brain.dragPhase).toBe('dizzy');
    brain.update(5600);
    expect(brain.dragPhase).toBe('dizzy_annoyed');
  });
});
