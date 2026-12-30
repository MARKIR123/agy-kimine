import { Cadence, FPS } from './cadence.js';
import { applySpeech, speechFor, type SpeechFrame } from './speech.js';
import { motionLength, rollMotion } from './library.js';
import { durationMs } from './clip.js';
import { screenPixel, visiblePixel } from './placement.js';
import manifest from './nest/nest.json';
import type { ActorData, ActorFrameInstance, ActorLight, ActorTurn } from './types.js';
import type { Sleep } from '../stage/sleep.js';
import { sleepFrame, type SleepFrame } from './sleep-pose.js';
import type { GrabPlayer } from './grab.js';
import type { Point } from './pendulum.js';
import { smooth } from '../stage/petting.js';
import { project } from './pickup.js';
import { SleepPhysics } from './sleep-physics.js';

const files = import.meta.glob<string>('./nest/*.png',{ query:'?inline', import:'default', eager:true });
const { w, h, anchor } = manifest;

async function decode(file: string) {
  const img = new Image();
  img.src = files['./nest/'+file];
  await img.decode();
  if (img.width !== w || img.height !== h) throw Error('Nest dimensions disagree');
  return img;
}

async function art() {
  const [back, front] = await Promise.all([decode('nest_back.png'), decode('nest_front.png')]);
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d',{willReadFrequently:true})!;
  ctx.drawImage(front,0,0);
  const pixels = ctx.getImageData(0,0,w,h).data;
  const edge = Array.from({ length:w }, (_,x) => {
    for (let y=0; y<h; y++) if (pixels[4*(y*w+x)+3]) return y;
    return Infinity;
  });
  ctx.clearRect(0,0,w,h);
  ctx.drawImage(back,0,0);
  ctx.drawImage(front,0,0);
  const source = ctx.getImageData(0,0,w,h);
  const rows = new Map<number,HTMLCanvasElement>([[h,cv]]);
  // Keep each column intact horizontally. At the two silhouette boundaries
  // preserve the original outline even if its one source row was skipped.
  function folded(height:number) {
    const cached=rows.get(height);
    if (cached) return cached;
    const sheet=document.createElement('canvas');
    sheet.width=w;
    sheet.height=height;
    const out=sheet.getContext('2d')!;
    const img=out.createImageData(w,height);
    const src=new Uint32Array(source.data.buffer);
    const dst=new Uint32Array(img.data.buffer);
    for (let y=0; y<height; y++) {
      const row=Math.floor((y+.5)*h/height);
      dst.set(src.subarray(row*w,(row+1)*w),y*w);
    }
    for (let x=0; x<w; x++) {
      let top=0,bottom=h-1;
      while (top<h && !src[top*w+x]) top++;
      if (top===h) continue;
      while (!src[bottom*w+x]) bottom--;
      dst[Math.floor(top*height/h)*w+x]=src[top*w+x];
      dst[Math.floor(bottom*height/h)*w+x]=src[bottom*w+x];
    }
    out.putImageData(img,0,0);
    rows.set(height,sheet);
    return sheet;
  }
  return { back,front,folded,edge,source };
}

let loaded: ReturnType<typeof art> | undefined;
export async function loadNest() {
  return new NestLayer(await (loaded ??= art()));
}

type Bed = { press?:boolean; opacity?:number; x:number; y:number; width:number; height:number; hidden:number; folded:boolean; lift:number };
type Grip = { offset:Point; start:Point; roll:number; follow:number };
export interface SleepImage {
  redrawn?:boolean;
  image: ImageData;
  dx: number;
  dy: number;
  bed?: Bed;
  contacts?: Point[];
  bounds?: { x:number; y:number; w:number; h:number };
}

export class NestLayer {
  physicsEnabled = true;
  showCollisions = false;
  private physics = new SleepPhysics();
  private enabled = true;
  private frozen?:string;
  private breathKey?:string;
  private last?: SleepImage;
  private pending?: { f:SleepFrame; dx:number; dy:number };
  readonly cadence=new Cadence();
  cadenceRate:number=FPS.active;
  private lastAt = -Infinity;
  private current?: Sleep;
  private grip?: Grip;
  private landing?: { at:number; from:Grip };

  constructor(private sprites: Awaited<ReturnType<typeof art>>) {}

  clear() {
    this.pending=this.breathKey=this.frozen=undefined;
    this.cadence.reset();
    this.physics.reset();
    this.current = this.last = this.grip = this.landing = undefined;
  }

  render(data: ActorData, frame: ActorFrameInstance, sleep: Sleep, now: number, reduced: boolean,
    light?: ActorLight, player?: GrabPlayer, point: Point = player?.origin ?? this.grip?.start ??
      this.landing?.from.start ?? { x:0,y:0 }, speech?: SpeechFrame): SleepImage {
    const enabled = this.physicsEnabled && !reduced;
    if (this.current !== sleep || now<this.lastAt) {
      this.clear();
      frame.LM.collision?.reset();
    }
    const frozen = reduced && !player && !this.grip
      ? JSON.stringify([sleep.phase,sleep.pose,light]) + (speech?.key ?? '') : undefined;
    if (frozen && frozen===this.frozen && this.last) return this.last;
    this.frozen=frozen;
    const roll = rollMotion(sleep.rolledFrom,sleep.pose);
    const quiet = !frame.LM.clothMoving && sleep.sleeping && !sleep.roused && !player && !this.grip && !this.landing &&
      now-sleep.since>450 && now-sleep.rolledAt>(roll ? durationMs(roll)+400 : 4000) &&
      (!sleep.last || now-sleep.last.at>Math.max(4200,motionLength('swat',0)+400));
    const rate = this.cadenceRate = quiet && !speech ? FPS.quiet : FPS.active;
    if (this.enabled===enabled && this.current === sleep && !player && !this.grip && this.last && now >= this.lastAt &&
        !this.cadence.due(now,rate)) return this.last;
    this.cadence.mark(now,rate);
    this.enabled=enabled;
    if (!enabled) this.physics.reset();
    this.current = sleep;
    this.lastAt = now;
    let f = sleepFrame(data,sleep,now,reduced,player?.anchor.kind === 'handL' ? 'R' : 'L');
    if (!player && this.grip && !reduced) this.landing = { at:now, from:this.grip };
    const settle = !this.landing || reduced ? 1 : smooth((now-this.landing.at)/420);
    const pin = this.landing?.from;
    const motion = player ? {x:point.x-player.origin.x,y:point.y-player.origin.y,
      roll:player.swing.angle,follow:player.swing.follow} : pin ? {
        x:(point.x-pin.start.x)*(1-settle),y:(point.y-pin.start.y)*(1-settle),
        roll:pin.roll*(1-settle),follow:pin.follow*(1-settle),
      } : undefined;
    const extra = enabled ? this.physics.step(f,sleep,now,motion) : [];
    // In a settled pose the only driver is breathing. Keep the physics clock
    // running, but reuse the entire masked frame between sub-pixel changes.
    const breathKey = quiet && !reduced && !this.showCollisions
      ? JSON.stringify([sleep.pose,enabled,light,Math.round(f.breath*5)]) + (speech?.key ?? '') : undefined;
    if (breathKey && breathKey===this.breathKey && this.last) return this.last;
    this.breathKey=breathKey;
    // The sleep clips include old ear pitch keys. Keep the authored curl
    // and ear spread, and leave pitch to the same solver as a live pickup.
    const posed=(f.pose.turns??[]).filter(([name,axis])=>
      !enabled || axis!==1 || !/^(ear|lock)[LR]$/.test(name));
    const base = {...f.pose, mood:Math.max(0,frame.moods.indexOf(f.mood)),noPhysics:!enabled,
      turns:[...posed,...extra]};
    let result: SleepImage;
    if (player) {
      this.pending=undefined;
      const held=player.render(frame,now,point,reduced,light,undefined,base,speech);
      result = {...held};
      this.landing = undefined;
      this.grip = { offset:{ x:result.dx+point.x, y:result.dy+point.y },
        start:player.origin, roll:player.swing.angle, follow:player.swing.follow };
    } else {
      let dx = (128-frame.W)/2+f.x, dy = (144-frame.H)/2+f.y;
      // Carry the previous pin and pendulum into the settling motion, even
      // when the nest moves under a different release point.
      this.grip = undefined;
      let pose:typeof f.pose = base;
      if (this.landing) {
        const { from } = this.landing;
        const k = settle;
        dx = (from.offset.x-point.x)*(1-k) + dx*k;
        dy = (from.offset.y-point.y)*(1-k) + dy*k;
        const residual: ActorTurn[] = [['hips',0,from.roll*(1-k)],['head',0,from.follow*.65*(1-k)]];
        pose = { ...pose, turns:[...(pose.turns ?? []), ...residual] };
        if (k===1) this.landing = undefined;
      }
      const floor=data.top/data.px+11+dy+(frame.H-144)/2-141;
      pose.collision={now,floor};
      const voice = speechFor(speech,pose,frame.moods);
      if (voice) applySpeech(pose,voice);
      if(breathKey)pose.loopKey=breathKey;
      if(f.nest && !f.outside && !f.beforeContact) {
        const height=Math.round(h*f.nest.open-f.nest.squash);
        pose.collision.nest={x:f.nest.x-dx+(128-frame.W)/2,z:floor+anchor[1]*height/h,height};
      }
      // Input-driven frames and the first frame after a reset stay synchronous.
      // Keep the bed, rim and wrist projection on the displayed pose as well.
      if (frame.queue && frame.present && this.last && !motion && !light && !reduced && !quiet && !speech && !this.showCollisions) {
        const previous=this.pending;
        const image=previous && frame.present();
        frame.queue(pose);
        this.pending={f,dx,dy};
        if (!previous || !image) return this.last;
        f=previous.f;
        result={image,dx:previous.dx,dy:previous.dy};
      } else {
        this.pending=undefined;
        result = { image:frame.draw(pose,light), dx, dy };
      }
    }
    if (f.nest) {
      const { x, y, open, squash, grip, reveal } = f.nest;
      const height = Math.round(h*open-squash);
      const offset = player?.origin ?? point;
      const bed:Bed = result.bed = {
        x:64+x-anchor[0]+offset.x-point.x,
        y:141+y-anchor[1]*height/h+offset.y-point.y,
        width:w, height, hidden:0, folded:open<1, lift:0,
      };
      if (grip && frame.LM.bone && f.nest.palm && !player) {
        const sign = f.nest.palm==='L' ? 1 : -1;
        const palm=project(data,frame,{joint:data.names.indexOf('fore'+f.nest.palm),
          bind:[7.45,43*sign,31].map(n=>n*data.px)});
        bed.x+=(result.dx+palm.x-64+sign*50-bed.x)*grip;
        bed.y+=(result.dy+palm.y-17-bed.y)*grip;
      } else if (grip && frame.LM.bone && !player) {
        // Pin the same seam to the posed palm through both weight shifts.
        // The back edge at column 35 is six dots below the folded top.
        const palm=project(data,frame,{joint:data.names.indexOf('foreL'),
          bind:[7.45,43,31].map(n=>n*data.px)});
        result.dx+=(Math.max(bed.x,0)+35-palm.x-result.dx)*grip*reveal;
        bed.lift=Math.min(4,Math.max(0,Math.round((bed.y+6-palm.y-result.dy)*grip)));
      }
      if (f.nest.palm) bed.opacity=reveal;
      else if (reveal<1) bed.hidden=Math.min(w,Math.max(0,Math.round(result.dx+frame.W/2-bed.x)));
      if (!player && !f.outside && open === 1) this.mask(data,frame,
        {...result,dx:0,dy:0},f,{...bed,x:Math.round(bed.x-result.dx),y:Math.round(bed.y-result.dy)});
    }
    this.last = result;
    return result;
  }

  // Rasterize the occlusion into the actor alpha, never into the picking mask
  // of the bed. The curls, cuff and tail can hang down over the front rim.
  private mask(data: ActorData, frame: ActorFrameInstance, result: SleepImage, f: SleepFrame, bed: Bed) {
    const { image, dx, dy } = result;
    const out = image.data;
    const g = data.G as Record<string,number>;
    const ink = data.tones[0][data.hex.indexOf((data.lines as { ink:string }).ink)];
    const hair = 20 - 11*f.side;
    const stride = frame.W*4;
    for (let x=0; x<w; x++) {
      const col = x+bed.x-dx;
      if (col<0 || col>=frame.W) continue;
      const top = bed.y-dy+Math.round(this.sprites.edge[x]*bed.height/h);
      for (let row=Math.max(0,top); row<frame.H; row++) {
        const k = row*stride+col*4;
        if (!out[k+3]) continue;
        const hit = frame.sample?.(col,row);
        if (!hit) continue;
        const { part, depth } = hit;
        const curl = part === g.back && depth>hair && row < top+8-6*f.prone;
        // While sitting down the paws and tail are inside the basket. A
        // depth test on individual dark trim pixels leaves detached marks.
        if (!f.entering && (curl || (part === g.tail && !f.seated && depth > -3) ||
          ((part === g.top || part === g.cuff || part === g.hand) && depth>14))) continue;
        out[k+3] = 0;
      }
    }
    // Restore one dot of outline along the freshly cut silhouette.
    for (let row=Math.max(0,bed.y-dy); row<frame.H; row++) {
      for (let col=Math.max(0,bed.x-dx); col<Math.min(frame.W,bed.x+w-dx); col++) {
        const k = row*stride+col*4;
        if (!out[k+3] || row < bed.y-dy+this.sprites.edge[col+dx-bed.x]*bed.height/h) continue;
        if (!(out[k-1] && out[k+7] && out[k-stride+3] && out[k+stride+3])) out.set(ink,k);
      }
    }
  }

  bedPixel(bed:Bed|undefined,x:number,y:number){
    if(!bed || !bed.height || bed.opacity===0)return false;
    const col=Math.floor(x-bed.x);
    if(col<bed.hidden || col>=w)return false;
    const rise=bed.folded?Math.round(bed.lift*(1-smooth((col-35)/38))):0;
    const row=Math.floor(y-bed.y+rise);
    if(row<0 || row>=bed.height)return false;
    const v=Math.floor((row+.5)*h/bed.height);
    return this.sprites.source.data[(v*w+col)*4+3]>0;
  }

  has(x: number, y: number) {
    return !!this.last && visiblePixel(this.last,x,y);
  }

  draw(ctx: CanvasRenderingContext2D, bed: Bed | undefined, x: number, y: number, scale: number) {
    if (!bed || bed.hidden>=w) return;
    ctx.imageSmoothingEnabled = false;
    const { hidden, height }=bed;
    // Keep the original two-layer raster for the small bounce during rolls.
    if (!bed.folded) {
      ctx.save();
      ctx.globalAlpha*=bed.opacity??1;
      for (const img of [this.sprites.back,this.sprites.front]) {
        if (bed.press && img===this.sprites.front) {
          // Compress only the cream under the palm, keeping the base fixed.
          for (const [start,end,down] of [[0,101,0],[101,120,1],[120,w,0]]) {
            const left=screenPixel(x+(bed.x+start)*scale), top=screenPixel(y+bed.y*scale);
            const width=(end-start)*scale;
            if (!down) ctx.drawImage(img,start,0,end-start,h,left,top,width,height*scale);
            else {
              const seam=manifest.collision.rimRow+5;
              ctx.drawImage(img,start,0,end-start,seam,left,top+scale,width,seam*scale);
              ctx.drawImage(img,start,seam,end-start,h-seam,left,top+(seam+1)*scale,width,(height-seam-1)*scale);
            }
          }
          continue;
        }
        ctx.drawImage(img,screenPixel(x+bed.x*scale),screenPixel(y+bed.y*scale),w*scale,height*scale);
      }
      ctx.restore();
      return;
    }
    const img=this.sprites.folded(height);
    for(let i=hidden;i<w;){
      const rise=(c:number)=>Math.round(bed.lift*(1-smooth((c-35)/38)));
      const up=rise(i);
      let end=i+1;
      while(end<w && rise(end)===up)end++;
      ctx.drawImage(img,i,0,end-i,height,screenPixel(x+(bed.x+i)*scale),
        screenPixel(y+(bed.y-up)*scale),(end-i)*scale,height*scale);
      i=end;
    }
  }
}
