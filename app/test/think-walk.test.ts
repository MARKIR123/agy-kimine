import { describe, expect, it } from 'vitest';
import { STRIDE, WALK_RAMP, WALK_SPEED, walkDistance } from '../src/shared/walk.js';
import { Actor3dController, buildActorPose, type Actor3dFrameInput } from '../src/renderer/actor/controller.js';
import { thinkingEyes } from '../src/renderer/actor/think-eyes.js';
import { inverse, product, rotations } from '../src/renderer/actor/rotation.js';
import { DEFAULT_ACTOR_PX, evaluateActorMove } from '../src/renderer/actor/moves-ext.js';
import { HANDOFF_MS, leaveThinking } from '../src/renderer/actor/think-transition.js';
import { readClip, sampleClip } from '../src/renderer/actor/clip.js';
import raw from '../src/renderer/actor/clips/think.json';
import { gait } from '../src/renderer/actor/gait.js';
import type { ActorTurn } from '../src/renderer/actor/types.js';

const input=(anim:string,now:number,walkDeltaNative=0):Actor3dFrameInput=>({
  anim,now,reducedMotion:false,cursor:null,light:{mode:'off',hour:12},
  bigNativeSize:{w:89,h:130},bigLightPad:{x:0,top:0},walkDeltaNative,
});
const angle=(turns:ActorTurn[],name:string,axis:number)=>
  turns.filter(t=>t[0]===name&&t[1]===axis).reduce((a,t)=>a+t[2],0);
const think=(elapsedMs:number,short=false,still=false)=>
  evaluateActorMove(short?'idle_act_think':'think',{elapsedMs,reducedMotion:still,idleClock:0}).output;

describe('chin rest',()=>{
  it('moves the standing half-lidded eye as a unit and uses the regular blink',()=>{
    const grid=()=>Array.from({length:14},()=>Array(34).fill(-1));
    const src={y:-2,g:grid()},shut={y:-4,g:grid()};
    for(const [start,iris] of [[2,7],[21,25]]) {
      src.g[3].fill(0,start,iris+5);
      for(let row=4;row<=7;row++){
        src.g[row].fill(34,start+1,iris);
        src.g[row].splice(iris,6,0,row,iris,0,31,0);
      }
    }
    shut.g[8].fill(0,3,10);
    const copy=structuredClone(src);
    const down=thinkingEyes(src,27,1),aside=thinkingEyes(src,27,0),blink=thinkingEyes(src,27,1,shut);
    expect(src).toEqual(copy);
    for(const face of [down,aside,blink])
      expect(face.slice(10).flat().filter(v=>v>=0)).toEqual([44,44,44]);
    for(const [start,iris] of [[2,7],[21,25]]){
      for(const [face,shift] of [[down,start===2?0:-3],[aside,start===2?1:-1]] as const) {
        const top=3;
        for(let y=top;y<top+2;y++)
          expect(face[y].slice(start,iris+6+shift).every(c=>c===0)).toBe(true);
        for(let k=0;k<4;k++)
          expect(face[top+2+k].slice(iris+shift,iris+6+shift)).toEqual(src.g[4+k].slice(iris,iris+6));
        if(shift===-3) {
          expect(face[top+2][iris+shift-1]).toBe(-1);
          expect(face[top+2].slice(iris+3,iris+6)).toEqual([34,34,34]);
        } else expect(face[top+2][iris+shift-1]).toBe(34);
      }
    }
    expect(blink[6]).toEqual(shut.g[8]);
    expect(blink.slice(0,10).flat().filter(v=>v>=0)).toEqual(Array(7).fill(0));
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
    expect(think(7200).downGaze).toBe(0);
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
    expect(hold.moodName).toBe('annoyed');
    expect(think(825,true).turns).toEqual(hold.turns);
    expect(think(1400,true).fists).toEqual([0,0]);
    expect(think(1200,false,true)).toEqual(think(7350,false,true));
    expect(angle(think(7200).turns,'head',2)).toBeGreaterThan(angle(hold.turns,'head',2));
  });

  it('opens the eyes first and finishes a half-second release through blink changes',()=>{
    const c=new Actor3dController();
    c.step(input('think',0));
    expect(c.step(input('think',1000)).mood).toBeGreaterThan(0);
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
    const from=think(420);
    const target=()=>({turns:[['head',1,15]] as ActorTurn[],fists:[0,0] as [number,number]});
    const first=target(),end=target();
    leaveThinking(from,first,0);
    expect(first.fists).toEqual(from.fists);
    for(const name of ['armL','armR','foreL','foreR']){
      const a=rotations(first.turns).get(name)!,b=rotations(from.turns).get(name)!;
      expect(Math.abs(product(a,inverse(b))[3])).toBeCloseTo(1,6);
    }
    leaveThinking(from,end,HANDOFF_MS);
    expect(end).toEqual(target());
  });
});

describe('distance driven gait',()=>{
  it('ramps both ends and preserves duration at different desktop scales',()=>{
    expect(STRIDE/WALK_SPEED).toBeGreaterThanOrEqual(.95);
    expect(STRIDE/WALK_SPEED).toBeLessThanOrEqual(1.15);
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

  it('keeps both soles level and planted through the entire loaded phase',()=>{
    const rad=Math.PI/180;
    for(const [side,sign] of [['L',1],['R',-1]] as const){
      const x:number[]=[];
      for(let i=0;i<=52;i++){
        const p=i/100,pose=gait((p+(sign===1?0:.5))%1,1,DEFAULT_ACTOR_PX);
        const hip=angle(pose.turns,'thigh'+side,1)*rad;
        const shin=hip+angle(pose.turns,'shin'+side,1)*rad;
        const twist=angle(pose.turns,'hips',2)*rad;
        const dx=8.73-6.79-.485*Math.cos(hip)-19.4*Math.sin(hip)-11.3*Math.sin(shin);
        x.push(STRIDE*p+dx*Math.cos(twist)-sign*8.25*Math.sin(twist));
        expect(shin/rad+pose.ankles[sign===1?0:1]).toBeCloseTo(0);
        expect(angle(pose.turns,'chest',2)).toBeCloseTo(-2*twist/rad);
      }
      expect(Math.max(...x)-Math.min(...x)).toBeLessThan(2);
    }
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
