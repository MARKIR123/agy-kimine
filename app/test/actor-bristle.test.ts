import { describe, expect, it } from 'vitest';
import { BristleResponse } from '../src/renderer/actor/bristle-response.js';
import { Actor3dController, buildActorPose } from '../src/renderer/actor/controller.js';
import { BoneSprings } from '../src/renderer/actor/physics.js';

describe('bristling', () => {
  it('peaks within 80 ms, holds at 8 Hz and releases tail last across move changes', () => {
    const ctl=new Actor3dController({random:()=>.42});
    const pose=(now: number,anim='hiss@3')=>buildActorPose(ctl.step({
      now,anim,cursor:null,reducedMotion:false,light:{mode:'off',hour:12},
      bigNativeSize:{w:89,h:130},bigLightPad:{x:0,top:0},
    }));
    expect(pose(0).bristle??0).toBe(0);
    expect(pose(80).bristle).toBe(1.1);
    expect(pose(250).bristle).toBe(1.05);
    expect(pose(374).bristle).toBe(1.05);
    expect(pose(375).bristle).toBe(.95);
    const last=pose(1500);
    expect(pose(1600,'sulk').bristle).toBe(last.bristle);
    const mid=pose(2300,'idle');
    expect(mid.bristle).toBeGreaterThan(0);
    expect(mid.tailBristle).toBeGreaterThan(mid.bristle!);
    const end=pose(2900,'idle');
    expect(end.bristle).toBe(0);
    expect(end.tailBristle).toBeGreaterThan(0);
    expect(pose(3350,'idle').tailBristle??0).toBe(0);
  });

  it('briefly perks on a startle and stays raised throughout a tail grip', () => {
    for(const anim of ['shocked','dragged','float_0']){
      const fur=new BristleResponse();
      expect(fur.step(100,anim,100,false).bristle).toBe(.6);
      expect(fur.step(500,'idle',0,false).bristle).toBeGreaterThan(0);
      expect(fur.step(1100,'idle',600,false).bristle).toBe(0);
    }
    const fur=new BristleResponse();
    expect(fur.step(0,'grabTail',0,false).bristle).toBe(1);
    expect(fur.step(6000,'grabTail',6000,false).bristle).toBe(1);
    expect(fur.step(6100,'fall_0',0,false).bristle).toBe(1);
  });

  it('uses actual lost patience and skips oscillation and easing in reduced motion', () => {
    const fur=new BristleResponse();
    for(const k of [0,.2,.6,1]){
      expect(fur.step(k*500,'rub_head_m_0',0,false,k).bristle).toBe(.5*k);
    }
    expect(fur.step(550,'hiss',0,false).bristle).toBe(.5);
    for(const t of [0,80,260,375,1250]){
      expect(fur.step(t,'hiss',t,true)).toEqual({bristle:1,tailBristle:1});
    }
    expect(fur.step(1300,'idle',0,true)).toEqual({bristle:0,tailBristle:0});
  });

  it('tightens hair and tail springs while leaving clothes alone', () => {
    const run=(bristle:number)=>{
      const p=new BoneSprings();
      const motion={yaw:0,x:0,up:0,side:18,flare:10,bristle};
      p.step(0,motion);
      return p.step(.05,motion);
    };
    const soft=run(0),stiff=run(1);
    for(const prefix of ['hair','tail']){
      expect(stiff.filter(([n])=>n.startsWith(prefix))).not.toEqual(soft.filter(([n])=>n.startsWith(prefix)));
    }
    expect(stiff.filter(([n])=>n.startsWith('skirt'))).toEqual(soft.filter(([n])=>n.startsWith('skirt')));
  });
});
