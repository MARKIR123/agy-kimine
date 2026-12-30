import { expect,it } from 'vitest';
import { miniBounds, miniSlots, stepMini } from '../src/main/mini-layout.js';
import { MiniJealousy } from '../src/renderer/stage/minicat.js';
import { MAX_MINIS } from '../src/shared/config.js';
import { MINI_W, MINI_H } from '../src/shared/mini.js';

const left={x:-1600,y:-180,width:1600,height:900};

it.each([1,2,3,4])('fits six mini windows, even at the far edge at scale %i',scale=>{
  const slots=miniSlots(-5,left,scale,MAX_MINIS);
  const bounds=slots.map(p=>miniBounds(p,left,scale,false).bounds);
  expect(bounds).toHaveLength(MAX_MINIS);
  for(const [i,b] of bounds.entries()){
    expect(b.x).toBeGreaterThanOrEqual(left.x);
    expect(b.x+b.width).toBeLessThanOrEqual(0);
    expect(b.y).toBeGreaterThanOrEqual(left.y);
    expect(b.y+b.height).toBeLessThanOrEqual(720);
    for(const other of bounds.slice(i+1)){
      expect(Math.abs(b.x-other.x)>=b.width || Math.abs(b.y-other.y)>=b.height).toBe(true);
    }
  }
});

it('keeps a mini anchored when expanding the progress card on a secondary display',()=>{
  for(const scale of [1,2,3,4]){
    const foot={x:-115,y:720};
    for(const card of [true,false]){
      const {bounds,top,left:x}=miniBounds(foot,left,scale,card);
      expect(bounds.x+x+MINI_W*scale/2).toBe(foot.x);
      expect(bounds.y+top+MINI_H*scale).toBe(foot.y);
      expect(bounds.x+bounds.width).toBeLessThanOrEqual(0);
      expect(bounds.y).toBeGreaterThanOrEqual(left.y);
    }
  }
});

it('crosses gaps between displays without overshooting the destination',()=>{
  const target={x:210,y:1010};
  let pos={x:-800,y:720};
  for(let i=0;i<100;i++)pos=stepMini(pos,target,19);
  expect(pos).toEqual(target);
});

it('keeps the 25% chance and the same cooldown for silent looks and speech',()=>{
  const jealousy=new MiniJealousy();
  expect(jealousy.react(0,()=>.25)).toBeUndefined();
  expect(jealousy.react(500,()=>.1)).toBeTruthy();
  expect(jealousy.react(90499,()=>.1)).toBeUndefined();
  const rolls=[.249,.9];
  expect(jealousy.react(90500,()=>rolls.shift()!)).toBe('');
  expect(jealousy.react(180499,()=>.1)).toBeUndefined();
  expect(jealousy.react(180500,()=>.1)).toBeTruthy();
});

it('picks eight short lines and excludes the last one even with the same roll',()=>{
  const lines=new Set<string>();
  for(let i=0;i<8;i++){
    const jealousy=new MiniJealousy();
    const rolls=[0,(i+.5)*.75/8];
    const line=jealousy.react(0,()=>rolls.shift()!)!;
    expect(Array.from(line).length).toBeLessThanOrEqual(14);
    expect(line).not.toMatch(/喵|人家才不是/);
    lines.add(line);
    const second=[0,(i+.5)*.75/8];
    expect(jealousy.react(90000,()=>second.shift()!)).not.toBe(line);
  }
  expect(lines.size).toBe(8);
});
