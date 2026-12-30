import { describe, expect, it } from 'vitest';
import { Actor3dController } from '../src/renderer/actor/controller.js';
import { Speech, speechFor, speechLayer } from '../src/renderer/actor/speech.js';
import type { ActorPose } from '../src/renderer/actor/types.js';

function start(random=()=>.5) {
  const voice = new Speech(random);
  voice.setSpeaking(true,0);
  return voice;
}

describe('mouth overlay',()=>{
  it('merges fast characters, sustains stress, and lets the final beat expire',()=>{
    const voice = start();
    voice.beat('stress',0);
    for(let t=10;t<=180;t+=10) {
      voice.beat('normal',t);
      expect(voice.sample(t)?.mouth).toBe(t<100 ? 2 : 1);
    }
    expect(voice.sample(304)?.mouth).toBe(1);
    expect(voice.sample(305)?.mouth).toBe(0);
    expect(voice.sample(900)?.mouth).toBe(0);
  });

  it('holds punctuation closed for the full pause, even across a burst',()=>{
    const voice = start();
    voice.beat('normal',0);
    voice.beat('pause',20);
    voice.beat('stress',45);
    expect(voice.sample(20)?.mouth).toBe(0);
    expect(voice.sample(269)?.mouth).toBe(0);
    expect(voice.sample(270)?.mouth).toBe(2);
    expect(voice.sample(370)?.nod).toBe(1.5);
    expect(voice.sample(370,true)?.nod).toBe(0);
  });

  it('closes in under 150 ms, fades, and removes the entire overlay',()=>{
    const voice = start();
    voice.beat('stress',0);
    voice.setSpeaking(false,25);
    expect([25,70,115,165,205].map(t=>voice.sample(t)?.mouth)).toEqual([2,1,0,0,0]);
    expect([115,165,205].map(t=>voice.sample(t)?.fade)).toEqual([0,1,2]);
    expect(voice.sample(235)).toBeUndefined();
    voice.beat('normal',245);
    expect(voice.sample(250)).toBeUndefined();
  });

  it('uses automatic pacing only until explicit beats arrive',()=>{
    const voice = start();
    expect([0,130,170].map(t=>voice.sample(t)?.mouth)).toEqual([1,0,1]);
    voice.beat('normal',200);
    expect(voice.sample(540)?.mouth).toBe(0);
    const quiet = start(()=>.05);
    quiet.beat('normal',0);
    expect(quiet.sample(0)?.mouth).toBe(0);
  });

  it('yields to expressive faces but keeps petting, sleep and thought',()=>{
    const frame = start().sample(0);
    for(const mood of ['cry','yawn','hiss','shock','laugh','dizzy'])
      expect(speechFor(frame,{mood:0,eye:1},[mood])).toBeUndefined();
    for(const mood of ['sleepy','annoyed','calm','happy','shut'])
      expect(speechFor(frame,{mood:0},[mood])).toBe(frame);
    expect(speechFor(frame,{bristle:1},['open'])).toBeUndefined();
  });

  it('replaces only mouth pixels, leaving the original grid untouched',()=>{
    const g = Array.from({length:16},()=>Array(34).fill(-1));
    g[4][14]=3;g[12][3]=4;g[12][12]=5;
    const base = {g,y:-2,m:[39,48]};
    const happy = {g:g.map(row=>row.map(()=>6)),y:-2,m:[40,47]};
    const next = speechLayer({happy},base,g,27,start().sample(0)!);
    expect(next.g.slice(0,10)).toEqual(g.slice(0,10));
    expect(next.g[12][3]).toBe(4);
    expect(next.g[12][12]).toBe(-1);
    expect(next.g[12].slice(14,20)).toEqual(Array(6).fill(6));
    expect(g[12][12]).toBe(5);
  });

  it('keys the mouth separately on a frozen pose and restores the exact silent draw',()=>{
    const c = new Actor3dController({random:()=>.5});
    const voice = new Speech(()=>.5);
    const poses:ActorPose[]=[];
    const frame = {draw(p:ActorPose){poses.push(p);return {} as ImageData;}};
    const draw = (now:number)=>c.render(frame,{now,anim:'idle',light:{mode:'off',hour:12},cursor:null,
      reducedMotion:true,bigNativeSize:{w:128,h:144},bigLightPad:{x:0,top:0},speech:voice.sample(now,true)});
    const initial = draw(0);
    expect(draw(100).redrawn).toBe(false);
    voice.setSpeaking(true,200);
    voice.beat('normal',200);
    const first = draw(200);
    voice.beat('stress',240);
    const second = draw(240);
    expect(second.quantized.key).not.toBe(first.quantized.key);
    expect(poses.map(p=>p.speech?.mouth)).toEqual([undefined,1,2]);
    voice.setSpeaking(false,250);
    expect(draw(500).quantized.key).toBe(initial.quantized.key);
    expect({...poses.at(-1),collision:undefined}).toEqual({...poses[0],collision:undefined});
  });
});
