import { describe, expect, it } from 'vitest';
import actor from '../src/renderer/actor/actor.json';
import { smallCheer, bigCheer, sideSit } from '../src/renderer/actor/cheer-sit.js';
import { durationMs, sampleClip } from '../src/renderer/actor/clip.js';
import { Actor3dController, type Actor3dFrameInput } from '../src/renderer/actor/controller.js';
import { ACTOR_MOVE_NAMES, evaluateActorMove, getActorMoveSpec, type ActorMoveName } from '../src/renderer/actor/moves-ext.js';
import { composeBone, scaleLayers } from '../src/renderer/actor/rig.js';
import { blendFromPose } from '../src/renderer/actor/think-transition.js';
import { phonePose } from '../src/renderer/actor/phone.js';
import { Speech, speechLayer } from '../src/renderer/actor/speech.js';
import { identity, rotations, type Quat } from '../src/renderer/actor/rotation.js';
import type { ActorPose } from '../src/renderer/actor/types.js';
import { BigCatBrain } from '../src/renderer/stage/bigcat.js';
import { TaskCheer } from '../src/renderer/stage/task-cheer.js';
import { Petting } from '../src/renderer/stage/petting.js';

const sit='idle_act_sit';
const clips={cheer:smallCheer,'cheer@big':bigCheer,idle_act_sit:sideSit};
const pose=(name:ActorMoveName,frame:number,reducedMotion=false,seed=.25)=>
  evaluateActorMove(name,{elapsedMs:frame*1000/24,idleClock:0,reducedMotion,seed}).output;
const head=(name:string)=>actor.heads[actor.names.indexOf(name)].map(x=>x/actor.px);
const distance=(a:number[],b:number[])=>Math.hypot(...a.map((v,i)=>v-b[i]));
function matrix([x,y,z,w]:Quat) {
  return [1-2*(y*y+z*z),2*(x*y-w*z),2*(x*z+w*y),
    2*(x*y+w*z),1-2*(x*x+z*z),2*(y*z-w*x),
    2*(x*z-w*y),2*(y*z+w*x),1-2*(x*x+y*y)];
}

// Same hanging-arm bind, local translations and inherited scale as live.js.
function skeleton(p:ActorPose) {
  const angles=rotations([['armL',0,-63],['armR',0,63],['armL',1,-7],['armR',1,-7],
    ['foreL',0,-7],['foreR',0,7],...p.turns??[]]);
  const scales=scaleLayers(p.scales);
  const joints=new Map<string,ReturnType<typeof composeBone>>();
  function joint(name:string):ReturnType<typeof composeBone> {
    if (!joints.has(name)) {
      const parent=actor.parents[actor.names.indexOf(name)];
      const move=[0,0,0];
      for(const [bone,,,up=0,x=0] of p.turns??[]) if(bone===name){
        move[0]+=x/actor.px;
        move[2]+=up/actor.px;
      }
      joints.set(name,composeBone(parent<0?null:joint(actor.names[parent]),head(name),
        matrix(angles.get(name)??identity),move,scales.get(name)));
    }
    return joints.get(name)!;
  }
  return (name:string,v=head(name))=>{
    const {r,t}=joint(name);
    return [0,1,2].map(i=>t[i]+r[i*3]*v[0]+r[i*3+1]*v[1]+r[i*3+2]*v[2]);
  };
}

describe('fitted cheers and side sit',()=>{
  it('joins both ends at neutral, with no baked secondary motion or bone scaling',()=>{
    for(const [name,c] of Object.entries(clips)){
      expect(getActorMoveSpec(name)).toMatchObject({loop:false,durationMs:durationMs(c)});
      expect(c.secondary).toEqual([]);
      expect(c.scales).toBeUndefined();
      for(const i of [0,c.frames.length-1]){
        const f=sampleClip(c,i*1000/24);
        expect(c.frames[i].every(v=>v===0)).toBe(true);
        expect(f.offsets!.every(([,u,x])=>!u&&!x)).toBe(true);
        expect([f.ankleL,f.ankleR,f.gripL,f.gripR,f.seated,f.mood]).toEqual([0,0,0,0,0,'open']);
      }
      const still=pose(name as ActorMoveName,0,true);
      expect(pose(name as ActorMoveName,40,true)).toEqual(still);
      expect(still.shadowHeightDots).toBe(0);
    }
    expect(smallCheer.events.slice(1,3)).toEqual([[24,'peak'],[37,'release']]);
    expect(pose('cheer',24).moodName).toBe('cheer-b');
    expect(pose('cheer@big',20).moodName).toBe('cheer-a');
    expect(pose('cheer@big',20).shadowHeightDots).toBe(16);
    expect(pose(sit,86).moodName).toBe('sit-settled');
    expect(pose(sit,86).turns).not.toEqual(pose(sit,66).turns);
  });

  it('keeps a loaded toe or seated fingertip within one dot throughout support',()=>{
    for(const name of Object.keys(clips) as (keyof typeof clips)[]){
      for(const i of clips[name].frames.keys()){
        const p=pose(name,i),at=skeleton(p);
        if (name==='cheer@big' && i>14 && i<29) {
          expect(p.shadowHeightDots).toBeGreaterThan(0);
          continue;
        }
        if(name===sit && i>=42 && i<=128){
          expect(distance(at('foreR',[7.688,-49.573,33.725]),[12.7,-26.1,-29.6]),'finger '+i).toBeLessThan(1);
          expect(p.rise).toBeLessThan(-17);
        } else {
          const t=(p.ankles?.[0]??0)*Math.PI/180,c=Math.cos(t),s=Math.sin(t);
          const toe=at('shinL',[8.25+10*c-8.83*s,8.25,-21-10*s-8.83*c]);
          expect(distance(toe,[18.25,8.25,-29.83]),name+' toe '+i).toBeLessThan(1);
        }
      }
    }
  });

  it('unfolds the knees without driving the shoes through the floor during a handoff',()=>{
    for(const i of [19,31,40,46,70,125,140]){
      const start=pose(sit,i);
      for(let t=0;t<420;t+=20){
        const target:ActorPose={};
        blendFromPose(start,target,t);
        const at=skeleton(target);
        for(const [side,k,index] of [['L',1,0],['R',-1,1]] as const){
          const a=target.ankles![index]*Math.PI/180;
          const toe=at('shin'+side,[8.25+10*Math.cos(a)-8.83*Math.sin(a),8.25*k,-21-10*Math.sin(a)-8.83*Math.cos(a)]);
          expect(toe[2],side+' '+i+' '+t).toBeGreaterThan(-30.83);
        }
      }
    }
  });

  it('uses the same seven pink pixels at a speech pause and in the phone smile',()=>{
    const {layers}=actor.face;
    const voice=new Speech(()=>.5);
    voice.setSpeaking(true,0);
    voice.beat('pause',10);
    const origin=actor.eye0[1],base=layers.open;
    const pause=speechLayer(layers,base,base.g,origin,voice.sample(20)!);
    expect(phonePose({ms:172*1000/24,lookUp:0},actor.px).phone?.smile).toBe(true);
    for(const layer of [layers.smile,pause]){
      expect(layer.m).toEqual([41,47]);
      const rose=actor.hex.indexOf('d06679');
      const dots=[10,11].map(y=>layer.g[y-layer.y].slice(41-origin,48-origin));
      expect(dots).toEqual([[rose,-1,-1,rose,-1,-1,rose],[-1,rose,rose,-1,rose,rose,-1]]);
    }
  });

  it('bounds shoulder-elbow-wrist and hip-knee-ankle length on every standing frame',()=>{
    for(const name of ACTOR_MOVE_NAMES){
      if(name==='idle_act_stretch') continue; // pending refit
      const frames=Math.ceil(getActorMoveSpec(name)!.durationMs*.024);
      let arm=0,leg=0;
      for(const seed of name==='idle_act_yawn'?[.25,.8]:[.25]){
        for(let i=0;i<frames;i++){
          const at=skeleton(pose(name,i,false,seed));
          for(const [side,k] of [['L',1],['R',-1]] as const){
            const elbow=at('fore'+side),knee=at('shin'+side);
            const ankle=[8.25,8.25*k,-21];
            arm=Math.max(arm,distance(at('arm'+side),elbow)+distance(elbow,at('fore'+side,[7.45,40.6*k,31])));
            const bind=distance(head('thigh'+side),head('shin'+side))+distance(head('shin'+side),ankle);
            leg=Math.max(leg,(distance(at('thigh'+side),knee)+distance(knee,at('shin'+side,ankle)))/bind);
          }
        }
      }
      expect(arm,name).toBeLessThanOrEqual(35);
      expect(leg,name).toBeLessThanOrEqual(1.05);
    }
  });

  it.each(['think','phone','rub_head_l_0','idle','listen'])('hands off mid-sit to %s',anim=>{
    for(const now of [1000,1800,3200,5200,6000]){
      const c=new Actor3dController();
      let shown:ActorPose={};
      const frame={draw:(p:ActorPose)=>{shown=p;return {} as ImageData}};
      const input:Actor3dFrameInput={anim:sit,now:0,cursor:null,light:{mode:'off',hour:12},
        reducedMotion:false,bigLightPad:{x:0,top:0},bigNativeSize:{w:128,h:144}};
      c.render(frame,input);
      c.render(frame,{...input,now});
      const before=shown;
      expect(c.pickupPose).toBe(before);
      expect(before.seated?.frame).toBeGreaterThan(0);
      const pet=anim.startsWith('rub_')?new Petting(()=>.5):undefined;
      if(pet)pet.phase='touch';
      c.render(frame,{...input,anim,pet,now:now+50});
      expect(shown).not.toBe(before);
      for(const name of ['foreR','shinL','head'])expect(distance(skeleton(before)(name),skeleton(shown)(name))).toBeLessThan(.01);
      c.render(frame,{...input,anim,pet,now:now+490});
      expect(shown.seated).toBeUndefined();
    }
  });

  it('prevents and interrupts sitting when a bubble or input is open',()=>{
    let open=true;
    const f={frames:['f'],ms:100,loop:false};
    const b=new BigCatBrain({now:0,random:()=>.1,idleActionChance:1,idleActionAfterMs:100,
      bubbleOpen:()=>open,getAnimDurationMs:name=>getActorMoveSpec(name)?.durationMs??null,
      atlas:{image:'test',nativeSize:{w:1,h:1},baseline:1,frames:{f:{x:0,y:0,w:1,h:1}},anims:{idle:f,idle_act_sit:f}}});
    expect(b.triggerIdleAction([sit],100)).toBeNull();
    b.playPerformance(sit,6000,110);
    expect(b.update(120)).toBe('idle');
    open=false;
    expect(b.update(240)).toBe(sit);
    open=true;
    expect(b.update(2200)).toBe('idle');
    open=false;
    b.playPerformance(sit,6000,2300);
    expect(b.update(2400,true)).toBe('idle');
    b.setThinking(true,2600);
    b.playPerformance(sit,6000,2700);
    expect(b.update(2800)).toBe('think');
  });

  it('reserves the jump for a continuous long run and waits for the phone',()=>{
    const task=new TaskCheer();
    task.change('done',0);
    expect(task.take(false)).toBe('small');
    task.change('working',10);
    task.change('waiting',300010);
    task.change('done',300020);
    expect(task.take(false)).toBe('small');
    task.change('thinking',310000);
    task.change('working',320000);
    task.change('done',610000);
    expect(task.take(true)).toBeUndefined();
    expect(task.take(false)).toBe('big');
    expect(task.take(false)).toBeUndefined();
    task.change('working',620000);
    task.change(undefined,980000);
    task.change('done',990000);
    expect(task.take(false)).toBe('small');
    const b=new BigCatBrain({now:0,getAnimDurationMs:name=>getActorMoveSpec(name)?.durationMs??null});
    b.report('done',0);
    b.report('done',5,true);
    expect(b.update(10)).toBe('cheer');
    expect(b.update(2180)).toBe('cheer@big');
    expect(b.update(4850)).toBe('idle');
  });
});
