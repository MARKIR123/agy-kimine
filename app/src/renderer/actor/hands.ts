import { isLift, type GrabKind } from './pickup.js';
import type { Point } from './pendulum.js';
import type { ActorPose } from './types.js';

export interface RubPoint extends Point { zone: string }
export type HandPose = 'scruff' | 'hold' | 'pinch' | 'lift';
export interface HandStamp extends Point { pose: HandPose; mirror: boolean; frame: number }
export interface Touch { pressure: number }
export const slideMs = 100;
const smooth = (n: number) => { const t=Math.max(0,Math.min(n,1)); return t*t*(3-2*t); };
const gripHand = (kind: GrabKind): HandPose => isLift(kind) ? 'lift' : kind==='head' ? 'scruff'
  : kind.startsWith('hand') ? 'hold' : 'pinch';

// Layer pressure onto the authored petting pose without replacing its expression.
export function touchPose(pose: ActorPose, {pressure}: Touch, px: number) {
  pose.turns=[...(pose.turns??[]),['head',0,0,-pressure*px],['ahoge',0,pressure*28]];
  return pose;
}

// Petting shows no glove, only the cursor. Her head still sinks a dot or two
// under a stroke and springs back when it ends.
export class HeadPress {
  private stroke?: RubPoint;
  private since=0;
  private deep=false;
  private exit?: number;
  private last=0;

  clear(){
    this.stroke=this.exit=undefined;
    this.deep=false;
    this.last=0;
  }

  update(now: number, rub: RubPoint | undefined, reduced: boolean): Touch | undefined {
    let pressure=0;
    if(rub?.zone.startsWith('head')){
      if(!this.stroke || this.exit!==undefined){
        this.since=now;
        this.deep=false;
      }else{
        const dx=rub.x-this.stroke.x,dy=rub.y-this.stroke.y;
        const d=Math.abs(dx)>=Math.abs(dy) ? dx : dy;
        if(Math.abs(d)>=.3)this.deep=d>0;
      }
      this.exit=undefined;
      this.stroke=rub;
      const k=reduced ? 1 : smooth((now-this.since)/slideMs);
      pressure=this.last=Math.round(k*(this.deep?2:1));
    }else if(this.stroke){
      this.exit??=now;
      const t=(now-this.exit)/slideMs;
      if(reduced || t>=1){this.clear();return;}
      pressure=Math.round(this.last*(1-t)-Math.sign(this.last)*1.55*Math.sin(t*Math.PI));
    }
    return pressure ? {pressure} : undefined;
  }
}

// The gloves that pick her up. They slide in, follow the grab and slide away.
export class HandMotion {
  private pose?: HandPose;
  private points: Point[]=[];
  private since=0;
  private exit?: number;
  private distance=0;
  private exitDistance=0;
  private held=false;

  get visible(){return !!this.pose;}
  get hidesPointer(){return this.visible && this.held;}

  clear(){
    this.pose=this.exit=undefined;
    this.points=[];
    this.held=false;
    this.distance=0;
  }

  // The window inherits the dropped actor's translation. Keep the departing
  // gloves at their old screen coordinates as the origin changes underneath.
  shift(by: Point) {
    this.points=this.points.map(p=>({x:p.x-by.x,y:p.y-by.y}));
  }

  update(now: number, grab: GrabKind | undefined, reduced: boolean) {
    this.held=!!grab;
    if(grab){
      if(!this.pose || this.exit!==undefined)this.since=now;
      this.exit=undefined;
      this.pose=gripHand(grab);
      this.distance=reduced ? 0 : 19*(1-smooth((now-this.since)/slideMs));
    }else if(this.pose){
      if(this.exit===undefined){this.exit=now;this.exitDistance=this.distance;}
      const age=now-this.exit;
      if(reduced || age>=slideMs){this.clear();return;}
      this.distance=this.exitDistance+(19-this.exitDistance)*smooth(age/slideMs);
    }
  }

  layout(contacts?: Point[]): HandStamp[] {
    const pose=this.pose;
    if(!pose)return [];
    if(this.held)this.points=contacts??[];
    return this.points.map(({x,y},i)=>{
      const mirror=i===1;
      const dx=pose==='lift' ? (mirror?1:-1) : 0;
      const dy=pose==='lift' ? 1 : -1;
      return {pose,mirror,frame:0,x:Math.round(x+dx*this.distance),y:Math.round(y+dy*this.distance)};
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
