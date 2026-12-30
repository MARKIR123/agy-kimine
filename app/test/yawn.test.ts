import { describe, expect, it } from 'vitest';
import { readClip, sampleClip } from '../src/renderer/actor/clip.js';
import { Actor3dController, type Actor3dFrameInput } from '../src/renderer/actor/controller.js';
import { evaluateActorMove } from '../src/renderer/actor/moves-ext.js';
import { rotations } from '../src/renderer/actor/rotation.js';
import type { ActorPose } from '../src/renderer/actor/types.js';
import { YAWN_MS } from '../src/renderer/actor/yawn.js';
import { BigCatBrain } from '../src/renderer/stage/bigcat.js';
import { Petting } from '../src/renderer/stage/petting.js';
import a from '../src/renderer/actor/clips/yawn-a.json';
import b from '../src/renderer/actor/clips/yawn-b.json';

const anim='idle_act_yawn';
const pose=(frame:number,seed=0,reducedMotion=false)=>evaluateActorMove(anim,{
  elapsedMs:frame*1000/24,seed,idleClock:0,reducedMotion,
}).output;

describe('yawn clips',()=>{
  it.each([a,b])('returns $name to its exact bind pose with no baked springs',raw=>{
    const clip=readClip(raw);
    expect(clip.secondary).toEqual([]);
    for(const i of [0,clip.frames.length-1]){
      const f=sampleClip(clip,i*1000/24);
      expect(f.turns.every(t=>t[2]===0)).toBe(true);
      expect(f.offsets!.every(([,z,x])=>x===0 && z===0)).toBe(true);
      expect([f.gripL,f.gripR,f.x,f.z,f.mood]).toEqual([0,0,0,0,'open']);
    }
  });

  it('covers the corner and gives the viewer a seven-frame peek',()=>{
    expect(YAWN_MS).toBe(115*1000/24);
    expect([24,30,36,48,71,78,81,88].map(i=>pose(i).yawn)).toEqual([1,2,3,3,3,2,1,0]);
    expect(a.frames.filter((_,i)=>pose(i).moodName==='shy')).toHaveLength(7);
    for(let i=42;i<=71;i++)expect(pose(i).fists).toEqual([1,0]);
    expect(pose(48,.749).yawn).toBe(3);
    expect(pose(48,.75).yawn).toBe(2);
    expect(pose(48,1,true)).toEqual(pose(0,0,true));
  });

  it('cuts the reset, holding the wrist closed from the mouth to the eye',()=>{
    expect(b.frames).toHaveLength(91);
    expect(b.events.slice(3)).toEqual([[54,'raise'],[60,'rub'],[75,'drop'],[90,'rest']]);
    for(let i=30;i<=78;i++)expect(pose(i,.8).fists).toEqual([1,0]);
    expect(pose(60,.8).moodName).toBe('open');
    expect(pose(81,.8).moodName).toBe('shut');
  });

  it.each(['think','phone','cry','walk_r','shocked','rub_head_l_0','idle'])(
    'hands the displayed pose to %s',next=>{
      const c=new Actor3dController({random:()=>.5});
      let shown:ActorPose={};
      const surface={draw:(p:ActorPose)=>{shown=p;return {} as ImageData}};
      const input:Actor3dFrameInput={anim,now:0,cursor:null,light:{mode:'off',hour:12},
        reducedMotion:false,bigLightPad:{x:0,top:0},bigNativeSize:{w:128,h:144}};
      c.render(surface,input);
      c.render(surface,{...input,now:2000});
      const before=shown;
      expect(c.pickupPose).toBe(before);
      expect(before.yawn).toBe(3);
      const pet=next.startsWith('rub_') ? new Petting(()=>.5) : undefined;
      if(pet)pet.phase='touch';
      c.render(surface,{...input,now:2020,anim:next,pet});
      expect(shown).not.toBe(before);
      expect(shown.fists).toEqual(before.fists);
      expect(shown.mood).toEqual(before.mood);
      for(const name of ['armL','foreL','head']){
        const r=rotations(before.turns).get(name)!;
        const s=rotations(shown.turns).get(name)!;
        expect(Math.abs(r.reduce((dot,v,j)=>dot+v*s[j],0))).toBeCloseTo(1,6);
      }
      c.render(surface,{...input,now:2450,anim:next,pet});
      expect(shown.yawn).toBeUndefined();
    });

  it('blocks both automatic and requested yawns during speech or work',()=>{
    let open=true;
    const frame={frames:['f'],ms:100,loop:false};
    const brain=new BigCatBrain({now:0,random:()=>.1,idleActionChance:1,idleActionAfterMs:100,
      bubbleOpen:()=>open,getAnimDurationMs:name=>name===anim ? YAWN_MS : null,
      atlas:{image:'test',nativeSize:{w:1,h:1},baseline:1,frames:{f:{x:0,y:0,w:1,h:1}},
        anims:{idle:frame,idle_act_yawn:frame}}});
    expect(brain.update(110)).toBe('idle');
    brain.playPerformance(anim,YAWN_MS,120);
    expect(brain.update(130)).toBe('idle');
    open=false;
    expect(brain.update(240)).toBe(anim);
    expect(brain.update(240+YAWN_MS-1)).toBe(anim);
    open=true;
    expect(brain.update(240+YAWN_MS)).toBe('idle');
    open=false;
    brain.setThinking(true,5100);
    brain.playPerformance(anim,YAWN_MS,5110);
    expect(brain.update(5120)).toBe('think');
  });
});
