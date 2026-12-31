// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Actor3dRuntime, type Actor3dRuntimeDrawParams } from '../src/renderer/actor/runtime.js';
import { computeActorAlignment } from '../src/renderer/actor/controller.js';
import { Petting } from '../src/renderer/stage/petting.js';
import { prepareActor } from '../src/renderer/actor/prepare.js';
import type { ActorData, ActorFrameInstance } from '../src/renderer/actor/types.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

const size = { w: 89, h: 130 };
const alignment = computeActorAlignment(size, 129);
const data = { px: 0.01 } as ActorData;
const createImageData = (width: number, height: number) =>
  ({ width, height, data: new Uint8ClampedArray(width * height * 4) }) as ImageData;
function frame() {
  return {
    W: 128, H: 144, moods: [], names: [], LM: {},
    draw: vi.fn(() => createImageData(128, 144)), dispose: vi.fn(), has: () => true,
  } as unknown as ActorFrameInstance;
}

function setup(factory: NonNullable<Window['ActorFrame']>) {
  const ctx = { drawImage: vi.fn(), putImageData: vi.fn(), createImageData } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
  const runtime = new Actor3dRuntime(undefined, {
    loadActorData: async () => data,
    loadScripts: async () => { window.ActorFrame = factory; },
  });
  const draw = (override: Partial<Actor3dRuntimeDrawParams> = {}) => runtime.draw({
    ctx, x: 40, y: 44, scale: 2, alignment, now: 100, anim: 'idle',
    reducedMotion: false, cursor: null, light: { mode: 'off', hour: 12 },
    bodyDeform: { squashRows: 0, shearPerRow: 0, pivotRow: 0 },
    bigNativeSize: size, bigLightPad: { x: 0, top: 0 }, ...override,
  });
  return { runtime, draw, ctx };
}

afterEach(() => {
  delete window.ActorFrame;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('3D cold start', () => {
  it('waits for an idle gap, then switches once and uses the established baseline', async () => {
    const small = frame();
    const { runtime, draw, ctx } = setup(async () => small);
    expect(runtime.state).toBe('idle');
    expect(draw({ anim: 'dragged' })).toBe(false);
    expect(await runtime.whenReady()).toBe(true);
    expect(draw({ anim: 'dragged' })).toBe(false);
    expect(draw({ anim: 'land_0' })).toBe(false);
    expect(draw({ anim: 'pet_enjoy' })).toBe(false);
    expect(draw({ impatience: 0 })).toBe(false);
    expect(draw({ interacting: true })).toBe(false);
    const pet = new Petting();
    pet.start(0, 'chin');
    pet.end(50);
    expect(draw({ pet })).toBe(false);
    expect(draw({ restSide: -1 })).toBe(false);
    expect(draw({ grabPoint: { x: 0, y: 1 } })).toBe(false);
    expect(runtime.has(40, 40, alignment)).toBeNull();
    expect(ctx.drawImage).not.toHaveBeenCalled();
    expect(draw()).toBe(true);
    expect(ctx.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 128, 144, 0, 20, 256, 288);
    expect(draw({ anim: 'pet_enjoy', interacting: true })).toBe(true);
    expect(runtime.has(40, 40, alignment)).toBe(true);
    runtime.dispose();
    expect(small.dispose).toHaveBeenCalledOnce();
    expect(runtime.has(40, 40, alignment)).toBeNull();
  });

  it('keeps the stage untouched on a cache hit, but repaints after a move or a stage reset', async () => {
    const small = frame();
    const { runtime, draw, ctx } = setup(async () => small);
    expect(await runtime.whenReady()).toBe(true);
    const beginPaint = vi.fn((same: boolean) => !same);
    expect(draw({ beginPaint })).toBe(true);
    expect(draw({ beginPaint, now: 101 })).toBe(true);
    expect(ctx.drawImage).toHaveBeenCalledOnce();
    expect(draw({ beginPaint, x: 43, now: 102 })).toBe(true);
    expect(draw({ beginPaint, x: 43, now: 103 })).toBe(true);
    expect(beginPaint.mock.calls.flat()).toEqual([false, true, false, true]);
    expect(ctx.drawImage).toHaveBeenCalledTimes(2);
    expect(draw({ beginPaint: () => true, x: 43, now: 104 })).toBe(true);
    expect(ctx.drawImage).toHaveBeenCalledTimes(3);
    expect(ctx.putImageData).toHaveBeenCalledOnce();
    expect(runtime.has(40, 40, alignment)).toBe(true);
    runtime.dispose();
  });

  it('repaints the entry and exit of independent effects and keeps advancing the controller', async () => {
    const { runtime, draw, ctx } = setup(async () => frame());
    expect(await runtime.whenReady()).toBe(true);
    const step = vi.spyOn(runtime.controller, 'render');
    const beginPaint = (same: boolean) => !same;
    const marks = [{ name: 'zzz' as const, file: 'z', x: 1, y: 1, w: 5, h: 5, mirror: false, behind: false }];
    runtime.fx = { marks: [], clear() {} } as unknown as NonNullable<typeof runtime.fx>;
    draw({ beginPaint });
    runtime.fx.marks = marks;
    draw({ beginPaint, now: 101 });
    draw({ beginPaint, now: 102 });
    marks[0].y++;
    draw({ beginPaint, now: 103 });
    runtime.fx.marks = [];
    draw({ beginPaint, now: 104 });
    draw({ beginPaint, now: 105 });
    expect(step).toHaveBeenCalledTimes(6);
    expect(ctx.drawImage).toHaveBeenCalledTimes(4);
    draw({ beginPaint, now: 200, light: { mode: 'time', hour: 22 } });
    expect(ctx.drawImage).toHaveBeenCalledTimes(5);
    runtime.dispose();
  });

  it('drops a stale wide frame without affecting a new session', async () => {
    const small = { ...frame(), sample: () => null };
    const late = frame(), next = frame();
    const pending = deferred<ActorFrameInstance>();
    const wideStarted = deferred<void>();
    let oldSignal: AbortSignal | undefined;
    const { runtime, draw } = setup(async (_, size, options) => {
      if (size) {
        wideStarted.resolve();
        return pending.promise;
      }
      if (oldSignal) return next;
      oldSignal = options?.signal;
      return small;
    });
    const first = runtime.whenReady();
    await wideStarted.promise;
    expect(draw({ anim: 'dragged' })).toBe(false);
    expect(runtime.capture({ x: 10, y: 12 }, alignment)).toBeNull();
    runtime.dispose();
    expect(oldSignal?.aborted).toBe(true);
    expect(small.dispose).toHaveBeenCalledOnce();
    expect(await runtime.whenReady()).toBe(true);
    pending.resolve(late);
    expect(await first).toBe(false);
    expect(late.dispose).toHaveBeenCalledOnce();
    expect(runtime.frameInstance).toBe(next);
    expect(draw()).toBe(true);
    runtime.dispose();
  });

  it('keeps regular rendering when a second context cannot be acquired', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { runtime, draw } = setup(async (_, size) => {
      if (size) throw Error('No wide surface');
      return { ...frame(), sample: () => null };
    });
    expect(await runtime.whenReady()).toBe(true);
    expect(draw()).toBe(true);
    expect(runtime.capture({ x: 5, y: 8 }, alignment)).toBeNull();
    expect(draw({ anim: 'dragged' })).toBe(true);
    runtime.dispose();
  });

  it('recovers from initialization and draw failures on the next enable', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const bad = frame();
    vi.mocked(bad.draw).mockImplementation(() => { throw Error('Lost context'); });
    let attempt = 0;
    const { runtime, draw } = setup(async () => {
      if (++attempt === 1) throw Error('Link error');
      return attempt === 2 ? bad : frame();
    });
    expect(await runtime.whenReady()).toBe(false);
    expect(runtime.state).toBe('failed');
    expect(draw()).toBe(false);
    runtime.dispose();
    expect(await runtime.whenReady()).toBe(true);
    expect(draw()).toBe(false);
    expect(bad.dispose).toHaveBeenCalledOnce();
    expect(runtime.state).toBe('failed');
    runtime.dispose();
    expect(await runtime.whenReady()).toBe(true);
    expect(draw()).toBe(true);
    runtime.dispose();
  });

  it('terminates an outstanding worker on cancellation', async () => {
    const terminate = vi.fn();
    vi.stubGlobal('Worker', class { terminate = terminate; });
    const controller = new AbortController();
    const pending = prepareActor(controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(terminate).toHaveBeenCalledOnce();
  });
});
