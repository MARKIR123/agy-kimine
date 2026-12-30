import {describe,expect,it,vi} from 'vitest';
import {Actor3dController,type Actor3dFrameInput} from '../src/renderer/actor/controller.js';
import {evaluateActorMove} from '../src/renderer/actor/moves-ext.js';
import {tidyClip,tidyBed,TIDY_MS} from '../src/renderer/actor/tidy-nest.js';
import type {ActorPose} from '../src/renderer/actor/types.js';
import {TidyRoutine,canTidy,TIDY_COOLDOWN} from '../src/renderer/stage/tidy.js';
import {inverse,product,xyz} from '../src/renderer/actor/rotation.js';
import {distance,skeleton} from './actor-skeleton.js';

const pose=(f:number,reducedMotion=false)=>evaluateActorMove('tidy-nest',{
  elapsedMs:(f-7)*1000/24,idleClock:0,reducedMotion,seed:.1,
}).output;

describe('tidy-nest',()=>{
  it('holds the approved marks and returns to standing',()=>{
    expect(tidyClip.frames).toHaveLength(108);
    expect(pose(114)).toEqual(pose(7));
    expect(pose(44,true)).toEqual(pose(7));
    expect(pose(16).moodName).toBe('tidy-focus');
    expect(pose(92).moodName).toBe('cheer-b');
    for(const [f,x,z] of [[16,20.9,3.3],[33,-32,7],[44,-31,.39],[62,-34,.89],[78,25.4,4],[92,16,9]]){
      const at=skeleton(pose(f));
      const palm=at('foreL',[7.45,44,31]);
      expect(Math.hypot(palm[1]-x,palm[2]-z)).toBeLessThan(.12);
      if(f>=33 && f<=62)expect(at('head')[1]).toBeLessThan(-16);
    }
  });

  it('limits forearm speed and eases out of smoothing and the return arc',()=>{
    // Measure the shortest rotation between local quaternions on the 24 fps
    // clip timeline, where f000 is frame 7 of the reference.
    const offset=2+3*tidyClip.bones.indexOf('foreL');
    const rotation=tidyClip.frames.map(row=>xyz(row,offset));
    const speed=rotation.map((q,i)=>{
      const [x,y,z,w]=product(inverse(rotation[Math.max(0,i-1)]),q);
      return 360/Math.PI*Math.atan2(Math.hypot(x,y,z),Math.abs(w));
    });
    expect(Math.max(...speed)).toBeLessThanOrEqual(25);
    for(const [start,end] of [[54,57],[70,74]]){
      for(let i=start+1;i<=end;i++)expect(speed[i]).toBeLessThan(speed[i-1]);
      expect(speed[end]).toBeLessThan(4);
    }
    const palm=(i:number)=>skeleton(pose(i+7))('foreL',[7.45,44,31]);
    for(let i=60;i<=74;i++)expect(distance(palm(i),palm(i-1))).toBeLessThan(8);
    for(const i of [37,51])expect(palm(i-2)[2]-palm(i)[2]).toBeGreaterThan(4);
  });

  it('holds the smile for 18 frames and settles the tail from base to tip',()=>{
    expect(pose(7+79).moodName).toBe('tidy-focus');
    for(let i=80;i<98;i++)expect(pose(7+i).moodName).toBe('cheer-b');
    expect(pose(7+98).moodName).toBe('open');
    let previous=0;
    for(let i=1;i<=7;i++){
      const axes=tidyClip.secondary.filter(([bone])=>bone==='tail'+i);
      const steps=Array.from({length:14},(_,j)=>Math.hypot(...axes.map(([,,a])=>a[72+j]-a[71+j])));
      const peak=steps.indexOf(Math.max(...steps));
      if(i>1)expect([1,2]).toContain(peak-previous);
      previous=peak;
      const moving=axes.flatMap(([,,a])=>a.slice(86).map(Math.abs)).filter(v=>v>0);
      if(i<7)expect(moving).toHaveLength(0);
      else expect(moving).toHaveLength(5);
    }
  });

  it('plants both shoes, keeps the arms apart and touches the rim twice at 60 fps',()=>{
    for(let i=0;i<=270;i++){
      const f=7+i*.4;
      const p=pose(f), at=skeleton(p);
      expect(p.scales).toBeUndefined();
      const hands=[1,-1].map((k,j)=>{
        const side=j?'R':'L';
        const foot=[8.25,8.25*k,-21];
        expect(distance(at('shin'+side,foot),foot)).toBeLessThan(.05);
        const palm=at('fore'+side,[7.45,44*k,31]);
        expect(distance(at('arm'+side),palm)).toBeLessThan(35);
        return palm;
      });
      expect(hands[0][1]-hands[1][1]).toBeGreaterThan(10);
      for(const [depth,x,z] of hands){
        const rho=Math.hypot(depth/46,(x+79)/51);
        const radial=Math.hypot(depth,x+79)*(1-1/rho);
        const press=tidyBed(-79,i*1000/60).press ? 1 : 0;
        expect(Math.hypot(radial,z+10.10443+press)-11,'frame '+f).toBeGreaterThan(-.51);
      }
    }
    for(const f of [44,58,62]){
      const [depth,x,z]=skeleton(pose(f))('foreL',[7.45,44,31]);
      const radial=Math.hypot(depth,x+79)*(1-1/Math.hypot(depth/46,(x+79)/51));
      expect(Math.hypot(radial,z+10.10443)).toBeCloseTo(11,3);
      if(f!==62)expect(tidyBed(-79,(f+1-7)*1000/24).press).toBe(true);
    }
  });

  it.each(['think','phone','idle','listen','dragged'])('hands the visible pose to %s',anim=>{
    const ctl=new Actor3dController();
    let shown:ActorPose={};
    const frame={draw:(p:ActorPose)=>{shown=p;return {} as ImageData}};
    const input:Actor3dFrameInput={anim:'tidy-nest',now:0,cursor:null,light:{mode:'off',hour:12},
      reducedMotion:false,bigLightPad:{x:0,top:0},bigNativeSize:{w:128,h:144}};
    ctl.render(frame,input);
    ctl.render(frame,{...input,now:1540});
    const before=shown;
    expect(ctl.pickupPose).toBe(before);
    ctl.render(frame,{...input,anim,now:1560});
    for(const n of ['foreL','head','shinL'])expect(distance(skeleton(before)(n),skeleton(shown)(n))).toBeLessThan(.01);
    ctl.render(frame,{...input,anim,now:1900});
    expect(shown.tidying).toBeUndefined();
  });
});

describe('occasional nest visits',()=>{
  const room={x:0,center:300,width:900,scale:2,windowX:150};
  function setup(roll=0){
    const port={walkTo:vi.fn(async()=> 'arrived' as const),cancelWalk:vi.fn()};
    return {port,t:new TidyRoutine(port,()=>roll)};
  }
  it('waits for the awake idle frame, walks without moving the basket and cools down',async()=>{
    const {t,port}=setup();
    expect(t.prepare(0,room,true,false)).toBe(true);
    t.step(100,room,false,true);
    expect(port.walkTo).not.toHaveBeenCalled();
    t.step(200,room,true,true);
    expect(port.walkTo).toHaveBeenCalledWith(308,expect.any(Number),true);
    expect(t.visual(220,350)?.x).toBe(-25);
    await Promise.resolve();
    const there={...room,center:458,windowX:308};
    t.step(2400,there,true,true);
    t.step(2750,there,true,true);
    expect(t.playing).toBe(true);
    expect(t.visual(2750,458)?.x).toBe(-79);
    t.step(2750+TIDY_MS,there,true,true);
    expect(t.playing).toBe(false);
    expect(t.prepare(10000,there,true,false)).toBe(false);
    expect(t.prepare(2751+TIDY_COOLDOWN,there,true,false)).toBe(true);
  });

  it('allows a dropped basket but skips sulking, work, phone, reduced motion and offscreen visits',()=>{
    const {t}=setup(.26);
    for(const status of ['thinking','working','waiting','maybe-waiting'] as const)
      expect(canTidy(status,false,false,false)).toBe(false);
    expect(canTidy('idle',true,false,false)).toBe(false);
    expect(canTidy('idle',false,true,false)).toBe(false);
    expect(canTidy('idle',false,false,true)).toBe(false);
    expect(t.prepare(0,room,true,false)).toBe(false);
    expect(t.prepare(0,room,false,false)).toBe(false);
    t.dropped(5,true);
    expect(t.prepare(6000,room,false,false)).toBe(true);
    t.step(6010,room,true,false);
    expect(t.active).toBe(false);
    const {t:edge}=setup();
    expect(edge.prepare(0,{...room,center:600},true,false)).toBe(false);
    expect(edge.prepare(0,{...room,center:700},true,false)).toBe(false);
    expect(edge.prepare(0,{...room,center:110},true,false)).toBe(false);
    expect(edge.prepare(0,room,true,true)).toBe(false);
  });

  it('starts in place after a nearby drop and discards stale drops',()=>{
    const {t,port}=setup(.26);
    t.dropped(0,false,-79);
    expect(t.prepare(4100,room,false,false)).toBe(false);
    t.dropped(4200,false,-79);
    expect(t.prepare(4250,room,false,false)).toBe(true);
    t.step(4250,room,true,true);
    t.step(4590,room,true,true);
    expect(port.walkTo).not.toHaveBeenCalled();
    expect(t.playing).toBe(true);
    t.step(4600,room,true,false);
    expect(t.playing).toBe(false);
  });

  it('ignores late walk completions and fades the basket on interruption',async()=>{
    const {t,port}=setup();
    t.prepare(0,room,true,false);
    t.step(10,room,true,true);
    t.interrupt(20);
    await Promise.resolve();
    expect(port.cancelWalk).toHaveBeenCalledOnce();
    expect(t.visual(140,300)?.opacity).toBe(.5);
    t.step(500,room,true,true);
    expect(t.visible).toBe(false);
  });
});
