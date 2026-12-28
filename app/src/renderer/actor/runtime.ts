import { applyBodyDeform, type BodyDeform } from '../pixelfx/pipeline.js';
import {
  ACTOR_BASELINE,
  ACTOR_NATIVE_H,
  ACTOR_NATIVE_W,
  Actor3dController,
  bigNativeToActor,
  isActor3dSupportedAnim,
  type Actor3dFrameInput,
  type ActorAlignment,
} from './controller.js';
import type { ActorData, ActorFrameInstance } from './types.js';

export type Actor3dStatus = 'idle' | 'loading' | 'ready' | 'failed';

export interface Actor3dRuntimeDrawParams extends Actor3dFrameInput {
  ctx: CanvasRenderingContext2D;
  /** Big Cat top-left in stage canvas pixels (same x, y passed to drawBigCat). */
  x: number;
  y: number;
  scale: number;
  alignment: ActorAlignment;
  bodyDeform: BodyDeform;
}

/**
 * Lazy-loaded runtime wrapper around `live.js` + `frame.js` + `moves.js` + `actor.json`.
 * Never loads the 3.1 MB actor data until `ensureLoaded()` is triggered by turning
 * the experimental 3D setting on. On any WebGL2 / EXT_color_buffer_float / load / draw
 * failure, logs once and gracefully falls back to the 2D atlas.
 */
export class Actor3dRuntime {
  readonly controller: Actor3dController;

  private status: Actor3dStatus = 'idle';
  private frame: ActorFrameInstance | null = null;
  private loadPromise: Promise<void> | null = null;
  private lastError: string | null = null;

  private offscreenCanvas: HTMLCanvasElement | null = null;
  private offscreenCtx: CanvasRenderingContext2D | null = null;
  private deformCanvas: HTMLCanvasElement | null = null;
  private deformCtx: CanvasRenderingContext2D | null = null;
  private deformImageData: ImageData | null = null;
  private deformTemp = new Uint8ClampedArray(0);
  private outlineScratch = new Uint8Array(0);

  constructor(controller = new Actor3dController()) {
    this.controller = controller;
  }

  get state(): Actor3dStatus {
    return this.status;
  }

  get errorMessage(): string | null {
    return this.lastError;
  }

  get isReady(): boolean {
    return this.status === 'ready' && this.frame !== null;
  }

  get frameInstance(): ActorFrameInstance | null {
    return this.frame;
  }

  ensureLoaded(): void {
    if (this.status !== 'idle') return;
    this.status = 'loading';
    this.loadPromise = this.load().catch((err: unknown) => {
      this.fail('Failed to initialize 3D actor renderer', err);
    });
  }

  whenReady(): Promise<boolean> {
    if (this.status === 'ready') return Promise.resolve(true);
    if (this.status === 'failed') return Promise.resolve(false);
    if (!this.loadPromise) {
      this.ensureLoaded();
    }
    return (this.loadPromise ?? Promise.resolve()).then(() => this.isReady);
  }

  /**
   * Attempt to draw Big Cat with the 3D live renderer.
   * Returns `true` if drawn by 3D renderer, or `false` if caller should fall back to 2D atlas.
   */
  draw(params: Actor3dRuntimeDrawParams): boolean {
    if (!isActor3dSupportedAnim(params.anim)) {
      return false;
    }
    if (this.status === 'idle') {
      this.ensureLoaded();
      return false;
    }
    if (this.status !== 'ready' || !this.frame) {
      return false;
    }

    const w = this.frame.W || ACTOR_NATIVE_W;
    const h = this.frame.H || ACTOR_NATIVE_H;
    this.ensureCanvases(w, h);
    if (!this.offscreenCanvas || !this.offscreenCtx) {
      this.fail('Failed to acquire 2D canvas for 3D actor blit', null);
      return false;
    }

    let rendered: { image: ImageData; redrawn: boolean };
    try {
      rendered = this.controller.render(this.frame, params);
    } catch (err: unknown) {
      this.fail('3D actor draw failed at runtime', err);
      return false;
    }

    if (rendered.redrawn) {
      this.offscreenCtx.putImageData(rendered.image, 0, 0);
    }

    const { ctx, x, y, scale, alignment, bodyDeform, reducedMotion } = params;
    const dstX = Math.round(x + alignment.offsetX * scale);
    const dstY = Math.round(y + alignment.offsetY * scale);
    const dstW = w * scale;
    const dstH = h * scale;

    const hasDeform =
      !reducedMotion &&
      (bodyDeform.squashRows !== 0 || bodyDeform.shearPerRow !== 0);

    let sourceCanvas: HTMLCanvasElement = this.offscreenCanvas;
    if (hasDeform && this.deformCanvas && this.deformCtx && this.deformImageData) {
      const shiftedDeform: BodyDeform = {
        squashRows: bodyDeform.squashRows,
        shearPerRow: bodyDeform.shearPerRow,
        pivotRow: bodyDeform.pivotRow - alignment.offsetY,
      };
      applyBodyDeform(
        rendered.image.data,
        w,
        h,
        this.deformImageData.data,
        shiftedDeform,
        {
          baseline: ACTOR_BASELINE,
          padTop: 0,
          outlineScratch: this.outlineScratch,
          tempBuffer: this.deformTemp,
        },
      );
      this.deformCtx.putImageData(this.deformImageData, 0, 0);
      sourceCanvas = this.deformCanvas;
    }

    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(sourceCanvas, 0, 0, w, h, dstX, dstY, dstW, dstH);
    return true;
  }

  /** Pixel-accurate hit test in Big Cat native coordinates using `her.has(x, y)`. */
  has(bigNativeX: number, bigNativeY: number, alignment: ActorAlignment): boolean | null {
    if (!this.isReady || !this.frame || !this.controller.currentImage) {
      return null;
    }
    const { x, y } = bigNativeToActor(bigNativeX, bigNativeY, alignment);
    return this.frame.has(x, y);
  }

  private async load(): Promise<void> {
    // Load classic global scripts in order (CSP script-src 'self', zero eval/CDN).
    await import('./live.js');
    await import('./frame.js');
    await import('./moves.js');

    if (typeof window.ActorFrame !== 'function') {
      throw new Error('window.ActorFrame was not registered by frame.js');
    }

    const actorMod = (await import('./actor.json')) as unknown as { default: ActorData };
    const actorData = actorMod.default;
    if (!actorData || typeof actorData !== 'object') {
      throw new Error('Failed to load actor.json data');
    }

    const instance = await window.ActorFrame(actorData);
    this.frame = instance;
    this.status = 'ready';
    console.info(
      `[actor3d] Ready (${instance.W}x${instance.H}, moods: ${instance.moods.join(', ')})`,
    );
  }

  private ensureCanvases(w: number, h: number): void {
    if (!this.offscreenCanvas) {
      this.offscreenCanvas = document.createElement('canvas');
      this.offscreenCanvas.width = w;
      this.offscreenCanvas.height = h;
      this.offscreenCtx = this.offscreenCanvas.getContext('2d');
    } else if (this.offscreenCanvas.width !== w || this.offscreenCanvas.height !== h) {
      this.offscreenCanvas.width = w;
      this.offscreenCanvas.height = h;
    }

    if (!this.deformCanvas) {
      this.deformCanvas = document.createElement('canvas');
      this.deformCanvas.width = w;
      this.deformCanvas.height = h;
      this.deformCtx = this.deformCanvas.getContext('2d');
      this.deformImageData = this.deformCtx ? this.deformCtx.createImageData(w, h) : null;
    } else if (this.deformCanvas.width !== w || this.deformCanvas.height !== h) {
      this.deformCanvas.width = w;
      this.deformCanvas.height = h;
      this.deformImageData = this.deformCtx ? this.deformCtx.createImageData(w, h) : null;
    }

    const pixels = w * h;
    const bytes = pixels * 4;
    if (this.deformTemp.length !== bytes) {
      this.deformTemp = new Uint8ClampedArray(bytes);
    }
    if (this.outlineScratch.length !== pixels) {
      this.outlineScratch = new Uint8Array(pixels);
    }
  }

  private fail(context: string, err: unknown): void {
    const detail = err instanceof Error ? err.message : err ? String(err) : '';
    this.lastError = detail ? `${context}: ${detail}` : context;
    this.status = 'failed';
    this.frame = null;
    this.controller.invalidateCache();
    console.error(`[actor3d] ${this.lastError}; falling back to 2D atlas.`, err ?? '');
  }
}
