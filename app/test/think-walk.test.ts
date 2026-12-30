import { describe, expect, it } from 'vitest';
import { STRIDE, WALK_RAMP, WALK_SPEED, walkDistance } from '../src/shared/walk.js';
import { Actor3dController, buildActorPose, type Actor3dFrameInput } from '../src/renderer/actor/controller.js';
import { keepIrisWidth, thinkingEyes } from '../src/renderer/actor/think-eyes.js';
import { inverse, product, rotations } from '../src/renderer/actor/rotation.js';
import { DEFAULT_ACTOR_PX, evaluateActorMove } from '../src/renderer/actor/moves-ext.js';
import { HANDOFF_MS, blendFromPose } from '../src/renderer/actor/think-transition.js';
import { shouldPlayWalkStep, walkFrameFromStride } from '../src/renderer/audio/triggers.js';
import { readClip, sampleClip } from '../src/renderer/actor/clip.js';
import raw from '../src/renderer/actor/clips/think.json';
import { gait } from '../src/renderer/actor/gait.js';
import type { ActorPose, ActorTurn } from '../src/renderer/actor/types.js';

const input=(anim:string,now:number,walkDeltaNative=0):Actor3dFrameInput=>({
  anim,now,reducedMotion:false,cursor:null,light:{mode:'off',hour:12},
  bigNativeSize:{w:89,h:130},bigLightPad:{x:0,top:0},walkDeltaNative,
});
const angle=(turns:ActorTurn[],name:string,axis:number)=>
  turns.filter(t=>t[0]===name&&t[1]===axis).reduce((a,t)=>a+t[2],0);
const think=(elapsedMs:number,short=false,still=false)=>
  evaluateActorMove(short?'idle_act_think':'think',{elapsedMs,reducedMotion:still,idleClock:0}).output;

describe('chin rest',()=>{
  it('preserves the seven projected columns of each iris without moving the surface',()=>{
    const samples=new Map<number,[number,number]>();
    for(let x=27;x<=60;x++) samples.set(x,[x+(x<35?-1:x>=39&&x<50?1:0),x/10]);
    keepIrisWidth(samples,true);
    for(const mid of [36,53]) {
      for(let x=mid-3;x<=mid+3;x++) expect(samples.get(x)).toEqual([x,x/10]);
    }
    expect(samples.get(28)).toEqual([27,2.8]);
  });

  it('lowers the full standing layer one row and keeps its lashes during glances',()=>{
    const grid=(n:number)=>Array.from({length:n},()=>Array(34).fill(-1));
    const open={y:0,g:grid(7)},shut={y:-4,g:grid(10)};
    for(const [iris,top] of [[5,3],[22,1]]) {
      for(let y=0;y<7;y++) {
        open.g[y][iris-1]=34;
        open.g[y].splice(iris,7,...(y<top?Array(7).fill(0):[0,18,29,0,6,29,0]));
        open.g[y][iris===5?2:31]=4;
      }
    }
    shut.g[8].fill(0,3,10);
    const copy=structuredClone(open);
    const down=thinkingEyes(open,27,false),aside=thinkingEyes(open,27,true);
    const blink=thinkingEyes(open,27,true,shut);
    expect(open).toEqual(copy);
    expect(down.slice(1,8)).toEqual(open.g);
    for(const face of [down,aside,blink])
      expect(face.slice(8).flat().filter(v=>v>=0)).toEqual([44,44,44]);
    for(const [iris,top,lash] of [[5,3,2],[22,1,31]]){
      for(let y=1;y<8;y++) {
        const shift=y>top?1:0;
        expect(aside[y][lash]).toBe(down[y][lash]);
        expect(aside[y].slice(iris+shift,iris+7+shift)).toEqual(down[y].slice(iris,iris+7));
        if(shift) expect(aside[y][iris]).toBe(34);
      }
    }
    expect(blink[4]).toEqual(shut.g[8]);
    expect(blink.slice(0,8).flat().filter(v=>v>=0)).toEqual(Array(7).fill(0));
  });

  it('lowers the eyes before the head and keeps the effect specific to thinking',()=>{
    const c=new Actor3dController();
    c.step(input('think',0));
    const early=buildActorPose(c.step(input('think',510)));
    expect(early.downGaze).toBe(1);
    expect(angle(early.turns!,'head',1)).toBeCloseTo(0,1);
    const hold=buildActorPose(c.step(input('think',950)));
    expect(hold.chinRest).toBe(true);
    const tilt=angle(hold.turns!,'head',0)+angle(hold.turns!,'chest',0);
    expect(tilt).toBeGreaterThanOrEqual(3);
    expect(tilt).toBeLessThanOrEqual(5);
    expect(angle(hold.turns!,'head',1)).toBeCloseTo(5,1);
    expect(think(7200).downGaze).toBe(1);
    expect(think(7200).sideGaze).toBe(1);
    c.step(input('idle',1000));
    expect(c.step(input('idle',1060)).downGaze).toBeLessThan(.5);
    expect(buildActorPose(c.step(input('idle',1500))).chinRest).toBeUndefined();
    expect(buildActorPose(c.step(input('pet_annoyed',1550))).downGaze).toBeUndefined();
  });

  it('keeps both cuffs oblique and the supporting forearm horizontal',()=>{
    for(let ms=0;ms<=1400;ms+=10){
      const pose=think(ms,true);
      const r=rotations([['armL',0,-63],['armR',0,63],['armL',1,-7],['armR',1,-7],
        ['foreL',0,-7],['foreR',0,7],...pose.turns]);
      for(const side of ['L','R']){
        const q=product(r.get('arm'+side)!,r.get('fore'+side)!);
        const direction=product(product(q,[0,side==='L'?1:-1,0,0]),inverse(q));
        expect(direction[0]).toBeLessThan(.8);
        if(ms===850)expect(side==='L'?-direction[1]:direction[2]).toBeGreaterThan(.95);
      }
      expect(Math.max(...pose.scales!.flatMap(s=>s[1]))).toBeLessThanOrEqual(1.25);
    }
  });

  it('shifts weight, folds the support, lifts the other hand, then lowers the head',()=>{
    const early=think(80),mid=think(360),hold=think(875);
    expect(angle(early.turns,'root',0)).toBeLessThan(0);
    expect(early.fists).toEqual([0,0]);
    expect(mid.fists![0]).toBeGreaterThan(mid.fists![1]);
    expect(angle(mid.turns,'head',1)).toBe(0);
    expect(angle(hold.turns,'head',1)).toBeCloseTo(5,1);
    expect(hold.fists).toEqual([1,1]);
    expect(hold.moodName).toBe('open');
    expect(think(825,true).turns).toEqual(hold.turns);
    expect(think(1400,true).fists).toEqual([0,0]);
    expect(think(1200,false,true)).toEqual(think(7350,false,true));
    expect(angle(think(7200).turns,'head',2)).toBeGreaterThan(angle(hold.turns,'head',2));
  });

  it('opens the eyes first and finishes a half-second release through blink changes',()=>{
    const c=new Actor3dController();
    c.step(input('think',0));
    expect(c.step(input('think',1000))).toMatchObject({mood:0,downGaze:1});
    c.step(input('idle',1100));
    const eyes=c.step(input('idle_blink',1200));
    expect(eyes.mood).toBe(0);
    expect(eyes.fists).toEqual([1,1]);
    const hands=c.step(input('idle',1400));
    expect(hands.fists![0]).toBeGreaterThan(hands.fists![1]);
    expect(c.step(input('idle',1600)).fists).toBeUndefined();
    c.step(input('think',2000));
    expect(c.step(input('walk_l',3000)).fists).toBeUndefined();
  });

  it('has a continuous seam, two distinct groups of taps and fully flat pauses',()=>{
    const clip=readClip(raw);
    const [,start,end]=clip.events.map(([i])=>i*1000/24);
    expect(sampleClip(clip,start)).toEqual(sampleClip(clip,end));
    const groups:number[][]=[];
    let prev=0;
    for(let ms=start;ms<end;ms+=10){
      const v=sampleClip(clip,ms).tap;
      if(v>.9&&prev<=.9){
        if(!groups.length||ms-groups.at(-1)!.at(-1)!>800)groups.push([]);
        groups.at(-1)!.push(ms);
      }
      prev=v;
    }
    expect(groups.map(b=>b.length)).toEqual([2,3]);
    expect(sampleClip(clip,2800).tap).toBe(0);
  });

  it('carries a half-folded arm into a grab or interruption without snapping',()=>{
    const from={...think(420),chinRest:true};
    const target=()=>({turns:[['head',1,15]] as ActorTurn[],fists:[0,0] as [number,number]});
    const first=target(),end=target();
    blendFromPose(from,first,0);
    expect(first.fists).toEqual(from.fists);
    for(const name of ['armL','armR','foreL','foreR']){
      const a=rotations(first.turns).get(name)!,b=rotations(from.turns).get(name)!;
      expect(Math.abs(product(a,inverse(b))[3])).toBeCloseTo(1,6);
    }
    blendFromPose(from,end,HANDOFF_MS);
    expect(end).toEqual(target());
  });
});

describe('distance driven gait',()=>{
  it('ramps both ends and preserves duration at different desktop scales',()=>{
    expect(STRIDE/WALK_SPEED).toBeCloseTo(32/24);
    expect(WALK_SPEED).toBeGreaterThan(46);
    for(const scale of [1,2,3]){
      const speed=WALK_SPEED*scale;
      for(const span of [1,160*scale]){
        const t=span/speed+Math.min(WALK_RAMP,span/speed);
        const x=(s:number)=>walkDistance(span,speed,s);
        expect(x(0)).toBe(0);
        expect(x(t/2)).toBeCloseTo(span/2);
        expect(x(.005)).toBeLessThan(speed*.005);
        expect(x(t-.005)).toBeCloseTo(span-x(.005));
        expect(x(t)).toBe(span);
        if(span>1)expect((x(.8)-x(.3))/scale).toBeCloseTo(.5*WALK_SPEED);
      }
    }
  });

  it('rolls over the planted shoe without skating or penetrating the floor',()=>{
    const rad=Math.PI/180;
    for(const [side,sign] of [['L',1],['R',-1]] as const){
      const travel:number[]=[],height:number[]=[],pitch:number[]=[];
      for(let i=0;i<=640;i++){
        const p=i/640,pose=gait((p+(sign===1?0:.5))%1,1,DEFAULT_ACTOR_PX);
        const pelvis=angle(pose.turns,'hips',1)*rad;
        const hip=pelvis+angle(pose.turns,'thigh'+side,1)*rad;
        const knee=angle(pose.turns,'shin'+side,1);
        const shin=hip+knee*rad;
        const twist=angle(pose.turns,'hips',2)*rad;
        const sole=shin+pose.ankles[sign===1?0:1]*rad;
        const pivot=sole<0?-8.4:10.2;
        // Reconstruct the loaded point directly from the rendered joint angles.
        const dx=1.94*Math.cos(pelvis)-.485*Math.cos(hip)-19.4*Math.sin(hip)-11.3*Math.sin(shin);
        const dz=9.701-1.94*Math.sin(pelvis)+pose.turns[0][3]!/DEFAULT_ACTOR_PX+
          .485*Math.sin(hip)-19.4*Math.cos(hip)-11.3*Math.cos(shin);
        const floor=dz-pivot*Math.sin(sole)-8.83*Math.cos(sole);
        const x=dx+pivot*Math.cos(sole)-8.83*Math.sin(sole);
        expect(floor).toBeGreaterThan(-29.85);
        if(i<=360){
          expect(floor).toBeCloseTo(-29.83,1);
          travel.push(STRIDE*p+x*Math.cos(twist)-sign*8.246*Math.sin(twist)-pivot);
        }
        if(i===160)expect(knee).toBeCloseTo(6.61,1);
        height.push(pose.height);
        pitch.push(sole/rad);
      }
      expect(Math.max(...travel)-Math.min(...travel)).toBeLessThan(1);
      expect(Math.max(...height)-Math.min(...height)).toBeLessThanOrEqual(2);
      expect(pitch[0]).toBeLessThan(-20);
      expect(pitch[160]).toBeCloseTo(0);
      expect(pitch[360]).toBeGreaterThan(35);
      expect(pitch[440]).toBeGreaterThan(60);
      expect(pitch[639]).toBeCloseTo(pitch[0],0);
    }
  });

  it('opens the shoulders and counter-rotates the head with walk weight',()=>{
    for(const weight of [0,.5,1]){
      for(let i=0;i<32;i++){
        const {turns}=gait(i/32,weight,DEFAULT_ACTOR_PX);
        const pelvis=angle(turns,'hips',1),chest=angle(turns,'chest',1);
        const gaze=pelvis+chest+angle(turns,'head',1);
        expect(pelvis).toBeLessThanOrEqual(-weight);
        expect(chest).toBeLessThanOrEqual(-4.25*weight);
        expect(Math.abs(angle(turns,'chest',2))).toBeLessThanOrEqual(4.9*weight);
        expect(gaze).toBeGreaterThanOrEqual(-3*weight);
        expect(gaze).toBeLessThanOrEqual(0);
        expect(angle(turns,'armL',0)).toBeCloseTo(4.8*weight);
        expect(angle(turns,'armR',0)).toBeCloseTo(-4.8*weight);
      }
    }
  });

  it('matches both heel strikes to the step sounds',()=>{
    const heard:number[]=[];
    let last=null as Parameters<typeof shouldPlayWalkStep>[0];
    for(let i=0;i<64;i++){
      const next={anim:'walk_r',frameIndex:walkFrameFromStride(i/32)};
      if(shouldPlayWalkStep(last,next))heard.push(i);
      last=next;
    }
    expect(heard).toEqual([0,16,32,48]);
  });

  it('carries the displayed walk into a pickup or a click without chin-rest controls',()=>{
    const c=new Actor3dController(),poses:ActorPose[]=[];
    const frame={draw(pose:ActorPose){poses.push(pose);return {} as ImageData;}};
    for(let i=0;i<20;i++)c.render(frame,input('walk_r',i*20,1));
    const from=c.pickupPose!;
    expect(from).toBe(poses.at(-1));
    const grab:ActorPose={yaw:0,t:0,hanging:true};
    blendFromPose(from,grab,0);
    expect(grab.ankles).toEqual(from.ankles);
    expect(grab.chinRest).toBeUndefined();
    c.render(frame,input('rub_head_r_0',400));
    expect(poses.at(-1)?.ankles).toEqual(from.ankles);
    expect(poses.at(-1)?.yaw).toBeCloseTo(from.yaw!);
    c.render(frame,input('rub_head_r_0',680));
    expect(c.pickupPose).toBeUndefined();
  });

  it('reaches for the phone out of a stride instead of snapping to a stand',()=>{
    const c=new Actor3dController(),poses:ActorPose[]=[];
    const frame={draw(pose:ActorPose){poses.push(pose);return {} as ImageData;}};
    for(let i=0;i<20;i++)c.render(frame,input('walk_r',i*20,1));
    const from=poses.at(-1)!;
    c.render(frame,{...input('phone',400),phoneTime:{ms:0,lookUp:0}});
    expect(poses.at(-1)?.ankles).toEqual(from.ankles);
    expect(poses.at(-1)?.yaw).toBeCloseTo(from.yaw!);
    for(let t=420;t<=700;t+=20)c.render(frame,{...input('phone',t),phoneTime:{ms:t-400,lookUp:0}});
    expect(poses.at(-1)?.phone).toBeDefined();
    expect(Math.abs(poses.at(-1)!.ankles?.[0]??0)).toBeLessThan(.01);
  });

  it('turns continuously without advancing the clock on a stationary frame',()=>{
    const c=new Actor3dController();
    c.step(input('idle',0));
    let prev=0;
    for(let i=1;i<=90;i++){
      const q=c.step(input(i<=40?'walk_l':'walk_r',1000*i/60,i===1?12:0));
      expect(q.stride).toBeCloseTo(12/STRIDE);
      expect(Math.abs(q.yawDeg-prev)).toBeLessThan(8);
      prev=q.yawDeg;
    }
    expect(prev).toBeGreaterThan(89);
    expect(c.step(input('idle',1517)).ankles).toBeDefined();
    c.step(input('idle',1640));
    expect(c.step(input('idle',1740)).ankles).toBeUndefined();
  });
});
