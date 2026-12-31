import { FPS, FrameBudget } from './cadence.js';
import { Speech } from './speech.js';
export type { SpeechBeat } from './speech.js';
import { placeImage, visiblePixel } from './placement.js';
import { prepareActor } from './prepare.js';
import { HandMotion, HeadPress, type HandStamp, type RubPoint } from './hands.js';
import { GrabPlayer, type GrabImage } from './grab.js';
import { pick, GRAB_SIZE, type Anchor } from './pickup.js';
import type { Point } from './pendulum.js';
import type { NestLayer, SleepImage } from './nest.js';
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

export const MISSING_ACTOR_ASSET_PATH = 'app/src/renderer/actor/actor.json';
export const MISSING_ACTOR_ASSET_MESSAGE =
  `未找到 3D 角色模型文件 ${MISSING_ACTOR_ASSET_PATH}，已降级为 2D 显示。请将该文件放到对应路径后重启。`;

export interface Actor3dRuntimeDrawParams extends Omit<Actor3dFrameInput,'speech'> {
  ctx: CanvasRenderingContext2D;
  /** Big Cat top-left in stage canvas pixels (same x, y passed to drawBigCat). */
  x: number;
  y: number;
  scale: number;
  alignment: ActorAlignment;
  bodyDeform: BodyDeform;
  tidyBed?: SleepImage['bed'];
  carryBasket?: boolean;
  grabPoint?: Point;
  rubPoint?: RubPoint;
  interacting?: boolean;
  /** Return false when both the stage and the actor still match the last paint. */
  beginPaint?: (sameActor:boolean)=>boolean;
}

export interface Actor3dRuntimeDeps {
  loadScripts?: () => Promise<void>;
  loadActorData?: () => Promise<ActorData | null>;
}

export class Actor3dRuntime {
  /**
   * Use draw's now in ms. Call speech.setSpeaking(true, now) at the start,
   * speech.beat('normal' | 'stress' | 'pause', now) per displayed character,
   * then speech.setSpeaking(false, now). Omit beats for automatic pacing.
   */
  readonly speech = new Speech();
  readonly controller: Actor3dController;
  private readonly deps: Actor3dRuntimeDeps;

  private status: Actor3dStatus = 'idle';
  private frame: ActorFrameInstance | null = null;
  private data?: ActorData;
  private wide?: ActorFrameInstance;
  private player?: GrabPlayer;
  private session?: AbortController;
  private active = false;
  private handArt?: typeof import('./hand-art.js');
  private fxInput?: typeof import('./fx-art.js').fxInput;
  fx?: import('./fx-art.js').FxLayer;
  readonly hands = new HandMotion();
  private readonly headPress = new HeadPress();
  private hanging?: GrabImage;
  private nest?: NestLayer;
  private sleeping?: SleepImage;
  private placed?: SleepImage;
  private previousLayer?: string;
  private basket?: SleepImage['bed'];
  private cryFade?: { canvas:HTMLCanvasElement; placed?:SleepImage; start:number };
  private budget = new FrameBudget();
  private actorPx = DEFAULT_ACTOR_PX;
  private loadPromise: Promise<void> | null = null;
  private lastError: string | null = null;
  private missingAssetPath: string | null = null;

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

  get isMissingAsset(): boolean {
    return this.missingAssetPath !== null;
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

  // The outgoing nest keeps drawing briefly after a wake-up.
  get drawingNest(){return !!this.sleeping;}
  waitingForNestSample(now:number){
    return this.sleeping && this.nest?.cadenceRate===FPS.quiet && !this.nest.cadence.due(now,FPS.quiet);
  }
  get canNest(){return this.isReady && !!this.wide && !!this.nest;}
  get grabbing() { return !!this.player; }
  get released() { return this.player?.released ?? false; }
  get shaken() { return this.player?.swing.dizzy ?? false; }
  get grabbedTail() { return this.player?.anchor.kind === 'tail'; }
  get grabBounds() { return this.placed?.bounds; }
  get sleepOffset() {
    if (this.sleeping && this.placed && !this.placed.bounds) {
      return {x:this.placed.dx+(this.placed.image.width-128)/2,y:this.placed.dy+(this.placed.image.height-144)/2};
    }
  }

  onBasket(point:Point, alignment:ActorAlignment) {
    const x=point.x-alignment.offsetX,y=point.y-alignment.offsetY;
    if(this.placed ? visiblePixel(this.placed,x,y) : this.frame?.has(x,y)) return false;
    return !!this.nest?.bedPixel(this.placed?.bed??this.basket,x,y);
  }

  capture(point: Point, alignment: ActorAlignment): Anchor | null {
    if (!this.active || !this.frame || !this.data || !this.wide) return null;
    const wide = this.placed;
    if (wide && !visiblePixel(wide,point.x-alignment.offsetX,point.y-alignment.offsetY)) return null;
    const dx = wide?.dx ?? 0, dy = wide?.dy ?? 0;
    const a = pick(this.data,wide ? this.wide : this.frame,{
      x:point.x-alignment.offsetX-dx, y:point.y-alignment.offsetY-dy,
    });
    return a && { ...a, x:a.x+dx, y:a.y+dy, origin:{x:dx+(wide && !this.player?48:0),y:dy+(wide && !this.player?40:0)} };
  }

  beginGrab(a: Anchor, now: number, cursor: Point) {
    if (this.data && this.wide) {
      this.player = new GrabPlayer(this.data,a,now,cursor);
      this.player.pickupPose = this.controller.pickupPose;
    }
  }

  releaseGrab(now: number) {
    const shift=this.player?.release(now);
    if(shift)this.hands.shift(shift);
    return shift;
  }

  endGrab() {
    if (!this.player) return;
    this.controller.reset(this.player.fur);
    this.player = this.hanging = this.placed = undefined;
  }

  ensureLoaded(): void {
    if (this.status !== 'idle') return;
    this.status = 'loading';
    this.session = new AbortController();
    const { signal } = this.session;
    this.loadPromise = this.load(signal).catch((err: unknown) => {
      if (signal.aborted) return;
      this.fail('Failed to initialize 3D actor renderer', err);
    });
  }

  whenReady(): Promise<boolean> {
    if (this.status === 'ready') return Promise.resolve(true);
    if (this.status === 'failed') return Promise.resolve(false);
    if (!this.loadPromise) {
      this.ensureLoaded();
    }
    const session = this.session;
    return this.loadPromise!.then(() => this.session === session && this.isReady);
  }

  /**
   * Attempt to draw Big Cat with the 3D live renderer.
   * Returns `true` if drawn by 3D renderer, or `false` if caller should fall back to 2D atlas.
   */
  draw(params: Actor3dRuntimeDrawParams): boolean {
    // A lift or click can cancel nesting before the next render. Keep the
    // same wide rig alive until the outgoing motion and release have settled.
    const leaving = !params.tidyBed && this.sleeping && params.sleep && (params.sleep.held || params.now-params.sleep.since<850);
    const sleep = params.sleep && (params.sleep.phase !== 'awake' || leaving) && this.nest && this.wide
      ? params.sleep : undefined;
    if (this.sleeping && !sleep) {
      this.sleeping = undefined;
      this.nest?.clear();
      this.controller.invalidateCache();
    }
    if (!sleep && !this.player && !isActor3dSupportedAnim(params.anim)) {
      this.fx?.clear();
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

    const tearful=params.anim==='cry' || params.anim==='farewell';
    if (!this.active) {
      const idle = params.anim === 'idle' || params.anim.startsWith('gaze_');
      if (!sleep && !tearful && (!idle || params.interacting || params.pet || params.restSide || params.grabPoint || params.rubPoint || params.impatience !== undefined)) {
        return false;
      }
      this.active = true;
    }

    if (this.handArt && this.handArt.DEFAULT_HAND_COLOR !== 'off') {
      this.hands.update(params.now,this.player && !this.released ? this.player.anchor.kind : undefined,
        params.reducedMotion);
    }
    const crying=tearful && !sleep;
    const player=crying ? undefined : this.player;
    const touch = this.headPress.update(params.now,this.player || crying ? undefined : params.rubPoint,params.reducedMotion);
    // Leave room above the jump and to the right of the raised tail.
    const wideMove=(params.anim==='cheer@big' || params.anim==='tidy-nest' || (params.tidyBed?.opacity??1)<1) && !params.reducedMotion && !!this.wide;
    const target = (sleep || player || wideMove) && this.wide ? this.wide : this.frame;
    const w = target.W || ACTOR_NATIVE_W;
    const h = target.H || ACTOR_NATIVE_H;
    // Sleeping and lifting use a wider, separately posed rig. Keep the
    // outgoing canvas briefly when crossing between that rig and the plea.
    if (this.offscreenCanvas && this.offscreenCanvas.width!==w &&
        (crying || this.controller.currentQuantized?.cry)) {
      this.cryFade={canvas:this.offscreenCanvas,placed:this.placed,start:params.now};
      this.offscreenCanvas=this.offscreenCtx=null;
      this.controller.reset();
    }
    if (this.cryFade && (params.reducedMotion || params.now-this.cryFade.start>=180)) this.cryFade=undefined;
    if (this.offscreenCanvas?.width!==w) this.controller.invalidateCache();
    this.ensureCanvases(w, h);
    if (!this.offscreenCanvas || !this.offscreenCtx) {
      this.fail('Failed to acquire 2D canvas for 3D actor blit', null);
      return false;
    }

    const started=performance.now();
    this.controller.cadence.ceiling=this.budget.rate;
    if(this.nest) this.nest.cadence.ceiling=this.budget.rate;
    if(this.player) this.player.cadence.ceiling=this.budget.rate;
    let rendered: { image: ImageData; redrawn: boolean };
    const speech = this.speech.sample(params.now,params.reducedMotion);
    try {
      if (sleep && this.nest && this.data) {
        const light = mapLightStateToActorLight(params.light,params.bigNativeSize,params.bigLightPad);
        const current = this.nest.render(this.data,target,sleep,params.now,params.reducedMotion,light,
          this.player,params.grabPoint,speech);
        rendered = { image:current.image, redrawn:current !== this.sleeping && current.redrawn!==false };
        this.sleeping = current;
      } else if (player) {
        const light = mapLightStateToActorLight(params.light,params.bigNativeSize,params.bigLightPad);
        this.hanging = player.render(target,params.now,params.grabPoint ?? { x:0, y:0 },
          params.reducedMotion,light,undefined,undefined,speech);
        rendered = this.hanging;
      } else {
        rendered = this.controller.render(target, {
          ...params, touch:crying ? undefined : touch, speech, moods: target.moods, px: this.actorPx,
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
    const ox=x+alignment.offsetX*scale, oy=y+alignment.offsetY*scale;
    const source = this.sleeping ?? (player ? this.hanging : wideMove ? {
      image:rendered.image,dx:(ACTOR_NATIVE_W-w)/2,dy:(ACTOR_NATIVE_H-h)/2,
    } : undefined);
    const wide = this.placed = source && placeImage(source,ox,oy,scale);
    const dstX = ox+(wide?.dx??0)*scale;
    const dstY = oy+(wide?.dy??0)*scale;
    const dstW = w * scale;
    const dstH = h * scale;

    const hasDeform = !sleep && !this.player &&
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

    const bed=params.carryBasket && this.sleeping?.bed;
    const stamps:HandStamp[]=bed ? [false,true].map(mirror=>({
      pose:'lift',mirror,frame:0,x:bed.x+(mirror?bed.width-9:9),y:bed.y+bed.height-26,
    })) : this.hands.layout(wide?.contacts);
    const paintFx=this.data && this.fx && this.fxInput && this.fx.prepare(this.data,target,
      shiftedDeform ? this.deformImageData! : rendered.image,{
        ...this.fxInput(params.now,this.controller,this.player),reduced:reducedMotion,sleep,
        rubbing:params.pet?.rubbing ?? params.impatience!==undefined,impatience:params.impatience,
      },stamps,wide?.dx,wide?.dy,shiftedDeform);
    // A cached sleeping frame includes the bed. Hands, crossfades, deformations
    // and the moving basket can change independently of the cached body.
    const layer=params.beginPaint && !hasDeform && !player && !this.cryFade && !stamps.length && !params.tidyBed
      ? JSON.stringify([dstX,dstY,dstW,dstH,this.sleeping?.bed,this.fx?.marks]) : undefined;
    const sameActor=!rendered.redrawn && layer!==undefined && layer===this.previousLayer;
    this.previousLayer=layer;
    if(params.beginPaint && !params.beginPaint(sameActor))return true;
    ctx.imageSmoothingEnabled = false;
    if(this.cryFade){
      const {canvas,placed,start}=this.cryFade;
      const k=Math.max(0,(params.now-start)/180);
      ctx.save();
      ctx.globalAlpha=1-k;
      this.nest?.draw(ctx,placed?.bed,ox,oy,scale);
      ctx.drawImage(canvas,ox+(placed?.dx??0)*scale,oy+(placed?.dy??0)*scale,canvas.width*scale,canvas.height*scale);
      ctx.globalAlpha=k;
    }
    this.basket=this.sleeping?.bed??params.tidyBed;
    this.nest?.draw(ctx,this.basket,ox,oy,scale);
    this.handArt?.drawHands(ctx,stamps,'back',ox,oy,scale);
    ctx.drawImage(sourceCanvas, 0, 0, w, h, dstX, dstY, dstW, dstH);
    this.handArt?.drawHands(ctx,stamps,'front',ox,oy,scale);
    if(this.cryFade)ctx.restore();
    paintFx?.(ctx,ox,oy,scale);
    if (rendered.redrawn) this.budget.record(params.now,performance.now()-started);
    return true;
  }

  /** Pixel-accurate hit test in Big Cat native coordinates using `her.has(x, y)`. */
  has(bigNativeX: number, bigNativeY: number, alignment: ActorAlignment): boolean | null {
    if (this.placed) {
      const x=bigNativeX-alignment.offsetX,y=bigNativeY-alignment.offsetY;
      return visiblePixel(this.placed,x,y) || !!this.nest?.bedPixel(this.placed.bed??this.basket,x,y);
    }
    if (!this.isReady || !this.frame || !this.controller.currentImage) {
      return null;
    }
    const { x, y } = bigNativeToActor(bigNativeX, bigNativeY, alignment);
    return this.frame.has(x, y) || !!this.nest?.bedPixel(this.basket,x,y);
  }

  private async load(signal: AbortSignal): Promise<void> {
    const prepared = this.deps.loadActorData
      ? this.deps.loadActorData().then(actor => ({
          actor,
          mesh: undefined,
          missingAsset: actor === null ? MISSING_ACTOR_ASSET_PATH : undefined,
        }))
      : prepareActor(signal);
    const [{ actor, mesh, missingAsset }] = await Promise.all([
      prepared,
      this.deps.loadScripts ? this.deps.loadScripts() : Promise.all([
        import('./live.js'), import('./frame.js'), import('./moves.js'),
      ]),
    ]);
    signal.throwIfAborted();
    if (missingAsset) {
      this.degradeMissingAsset(missingAsset);
      return;
    }
    if (!actor || typeof actor !== 'object') {
      throw new Error(`Invalid actor asset: ${MISSING_ACTOR_ASSET_PATH}`);
    }
    if (!window.ActorFrame) throw new Error('window.ActorFrame was not registered by frame.js');

    // Even a small canvas readback can block on cold GPU initialization.
    if (!this.deps.loadScripts) await this.loadArt(signal);
    signal.throwIfAborted();
    const options = { signal, mesh };
    const frame = await window.ActorFrame(actor, undefined, options);
    if (signal.aborted) return frame.dispose?.();
    this.frame = frame;
    this.data = actor;
    this.actorPx = Number.isFinite(actor.px) && actor.px > 0 ? actor.px : DEFAULT_ACTOR_PX;

    // The first wide draw shares the GPU queue with the small readback.
    // Keep the atlas interactive until that draw has drained as well.
    if (frame.sample) {
      try {
        const wide = await window.ActorFrame(actor, GRAB_SIZE, options);
        if (signal.aborted) return wide.dispose?.();
        this.wide = wide;
      } catch (error) {
        signal.throwIfAborted();
        console.warn('[actor3d] Large grab surface unavailable', error);
      }
    }
    this.status = 'ready';
  }

  private async loadArt(signal: AbortSignal) {
    try {
      const nest = await import('./nest.js');
      const layer = await nest.loadNest();
      if (!signal.aborted) this.nest = layer;
    } catch (error) {
      if (!signal.aborted) console.warn('[actor3d] Nest unavailable', error);
    }
    try {
      const [hands, effects] = await Promise.all([import('./hand-art.js'), import('./fx-art.js')]);
      if (signal.aborted) return;
      await Promise.all([hands.loadHands(), effects.loadFx()]);
      if (signal.aborted) return;
      this.handArt = hands;
      this.fx = new effects.FxLayer();
      this.fxInput = effects.fxInput;
    } catch (error) {
      if (!signal.aborted) console.warn('[actor3d] Optional sprites unavailable', error);
    }
  }

  dispose(): void {
    this.session?.abort();
    this.session = undefined;
    this.loadPromise = null;
    this.budget = new FrameBudget();
    this.status = 'idle';
    this.lastError = null;
    this.missingAssetPath = null;
    this.active = false;
    this.previousLayer=undefined;
    this.frame?.dispose?.();
    this.wide?.dispose?.();
    this.frame = null;
    this.wide = undefined;
    this.data = undefined;
    this.nest = this.sleeping = undefined;
    this.cryFade=undefined;
    this.player = this.hanging = this.placed = undefined;
    this.hands.clear();
    this.headPress.clear();
    this.fx?.clear();
    this.fx = undefined;
    this.fxInput = undefined;
    this.handArt = undefined;
    this.controller.reset();
    this.speech.reset();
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

  private degradeMissingAsset(assetPath: string): void {
    this.dispose();
    this.missingAssetPath = assetPath;
    this.lastError =
      assetPath === MISSING_ACTOR_ASSET_PATH
        ? MISSING_ACTOR_ASSET_MESSAGE
        : `未找到 3D 角色模型文件 ${assetPath}，已降级为 2D 显示。请将该文件放到对应路径后重启。`;
    this.status = 'failed';
    console.warn(`[actor3d] ${this.lastError}`);
  }

  private fail(context: string, err: unknown): void {
    const detail = err instanceof Error ? err.message : err ? String(err) : '';
    this.dispose();
    this.lastError = detail ? `${context}: ${detail}` : context;
    this.status = 'failed';
    console.error(`[actor3d] ${this.lastError}; falling back to 2D atlas.`, err ?? '');
  }
}
