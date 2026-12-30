import { describe, expect, it } from 'vitest';
import { Actor3dController, type Actor3dFrameInput } from '../src/renderer/actor/controller.js';
import { rotations } from '../src/renderer/actor/rotation.js';
import type { ActorPose } from '../src/renderer/actor/types.js';
import { evaluateActorMove } from '../src/renderer/actor/moves-ext.js';
import { STRETCH_MS } from '../src/renderer/actor/stretch.js';
import { BigCatBrain } from '../src/renderer/stage/bigcat.js';
import { selectBigPlayback } from '../src/renderer/sprites/variants.js';
import clip from '../src/renderer/actor/clips/stretch.json';

const stretch = 'idle_act_stretch';
const sample = (i:number,reducedMotion=false) => evaluateActorMove(stretch,{
  elapsedMs:i*1000/24, idleClock:.25, reducedMotion, px:1,
}).output;

describe('stretch', () => {
  it('preserves the dip, sustained toe rise and fast landing without baked secondary motion', () => {
    expect(clip.secondary).toEqual([]);
    expect(clip.frames).toHaveLength(109);
    expect(sample(15).turns[0][3]).toBeCloseTo(-1);
    for(const i of [...Array.from({length:21},(_,j)=>54+j),84,87]) {
      const f=sample(i);
      expect(f.eye).toBe(1);
      if(i<=74) expect(f.turns[0][3]).toBeCloseTo(1.58);
      expect(f.fists).toEqual([1,1]);
      for(const [index,side] of ['L','R'].entries()){
        const shinPitch=f.turns.reduce((a,[bone,k,d])=>a+(k===1 && (bone==='thigh'+side || bone==='shin'+side)?d:0),0);
        expect(shinPitch+(f.ankles?.[index]??0)).toBeCloseTo(i<=74?10:0);
      }
    }
    expect(sample(87).turns[0][3]).toBeCloseTo(-.98);
    expect(sample(99).allowBlink).toBe(false);
    expect(sample(102)).toEqual(sample(0));
    expect(sample(108)).toEqual(sample(0));
    expect(sample(60,true)).toEqual(sample(0));
  });

  it('uses the clip duration without an atlas entry, and clears the action on speech or work', () => {
    const atlas={image:'big.png',nativeSize:{w:89,h:130},baseline:129,frames:{},
      anims:{idle:{frames:['f0'],ms:1000,loop:true}}};
    const brain=new BigCatBrain({now:0,atlas,random:()=>0,getAnimDurationMs:name=>name===stretch?STRETCH_MS:null});
    const chosen=brain.update(15000);
    expect(chosen).toBe(stretch);
    expect(selectBigPlayback(atlas,chosen)).toEqual({mode:'sprite',anim:'idle'});
    expect(brain.update(15000+STRETCH_MS-1)).toBe(stretch);
    expect(brain.update(15000+STRETCH_MS)).not.toBe(stretch);
    expect(brain.update(41000)).toBe(stretch);
    expect(brain.update(42000,true)).toBe('idle');
    expect(brain.update(74000,true)).toBe('idle');
    expect(brain.idleAction).toBeNull();
    brain.setThinking(true,75000);
    expect(brain.update(96000)).toBe('think');
    expect(brain.idleAction).toBeNull();
  });

  it.each(['pet_enjoy','think','phone','walk_r','cry','idle'])('hands the displayed pose to pickup and %s', anim => {
    const controller=new Actor3dController({random:()=>.5});
    let pose:ActorPose;
    const frame={draw(p:ActorPose){pose=p;return {} as ImageData;}};
    const input:Actor3dFrameInput={anim:stretch,now:0,cursor:null,reducedMotion:false,light:{mode:'off',hour:12},
      bigNativeSize:{w:89,h:130},bigLightPad:{x:0,top:0}};
    controller.render(frame,input);
    controller.render(frame,{...input,now:2500});
    const from=controller.pickupPose!;
    expect(from).toBe(pose!);
    expect(from.raisedSleeves).toBe(true);
    controller.render(frame,{...input,now:2550,anim});
    expect(pose!.ankles).toEqual(from.ankles);
    expect(pose!.fists).toEqual(from.fists);
    expect(pose!.raisedSleeves).toBe(true);
    expect(pose!.phone).toBeUndefined();
    expect(pose!.chinRest).toBeFalsy();
    const result=rotations(pose!.turns);
    for(const [name,q] of rotations(from.turns)) {
      const dot=result.get(name)!.reduce((sum,v,i)=>sum+v*q[i],0);
      expect(Math.abs(dot),name).toBeCloseTo(1,5);
    }
    controller.render(frame,{...input,now:2850,anim});
    expect(pose!.raisedSleeves).toBeFalsy();
  });
});
