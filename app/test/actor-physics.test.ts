import { describe, expect, it } from 'vitest';
import { hissBristle } from '../src/renderer/actor/bristle-response.js';
import { moveAccents, stretch } from '../src/renderer/actor/accents.js';
import { Actor3dController } from '../src/renderer/actor/controller.js';
import { BoneSprings, PHYSICS } from '../src/renderer/actor/physics.js';
import { gait } from '../src/renderer/actor/gait.js';
import { composeBone, scaleLayers, thickenSegment, transformNormal } from '../src/renderer/actor/rig.js';

const I = [1,0,0, 0,1,0, 0,0,1];
const turn = [0,-1,0, 1,0,0, 0,0,1];
const zero = [0,0,0];
function point(m: { r: number[]; t: number[] }, x: number, y: number, z: number) {
  return [0,3,6].map((j,i) => m.r[j]*x + m.r[j+1]*y + m.r[j+2]*z + m.t[i]);
}

describe('actor skinning', () => {
  it('applies weighted layers along rotated axes and moves child pivots with the parent', () => {
    const scale = scaleLayers([['hips',[3,1,1],.5], ['hips',[1,2,1]], ['hips',[3,3,3],0]]);
    const parent = composeBone(null, [1,0,0], turn, zero, scale.get('hips'));
    expect(point(parent, 1,0,0)).toEqual([1,0,0]);
    const child = composeBone(parent, [2,0,0], I, [0,0,1], [1,1,3]);
    expect(point(child, 2,0,0)).toEqual([1,2,1]);
    expect(point(child, 2,0,1)).toEqual([1,2,4]);
    expect(point(composeBone(null, zero, turn, zero, [2,1,1]), 0,1,0)).toEqual([-1,0,0]);
  });

  it('preserves volume and the tail centerline', () => {
    for (const axis of [0,1,2] as const) {
      const s = stretch(.9, axis);
      expect(s[axis]).toBe(.9);
      expect(s[0]*s[1]*s[2]).toBeCloseTo(1);
    }
    const m = thickenSegment({ r: I, t: zero }, [1,1,0], [2,2,0], 1.4);
    expect(point(m, 2,2,0)).toEqual([2,2,0]);
    expect(point(m, 1,1,1)[2]).toBeCloseTo(1.4);
  });

  it('keeps normals perpendicular under nonuniform scale and rotation', () => {
    const m = composeBone(null, zero, turn, zero, [2,.5,1]);
    const n = transformNormal(m.r, [1,1,0]);
    const tangent = point(m, 1,-1,0);
    expect(Math.hypot(...n)).toBeCloseTo(1);
    expect(n[0]*tangent[0]+n[1]*tangent[1]).toBeCloseTo(0);
    expect(n[0]).toBeLessThan(0);
    expect(transformNormal(Array(9).fill(0), [1,0,0]).every(Number.isFinite)).toBe(true);
  });

  it('times jump compression, takeoff, landing, ear perk and fur overshoot', () => {
    const sample = (anim: string, t: number, c = 0, air = 0) => moveAccents(anim,t,.01,c,air);
    expect(sample('wave_oh',89,.65).scales[0][1][2]).toBeCloseTo(.9);
    expect(sample('cheer',210,0,.1).scales[0][1][2]).toBe(1.08);
    expect(sample('cheer',490,.7).scales[0][1][2]).toBeCloseTo(.9);
    expect(sample('shocked',100).scales[0]).toEqual(['earL',[1,1,1.2],1]);
    expect(sample('shocked',500).scales).toEqual([]);
    expect(sample('float_0',500).scales.find(([name]) => name === 'hips')?.[1][2]).toBe(1.1);
    expect(hissBristle(80)).toBe(1.1);
  });
});

describe('secondary motion', () => {
  const rest = { yaw: 0, x: 0, up: 0 };
  it('follows the v3 pitch ranges for ears and locks and settles after a stop',()=>{
    const p=new BoneSprings();
    const tips=[[],[]] as number[][];
    let prev=gait(0,1,1).height;
    for(let i=1;i<=210;i++){
      const height=i<=120 ? gait(i/60,1,1).height : 0;
      const turns=p.step(1/60,{yaw:90,x:0,up:height-prev,continuous:true,strideHeight:height,walkWeight:i<=120?1:0});
      prev=height;
      for(const [j,name] of ['earL','lockL'].entries()){
        const angle=turns.find(t=>t[0]===name&&t[1]===1)?.[2]??0;
        if(j===1)expect(angle).toBeGreaterThanOrEqual(-2);
        const tip=Math.sin(angle*Math.PI/180)*(j?26.3:13.2);
        if(i>60&&i<=120)tips[j].push(tip);
        if(i===210)expect(Math.abs(tip)).toBeLessThan(.1);
      }
    }
    for(const [i,track] of tips.entries()){
      const span=Math.max(...track)-Math.min(...track);
      const reference=i?5.3:2.94;
      expect(span).toBeGreaterThan(reference*.75);
      expect(span).toBeLessThan(reference*1.25);
    }
  });
  it('responds off the walk, keeps locks out of the face and returns to rest',()=>{
    for(const cue of [{pitch:22},{look:35},{up:6},{side:12},{brush:{left:9,right:-9,tuft:3}}]){
      const p=new BoneSprings(),peaks=[0,0];
      for(let i=0;i<=180;i++){
        const sample=p.step(1/60,{...rest,continuous:true,...(i>0&&i<7?cue:{})});
        for(const [j,name] of ['earL','lockL'].entries()){
          const d=sample.find(t=>t[0]===name && t[1]===1)?.[2]??0;
          peaks[j]=Math.max(peaks[j],Math.abs(d));
          if(j)expect(d).toBeGreaterThanOrEqual(-2);
          if(i===180)expect(d).toBe(0);
        }
      }
      expect(Math.min(...peaks)).toBeGreaterThan(.05);
    }
  });
  it('propagates turns down the chain, then settles to zero', () => {
    const p = new BoneSprings();
    p.step(0,rest);
    const early = p.step(.05,{ ...rest, yaw: 30 });
    expect(early.some(([name]) => name === 'tail1')).toBe(true);
    expect(early.some(([name]) => name === 'tail7')).toBe(false);
    let tip = false;
    for (let i = 1; i <= 240; i++) {
      const turns = p.step(1/60,{ ...rest, yaw: Math.min(180,30+10*i) });
      if (i > 15 && turns.some(([name]) => name === 'tail7')) tip = true;
    }
    expect(tip).toBe(true);
    expect(p.step(.1,{ ...rest, yaw: 180 })).toEqual([]);
  });

  it('samples identical fixed steps at 16 and 120 fps', () => {
    function simulate(fps: number) {
      const p = new BoneSprings();
      p.step(0,rest);
      for (let i = 1; i <= fps/4; i++) p.step(1/fps,{ ...rest, yaw: 480*i/fps });
      return p.step(.1,{ ...rest, yaw: 120 });
    }
    expect(simulate(16)).toEqual(simulate(120));
  });

  it('retains drag impulses split across 240 Hz updates', () => {
    const fast = new BoneSprings();
    const normal = new BoneSprings();
    for (let i = 0; i < 12; i++) {
      fast.step(1/240, { ...rest, x: 2 });
      const a = fast.step(1/240, rest);
      const b = normal.step(1/120, { ...rest, x: 2 });
      expect(a).toEqual(b);
    }
  });

  it('clamps extreme acceleration and only flares skirts outward', () => {
    const p = new BoneSprings();
    let hitLimit = false;
    for (let i = 0; i < 150; i++) {
      const turns = p.step(.05,{ yaw: i*80, x: 1e8, up: -1e8 });
      for (const [bone,,angle] of turns) {
        expect(Number.isFinite(angle)).toBe(true);
        if (bone.startsWith('tail')) {
          expect(Math.abs(angle)).toBeLessThanOrEqual(PHYSICS.tail.limit);
          if (Math.abs(angle) === PHYSICS.tail.limit) hitLimit = true;
        }
        if (bone === 'skirtF' || bone === 'skirtR') expect(angle).toBeLessThan(0);
        if (bone === 'skirtB' || bone === 'skirtL') expect(angle).toBeGreaterThan(0);
      }
    }
    expect(hitLimit).toBe(true);
    expect(p.step(5, rest)).toEqual([]);
  });

  it('does not redraw a stopped stride after window motion settles', () => {
    const controller = new Actor3dController({ random: () => .99 });
    const frame = { draw: () => ({} as ImageData) };
    const render = (now: number) => controller.render(frame, {
      now, anim: 'walk_r', cursor: null, reducedMotion: false,
      windowPosition: [Math.min(now, 200),0], walkDeltaNative: 0,
      light: { mode:'off', hour:12 }, bigNativeSize: {w:89,h:130}, bigLightPad: {x:0,top:0},
    });
    for (let t=0; t<3600; t+=20) render(t);
    expect(controller.totalDrawCalls).toBeGreaterThan(2);
    for (let t=3600; t<5000; t+=20) expect(render(t).redrawn).toBe(false);
  });
});
