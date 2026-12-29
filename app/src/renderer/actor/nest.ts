import manifest from './nest/nest.json';
import type { ActorData, ActorFrameInstance, ActorLight, ActorTurn } from './types.js';
import type { Sleep } from '../stage/sleep.js';
import { sleepFrame, type SleepFrame } from './sleep-pose.js';
import type { GrabPlayer } from './grab.js';
import type { Point } from './pendulum.js';
import { smooth } from '../stage/petting.js';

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
  const ctx = cv.getContext('2d')!;
  ctx.drawImage(front,0,0);
  const pixels = ctx.getImageData(0,0,w,h).data;
  const edge = Array.from({ length:w }, (_,x) => {
    for (let y=0; y<h; y++) if (pixels[4*(y*w+x)+3]) return y;
    return Infinity;
  });
  return { back, front, edge };
}

let loaded: ReturnType<typeof art> | undefined;
export async function loadNest() {
  return new NestLayer(await (loaded ??= art()));
}

type Bed = { x:number; y:number; width:number; height:number };
type Grip = { offset:Point; start:Point; roll:number; follow:number };
export interface SleepImage {
  image: ImageData;
  dx: number;
  dy: number;
  bed?: Bed;
  contacts?: Point[];
  bounds?: { x:number; y:number; w:number; h:number };
}

export class NestLayer {
  private last?: SleepImage;
  private lastAt = -Infinity;
  private current?: Sleep;
  private grip?: Grip;
  private landing?: { at:number; from:Grip };

  constructor(private sprites: Awaited<ReturnType<typeof art>>) {}

  clear() {
    this.current = this.last = this.grip = this.landing = undefined;
  }

  render(data: ActorData, frame: ActorFrameInstance, sleep: Sleep, now: number, reduced: boolean,
    light?: ActorLight, player?: GrabPlayer, point: Point = player?.origin ?? this.grip?.start ??
      this.landing?.from.start ?? { x:0,y:0 }): SleepImage {
    if (this.current === sleep && !player && !this.grip && this.last && now >= this.lastAt &&
        now-this.lastAt < 62.5-1e-6) return this.last;
    this.current = sleep;
    this.lastAt = now;
    const f = sleepFrame(data,sleep,now,reduced,player?.anchor.kind === 'handL' ? 'R' : 'L');
    f.pose.mood = Math.max(0,frame.moods.indexOf(f.mood));
    let result: SleepImage;
    if (player) {
      result = { ...player.render(frame,now,point,reduced,light,undefined,f.pose) };
      this.landing = undefined;
      this.grip = { offset:{ x:result.dx+point.x, y:result.dy+point.y },
        start:player.origin, roll:player.swing.angle, follow:player.swing.follow };
    } else {
      let dx = (128-frame.W)/2+f.x, dy = (144-frame.H)/2+f.y;
      // Carry the previous pin and pendulum into the settling motion, even
      // when the nest moves under a different release point.
      if (this.grip && !reduced) this.landing = { at:now, from:this.grip };
      this.grip = undefined;
      let pose = f.pose;
      if (this.landing) {
        const { at, from } = this.landing;
        const k = reduced ? 1 : smooth((now-at)/420);
        dx = (from.offset.x-point.x)*(1-k) + dx*k;
        dy = (from.offset.y-point.y)*(1-k) + dy*k;
        const residual: ActorTurn[] = [['hips',0,from.roll*(1-k)],['head',0,from.follow*.65*(1-k)]];
        pose = { ...pose, turns:[...(pose.turns ?? []), ...residual] };
        if (k===1) this.landing = undefined;
      }
      result = { image:frame.draw(pose,light), dx:Math.round(dx), dy:Math.round(dy) };
    }
    if (f.nest) {
      const { x, y, open, squash } = f.nest;
      const height = Math.max(1,Math.round(h*open-squash));
      const width = Math.max(1,Math.round(w*open));
      const offset = player?.origin ?? point;
      result.bed = {
        x:Math.round(64+x-anchor[0]*open+offset.x-point.x),
        y:Math.round(141+y-anchor[1]*height/h+offset.y-point.y), width, height,
      };
      if (!player && !f.outside && open === 1) this.mask(data,frame,result,f,result.bed);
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
        if ((part === g.tail && depth > -3) || curl ||
          ((part === g.top || part === g.cuff || part === g.hand) && depth>14)) continue;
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

  has(x: number, y: number) {
    if (!this.last) return false;
    const { image, dx, dy } = this.last;
    const u = Math.floor(x-dx), v = Math.floor(y-dy);
    return u>=0 && v>=0 && u<image.width && v<image.height && !!image.data[(v*image.width+u)*4+3];
  }

  draw(ctx: CanvasRenderingContext2D, bed: Bed | undefined, x: number, y: number, scale: number) {
    if (!bed) return;
    ctx.imageSmoothingEnabled = false;
    for (const img of [this.sprites.back,this.sprites.front]) {
      ctx.drawImage(img,Math.round(x+bed.x*scale),Math.round(y+bed.y*scale),bed.width*scale,bed.height*scale);
    }
  }
}
