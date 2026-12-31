import {describe,expect,it,vi} from 'vitest';
import {SleepWiring,nestPlacement,extent,REPLY_WAIT_MS} from '../src/renderer/stage/sleep-wiring.js';
import {BigCatBrain} from '../src/renderer/stage/bigcat.js';
import {SLEEP} from '../src/renderer/stage/sleep.js';
import {sleepFrame} from '../src/renderer/actor/sleep-pose.js';
import type {ActorData} from '../src/renderer/actor/types.js';
import {PET} from '../src/renderer/stage/petting.js';
import {motion} from '../src/renderer/actor/library.js';
import {anchorGrabResize} from '../src/main/window-geometry.js';

const start=new Date(2026,11,29,12).getTime();
function setup(energy=20,grudge=0,points=0){
  const brain=new BigCatBrain({now:0,random:()=>0});
  const port={homeReady:vi.fn(),cancelWalk:vi.fn(),saveTemper:vi.fn(),sleepState:vi.fn(),sendMain:vi.fn(async()=>{}),walkTo:vi.fn(async()=> 'arrived' as const)};
  const wire=new SleepWiring(brain,port,{version:1,mood:{energy},grudge,bond:{points},savedAt:start},0,start);
  const tick=(t:number,blocked=false)=>wire.step(t,start+t,{blocked});
  const sleep=wire.sleep;
  const asleep=()=>{ sleep.startAsleep(0);tick(0); };
  return {brain,port,wire,tick,sleep,asleep};
}
describe('desktop sleep',()=>{
  it('goes home from a walk, with a dialog blocking normal sleep',async()=>{
    const {wire,port,sleep,tick}=setup(100);
    wire.walking='r';
    wire.goHome(1,start+1,false);
    expect(port.cancelWalk).toHaveBeenCalledOnce();
    wire.step(2,start+2,{blocked:true,room:{x:0,width:1920,center:1910,scale:1,windowX:1800}});
    expect(port.walkTo).toHaveBeenCalledOnce();
    await Promise.resolve();
    tick(3,true);
    expect(sleep.phase).toBe('nesting');
    tick(3+SLEEP.nesting,true);
    expect(sleep.sleeping).toBe(true);
    expect(port.homeReady).toHaveBeenCalledOnce();
    expect(port.saveTemper.mock.invocationCallOrder.at(-1)).toBeLessThan(port.homeReady.mock.invocationCallOrder[0]);
  });
  it.each(['grab','asleep','reduced'])('returns immediately from %s',mode=>{
    const {wire,asleep,port,sleep}=setup();
    if(mode!=='reduced')asleep();
    if(mode==='grab')wire.lift(5);
    wire.goHome(6,start+6,mode==='reduced');
    expect(sleep.sleeping).toBe(true);
    expect(port.walkTo).not.toHaveBeenCalled();
    expect(port.homeReady).toHaveBeenCalledOnce();
  });
  it('clears a nesting walk and a held sleeping gesture when the user hides the pet',()=>{
    const {wire,tick,sleep,asleep}=setup();
    tick(60000);tick(60000+SLEEP.nod);
    expect(sleep.phase).toBe('nesting');
    wire.hide(70000,start+70000);
    expect(sleep.phase).toBe('awake');
    asleep();
    wire.press(1,false);
    wire.lift(40);
    wire.hide(100,start+100);
    expect([wire.pressing,sleep.held,wire.quiet,wire.walking]).toEqual([false,false,false,null]);
  });
  it('uses Sleep alone to doze, stops roaming, speech and capture even during nods',()=>{
    const {brain,wire,tick,sleep,port}=setup();
    expect(brain.update(0)).not.toBe('doze');
    tick(60000);
    expect(sleep.phase).toBe('drowsy');
    expect(brain.update(60000)).toBe('doze');
    expect(wire.quiet).toBe(true);
    expect(brain.wantsRoam).toBe(false);
    expect(port.sleepState).toHaveBeenLastCalledWith(true,false);
    tick(60000+SLEEP.nod);
    tick(60000+SLEEP.nod+SLEEP.nesting);
    expect(sleep.pose).toBe('curl');
    expect(port.sleepState).toHaveBeenLastCalledWith(true,true);
    expect(port.saveTemper).toHaveBeenCalled();
  });
  it('counts a double click twice, ignores hand jitter, and distinguishes strokes',()=>{
    const {wire,sleep,asleep}=setup();asleep();
    wire.press(-1,false);wire.move(2,1,10);wire.release(20,start);
    expect(sleep.last).toMatchObject({side:-1,kind:'swat'});
    wire.press(1,false);wire.release(66,start);
    expect(sleep.pokes).toBe(2);
    wire.press(1,false);wire.move(6,0,80);wire.move(11,0,100);wire.release(101,start);
    expect(sleep.last?.kind).toBe('nuzzle');
    expect(sleep.pokes).toBe(2);
  });
  it.each(['tail','waist'] as const)('counts a stroke across the %s only once',kind=>{
    const {wire,sleep,asleep}=setup();asleep();
    wire.press(1,false);wire.move(8,0,10,kind);wire.move(10,0,20,kind);wire.release(35,start);
    expect(sleep.pokes).toBe(1);
  });
  it('sends immediately and wakes only once even with a reply during wake-up',async()=>{
    const {wire,asleep,sleep,port,tick}=setup();asleep();
    sleep.talk(1,true);
    const apply=vi.spyOn(wire.temper,'apply');
    const pending=wire.sendMain('a','hello',5);
    expect(port.sendMain).toHaveBeenCalledExactlyOnceWith('a','hello');
    expect(sleep.phase).toBe('waking');
    wire.request(10);
    tick(12,true);
    expect(sleep.since).toBe(5);
    const show=vi.fn();
    wire.bubble({kind:'os',text:'thinking'},15,show);
    wire.bubble({kind:'reply',text:'ok'},20,show);
    expect(show.mock.calls.map(([msg])=>msg.text)).toEqual(['thinking','ok']);
    wire.completed('one',true,21,start+21);
    wire.completed('one',true,22,start+22);
    expect(apply.mock.calls.map(c=>c[0].kind)).toEqual(['woke','talked']);
    expect(wire.temper.toSave(start+22)).toMatchObject({grudge:0,woken:{count:0}});
    tick(5+SLEEP.waking,true);
    expect(sleep.phase).toBe('packing');
    tick(5+SLEEP.waking+SLEEP.packing,true);
    expect(sleep.phase).toBe('awake');
    await pending;
  });
  it('respects hidden and reduced motion and releases a stalled turn',()=>{
    const {wire,asleep,sleep,tick}=setup();asleep();
    wire.pause('hidden',true,5,start+5);
    wire.request(10,true);
    expect(sleep.sleeping).toBe(true);
    wire.pause('hidden',false,15,start+15);
    wire.request(20,true);
    expect(sleep.phase).toBe('awake');
    for(let t=1000;t<=REPLY_WAIT_MS;t+=1000)tick(t);
    expect(sleep.phase).toBe('awake');
    tick(REPLY_WAIT_MS+1000);
    expect(sleep.phase).toBe('drowsy');
  });
  it.each([-1,1] as const)('leans into a gentle head or back stroke from side %i',side=>{
    const {wire,sleep,asleep}=setup();asleep();
    wire.press(side,false);
    wire.move(9,3,20,'head');
    wire.move(12,5,35);
    wire.release(50,start+50);
    expect(sleep).toMatchObject({phase:'asleep',pokes:0,last:{kind:'nuzzle',side}});
  });
  it.each(['gentle','shaken','dropped'])('keeps a basket carry separate from body grabs (%s)',mode=>{
    const {wire,sleep,asleep,tick}=setup();asleep();
    sleep.carrying=true;
    tick(5000,true);
    expect(sleep).toMatchObject({phase:'asleep',held:false,pokes:0});
    if(mode==='shaken')sleep.shake(5010);
    wire.land(5100,mode==='dropped',start+5100);
    const rough=mode!=='gentle';
    expect(sleep.phase).toBe(rough?'grumpy':'asleep');
    expect(wire.temper.toSave(start+5100).woken?.count).toBe(rough?1:0);
    expect(wire.temper.grudge>0).toBe(rough);
  });
  it('displays required notifications without waking or awarding chat',()=>{
    const {wire,asleep,sleep}=setup();asleep();
    const show=vi.fn();
    wire.bubble({kind:'notice',text:'approval'},10,show);
    expect(show).toHaveBeenCalledOnce();
    expect(sleep.last?.kind).toBe('ear');
    expect(sleep.roused).toBe(false);
    expect(sleep.sleeping).toBe(true);
  });
  it.each([[30,.8],[65,.6]])('applies grudge %i to next pet after waking',(grudge,factor)=>{
    const {wire,brain,asleep}=setup(20,grudge);asleep();
    for(let i=0;i<3;i++){wire.press(1,false);wire.release(i,start)}
    wire.sleep.interrupt(5);
    wire.petStart();brain.rubStart(10,'head_m');
    expect(brain.petting.remainingMs).toBeCloseTo(PET.limit*factor);
  });
  it('uses bond resistance and glance, pays only for moving time and one clean release',()=>{
    const {wire,brain}=setup(20,15,85);
    const gain=vi.spyOn(wire.temper.bond,'petted');
    const p=brain.petting;
    wire.petStart();p.start(0,'head_m');
    p.move(0,'head_m');p.update(460);
    expect(p.resisting).toBe(false);
    expect(p.peek).toBe(.3);
    for(let i=1;i<=30;i++){p.move(500+i*100,'head_m');p.update(600+i*100);wire.petProgress(start)}
    p.end(3800);wire.petEnd(start);wire.petEnd(start);
    expect(gain).toHaveBeenCalledOnce();
    expect(wire.temper.grudge).toBeCloseTo(15-3600/60000*14);
    wire.petStart();p.start(3850,'head_m');p.end(3850);wire.petEnd(start);
    expect(gain).toHaveBeenCalledOnce();
    wire.petStart();p.start(4000,'tail');p.end(4190);wire.petEnd(start);
    expect(gain).toHaveBeenCalledOnce();
  });
  it('freezes phase clocks on hidden/lock/suspend and settles away time once',()=>{
    const {wire,tick,sleep}=setup();tick(60000);
    wire.pause('hidden',true,60000,start+60000);
    wire.pause('lock',true,60001,start+60001);
    wire.pause('hidden',false,3600000,start+3600000);
    tick(3600000);
    wire.pause('lock',false,3600010,start+3600010);
    tick(3600020);
    expect(sleep.phase).toBe('awake');
    expect(wire.mood.mood.energy).toBeCloseTo(100);
    const {wire:w,tick:t,sleep:s}=setup();t(60000);t(150000);
    t(150000+3600000);
    expect(s.phase).toBe('nesting');
    t(150020+3600000);
    expect(s.phase).toBe('nesting');
    expect(w.mood.mood.energy).toBeCloseTo(100);
  });
  it('accounts each interval exactly once through Temper, saves every 30 seconds',()=>{
    const {wire,tick,port}=setup(80);
    const old=vi.spyOn(wire.mood,'tick');
    port.saveTemper.mockClear();tick(15000);tick(30000);tick(30000);
    expect(port.saveTemper).toHaveBeenCalledOnce();
    expect(old).not.toHaveBeenCalled();
    expect(wire.mood.mood.energy).toBeCloseTo(80-20/120);
  });
  it('keeps the bed during a gentle lift and clears visuals on 2D fallback or exit',()=>{
    const {wire,asleep,sleep,brain}=setup();asleep();
    wire.lift(1);
    expect(wire.visual(true)).toBe(sleep);
    wire.land(1600,false,start+1600);
    expect(sleep.held).toBe(false);
    expect(sleep.sleeping).toBe(true);
    expect(wire.visual(false)).toBeUndefined();
    expect(brain.update(1600)).toBe('doze');
    wire.dispose(1700,start+1700);
    expect(sleep.inNest).toBe(false);
  });
});
describe('physical screen limits in DIP',()=>{
  const clip=motion('nest')!;
  it.each([1280,1920,2560])('keeps character, grip and entered bed on a %i wide monitor',width=>{
    for(const scale of [1,2,3,4])for(const x of [-width,0,1920])for(const pos of [0,.5,1]){
      const center=x+width*pos;
      const p=nestPlacement(center,{x,width},scale);
      expect(p.compact).toBe(false);
      expect(p.center-extent.left*scale).toBeGreaterThanOrEqual(x);
      expect(p.center+extent.right*scale).toBeLessThanOrEqual(x+width);
      expect(p.clipRight).toBeLessThanOrEqual(x+width);
      for(let i=0;i<clip.frames.length;i++){
        const bed=p.center+clip.tracks.bedX![i]*scale;
        if(i>=86)expect(bed+64*scale).toBeLessThanOrEqual(p.clipRight);
        if(i>=48&&i<81)expect(bed-50*scale).toBeLessThanOrEqual(p.clipRight);
      }
      const margin=Math.ceil(p.clipRight-p.center);
      const expanded=anchorGrabResize({x:center,y:0},200,300,0,margin);
      expect(expanded.x+margin).toBe(center);
      expect(anchorGrabResize(expanded,300,200,margin,0).x).toBe(center);
    }
  });
  it('walks before nesting and cancels safely on touch',()=>{
    const {wire,tick,port}=setup();tick(60000);
    wire.step(150000,start+150000,{blocked:false,room:{windowX:1100,center:1200,x:0,width:1280,scale:4}});
    expect(port.walkTo).toHaveBeenCalledOnce();
    expect(wire.walking).toBe('l');
    expect(wire.visual(true)).toBeUndefined();
    wire.touch(150010);
    expect(wire.walking).toBeNull();
    expect(wire.sleep.phase).toBe('awake');
  });
  it('uses compact entry when even the required range cannot fit',()=>{
    expect(nestPlacement(720,{x:0,width:780},4).compact).toBe(true);
    const {wire,tick,sleep}=setup();
    tick(60000);
    wire.step(150000,start+150000,{blocked:false,room:{windowX:100,center:390,x:0,width:780,scale:4}});
    expect(sleep.compact).toBe(true);
    const data={px:.01,names:[],heads:[]} as unknown as ActorData;
    const enter=1000*clip.events.find(e=>e[1]==='enter')![0]/clip.fps;
    const opening=sleepFrame(data,sleep,150100,false);
    expect(opening.nest).toBeNull();
    const fading=sleepFrame(data,sleep,150000+enter-325,false);
    expect(fading.nest).toMatchObject({x:0,grip:0});
    expect(fading.nest?.reveal).toBeCloseTo(.5);
    tick(150000+SLEEP.nesting);
    expect(sleep.phase).toBe('asleep');
  });
});
