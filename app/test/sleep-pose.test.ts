import { describe, expect, it, vi } from 'vitest';
import { sleepFrame, type SleepFrame } from '../src/renderer/actor/sleep-pose.js';
import { cuesFor } from '../src/renderer/actor/manga-fx.js';
import { NestLayer } from '../src/renderer/actor/nest.js';
import { Speech } from '../src/renderer/actor/speech.js';
import type { ActorData, ActorFrameInstance } from '../src/renderer/actor/types.js';
import { Sleep, SLEEP } from '../src/renderer/stage/sleep.js';

// Exercise the hand-authored fallback independently of which assets have arrived.
vi.mock('../src/renderer/actor/library.js',()=>({
  motion:()=>undefined, rollMotion:()=>undefined, motionLength:(_:string,ms:number)=>ms,
}));

// Synthetic bind chain keeps this test independent of private actor art.
const data = {
  px: .01, names: Array.from({ length: 7 }, (_, i) => 'tail' + (i + 1)),
  heads: [[0,0,0],[-6,1,-6],[-11,5,-14],[-16,11,-18],[-21,18,-19],[-26,26,-19],[-32,32,-14]],
} as ActorData;
const input = { idleMs: SLEEP.drowsyIdle, energy: 35, blocked: false, grumpyMs: 30_000 };

function continuous(before: SleepFrame, after: SleepFrame) {
  const prev = before.pose.turns!;
  const next = after.pose.turns!;
  if (prev.length !== next.length) throw Error('changed rig');
  next.forEach(([bone, axis, angle], i) => {
    const [key, k, old] = prev[i];
    const max = bone === 'head' && axis === 0 ? 5 : 8;
    if (key !== bone || k !== axis || !(Math.abs(old - angle) <= max + 1e-6)) {
      throw Error(bone + ' axis ' + axis + ' jumped ' + old + ' → ' + angle);
    }
  });
  expect(Math.abs(before.x - after.x)).toBeLessThanOrEqual(8);
  expect(Math.abs(before.y - after.y)).toBeLessThanOrEqual(8);
  if (before.mood !== after.mood) {
    expect([before.mood, after.mood].some(m => m === 'shut' || m === 'sleepy')).toBe(true);
  }
}

describe('sleep animation', () => {
  it('keeps the trailing knee inside the rim when sitting down',()=>{
    const s=new Sleep();
    s.phase='nesting';
    for(let i=0;i<=42;i++){
      const f=sleepFrame(data,s,i*62.5,false);
      if(i<40)continue;
      const bend=f.pose.turns!.find(([n,axis])=>n==='thighR' && axis===0)!;
      expect(bend[2]).toBeGreaterThan(5);
      expect(f.entering).toBe(true);
    }
  });

  it('clears the shoulder on waking without shifting either resting head',()=>{
    for(const kind of ['prone','side'] as const){
      const s=new Sleep();
      s.startAsleep(0,kind);
      const shift=(now:number,name:string)=>sleepFrame(data,s,now,false).pose.turns!
        .find(([n,,,up])=>n===name && up!==undefined)!;
      const name=kind==='side'?'head':'hairL1';
      expect(shift(0,name).slice(3)).toEqual([0,0]);
      s.update(0,{...input,energy:SLEEP.wakeEnergy});
      const moved=shift(900,name);
      if(kind==='side')expect(moved[3]).toBeGreaterThan(0);
      else expect(moved[4]).toBeLessThan(0);
      expect(shift(3500,name).slice(3)).toEqual([0,0]);
    }
  });

  it.each([true,false])('keys the mouth separately while asleep (reduced=%s)',reduced=>{
    const layer=new NestLayer({edge:[]} as unknown as ConstructorParameters<typeof NestLayer>[0]);
    const s=new Sleep();
    s.startAsleep(0,'side');
    const model={...data,top:1,hex:['ink'],lines:{ink:'ink'},tones:[[[1,1,1,255]]]} as unknown as ActorData;
    const keys:string[]=[];
    const frame={W:1,H:1,moods:['shut'],LM:{},draw:(pose:{loopKey:string})=>{
      keys.push(pose.loopKey);
      return {width:1,height:1,data:new Uint8ClampedArray(4)};
    }} as unknown as ActorFrameInstance;
    const voice=new Speech(()=>.5);
    voice.setSpeaking(true,0);
    const draw=(at:number)=>layer.render(model,frame,s,at,reduced,undefined,undefined,undefined,voice.sample(at,reduced));
    voice.beat('normal',900);
    const open=draw(900);
    expect(draw(920)).toBe(open);
    voice.beat('pause',940);
    expect(draw(940)).not.toBe(open);
    if(!reduced){
      expect(keys[0]).toContain('|say1');
      expect(keys[1]).toContain('|say0');
    }
  });

  it('reuses settled breaths but redraws light, physics, motion and time changes',()=>{
    const layer=new NestLayer({edge:[]} as unknown as ConstructorParameters<typeof NestLayer>[0]);
    const s=new Sleep();
    s.startAsleep(0,'side');
    const model={...data,top:1,hex:['ink'],lines:{ink:'ink'},tones:[[[1,1,1,255]]]} as unknown as ActorData;
    const frame={W:1,H:1,moods:['shut'],LM:{},draw:()=>({
      width:1,height:1,data:new Uint8ClampedArray(4)
    })} as unknown as ActorFrameInstance;
    const draw=(at:number)=>layer.render(model,frame,s,at,false);
    const first=draw(900);
    expect(draw(950)).toBe(first);
    const lit=layer.render(model,frame,s,1000,false,{ambient:1,key:1,dir:[0,1,0]});
    expect(lit).not.toBe(first);
    const next=draw(1050);
    layer.physicsEnabled=false;
    const disabled=draw(1100);
    expect(disabled).not.toBe(next);
    const exhale=draw(1900);
    expect(exhale).not.toBe(disabled);
    expect(draw(1899)).not.toBe(exhale);
    s.roll(1900);
    const turning=draw(1920);
    expect(draw(1940)).not.toBe(turning);
  });

  it('occludes cuff specks on entry and the seated tail, preserving a resting drape',()=>{
    const g={cuff:15,tail:16,top:9,back:1,hand:18};
    const model={...data,G:g,top:1,hex:['ink'],lines:{ink:'ink'},tones:[[[1,1,1,255]]]} as unknown as ActorData;
    const sprites={edge:Array(128).fill(46)} as ConstructorParameters<typeof NestLayer>[0];
    function alpha(phase:'nesting'|'waking'|'grumpy'|'asleep',at:number,part:number){
      const layer=new NestLayer(sprites);
      const s=new Sleep();
      s.startAsleep(0,'prone');
      s.phase=phase;
      const width=224,height=224;
      const frame={W:width,H:height,moods:['shut'],LM:{},sample:()=>({part,depth:30,yaw:0}),
        draw:()=>({width,height,data:new Uint8ClampedArray(4*width*height).fill(255)})} as unknown as ActorFrameInstance;
      const {image,bed,dx,dy}=layer.render(model,frame,s,at,false);
      return image.data[4*((Math.round(bed!.y-dy)+54)*width+Math.round(bed!.x-dx)+64)+3];
    }
    for(const part of [g.cuff,g.tail,g.top,g.hand])expect(alpha('nesting',2625,part)).toBe(0);
    expect(alpha('waking',3125,g.tail)).toBe(0);
    expect(alpha('grumpy',3625,g.tail)).toBe(0);
    expect(alpha('asleep',1000,g.tail)).toBe(255);
  });

  it('keeps every joint continuous at 16 fps from the last two nods through packing', () => {
    const s = new Sleep(() => .5);
    s.update(0, input);
    let last: SleepFrame | undefined;
    const faces = new Set<string>();
    for (let t = 88_000; t <= 105_000; t += 62.5) {
      s.update(t, { ...input, energy: t >= 96_000 ? 90 : 35 });
      const f = sleepFrame(data, s, t, false);
      if (last) continuous(last, f);
      if (f.nest) {
        // Folding only removes rows. The entire 128-dot width must fit.
        expect(Math.abs(f.nest.x) + 64).toBeLessThanOrEqual(112);
        expect(f.nest.open).toBeGreaterThanOrEqual(1/3-1e-6);
      }
      faces.add(f.mood);
      last = f;
    }
    expect(s.phase).toBe('awake');
    expect(last?.nest).toBeNull();
    for (const mood of ['sleepy', 'shut', 'yawn', 'calm']) expect(faces.has(mood)).toBe(true);
  });

  it('holds the folded rim for two pulls, then pops up by three dots', () => {
    const s = new Sleep();
    s.phase = 'nesting';
    const sample = (at:number) => sleepFrame(data,s,at,false);
    const pulls = [500,1100,1750].map(sample);
    expect(pulls.map(f=>f.nest!.x)).toEqual([46,24,expect.closeTo(0,0)]);
    for (const f of pulls) {
      expect(f.nest!.grip).toBe(1);
      expect(f.nest!.open).toBeCloseTo(1/3);
      expect(f.pose.fists).toEqual([1,0]);
    }
    expect(sample(2100).nest!.squash).toBe(-3);
    expect(sample(2350).nest!.squash).toBe(0);
  });

  it('wakes with a smile between blinks and raises two fists for the yawn', () => {
    const s = new Sleep();
    s.startAsleep(0,'prone');
    s.update(0,{...input, energy:SLEEP.wakeEnergy});
    const frames=Array.from({length:65},(_,i)=>sleepFrame(data,s,i*62.5,false));
    for (const i of [12,23,32]) expect(frames[i].mood).toBe('smile');
    for (const i of [19,28]) expect(frames[i].mood).toBe('shut');
    expect(frames[64].mood).toBe('yawn');
    expect(frames[64].pose.fists).toEqual([1,1]);
  });

  it('can interrupt a swat, a roll and a lift with no pose reset', () => {
    const s = new Sleep();
    s.startAsleep(0);
    let last = sleepFrame(data, s, 300_000, false);
    for (let i = 1; i <= 192; i++) {
      const t = 300_000 + i * 62.5;
      if ([1, 22, 30, 78, 79, 80].includes(i)) s.poke(t, i % 2 ? -1 : 1);
      if (i === 61) s.lift(t);
      if (i === 71) s.putDown(t, false);
      s.update(t, input);
      const next = sleepFrame(data, s, t, false);
      continuous(last, next);
      last = next;
    }
    expect(s.phase).toBe('grumpy');
  });

  it('freezes every reduced-motion phase', () => {
    const s = new Sleep();
    for (const phase of ['drowsy','nesting','asleep','waking','grumpy','packing'] as const) {
      s.phase = phase;
      expect(sleepFrame(data, s, 10, true)).toEqual(sleepFrame(data, s, 2500, true));
    }
  });

  it.each(['prone','side'] as const)('aims both ways from %s and stops zzz on contact', pose => {
    const sample = (side: -1 | 1) => {
      const s = new Sleep();
      s.startAsleep(0,pose);
      const fx = { anim: 'doze', started: 0, seed: 0, now: 1200, sleep: s };
      expect(cuesFor(fx).map(c => c.name)).toEqual(['zzz']);
      s.poke(1200, side);
      expect(cuesFor(fx)).toEqual([]);
      return sleepFrame(data, s, 2800, false).pose;
    };
    const left = sample(-1), right = sample(1);
    // The lower arm stays under her cheek when curled on her side.
    for (const bone of pose === 'side' ? ['foreL','tail4'] : ['foreL','foreR','tail4']) {
      expect(left.turns!.filter(t => t[0] === bone)).not.toEqual(right.turns!.filter(t => t[0] === bone));
    }
  });

  it.each([30_000,120_000])('keeps looking away and peeking during a %i ms sulk', grumpyMs => {
    const s = new Sleep();
    s.startAsleep(0);
    for (let i=0; i<s.pokesNeeded; i++) s.poke(0,1);
    const moods = new Set<string>();
    let previous = sleepFrame(data,s,0,false);
    for (let t=62.5; t<grumpyMs; t+=62.5) {
      s.update(t,{...input,grumpyMs});
      const f = sleepFrame(data,s,t,false);
      continuous(previous,f);
      if (t > grumpyMs-10_000) moods.add(f.mood);
      previous = f;
    }
    expect(moods).toContain('sulk');
    expect(moods).toContain('annoyed');
  });
});
