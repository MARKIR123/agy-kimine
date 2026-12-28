import { isLift, type GrabKind } from './pickup.js';
import type { Point } from './pendulum.js';
import type { ActorData, ActorFrameInstance, ActorPose } from './types.js';

export interface RubPoint extends Point { zone: string }
export type HandPose = 'pat' | 'rub' | 'chin' | 'scruff' | 'hold' | 'pinch' | 'lift' | 'startled';
export interface HandStamp extends Point { pose: HandPose; mirror: boolean; frame: number; cheek?: boolean }
export interface Touch { zone: string; side: number; pressure: number; frame: number }
export const petAnimation = (anim: string) => /^(rub_|pet_enjoy|pet_annoyed)/.test(anim);
export const slideMs = 100;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo,Math.min(n,hi));
const smooth = (n: number) => { const t=clamp(n,0,1); return t*t*(3-2*t); };
const petHand = (zone: string) => zone.startsWith('head') ? 'pat' : zone==='chin' ? 'chin' : 'rub';
const gripHand = (kind: GrabKind) => isLift(kind) ? 'lift' : kind==='head' ? 'scruff'
  : kind.startsWith('hand') ? 'hold' : 'pinch';

// Use the posed silhouette, not a fixed rectangle. Ignore ears, ornaments and
// the hair tuft when finding the crown. A missed stroke stays on the nearest dot.
export function surfacePoint(data: ActorData, frame: ActorFrameInstance, rub: RubPoint): Point {
  const g = data.G as Record<string,number>;
  const pose=petHand(rub.zone);
  const x=clamp(Math.floor(rub.x),0,frame.W-1), y=clamp(Math.floor(rub.y),0,frame.H-1);
  if(rub.zone==='belly' || (rub.zone==='body' && y>=80) ||
      (pose==='rub' && frame.sample?.(x,y)?.part===g.skirt)){
    // Keep the fingertips beside the lower bow, including strokes that
    // continue down the skirt. The palm stays outside on the right.
    const center=Math.floor(frame.W/2);
    const u=center+clamp(Math.round(13+(x-center)*.28),12,16);
    for(let v=80;v<=108;v++){
      if(frame.sample?.(center,v)?.part===g.skirt)return {x:u,y:clamp(y,v-4,v-2)};
    }
    return {x:u,y:clamp(y,87,89)};
  }
  if(rub.zone==='face'){
    // Follow the outer cheek over the full height of the middle fingertip.
    // The hand can approach either side without crossing the eyes.
    const side=x<frame.W/2 ? -1 : 1;
    const row=clamp(y,61,65);
    for(let u=side<0 ? 0 : frame.W-1;side<0 ? u<frame.W/2 : u>=frame.W/2;u-=side){
      for(let v=row-4;v<=row+1;v++){
        if(frame.sample?.(u,v)?.part===g.face)return {x:u,y:row};
      }
    }
  }
  if(pose!=='rub') {
    const chin=pose==='chin';
    const u=clamp(x,chin?55:42,chin?73:86);
    for(let v=chin?84:6;chin?v>40:v<55;v+=chin?-1:1){
      const part=frame.sample?.(u,v)?.part;
      if(chin ? part===g.face : part===g.front || part===g.back || part===g.bun) return {x:u,y:v};
    }
  }
  if(frame.has(x,y))return {x,y};
  let best=Infinity, point={x,y};
  for(let v=0;v<frame.H;v++)for(let u=0;u<frame.W;u++){
    const d=(u-x)**2+(v-y)**2;
    if(d<best && frame.has(u,v)){best=d;point={x:u,y:v};}
  }
  return point;
}

// Keep the press additive so an authored petting animation can supply the
// expression and body language. Older rigs only have idle for this interaction.
export function touchPose(pose: ActorPose, touch: Touch, px: number, moods: readonly string[],
  anim: string, fallback: boolean) {
  const {zone,side,pressure,frame}=touch;
  const turns=[...(pose.turns??[])];
  if(fallback){
    const mood=anim.includes('annoyed') || anim.includes('angry') ? 'annoyed'
      : zone==='belly' || zone==='ear' ? 'shy' : 'happy';
    pose.mood=Math.max(0,moods.indexOf(mood));
    pose.look=zone==='belly' ? -17 : side*6;
    turns.push(['head',0,-side*(4+frame*2)],['head',1,zone==='chin' ? -12 : 3]);
  }
  if(pressure)turns.push(['head',0,0,-pressure*px],['ahoge',0,pressure*28]);
  pose.turns=turns;
  return pose;
}

export class HandMotion {
  private pose?: HandPose;
  private stroke?: RubPoint;
  private points: Point[]=[];
  private frame=0;
  private since=0;
  private exit?: number;
  private distance=0;
  private exitDistance=0;
  private lastPressure=0;
  private recoil=false;
  private held=false;

  get visible(){return !!this.pose;}
  get hidesPointer(){return this.visible && this.held;}

  clear(){
    this.pose=this.stroke=this.exit=undefined;
    this.points=[];
    this.held=this.recoil=false;
    this.lastPressure=this.distance=this.frame=0;
  }

  // The window inherits the dropped actor's translation. Keep the departing
  // gloves at their old screen coordinates as the origin changes underneath.
  shift(by: Point) {
    this.points=this.points.map(p=>({x:p.x-by.x,y:p.y-by.y}));
  }

  update(now: number, rub: RubPoint | undefined, grab: GrabKind | undefined,
    hiss: boolean, reduced: boolean): Touch | undefined {
    if(!hiss)this.recoil=false;
    if(hiss && !grab && !this.recoil && this.stroke && this.points.length){
      this.pose='startled';
      this.frame=0;
      this.exit=now;
      this.recoil=true;
    }
    const target=grab ? gripHand(grab) : rub && !hiss ? petHand(rub.zone) : undefined;
    this.held=!!target;
    if(target){
      const switching = grab ? !!this.stroke : !this.stroke;
      if(!this.pose || this.exit!==undefined || switching){
        this.since=now;
        this.frame=0;
      }
      this.exit=undefined;
      this.pose=target;
      if(rub && this.stroke && !grab){
        const dx=rub.x-this.stroke.x,dy=rub.y-this.stroke.y;
        const d=Math.abs(dx)>=Math.abs(dy) ? dx : dy;
        if(Math.abs(d)>=.3)this.frame=d>0 ? 1 : 0;
      }
      this.stroke=grab ? undefined : rub;
      const k=reduced ? 1 : smooth((now-this.since)/slideMs);
      this.distance=19*(1-k);
      this.lastPressure=target==='pat' ? Math.round(k*(this.frame?2:1)) : 0;
    }else if(this.pose){
      if(this.exit===undefined){this.exit=now;this.exitDistance=this.distance;}
      const age=now-this.exit, startled=this.pose==='startled';
      if(reduced || age>=(startled?210:slideMs)){this.clear();return;}
      this.distance=startled ? 10*smooth(age/70)+19*smooth((age-90)/120) : this.exitDistance+(19-this.exitDistance)*smooth(age/slideMs);
      if(startled)return;
    }
    if(!this.stroke)return;
    const t=this.exit===undefined ? 0 : (now-this.exit)/slideMs;
    const pressure=Math.round(this.lastPressure*(1-t)-Math.sign(this.lastPressure)*1.55*Math.sin(t*Math.PI));
    return {zone:this.stroke.zone,side:Math.sign(this.stroke.x-64),pressure,frame:this.frame};
  }

  layout(data: ActorData, frame: ActorFrameInstance, contacts?: Point[]): HandStamp[] {
    const pose=this.pose;
    if(!pose)return [];
    if(this.held)this.points=this.stroke ? [surfacePoint(data,frame,this.stroke)] : contacts??[];
    return this.points.map(({x,y},i)=>{
      const cheek=this.stroke?.zone==='face';
      const mirror=i===1 || (cheek && x<frame.W/2);
      const dx=pose==='lift' ? (mirror?1:-1) : pose==='pat' ? .6
        : pose==='rub' || pose==='startled' ? (mirror?-1:1) : 0;
      const dy=pose==='lift' || pose==='chin' ? 1 : pose==='rub' ? 0 : pose==='startled' ? -.4 : -1;
      return {pose,mirror,cheek,frame:this.frame,x:Math.round(x+dx*this.distance),y:Math.round(y+dy*this.distance)};
    });
  }
}

// CSS overrides only the actor canvas. Removing the class restores its latest
// hover cursor without affecting menus or other windows.
export function handCursor(canvas: HTMLCanvasElement, hidden: boolean) {
  canvas.classList.toggle('actor-hand',hidden);
}

// Install once on the stage canvas. The returned reset also runs synchronously
// on a 3D switch-off. Normal pointer-up can finish the slide-out undisturbed.
export function bindHandRecovery(canvas: HTMLCanvasElement, motion: HandMotion,
  activePointer: () => number | undefined, cancel: () => void) {
  const reset=()=>{
    motion.clear();
    handCursor(canvas,false);
    cancel();
  };
  const doc=canvas.ownerDocument;
  doc.defaultView?.addEventListener('blur',reset);
  doc.addEventListener('visibilitychange',()=>{if(doc.hidden)reset();});
  const interrupted=(e: PointerEvent)=>{if(e.pointerId===activePointer())reset();};
  canvas.addEventListener('pointercancel',interrupted);
  canvas.addEventListener('lostpointercapture',interrupted);
  return reset;
}
