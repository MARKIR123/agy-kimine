import { describe, expect, it, vi } from 'vitest';
import { bindHandRecovery, HandMotion, handCursor, surfacePoint, touchPose } from '../src/renderer/actor/hands.js';
import { drawHands, handRect } from '../src/renderer/actor/hand-art.js';
import manifest from '../src/renderer/actor/hands/hands.json';
import { GrabPlayer, liftOffset, performancePose } from '../src/renderer/actor/grab.js';
import { GRAB_NAMES, type Anchor, type GrabKind } from '../src/renderer/actor/pickup.js';
import type { ActorData, ActorFrameInstance } from '../src/renderer/actor/types.js';

const data = {
  px:.01, top:1, names:['chest'], G:{front:2,face:7,back:1,bun:3},
} as unknown as ActorData;
const origin={x:0,y:0};
const finger={zone:'head_l',x:52,y:31};
const bone=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0]);
const image={width:224,height:224,data:new Uint8ClampedArray(224*224*4)};
const wide={
  W:224,H:224,LM:{bone},moods:['open','annoyed','shy','shock'],
  draw:()=>image,
} as unknown as ActorFrameInstance;
const anchor: Anchor={kind:'leg',x:73.5,y:135.5,rest:0,joint:0,bind:[0,0,0]};

describe('two-handed lift',()=>{
  it('starts at the original location and eases to the cursor in 150 ms',()=>{
    const center={x:112,y:125};
    const ys=Array.from({length:16},(_,i)=>liftOffset(anchor,center,i/100,false).dy);
    expect(ys[0]).toBe(-40);
    expect(ys[15]).toBe(11);
    expect(ys[1]-ys[0]).toBeLessThan(ys[8]-ys[7]);
    expect(ys[15]-ys[14]).toBeLessThan(ys[8]-ys[7]);
    expect(ys).toEqual([...ys].sort((a,b)=>a-b));
    expect(liftOffset(anchor,center,0,true).dy).toBe(ys[15]);
  });

  it('pins both gloves to the moving armpits within two dots and limits roll',()=>{
    const motion=new HandMotion(),player=new GrabPlayer(data,anchor,0,origin,.35);
    for(let i=0;i<80;i++){
      const now=i*62.5;
      const a=.43*Math.sin(i*.35),c=Math.cos(a),s=Math.sin(a);
      bone.set([1,0,0,0,0,c,-s,0,0,s,c,0]);
      const r=player.render(wide,now,{x:100*Math.sin(i),y:0});
      motion.update(now,undefined,'leg',false,false);
      const h=motion.layout(data,wide,r.contacts);
      expect(Math.abs(player.swing.angle)).toBeLessThanOrEqual(25);
      if(now<150)continue;
      expect(h.map(p=>p.mirror)).toEqual([false,true]);
      for(const [index,p] of h.entries()){
        const side=index ? 1 : -1;
        expect(Math.hypot(p.x-anchor.x-side*23.3*c,p.y-anchor.y+side*23.3*s)).toBeLessThanOrEqual(2);
        const rect=handRect(p),[ax,ay]=manifest.lift.anchor;
        expect(rect.x+(index ? rect.w-1-ax : ax)).toBe(p.x);
        expect(rect.y+ay).toBe(p.y);
      }
    }
  });

  it('throws both arms up, bends the elbows for the kicks and drapes the forearms on settling',()=>{
    for(const kind of ['leg','waist'] as const){
      for(const side of [1,-1]){
        const armAt=(t:number)=>{
          const {turns}=performancePose(kind,t,.36,false);
          const angle=(bone:string)=>side*turns.find(([n,axis,d])=>
            n===bone+(side>0?'L':'R') && axis===0 && d!==0)![2];
          return {lift:angle('arm'),elbow:angle('fore')};
        };
        const shock=armAt(.19),shy=armAt(.65),rest=armAt(4.3);
        expect(shock.lift).toBeGreaterThan(95);
        expect(shock.elbow).toBeGreaterThan(20);
        expect(shy.lift).toBeLessThan(shock.lift-15);
        expect(shy.elbow).toBeGreaterThan(25);
        expect(rest.lift).toBeGreaterThan(80);
        expect(rest.elbow).toBeLessThan(-25);
        expect(armAt(5.1).elbow).not.toBe(rest.elbow);
      }
    }
  });

  it('changes expression, keeps chest volume and trades kicking for a tail wag',()=>{
    for(const kind of ['leg','waist'] as const){
      const at=(t:number)=>performancePose(kind,t,.1,false);
      expect([.25,.5,4].map(t=>at(t).mood)).toEqual(['shock','shy','annoyed']);
      const [,scale]=at(1).scales.find(([n])=>n==='chest')!;
      expect(scale[2]).toBeCloseTo(1.12);
      expect(scale.reduce((v,k)=>v*k,1)).toBeCloseTo(1);
      const angle=(t:number,bone:string)=>at(t).turns.find(([n])=>n===bone)![2];
      expect(angle(4.6,'tail4')).not.toEqual(angle(5.6,'tail4'));
      expect(at(5.82).look).toBeGreaterThan(-5);
      for(let t=4.1;t<=10;t+=.1){
        for(const [n,k,v] of at(t).turns)if(n.startsWith('thigh')&&k===1)expect(v).toBeGreaterThan(-25);
      }
    }
  });
});

describe('glove overlays',()=>{
  const face={
    W:128,H:144,
    has:(x:number,y:number)=>x>=40 && x<=88 && y>=25 && y<=95,
    sample:(_x:number,y:number)=>({part:y<25 ? 6 : y<45 ? 2 : y<72 ? 7 : 9}),
  } as ActorFrameInstance;

  it('matches each grab to its sprite and never scales its contact offset',()=>{
    for(const kind of Object.keys(GRAB_NAMES) as GrabKind[]){
      const m=new HandMotion();
      m.update(0,undefined,kind,false,true);
      const [h]=m.layout(data,wide,[{x:43.5,y:51.5}]);
      const pose=kind==='waist'||kind==='leg'?'lift':kind.startsWith('hand')?'hold':kind==='head'?'scruff':'pinch';
      expect(h.pose).toBe(pose);
      const {x,y}=handRect(h),[u,v]=manifest[pose].anchor;
      expect(Math.hypot(x+u-43.5,y+v-51.5)).toBeLessThanOrEqual(2);
    }
  });

  it('finds the moving crown and chin and alternates fingers on reversals',()=>{
    const m=new HandMotion();
    m.update(0,finger,undefined,false,false);
    expect(m.layout(data,face)[0].y).toBeLessThan(25);
    const touch=m.update(110,{...finger,x:58},undefined,false,false)!;
    expect(m.layout(data,face)[0]).toMatchObject({x:58,y:25,frame:1});
    const pose=touchPose({},touch,.01);
    expect(pose.turns).toContainEqual(['head',0,0,-.02]);
    expect(pose.turns).toContainEqual(['ahoge',0,56]);
    m.update(150,finger,undefined,false,false);
    expect(m.layout(data,face)[0].frame).toBe(0);
    const moved={...face,sample:()=>null} as ActorFrameInstance;
    expect(surfacePoint(data,moved,{...finger,y:12}).y).toBe(25);
    m.update(200,{zone:'chin',x:66,y:60},undefined,false,false);
    expect(m.layout(data,face)[0]).toMatchObject({x:66,y:71,pose:'chin'});
  });

  it('keeps the fingers outside both cheeks, including the mirrored slide-out',()=>{
    const cheek={...face,sample:(x:number,y:number)=>({part:x>=43 && x<=84 && y<72?7:4,depth:0,yaw:0})};
    for(const left of [true,false]){
      const m=new HandMotion();
      const p={x:left?53:75,y:53,zone:'face'};
      m.update(0,p,undefined,false,false);
      const at=(t:number)=>{
        m.update(t,t>150?undefined:p,undefined,false,false);
        const [h]=m.layout(data,cheek);
        const rect=handRect(h);
        expect(h.mirror).toBe(left);
        return left?rect.x+rect.w-1:rect.x;
      };
      expect(at(50)).toBe(left?33:95);
      expect(at(120)).toBe(left?42:85);
      at(160);
      expect(at(210)).toBe(left?33:95);
    }
  });

  it('puts the first visible row of each curled fingertip just below the chin',()=>{
    const m=new HandMotion();
    for(const x of [60,66]){
      m.update(0,{zone:'chin',x,y:66},undefined,false,true);
      const [h]=m.layout(data,face);
      const firstRow=handRect(h).y+h.frame;
      expect(firstRow).toBe(72);
    }
  });

  it('keeps the palm to one side and the contact above the skirt during downward strokes',()=>{
    const torso={...face,sample:(_x:number,y:number)=>({part:y>=91?10:9,depth:0,yaw:0})};
    for(const zone of ['body','belly']){
      for(const x of [47,64,80]){
        const p=surfacePoint({...data,G:{skirt:10}},torso,{x,y:114,zone});
        expect(p.y).toBe(89);
        expect(p.x).toBeGreaterThanOrEqual(76);
        expect(p.x).toBeLessThanOrEqual(80);
      }
    }
  });

  it('keeps a stroke above the waistband even when her crossed sleeves hide its centre',()=>{
    const rig={...data,G:{skirt:10,top:9}};
    const torso={...face,sample:(x:number,y:number)=>({
      part:x===58 && y>=90 || y>99 ? 10 : x<=85 ? 9 : 1,depth:0,yaw:0,
    })};
    expect(surfacePoint(rig,torso,{x:64,y:110,zone:'belly'})).toEqual({x:88,y:88});
  });

  it('follows the sleeve inward when she twists away from the glove',()=>{
    const rig={...data,G:{skirt:10,top:9}};
    const turned={...face,sample:(x:number,y:number)=>({
      part:y>=91 ? 10 : x<=71-Math.max(0,y-87) ? 9 : 1,depth:0,yaw:0,
    })};
    expect(surfacePoint(rig,turned,{x:77,y:101,zone:'belly'})).toEqual({x:74,y:89});
  });

  it('recoils once on hiss and restores the cursor when the hand leaves',()=>{
    const m=new HandMotion();
    m.update(0,finger,undefined,false,true);
    const p=m.layout(data,face)[0];
    expect(m.hidesPointer).toBe(true);
    m.update(10,undefined,undefined,true,false);
    m.update(80,undefined,undefined,true,false);
    expect(m.layout(data,face)[0]).toMatchObject({pose:'startled',x:p.x+10});
    m.update(240,undefined,undefined,true,false);
    expect(m.hidesPointer).toBe(false);
    expect(m.layout(data,face)).toEqual([]);
  });

  it('respects reduced motion and removes the override on release or interruption',()=>{
    for(const reduced of [true,false]){
      const m=new HandMotion();
      const classes=new Set<string>();
      const canvas={classList:{toggle:(name:string,yes:boolean)=>yes?classes.add(name):classes.delete(name)}} as unknown as HTMLCanvasElement;
      m.update(0,finger,undefined,false,reduced);
      handCursor(canvas,m.hidesPointer);
      expect(classes.has('actor-hand')).toBe(true);
      m.update(110,undefined,undefined,false,reduced);
      expect(m.visible).toBe(!reduced);
      handCursor(canvas,m.hidesPointer);
      expect(classes.size).toBe(0);
      m.update(240,undefined,'head',false,reduced);
      handCursor(canvas,m.hidesPointer);
      expect(classes.size).toBe(1);
      m.clear();
      handCursor(canvas,m.hidesPointer);
      expect(m.visible).toBe(false);
      expect(classes.size).toBe(0);
    }
  });

  it('leaves the canvas untouched when disabled',()=>{
    const ctx={save:vi.fn(),drawImage:vi.fn()} as unknown as CanvasRenderingContext2D;
    drawHands(ctx,[{x:35,y:19,pose:'pinch',mirror:false,frame:0}],'front',0,0,3,'off');
    expect(ctx.save).not.toHaveBeenCalled();
    expect(ctx.drawImage).not.toHaveBeenCalled();
  });
});

describe('stage pointer recovery',()=>{
  function stage(){
    const classes=new Set<string>();
    const win=new EventTarget();
    const doc=Object.assign(new EventTarget(),{defaultView:win,hidden:false});
    const view=Object.assign(new EventTarget(),{
      ownerDocument:doc,
      classList:{toggle:(key:string,v:boolean)=>v?classes.add(key):classes.delete(key)},
    }) as unknown as HTMLCanvasElement;
    const motion=new HandMotion(),cancel=vi.fn();
    const disable=bindHandRecovery(view,motion,()=>7,cancel);
    motion.update(0,undefined,'waist',false,false);
    handCursor(view,motion.hidesPointer);
    expect(classes.has('actor-hand')).toBe(true);
    return {classes,view,win,doc,motion,cancel,disable};
  }

  it.each(['blur','visibilitychange','pointercancel','lostpointercapture','disable'])(
    'restores the cursor immediately on %s',reason=>{
      const {classes,view,win,doc,motion,cancel,disable}=stage();
      if(reason==='disable')disable();
      else if(reason==='blur')win.dispatchEvent(new Event(reason));
      else if(reason==='visibilitychange'){
        doc.hidden=true;
        doc.dispatchEvent(new Event(reason));
      }else view.dispatchEvent(Object.assign(new Event(reason),{pointerId:7}));
      expect(classes.size).toBe(0);
      expect(motion.visible).toBe(false);
      expect(cancel).toHaveBeenCalledOnce();
    });

  it('ignores normal capture loss on an unrelated pointer',()=>{
    const {classes,view}=stage();
    view.dispatchEvent(Object.assign(new Event('lostpointercapture'),{pointerId:2}));
    expect(classes.has('actor-hand')).toBe(true);
  });
});
