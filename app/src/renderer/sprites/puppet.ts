import type { PixelPipeline } from '../pixelfx/pipeline.js';
import type { AtlasFrame, AtlasJson } from './atlas.js';

export type PuppetSlotName = 'eyes' | 'mouth' | 'blush' | 'ears' | 'tail' | 'fx';
export type PuppetLayerName = 'base' | PuppetSlotName | string;

export interface PuppetBaseDef {
  frames: string[];
  ms: number;
  headOffset: [number, number][];
}

export interface PuppetPartDef {
  anchor: [number, number];
}

export interface PuppetPad {
  l: number;
  t: number;
  r: number;
  b: number;
}

export interface PuppetRig {
  canvas: { w: number; h: number };
  pad?: PuppetPad;
  base: Record<string, PuppetBaseDef>;
  layers: PuppetLayerName[];
  headSlots: string[];
  parts: Record<string, PuppetPartDef>;
  defaults: Record<string, string | null>;
}

export interface PuppetShake {
  axis: 'x' | 'y';
  amp: number;
  periodMs: number;
}

export interface PuppetKey {
  t: number;
  eyes?: string | null;
  mouth?: string | null;
  blush?: string | null;
  ears?: string | null;
  tail?: string | null;
  fx?: string | null;
  dx?: number;
  dy?: number;
  shake?: PuppetShake | null;
  [slot: string]: unknown;
}

export interface PuppetAnim {
  base: string;
  loop: boolean;
  durationMs: number;
  keys: PuppetKey[];
}

export interface PuppetData {
  rig: PuppetRig;
  anims: Record<string, PuppetAnim>;
}

export interface PuppetDrawItem {
  frame: string;
  x: number;
  y: number;
}

export type PuppetDrawList = PuppetDrawItem[];

const warnedMissingParts = new Set<string>();

function isDevEnvironment(): boolean {
  try {
    const metaEnv = (import.meta as unknown as { env?: { DEV?: boolean } }).env;
    if (metaEnv && typeof metaEnv.DEV === 'boolean') {
      return metaEnv.DEV;
    }
  } catch {
    // Fallback below
  }
  return typeof process !== 'undefined' && process.env?.NODE_ENV !== 'production';
}

export function warnMissingPartOnce(partKey: string): void {
  if (warnedMissingParts.has(partKey)) {
    return;
  }
  warnedMissingParts.add(partKey);
  if (isDevEnvironment()) {
    console.warn(`[puppet] Missing part "${partKey}"; skipping slot.`);
  }
}

export function resetMissingPartWarnings(): void {
  warnedMissingParts.clear();
}

const RESERVED_KEY_FIELDS = new Set(['t', 'dx', 'dy', 'shake']);

/**
 * Pure timeline evaluator for layered pixel puppets.
 *
 * Returns an ordered bottom-to-top draw list of `{ frame, x, y }` entries in
 * integer native-pixel coordinates:
 * - Carries forward slot values, dx/dy, and shake from previous keyframes (initial
 *   slot values come from `rig.defaults`, dx/dy default to 0).
 * - Adds `headOffset[breathFrameIndex]` for slots listed in `rig.headSlots`.
 * - Evaluates `shake` as an integer square wave (±amp) with period `periodMs`.
 * - Omits slots whose active value is `null` or `undefined`.
 * - Skips parts absent from `rig.parts` without throwing and warns once in dev.
 */
export function evalPuppet(
  rig: PuppetRig,
  anim: PuppetAnim,
  tMs: number,
  breathFrameIndex: number,
): PuppetDrawList {
  const duration = Math.max(0, anim.durationMs);
  let evalT: number;
  if (anim.loop && duration > 0) {
    evalT = ((tMs % duration) + duration) % duration;
  } else {
    evalT = Math.max(0, Math.min(tMs, duration));
  }

  // Initialize slot state from rig.defaults
  const slotState: Record<string, string | null> = {};
  for (const [slot, val] of Object.entries(rig.defaults)) {
    slotState[slot] = val ?? null;
  }

  let dx = 0;
  let dy = 0;
  let activeShake: PuppetShake | null = null;
  let shakeStartMs = 0;

  // Walk keyframes in chronological order up to evalT
  const orderedKeys = anim.keys.length > 1
    ? [...anim.keys].sort((a, b) => a.t - b.t)
    : anim.keys;

  for (const key of orderedKeys) {
    if (key.t > evalT) {
      break;
    }
    for (const [field, rawVal] of Object.entries(key)) {
      if (RESERVED_KEY_FIELDS.has(field)) {
        continue;
      }
      if (rawVal === undefined) {
        continue;
      }
      slotState[field] = rawVal === null ? null : String(rawVal);
    }
    if (typeof key.dx === 'number' && Number.isFinite(key.dx)) {
      dx = Math.trunc(key.dx);
    }
    if (typeof key.dy === 'number' && Number.isFinite(key.dy)) {
      dy = Math.trunc(key.dy);
    }
    if (key.shake !== undefined) {
      if (key.shake === null) {
        activeShake = null;
      } else {
        activeShake = key.shake;
        shakeStartMs = key.t;
      }
    }
  }

  // Evaluate square-wave shake (±amp)
  let shakeX = 0;
  let shakeY = 0;
  if (
    activeShake !== null &&
    activeShake.amp !== 0 &&
    activeShake.periodMs > 0
  ) {
    const halfPeriod = activeShake.periodMs / 2;
    const elapsed = Math.max(0, evalT - shakeStartMs);
    const phase = Math.floor(elapsed / halfPeriod) % 2;
    const delta = phase === 0 ? Math.trunc(activeShake.amp) : -Math.trunc(activeShake.amp);
    if (activeShake.axis === 'x') {
      shakeX = delta;
    } else {
      shakeY = delta;
    }
  }

  const totalDx = dx + shakeX;
  const totalDy = dy + shakeY;

  const baseDef = rig.base[anim.base];
  let safeBreathIdx = 0;
  let headOx = 0;
  let headOy = 0;
  if (baseDef && baseDef.frames.length > 0) {
    const n = baseDef.frames.length;
    safeBreathIdx = ((Math.floor(breathFrameIndex) % n) + n) % n;
    const offset = baseDef.headOffset?.[safeBreathIdx];
    if (offset) {
      headOx = Math.trunc(offset[0]);
      headOy = Math.trunc(offset[1]);
    }
  }

  const headSlotSet = new Set(rig.headSlots);
  const drawList: PuppetDrawList = [];

  for (const layer of rig.layers) {
    if (layer === 'base') {
      if (!baseDef || baseDef.frames.length === 0) {
        warnMissingPartOnce(`base/${anim.base}`);
        continue;
      }
      const frameId = baseDef.frames[safeBreathIdx];
      drawList.push({
        frame: `base/${frameId}`,
        x: totalDx,
        y: totalDy,
      });
      continue;
    }

    const partName = slotState[layer];
    if (partName === null || partName === undefined) {
      continue;
    }

    const partKey = `${layer}/${partName}`;
    const partDef = rig.parts[partKey];
    if (!partDef) {
      warnMissingPartOnce(partKey);
      continue;
    }

    const isHead = headSlotSet.has(layer);
    const px = Math.trunc(partDef.anchor[0]) + (isHead ? headOx : 0) + totalDx;
    const py = Math.trunc(partDef.anchor[1]) + (isHead ? headOy : 0) + totalDy;
    drawList.push({
      frame: `part/${partKey}`,
      x: px,
      y: py,
    });
  }

  return drawList;
}

/**
 * Layered pixel-puppet player matching `SpritePlayer`'s public API.
 * Composites layers onto an integer native-pixel canvas before nearest-neighbor
 * upscaling onto the stage canvas.
 */
export class PuppetPlayer {
  private readonly atlas: AtlasJson;
  private readonly puppet: PuppetData;
  private readonly img: HTMLImageElement | ImageBitmap;
  private readonly endListeners = new Set<(anim: string) => void>();
  private imageData: ImageData | null;
  private nativeCanvas: HTMLCanvasElement | null = null;
  private nativeCtx: CanvasRenderingContext2D | null = null;
  private pipeline: PixelPipeline | null = null;

  private _current: string;
  private animStartTime: number | null = null;
  private breathStartTime: number | null = null;
  private elapsedMs = 0;
  private breathFrameIndex = 0;
  private ended = false;
  private forceLoop = false;

  constructor(
    atlas: AtlasJson,
    img: HTMLImageElement | ImageBitmap,
    imageData?: ImageData,
    pipeline?: PixelPipeline | null,
  ) {
    if (!atlas.puppet) {
      throw new Error('AtlasJson is missing required "puppet" definition');
    }
    this.atlas = atlas;
    this.puppet = atlas.puppet;
    this.img = img;
    this.imageData = imageData ?? null;
    this.pipeline = pipeline ?? null;
    if ('idle' in this.puppet.anims) {
      this._current = 'idle';
    } else {
      this._current = Object.keys(this.puppet.anims)[0] ?? '';
    }
  }

  setPipeline(pipeline: PixelPipeline | null): void {
    this.pipeline = pipeline;
  }

  get current(): string {
    return this._current;
  }

  get currentFrameIndex(): number {
    return this.breathFrameIndex;
  }

  play(anim: string, opts?: { restart?: boolean; forceLoop?: boolean }): void {
    if (!(anim in this.puppet.anims)) {
      throw new Error(`Unknown puppet animation: "${anim}"`);
    }
    const nextForceLoop = opts?.forceLoop ?? false;
    if (anim === this._current && !opts?.restart && nextForceLoop === this.forceLoop) {
      return;
    }
    // Pose sequences (base frames with their own timing) must start at frame 0;
    // only anims sharing the same base keep the breathing clock running.
    const prevBase = this.puppet.anims[this._current]?.base;
    const nextBase = this.puppet.anims[anim]?.base;
    const baseChanged = prevBase !== nextBase;
    this._current = anim;
    this.animStartTime = null;
    this.elapsedMs = 0;
    this.ended = false;
    this.forceLoop = nextForceLoop;
    if (opts?.restart || baseChanged) {
      this.breathStartTime = null;
      this.breathFrameIndex = 0;
    }
  }

  update(now: number): void {
    const animDef = this.puppet.anims[this._current];
    if (!animDef) {
      return;
    }

    if (this.animStartTime === null) {
      this.animStartTime = now;
    }
    if (this.breathStartTime === null) {
      this.breathStartTime = now;
    }

    // Advance breathing clock continuously according to rig.base[anim.base].ms
    const baseDef = this.puppet.rig.base[animDef.base];
    if (baseDef && baseDef.frames.length > 0) {
      const breathMs = Math.max(1, baseDef.ms || 650);
      const breathElapsed = Math.max(0, now - this.breathStartTime);
      this.breathFrameIndex =
        Math.floor(breathElapsed / breathMs) % baseDef.frames.length;
    } else {
      this.breathFrameIndex = 0;
    }

    const rawElapsed = Math.max(0, now - this.animStartTime);
    const shouldLoop = this.forceLoop || animDef.loop;

    if (shouldLoop) {
      this.elapsedMs = rawElapsed;
      this.ended = false;
      return;
    }

    if (this.ended) {
      this.elapsedMs = animDef.durationMs;
      return;
    }

    if (rawElapsed >= animDef.durationMs) {
      this.elapsedMs = animDef.durationMs;
      this.ended = true;
      this.emitEnd(this._current);
    } else {
      this.elapsedMs = rawElapsed;
    }
  }

  currentDrawList(): PuppetDrawList {
    const animDef = this.puppet.anims[this._current];
    if (!animDef) {
      return [];
    }
    const evalAnim = this.forceLoop && !animDef.loop
      ? { ...animDef, loop: true }
      : animDef;
    return evalPuppet(
      this.puppet.rig,
      evalAnim,
      this.elapsedMs,
      this.breathFrameIndex,
    );
  }

  draw(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    scale: number,
    flip = false,
  ): void {
    const drawList = this.currentDrawList();
    if (drawList.length === 0) {
      return;
    }

    const nw = this.atlas.nativeSize.w;
    const nh = this.atlas.nativeSize.h;
    const baseW = Math.max(nw, this.puppet.rig.canvas.w);
    const baseH = Math.max(nh, this.puppet.rig.canvas.h);
    const pad = this.puppet.rig.pad;
    const padL = Math.max(0, Math.trunc(pad?.l ?? 0));
    const padT = Math.max(0, Math.trunc(pad?.t ?? 0));
    const padR = Math.max(0, Math.trunc(pad?.r ?? 0));
    const padB = Math.max(0, Math.trunc(pad?.b ?? 0));
    const offW = baseW + padL + padR;
    const offH = baseH + padT + padB;
    const offCtx = this.getNativeContext(offW, offH);

    ctx.save();
    ctx.imageSmoothingEnabled = false;

    if (offCtx && this.nativeCanvas) {
      offCtx.clearRect(0, 0, offW, offH);
      offCtx.imageSmoothingEnabled = false;
      for (const item of drawList) {
        const af = this.resolveAtlasFrame(item.frame);
        if (!af) continue;
        const dx = Math.trunc(item.x + (af.ox ?? 0)) + padL;
        const dy = Math.trunc(item.y + (af.oy ?? 0)) + padT;
        offCtx.drawImage(this.img, af.x, af.y, af.w, af.h, dx, dy, af.w, af.h);
      }
      if (
        this.pipeline &&
        !this.pipeline.isIdentity() &&
        typeof offCtx.getImageData === 'function' &&
        typeof offCtx.putImageData === 'function'
      ) {
        const baseItem = drawList.find((item) => item.frame.startsWith('base/'));
        const frameId = baseItem?.frame ?? '';
        const imgData = offCtx.getImageData(0, 0, offW, offH);
        this.pipeline.process(frameId, imgData.data, offW, offH, imgData.data);
        offCtx.putImageData(imgData, 0, 0);
      }
      if (flip) {
        ctx.translate(x + nw * scale, y);
        ctx.scale(-1, 1);
        ctx.drawImage(
          this.nativeCanvas,
          0,
          0,
          offW,
          offH,
          -padL * scale,
          -padT * scale,
          offW * scale,
          offH * scale,
        );
      } else {
        ctx.drawImage(
          this.nativeCanvas,
          0,
          0,
          offW,
          offH,
          x - padL * scale,
          y - padT * scale,
          offW * scale,
          offH * scale,
        );
      }
    } else {
      // Fallback for headless / mock-ctx environments without a real 2D canvas
      if (flip) {
        ctx.translate(x + nw * scale, y);
        ctx.scale(-1, 1);
        for (const item of drawList) {
          const af = this.resolveAtlasFrame(item.frame);
          if (!af) continue;
          const dx = Math.trunc(item.x + (af.ox ?? 0));
          const dy = Math.trunc(item.y + (af.oy ?? 0));
          ctx.drawImage(
            this.img,
            af.x,
            af.y,
            af.w,
            af.h,
            dx * scale,
            dy * scale,
            af.w * scale,
            af.h * scale,
          );
        }
      } else {
        for (const item of drawList) {
          const af = this.resolveAtlasFrame(item.frame);
          if (!af) continue;
          const dx = Math.trunc(item.x + (af.ox ?? 0));
          const dy = Math.trunc(item.y + (af.oy ?? 0));
          ctx.drawImage(
            this.img,
            af.x,
            af.y,
            af.w,
            af.h,
            x + dx * scale,
            y + dy * scale,
            af.w * scale,
            af.h * scale,
          );
        }
      }
    }

    ctx.restore();
  }

  alphaAt(px: number, py: number): number {
    if (!Number.isFinite(px) || !Number.isFinite(py)) {
      return 0;
    }
    const drawList = this.currentDrawList();
    if (drawList.length === 0) {
      return 0;
    }
    const data = this.getImageData();
    if (!data) {
      return 0;
    }

    const ix = Math.floor(px);
    const iy = Math.floor(py);

    // Check top-to-bottom so the highest opaque layer wins
    for (let i = drawList.length - 1; i >= 0; i--) {
      const item = drawList[i];
      const af = this.atlas.frames[item.frame];
      if (!af) continue;
      const fx = ix - Math.trunc(item.x + (af.ox ?? 0));
      const fy = iy - Math.trunc(item.y + (af.oy ?? 0));
      if (fx < 0 || fy < 0 || fx >= af.w || fy >= af.h) {
        continue;
      }
      const ax = af.x + fx;
      const ay = af.y + fy;
      if (ax < 0 || ay < 0 || ax >= data.width || ay >= data.height) {
        continue;
      }
      const alpha = data.data[(ay * data.width + ax) * 4 + 3] ?? 0;
      if (alpha > 0) {
        return alpha;
      }
    }
    return 0;
  }

  onEnd(cb: (anim: string) => void): void {
    this.endListeners.add(cb);
  }

  private resolveAtlasFrame(frameKey: string): AtlasFrame | null {
    const af = this.atlas.frames[frameKey];
    if (!af) {
      warnMissingPartOnce(frameKey);
      return null;
    }
    return af;
  }

  private emitEnd(anim: string): void {
    for (const cb of [...this.endListeners]) {
      cb(anim);
    }
  }

  private getNativeContext(w: number, h: number): CanvasRenderingContext2D | null {
    if (w <= 0 || h <= 0) return null;
    if (
      this.nativeCanvas &&
      this.nativeCtx &&
      this.nativeCanvas.width === w &&
      this.nativeCanvas.height === h
    ) {
      return this.nativeCtx;
    }
    if (
      typeof document !== 'undefined' &&
      typeof document.createElement === 'function'
    ) {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        this.nativeCanvas = canvas;
        this.nativeCtx = ctx;
        return ctx;
      }
    }
    return null;
  }

  private getImageData(): ImageData | null {
    if (this.imageData) {
      return this.imageData;
    }
    const w =
      'naturalWidth' in this.img && this.img.naturalWidth > 0
        ? this.img.naturalWidth
        : (this.img.width ?? 0);
    const h =
      'naturalHeight' in this.img && this.img.naturalHeight > 0
        ? this.img.naturalHeight
        : (this.img.height ?? 0);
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
    return null;
  }
}
