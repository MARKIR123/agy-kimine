import type { ActorPose } from './types.js';

export type SpeechBeat = 'normal' | 'stress' | 'pause';
type Mouth = 0 | 1 | 2;
export interface SpeechFrame {
  mouth: Mouth;
  fade: number;
  nod: number;
  glance: number;
  focus: number;
  key: string;
}

/** One clock per actor. All timestamps are milliseconds on the draw clock. */
export class Speech {
  private speaking = false;
  private automatic = false;
  private next = 0;
  private pauseUntil = 0;
  private openUntil = 0;
  private accent = -Infinity;
  private stressedUntil = -Infinity;
  private started = 0;
  private aside = 0;
  private direction = 1;
  private stopped?: number;
  private last: Mouth = 0;

  constructor(private random = Math.random) {}

  reset() {
    this.speaking = false;
    this.stopped = undefined;
  }

  setSpeaking(active: boolean, now: number) {
    if (active === this.speaking) return;
    this.speaking = active;
    if (!active) {
      this.last = this.shape(now);
      this.stopped = now;
      return;
    }
    this.stopped = undefined;
    this.automatic = true;
    this.next = this.openUntil = this.pauseUntil = this.started = now;
    this.accent = this.stressedUntil = -Infinity;
    this.aside = now + 1500 + 2600*this.random();
  }

  beat(kind: SpeechBeat, now: number) {
    if (!this.speaking) return;
    this.automatic = false;
    this.pulse(kind, now);
  }

  private pulse(kind: SpeechBeat, now: number) {
    if (kind === 'pause') {
      this.pauseUntil = now + 150 + 200*this.random();
      this.openUntil = now;
      this.stressedUntil = now;
      if (this.accent > now) this.accent = -Infinity;
      return;
    }
    // A burst behind punctuation starts together when the pause ends.
    const start = Math.max(now, this.pauseUntil);
    if (kind === 'stress') {
      if (start-this.accent >= 210) this.accent = start;
      this.stressedUntil = start + 100;
    } else if (start >= this.openUntil && this.random() < .14) return;
    this.openUntil = Math.max(this.openUntil, start + 90 + 70*this.random());
  }

  private shape(now: number): Mouth {
    if (now < this.pauseUntil || now >= this.openUntil) return 0;
    return now < this.stressedUntil ? 2 : 1;
  }

  sample(now: number, reduced = false): SpeechFrame | undefined {
    if (!this.speaking && this.stopped === undefined) return;
    const elapsed = this.stopped === undefined ? 0 : now-this.stopped;
    if (elapsed >= 210) {
      this.stopped = undefined;
      return;
    }
    if (this.speaking && this.automatic && now >= this.next) {
      const r = this.random();
      this.pulse(r < .12 ? 'pause' : r < .31 ? 'stress' : 'normal', now);
      this.next = Math.max(this.pauseUntil, now + 105 + 115*this.random());
    }
    const mouth = this.speaking ? this.shape(now)
      : elapsed < 40 ? this.last : elapsed < 85 && this.last ? 1 : 0;
    const fade = elapsed >= 175 ? 2 : elapsed >= 130 ? 1 : 0;
    // Normal eyelids (including blinks) are owned by the underlying pose.
    if (now > this.aside + 540) {
      this.aside = now + 2400 + 3500*this.random();
      this.direction = this.random() < .5 ? -1 : 1;
    }
    const weight = reduced ? 0 : Math.max(0,1-elapsed/130);
    const arc = (start:number, span:number) => now < start || now > start+span ? 0
      : Math.sin(Math.PI*(now-start)/span)**2 * weight;
    const nod = Math.round(3*arc(this.accent,210))/2;
    const glance = this.direction*Math.round(6*arc(this.aside,540));
    const focus = Math.round(5*weight*Math.min(1,(now-this.started)/180));
    return {mouth,fade,nod,glance,focus,key:`|say${mouth}.${fade}.${nod}.${glance}.${focus}`};
  }
}

const exclusive = new Set(['cry','hiss','yawn','laugh','shock','dizzy']);

export function speechFor(frame: SpeechFrame | undefined, pose: ActorPose, moods: readonly string[]) {
  if (!frame || exclusive.has(moods[pose.mood ?? 0]) || (pose.bristle ?? 0) >= .9) return;
  return frame;
}

/** Only called on a fresh draw pose, never on a cached sleep sample. */
export function applySpeech(pose: ActorPose, frame: SpeechFrame) {
  pose.speech = frame;
  if (frame.nod) pose.turns = [...(pose.turns ?? []), ['head',1,frame.nod]];
  const facing = (pose.yaw ?? 0)*180/Math.PI + (pose.look ?? 0);
  const adjust = Math.max(-frame.focus,Math.min(frame.focus,facing));
  pose.look = (pose.look ?? 0) - adjust + frame.glance;
}

interface FaceLayer { y:number; g:number[][]; m?:number[] }
const variants = new WeakMap<number[][],Map<number,FaceLayer>>();

// Keep the original eye grid (including thinking gaze), cheeks and brows.
// Lay the new mouth on the same curved surface and depth mask as before.
export function speechLayer(layers: Record<string,FaceLayer>, base: FaceLayer, grid: number[][],
  origin: number, frame: SpeechFrame): FaceLayer {
  let cached = variants.get(grid);
  if (!cached) variants.set(grid,cached = new Map());
  const {mouth,fade} = frame;
  const key = mouth + 3*fade;
  const hit = cached.get(key);
  if (hit) return hit;
  const src = mouth ? layers.happy : layers.smile;
  const rows = mouth === 2 ? [8,9,10,11,12] : mouth ? [8,9,11] : [10,11];
  const [left,right] = src.m!;
  const width = mouth === 1 ? 6 : mouth ? 8 : right-left+1;
  const start = mouth === 1 ? 41 : mouth ? 40 : left;
  const g = Array.from({length:Math.max(grid.length,13-base.y)},(_,i)=>
    grid[i]?.slice() ?? Array(grid[0].length).fill(-1));
  // Return columns in two stages, from the corners inwards, to avoid
  // introducing translucent colours into the indexed pixel palette.
  const keep = (x:number) => fade && Math.abs(x-44) >= 6-2*fade;
  if (base.m) for (let i=8-base.y;i<g.length;i++) {
    for (let x=base.m[0];x<=base.m[1];x++) if (!keep(x)) g[i][x-origin] = -1;
  }
  rows.forEach((row,i)=>{
    for (let x=0;x<width;x++) {
      if (keep(start+x)) continue;
      const col = left + Math.round(x*(right-left)/(width-1));
      g[10-mouth+i-base.y][start+x-origin] = src.g[row-src.y][col-origin];
    }
  });
  const layer = {y:base.y,g,m:[start,start+width-1]};
  cached.set(key,layer);
  return layer;
}
