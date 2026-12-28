import { FxLayer, fxInput, loadFx } from './fx-art.js';
import { HandMotion, HeadPress, type RubPoint } from './hands.js';
import { loadHands, drawHands, DEFAULT_HAND_COLOR } from './hand-art.js';
import { GrabPlayer, type GrabImage } from './grab.js';
import { pick, GRAB_SIZE, type Anchor } from './pickup.js';
import type { Point } from './pendulum.js';
import { applyBodyDeform, type BodyDeform } from '../pixelfx/pipeline.js';
import {
  ACTOR_BASELINE,
  ACTOR_NATIVE_H,
  ACTOR_NATIVE_W,
  Actor3dController,
  bigNativeToActor,
  isActor3dSupportedAnim,
  mapLightStateToActorLight,
  type Actor3dFrameInput,
  type ActorAlignment,
} from './controller.js';
import { DEFAULT_ACTOR_PX } from './moves-ext.js';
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
  grabPoint?: Point;
  rubPoint?: RubPoint;
}

const actorJsonLoaders = import.meta.glob<ActorData>('./actor.json', {
  import: 'default',
});

export interface Actor3dRuntimeDeps {
  loadScripts?: () => Promise<void>;
  loadActorData?: () => Promise<ActorData | null>;
}

/**
 * Lazy-loaded runtime wrapper around `live.js` + `frame.js` + `moves.js` + `actor.json`.
 * Never loads the 3.1 MB actor data until `ensureLoaded()` is triggered by turning
 * the experimental 3D setting on. Uses `import.meta.glob` so missing gitignored
 * `actor.json` never breaks typecheck or build; on any WebGL2 / EXT_color_buffer_float /
 * missing asset / draw failure, logs once and gracefully falls back to the 2D atlas.
 */
export class Actor3dRuntime {
  readonly controller: Actor3dController;
  private readonly deps: Actor3dRuntimeDeps;

  private status: Actor3dStatus = 'idle';
  private frame: ActorFrameInstance | null = null;
  private data?: ActorData;
  private wide?: ActorFrameInstance;
  private player?: GrabPlayer;
  readonly fx = new FxLayer();
  readonly hands = new HandMotion();
  private readonly headPress = new HeadPress();
  private artReady = false;
  private hanging?: GrabImage;
  private actorPx = DEFAULT_ACTOR_PX;
  private loadPromise: Promise<void> | null = null;
  private lastError: string | null = null;

  private offscreenCanvas: HTMLCanvasElement | null = null;
  private offscreenCtx: CanvasRenderingContext2D | null = null;
  private deformCanvas: HTMLCanvasElement | null = null;
  private deformCtx: CanvasRenderingContext2D | null = null;
  private deformImageData: ImageData | null = null;
  private deformTemp = new Uint8ClampedArray(0);
  private outlineScratch = new Uint8Array(0);

  constructor(
    controller = new Actor3dController(),
    deps: Actor3dRuntimeDeps = {},
  ) {
    this.controller = controller;
    this.deps = deps;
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

  get shadowHeightDots(): number {
    return this.controller.currentQuantized?.shadowHeightDots ?? 0;
  }

  get grabbing() { return !!this.player; }
  get released() { return this.player?.released ?? false; }
  get shaken() { return this.player?.swing.dizzy ?? false; }
  get grabbedTail() { return this.player?.anchor.kind === 'tail'; }
  get grabBounds() { return this.hanging?.bounds; }

  capture(point: Point, alignment: ActorAlignment): Anchor | null {
    if (!this.frame || !this.data || !this.wide) return null;
    const dx = this.hanging?.dx ?? 0, dy = this.hanging?.dy ?? 0;
    const a = pick(this.data,this.hanging ? this.wide : this.frame,{
      x:point.x-alignment.offsetX-dx, y:point.y-alignment.offsetY-dy,
    });
    return a && { ...a, x:a.x+dx, y:a.y+dy, origin:{x:dx,y:dy} };
  }

  beginGrab(a: Anchor, now: number, cursor: Point) {
    if (this.data && this.wide) this.player = new GrabPlayer(this.data,a,now,cursor);
  }

  releaseGrab(now: number) {
    const shift=this.player?.release(now);
    if(shift)this.hands.shift(shift);
    return shift;
  }

  endGrab() {
    if (!this.player) return;
    this.controller.reset(this.player.fur);
    this.player = this.hanging = undefined;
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
    if (!this.player && !isActor3dSupportedAnim(params.anim)) {
      this.fx.clear();
      this.hands.clear();
      this.headPress.clear();
      return false;
    }
    if (this.status === 'idle') {
      this.ensureLoaded();
      return false;
    }
    if (this.status !== 'ready' || !this.frame) {
      return false;
    }

    if (this.artReady && DEFAULT_HAND_COLOR !== 'off') {
      this.hands.update(params.now,this.player && !this.released ? this.player.anchor.kind : undefined,
        params.reducedMotion);
    }
    const touch = this.headPress.update(params.now,this.player ? undefined : params.rubPoint,params.reducedMotion);
    const target = this.player && this.wide ? this.wide : this.frame;
    const w = target.W || ACTOR_NATIVE_W;
    const h = target.H || ACTOR_NATIVE_H;
    this.ensureCanvases(w, h);
    if (!this.offscreenCanvas || !this.offscreenCtx) {
      this.fail('Failed to acquire 2D canvas for 3D actor blit', null);
      return false;
    }

    let rendered: { image: ImageData; redrawn: boolean };
    try {
      if (this.player) {
        const light = mapLightStateToActorLight(params.light,params.bigNativeSize,params.bigLightPad);
        this.hanging = this.player.render(target,params.now,params.grabPoint ?? { x:0, y:0 },
          params.reducedMotion,light);
        rendered = this.hanging;
      } else {
        rendered = this.controller.render(this.frame, {
          ...params, touch, moods: this.frame.moods, px: this.actorPx,
        });
      }
    } catch (err: unknown) {
      this.fail('3D actor draw failed at runtime', err);
      return false;
    }

    if (rendered.redrawn) {
      this.offscreenCtx.putImageData(rendered.image, 0, 0);
    }

    const { ctx, x, y, scale, alignment, bodyDeform, reducedMotion } = params;
    const dstX = Math.round(x + (alignment.offsetX + (this.hanging?.dx ?? 0)) * scale);
    const dstY = Math.round(y + (alignment.offsetY + (this.hanging?.dy ?? 0)) * scale);
    const dstW = w * scale;
    const dstH = h * scale;

    const hasDeform = !this.player &&
      !reducedMotion &&
      (bodyDeform.squashRows !== 0 || bodyDeform.shearPerRow !== 0);

    let shiftedDeform: BodyDeform | undefined;
    let sourceCanvas: HTMLCanvasElement = this.offscreenCanvas;
    if (hasDeform && this.deformCanvas && this.deformCtx && this.deformImageData) {
      shiftedDeform = {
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
    const stamps=this.hands.layout(this.hanging?.contacts);
    const ox=Math.round(x+alignment.offsetX*scale), oy=Math.round(y+alignment.offsetY*scale);
    drawHands(ctx,stamps,'back',ox,oy,scale);
    ctx.drawImage(sourceCanvas, 0, 0, w, h, dstX, dstY, dstW, dstH);
    drawHands(ctx,stamps,'front',ox,oy,scale);
    if(this.data)this.fx.draw(ctx,this.data,target,shiftedDeform ? this.deformImageData! : rendered.image,{
      ...fxInput(params.now,this.controller,this.player),reduced:reducedMotion,
      rubbing:params.impatience!==undefined,impatience:params.impatience,
    },stamps,ox,oy,scale,this.hanging?.dx,this.hanging?.dy,shiftedDeform);
    return true;
  }

  /** Pixel-accurate hit test in Big Cat native coordinates using `her.has(x, y)`. */
  has(bigNativeX: number, bigNativeY: number, alignment: ActorAlignment): boolean | null {
    if (this.hanging && this.wide) {
      return this.wide.has(Math.floor(bigNativeX-alignment.offsetX-this.hanging.dx),
        Math.floor(bigNativeY-alignment.offsetY-this.hanging.dy));
    }
    if (!this.isReady || !this.frame || !this.controller.currentImage) {
      return null;
    }
    const { x, y } = bigNativeToActor(bigNativeX, bigNativeY, alignment);
    return this.frame.has(x, y);
  }

  private async load(): Promise<void> {
    const actorData = this.deps.loadActorData
      ? await this.deps.loadActorData()
      : await this.loadBundledActorData();
    if (!actorData || typeof actorData !== 'object') {
      throw new Error('Actor asset missing: app/src/renderer/actor/actor.json');
    }

    // Load classic global scripts in order (CSP script-src 'self', zero eval/CDN).
    if (this.deps.loadScripts) {
      await this.deps.loadScripts();
    } else {
      await import('./live.js');
      await import('./frame.js');
      await import('./moves.js');
    }

    if (typeof window.ActorFrame !== 'function') {
      throw new Error('window.ActorFrame was not registered by frame.js');
    }

    const instance = await window.ActorFrame(actorData);
    this.actorPx =
      typeof actorData.px === 'number' && Number.isFinite(actorData.px) && actorData.px > 0
        ? actorData.px
        : DEFAULT_ACTOR_PX;
    this.frame = instance;
    this.data = actorData;
    // Warm the independent swing surface only in 3D mode. A missing second
    // WebGL context should never disable the regular actor.
    if (instance.sample) {
      try {
        this.wide = await window.ActorFrame(actorData,GRAB_SIZE);
      } catch (error) {
        console.warn('[actor3d] Large grab surface unavailable',error);
      }
    }
    if (instance.sample) {
      try {
        void loadFx();
        await loadHands();
        this.artReady = true;
      } catch (error) {
        console.warn('[actor3d] Hand sprites unavailable',error);
      }
    }
    this.status = 'ready';
    console.info(
      `[actor3d] Ready (${instance.W}x${instance.H}, moods: ${instance.moods.join(', ')})`,
    );
  }

  private async loadBundledActorData(): Promise<ActorData | null> {
    const loader = actorJsonLoaders['./actor.json'];
    if (!loader) {
      return null;
    }
    return loader();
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
    this.fx.clear();
    this.hands.clear();
    this.status = 'failed';
    this.frame = null;
    this.controller.invalidateCache();
    console.error(`[actor3d] ${this.lastError}; falling back to 2D atlas.`, err ?? '');
  }
}
