import { describe, expect, it } from 'vitest';
import { PET, Petting, contact } from '../src/renderer/stage/petting.js';
import { Actor3dController } from '../src/renderer/actor/controller.js';
import { petTarget } from '../src/renderer/actor/petting-pose.js';
import { cuesFor } from '../src/renderer/actor/manga-fx.js';
import { DEFAULT_ACTOR_MOODS } from '../src/renderer/actor/moves-ext.js';

function rub(until:number, step=100, speed=1) {
  const p=new Petting(()=>0);
  p.speed=speed;
  p.start(0,'head_m');
  for(let t=0;t<=until;t+=step)p.move(t,'head_m');
  p.update(until);
  return p;
}

describe('effective petting time',()=>{
  it('fast and slow hands reach the same limit without hissing',()=>{
    for(const step of [20,300]) {
      const p=new Petting(()=>0);
      p.start(0,'head_m',{x:64,y:33});
      const distance=step===20 ? 10 : 1;
      for(let t=0;t<=45000;t+=step) {
        p.move(t,'head_m',{x:64+(t/step%2 ? -distance : distance),y:33});
      }
      expect(p.phase).toBe('shake');
      expect(p.since).toBe(45000);
      p.update(45699);
      expect(p.phase).toBe('shake');
      p.update(45700);
      expect(p.phase).toBe('leave');
    }
    const fast=rub(9000,50,5);
    expect(fast.phase).toBe('shake');
    fast.update(9699);
    expect(fast.phase).toBe('shake');
  });

  it('recovers from a warning without walking away',()=>{
    const p=rub(42000);
    expect(p.warning).toBeCloseTo(.7);
    p.end(42000);
    p.update(44000);
    expect(p.phase).toBe('idle');
    expect(p.warning).toBe(0);
    p.update(82000);
    expect(p.remainingMs).toBe(45000);
  });

  it('ignores held presses, hisses only on a fresh pursuit, then cools down',()=>{
    const p=rub(45000);
    p.update(45700);
    p.cancel(45700); // roam accepted departure
    p.move(46000,'chin');
    expect(p.phase).toBe('idle');
    p.start(46000,'chin');
    let hisses=0;
    for(let t=46000;t<106000;t+=100) {
      const before=p.phase;
      p.move(t,'chin');
      if(p.phase==='hiss' && before!=='hiss')hisses++;
      if(t===47900)expect(p.rubbing).toBe(true);
      if(t===48000)expect(p.phase).toBe('hiss');
      if(p.phase==='leave')p.cancel(t);
      if(t===50000){p.start(t,'tail');p.move(t,'tail');}
      if(t===50100)expect(p.phase).toBe('shake');
    }
    expect(hisses).toBe(1);
  });

  it('gives longer releases, a single opening, and a new session after 20 seconds',()=>{
    const short=rub(500),long=rub(20000);
    short.end(500);
    long.end(20000);
    expect(short.releaseMs).toBeLessThan(1700);
    expect(long.releaseMs).toBe(5000);
    long.start(22000,'chin');
    expect(long.comfort).toBeCloseTo(.95);
    expect(long.resisting).toBe(false);
    long.end(22100);
    long.start(42100,'chin');
    expect(long.resisting).toBe(true);
    expect(long.comfort).toBe(0);
  });

  it('requires 600 ms to reverse and filters noisy zone crossings',()=>{
    const p=new Petting();
    p.start(0,'head_m',{x:56,y:35});
    for(let i=1;i<=20;i++) {
      p.move(i*50,'head_m',{x:i%2?75:53,y:35});
      expect(p.away).toBe(1);
      expect(p.zone).toBe('head_m');
    }
    p.move(1100,'face',{x:86,y:57});
    p.update(1699);
    expect(p.away).toBe(1);
    p.update(1700);
    expect(p.away).toBe(-1);
    expect(p.zone).toBe('face');
  });
});

const base={light:{mode:'off' as const,hour:12},bigNativeSize:{w:89,h:130},bigLightPad:{x:0,top:0},
  cursor:null,reducedMotion:false};

describe('live petting',()=>{
  it('ignores duplicate coordinates and settles to 30 fps while held',()=>{
    const p=new Petting(()=>0);
    const ctl=new Actor3dController();
    p.start(0,'head_m',{x:64,y:33});
    for(let now=0;now<=3000;now+=50) {
      p.move(now,'head_m',{x:65,y:33});
      const q=ctl.step({...base,now,anim:'pet_enjoy',pet:p});
      if(now>=1000) expect(q.targetFps).toBe(30);
    }
    expect(p.activeMs).toBe(PET.motion);
    expect(p.remainingMs).toBe(PET.limit-PET.motion);
    p.move(3050,'head_m',{x:66,y:33});
    expect(ctl.step({...base,now:3050,anim:'pet_enjoy',pet:p}).targetFps).toBe(60);
  });

  it('glances back shyly after a long session instead of dropping to a blank face',()=>{
    const p=rub(20000);
    const ctl=new Actor3dController();
    ctl.step({...base,now:19900,anim:'pet_enjoy',pet:p});
    ctl.step({...base,now:20000,anim:'pet_enjoy',pet:p});
    p.end(20000);
    const faces:string[]=[];
    for(let now=20050;now<20000+p.releaseMs*.9;now+=50) {
      p.update(now);
      const mood=DEFAULT_ACTOR_MOODS[ctl.step({...base,now,anim:'pet_enjoy',pet:p}).mood];
      if(faces.at(-1)!==mood)faces.push(mood);
    }
    expect(faces).toEqual(['happy','shut','shy','shut','smug']);
  });

  it('moves smoothly at single-pixel resolution, including both ear and guard boundaries',()=>{
    for(let y=24;y<=110;y++)for(let x=39;x<=89;x++) {
      const a=petTarget(x,y,.25,-.1,1);
      for(const b of [petTarget(x+1,y,.25,-.1,1),petTarget(x,y+1,.25,-.1,1)]) {
        for(const key of Object.keys(a) as (keyof typeof a)[]) {
          if(Math.abs(a[key]-b[key])>1.2)throw Error(key+' jumps at '+x+','+y);
        }
      }
    }
    const l=petTarget(44,31,.6,0,.8),r=petTarget(84,31,-.6,0,.8);
    expect(l.rightEar).toBeGreaterThan(l.leftEar);
    expect(r.leftEar).toBeGreaterThan(r.rightEar);
    expect(l.right).toBeGreaterThan(l.left);
    expect(r.left).toBeLessThan(r.right);
  });

  it('sweeps head, face, chin, belly and back at 16 fps without restarting or flipping',()=>{
    const p=rub(20000);
    const ctl=new Actor3dController();
    const path=[[44,33],[64,34],[84,31],[84,56],[64,74],[64,92],[65,91],[64,31],[47,36]];
    let prev,face=-1,changed=-Infinity,half=false;
    const max={lookDeg:0,yawDeg:0,pitchDeg:0,tiltDeg:0};
    for(let i=0;i<96;i++) {
      const now=20000+i*62.5;
      const j=Math.floor(i/12),u=i/12-j;
      const [x,y]=path[j].map((n,k)=>n+(path[j+1][k]-n)*u);
      p.move(now,contact({x,y}).zone,{x,y});
      const q=ctl.step({...base,now,anim:i%2?'rub_chin_0':'rub_head_l_1',pet:p});
      expect(ctl.fxState.anim).toBe('idle');
      expect(q.bristle??0).toBe(0);
      expect(q.targetFps).toBe(60);
      if (prev) for(const key of Object.keys(max) as (keyof typeof max)[]) {
        max[key]=Math.max(max[key],Math.abs(prev[key]-q[key]));
      }
      const guard=(q.extraTurns.find(([b,k])=>b==='foreL' && k===1)?.[2]??0)/-65;
      if(guard>.15 && guard<.85)half=true;
      if(q.mood!==face && DEFAULT_ACTOR_MOODS[q.mood]!=='shut') {
        expect(now-changed).toBeGreaterThanOrEqual(PET.faceHold);
        changed=now;
        face=q.mood;
      }
      prev=q;
    }
    expect(half).toBe(true);
    // 62.5 ms sample, including the rapid 60-dot return up the torso.
    expect(max.lookDeg).toBeLessThanOrEqual(8);
    expect(max.yawDeg).toBeLessThanOrEqual(4);
    expect(max.pitchDeg).toBeLessThanOrEqual(8);
    expect(max.tiltDeg).toBeLessThanOrEqual(5);
  });

  it('keeps anger and bristling out of happy frames and early warnings',()=>{
    const p=rub(22000);
    const ctl=new Actor3dController();
    const cues=(now:number)=>cuesFor({pet:p,now,anim:'pet_annoyed',seed:0,started:0}).map(c=>c.name);
    expect(cues(23050)).toContain('heart');
    for(let now=22000;now<45000;now+=100) {
      p.move(now,'head_m');
      const q=ctl.step({...base,now,pet:p,anim:'pet_annoyed'});
      expect(cues(now)).not.toContain('anger');
      if(p.warning<=.55)expect(q.bristle??0).toBe(0);
      if(p.warning>.9)expect(q.bristle).toBeGreaterThan(0);
    }
  });
});
