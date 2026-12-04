import type { PuppetData } from './puppet.js';

export const BIG_CAT_ANIMS = [
  'idle',
  'doze',
  'pet_enjoy',
  'pet_annoyed',
  'hiss',
  'sulk',
  'wave_oh',
  'cheer',
  'shocked',
  'cry',
  'listen',
  'think',
  'dragged',
] as const;

export const MINI_CAT_ANIMS = [
  'walk',
  'work',
  'think',
  'wait',
  'shocked',
  'run_report',
  'leave',
  'idle',
] as const;

export type BigCatAnimName = (typeof BIG_CAT_ANIMS)[number];
export type MiniCatAnimName = (typeof MINI_CAT_ANIMS)[number];

export type PetZone =
  | 'head_l'
  | 'head_m'
  | 'head_r'
  | 'ear'
  | 'face'
  | 'chin'
  | 'belly'
  | 'tail'
  | 'body';

export interface PetZoneRect {
  zone: PetZone;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface AtlasFrame {
  x: number;
  y: number;
  w: number;
  h: number;
  ox?: number;
  oy?: number;
}

export interface AtlasAnim {
  frames: string[];
  ms: number | number[];
  loop: boolean;
  next?: string;
}

export interface AtlasRegion {
  w: number;
  h: number;
  ox: number;
  oy: number;
  rle: string;
}

export interface AtlasJson {
  image: string;
  nativeSize: { w: number; h: number };
  baseline: number;
  frames: Record<string, AtlasFrame>;
  anims: Record<string, AtlasAnim>;
  petZones?: PetZoneRect[];
  puppet?: PuppetData;
  regions?: Record<string, AtlasRegion>;
}

export class SpritePlayer {
  private readonly atlas: AtlasJson;
  private readonly img: HTMLImageElement | ImageBitmap;
  private readonly endListeners = new Set<(anim: string) => void>();
  private imageData: ImageData | null;
  private _current: string;
  private frameIndex = 0;
  private lastFrameTime: number | null = null;
  private ended = false;

  constructor(
    atlas: AtlasJson,
    img: HTMLImageElement | ImageBitmap,
    imageData?: ImageData,
  ) {
    this.atlas = atlas;
    this.img = img;
    this.imageData = imageData ?? null;
    if ('idle' in atlas.anims) {
      this._current = 'idle';
    } else {
      this._current = Object.keys(atlas.anims)[0] ?? '';
    }
  }

  get current(): string {
    return this._current;
  }

  get currentFrameIndex(): number {
    return this.frameIndex;
  }

  play(anim: string, opts?: { restart?: boolean }): void {
    if (!(anim in this.atlas.anims)) {
      throw new Error(`Unknown animation: "${anim}"`);
    }
    if (anim === this._current && !opts?.restart) {
      return;
    }
    this._current = anim;
    this.frameIndex = 0;
    this.lastFrameTime = null;
    this.ended = false;
  }

  update(now: number): void {
    const animDef = this.atlas.anims[this._current];
    if (!animDef || animDef.frames.length === 0 || this.ended) {
      return;
    }

    if (this.lastFrameTime === null) {
      this.lastFrameTime = now;
      return;
    }
    if (now < this.lastFrameTime) {
      this.lastFrameTime = now;
      return;
    }

    if (animDef.loop) {
      let totalDuration = 0;
      for (let i = 0; i < animDef.frames.length; i++) {
        totalDuration += this.frameDuration(animDef, i);
      }
      if (totalDuration > 0 && now - this.lastFrameTime >= totalDuration) {
        const cycles = Math.floor((now - this.lastFrameTime) / totalDuration);
        this.lastFrameTime += cycles * totalDuration;
      }
    }

    while (true) {
      const dur = this.frameDuration(animDef, this.frameIndex);
      if (now - this.lastFrameTime < dur) {
        break;
      }
      this.lastFrameTime += dur;

      if (this.frameIndex + 1 < animDef.frames.length) {
        this.frameIndex += 1;
      } else if (animDef.loop) {
        this.frameIndex = 0;
      } else {
        const finishedAnim = this._current;
        if (animDef.next && animDef.next in this.atlas.anims) {
          this._current = animDef.next;
          this.frameIndex = 0;
          this.lastFrameTime = now;
          this.ended = false;
        } else {
          this.frameIndex = animDef.frames.length - 1;
          this.lastFrameTime = now;
          this.ended = true;
        }
        this.emitEnd(finishedAnim);
        break;
      }
    }
  }

  draw(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    scale: number,
    flip = false,
  ): void {
    const frame = this.currentFrame();
    if (!frame) {
      return;
    }

    const ox = frame.ox ?? 0;
    const oy = frame.oy ?? 0;

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    if (flip) {
      ctx.translate(x + this.atlas.nativeSize.w * scale, y);
      ctx.scale(-1, 1);
      ctx.drawImage(
        this.img,
        frame.x,
        frame.y,
        frame.w,
        frame.h,
        ox * scale,
        oy * scale,
        frame.w * scale,
        frame.h * scale,
      );
    } else {
      ctx.drawImage(
        this.img,
        frame.x,
        frame.y,
        frame.w,
        frame.h,
        x + ox * scale,
        y + oy * scale,
        frame.w * scale,
        frame.h * scale,
      );
    }
    ctx.restore();
  }

  alphaAt(px: number, py: number): number {
    if (!Number.isFinite(px) || !Number.isFinite(py)) {
      return 0;
    }
    const frame = this.currentFrame();
    if (!frame) {
      return 0;
    }
    const fx = Math.floor(px) - (frame.ox ?? 0);
    const fy = Math.floor(py) - (frame.oy ?? 0);
    if (fx < 0 || fy < 0 || fx >= frame.w || fy >= frame.h) {
      return 0;
    }
    const data = this.getImageData();
    if (!data) {
      return 0;
    }
    const ax = frame.x + fx;
    const ay = frame.y + fy;
    if (ax < 0 || ay < 0 || ax >= data.width || ay >= data.height) {
      return 0;
    }
    return data.data[(ay * data.width + ax) * 4 + 3] ?? 0;
  }

  onEnd(cb: (anim: string) => void): void {
    this.endListeners.add(cb);
  }

  private currentFrame(): AtlasFrame | null {
    const animDef = this.atlas.anims[this._current];
    if (!animDef || animDef.frames.length === 0) {
      return null;
    }
    const frameName =
      animDef.frames[Math.min(this.frameIndex, animDef.frames.length - 1)];
    return this.atlas.frames[frameName] ?? null;
  }

  private frameDuration(anim: AtlasAnim, index: number): number {
    if (typeof anim.ms === 'number') {
      return Math.max(1, anim.ms);
    }
    const raw = anim.ms[index] ?? anim.ms[anim.ms.length - 1] ?? 100;
    return Math.max(1, raw);
  }

  private emitEnd(anim: string): void {
    for (const cb of [...this.endListeners]) {
      cb(anim);
    }
  }

  private getImageData(): ImageData | null {
    if (this.imageData) {
      return this.imageData;
    }
    const w = this.getImageWidth();
    const h = this.getImageHeight();
    if (w <= 0 || h <= 0) {
      return null;
    }

    if (
      typeof document !== 'undefined' &&
      typeof document.createElement === 'function'
    ) {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(this.img, 0, 0);
        this.imageData = ctx.getImageData(0, 0, w, h);
        return this.imageData;
      }
    }

    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(this.img, 0, 0);
        this.imageData = ctx.getImageData(0, 0, w, h);
        return this.imageData;
      }
    }

    return null;
  }

  private getImageWidth(): number {
    if ('naturalWidth' in this.img && this.img.naturalWidth > 0) {
      return this.img.naturalWidth;
    }
    return this.img.width ?? 0;
  }

  private getImageHeight(): number {
    if ('naturalHeight' in this.img && this.img.naturalHeight > 0) {
      return this.img.naturalHeight;
    }
    return this.img.height ?? 0;
  }
}
