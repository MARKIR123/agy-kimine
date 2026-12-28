// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AtlasJson } from '../src/renderer/sprites/atlas.js';
import {
  evalPuppet,
  PuppetPlayer,
  resetMissingPartWarnings,
  type PuppetAnim,
  type PuppetRig,
} from '../src/renderer/sprites/puppet.js';
import {
  getAnimDurationMs,
  listAllAtlasAnims,
  listVariants,
  resolveAnim,
  selectBigPlayback,
} from '../src/renderer/sprites/variants.js';
import { BigCatBrain } from '../src/renderer/stage/bigcat.js';
import { bigStagePad } from '../src/renderer/stage/layout.js';
import { DevPreviewPanel } from '../src/renderer/ui/dev-preview.js';

function makeTestRig(): PuppetRig {
  return {
    canvas: { w: 87, h: 130 },
    base: {
      idle: {
        frames: ['idle-0', 'idle-1'],
        ms: 650,
        headOffset: [
          [0, 0],
          [0, 1],
        ],
      },
    },
    layers: ['tail', 'base', 'ears', 'eyes', 'mouth', 'blush', 'fx'],
    headSlots: ['ears', 'eyes', 'mouth', 'blush'],
    parts: {
      'tail/rest': { anchor: [60, 96] },
      'tail/puff': { anchor: [58, 92] },
      'ears/up': { anchor: [18, 12] },
      'ears/back': { anchor: [18, 16] },
      'eyes/stare': { anchor: [31, 44] },
      'eyes/fierce_2': { anchor: [31, 44] },
      'eyes/happy': { anchor: [31, 44] },
      'eyes/closed': { anchor: [31, 44] },
      'mouth/hiss_2': { anchor: [38, 56] },
      'mouth/pout': { anchor: [38, 56] },
      'blush/on': { anchor: [28, 52] },
    },
    defaults: {
      eyes: null,
      mouth: null,
      blush: null,
      ears: 'up',
      tail: 'rest',
      fx: null,
    },
  };
}

function makePuppetAtlas(withPuppet: boolean): AtlasJson {
  const rig = makeTestRig();
  const baseAtlas: AtlasJson = {
    image: 'big.png',
    nativeSize: { w: 89, h: 130 },
    baseline: 129,
    frames: {
      idle_0: { x: 0, y: 0, w: 87, h: 129, ox: 0, oy: 1 },
      idle_1: { x: 87, y: 0, w: 87, h: 128, ox: 0, oy: 2 },
      wave_oh_0: { x: 0, y: 130, w: 87, h: 128, ox: 0, oy: 2 },
      'base/idle-0': { x: 0, y: 0, w: 87, h: 129, ox: 0, oy: 1 },
      'base/idle-1': { x: 87, y: 0, w: 87, h: 128, ox: 0, oy: 2 },
      'part/tail/rest': { x: 180, y: 0, w: 20, h: 20 },
      'part/tail/puff': { x: 200, y: 0, w: 24, h: 24 },
      'part/ears/up': { x: 180, y: 30, w: 50, h: 20 },
      'part/ears/back': { x: 180, y: 50, w: 50, h: 20 },
      'part/eyes/stare': { x: 180, y: 70, w: 26, h: 12 },
      'part/eyes/fierce_2': { x: 180, y: 82, w: 26, h: 12 },
      'part/eyes/happy': { x: 180, y: 94, w: 26, h: 12 },
      'part/eyes/closed': { x: 180, y: 106, w: 26, h: 12 },
      'part/mouth/hiss_2': { x: 210, y: 70, w: 12, h: 8 },
      'part/mouth/pout': { x: 210, y: 78, w: 12, h: 8 },
      'part/blush/on': { x: 210, y: 86, w: 30, h: 6 },
    },
    anims: {
      idle: { frames: ['idle_0', 'idle_1'], ms: 650, loop: true },
      doze: { frames: ['idle_0', 'idle_1'], ms: 900, loop: true },
      pet_enjoy: { frames: ['idle_0', 'idle_1'], ms: 320, loop: true },
      pet_annoyed: { frames: ['idle_0', 'idle_1'], ms: 220, loop: true },
      hiss: { frames: ['idle_0', 'idle_1'], ms: 180, loop: false, next: 'sulk' },
      sulk: { frames: ['idle_0', 'idle_1'], ms: 500, loop: true },
      wave_oh: { frames: ['wave_oh_0'], ms: 200, loop: true },
      cheer: { frames: ['idle_0'], ms: 220, loop: true },
      shocked: { frames: ['idle_0'], ms: 120, loop: true },
      cry: { frames: ['idle_0'], ms: 220, loop: true },
      listen: { frames: ['idle_0'], ms: 650, loop: true },
      think: { frames: ['idle_0'], ms: 500, loop: true },
      dragged: { frames: ['idle_0'], ms: 140, loop: true },
    },
  };

  if (withPuppet) {
    baseAtlas.puppet = {
      rig,
      anims: {
        'pet_enjoy@head': {
          base: 'idle',
          loop: true,
          durationMs: 1300,
          keys: [{ t: 0, eyes: 'happy', blush: 'on', ears: 'back' }],
        },
        'hiss@2': {
          base: 'idle',
          loop: false,
          durationMs: 1400,
          keys: [
            { t: 0, eyes: 'stare', mouth: null, ears: 'back', tail: 'puff' },
            {
              t: 300,
              eyes: 'fierce_2',
              mouth: 'hiss_2',
              fx: 'hiss_text',
              shake: { axis: 'y', amp: 1, periodMs: 90 },
            },
            { t: 700, shake: null },
            { t: 900, mouth: 'pout', dx: 1 },
          ],
        },
        idle_blink: {
          base: 'idle',
          loop: false,
          durationMs: 240,
          keys: [
            { t: 0, eyes: 'closed' },
            { t: 160, eyes: null },
          ],
        },
        idle_tail_flick: {
          base: 'idle',
          loop: false,
          durationMs: 400,
          keys: [
            { t: 0, tail: 'puff' },
            { t: 200, tail: 'rest' },
          ],
        },
      },
    };
  }

  return baseAtlas;
}

afterEach(() => {
  vi.restoreAllMocks();
  resetMissingPartWarnings();
});

describe('evalPuppet', () => {
  it('follows rig.layers order, applies rig.defaults, and skips null slots', () => {
    const rig = makeTestRig();
    const anim: PuppetAnim = {
      base: 'idle',
      loop: true,
      durationMs: 1000,
      keys: [{ t: 0, eyes: 'happy', blush: 'on' }],
    };

    const list = evalPuppet(rig, anim, 0, 0);
    // Expected order: tail (default rest) -> base -> ears (default up) -> eyes -> blush (mouth & fx are null!)
    expect(list).toEqual([
      { frame: 'part/tail/rest', x: 60, y: 96 },
      { frame: 'base/idle-0', x: 0, y: 0 },
      { frame: 'part/ears/up', x: 18, y: 12 },
      { frame: 'part/eyes/happy', x: 31, y: 44 },
      { frame: 'part/blush/on', x: 28, y: 52 },
    ]);
  });

  it('adds headOffset only to headSlots on breath frame 1, not to base or tail', () => {
    const rig = makeTestRig();
    const anim: PuppetAnim = {
      base: 'idle',
      loop: true,
      durationMs: 1000,
      keys: [{ t: 0, eyes: 'happy', mouth: 'pout', blush: 'on' }],
    };

    const list = evalPuppet(rig, anim, 0, 1);
    expect(list).toEqual([
      { frame: 'part/tail/rest', x: 60, y: 96 }, // tail NOT in headSlots -> y stays 96
      { frame: 'base/idle-1', x: 0, y: 0 }, // base switches to idle-1
      { frame: 'part/ears/up', x: 18, y: 13 }, // +1 from headOffset
      { frame: 'part/eyes/happy', x: 31, y: 45 }, // +1
      { frame: 'part/mouth/pout', x: 38, y: 57 }, // +1
      { frame: 'part/blush/on', x: 28, y: 53 }, // +1
    ]);
  });

  it('carries forward slots, applies dx/dy, evaluates square-wave shake phase, and honors null overrides', () => {
    const rig = makeTestRig();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const anim: PuppetAnim = {
      base: 'idle',
      loop: false,
      durationMs: 1400,
      keys: [
        { t: 0, eyes: 'stare', mouth: null, ears: 'back', tail: 'puff' },
        {
          t: 300,
          eyes: 'fierce_2',
          mouth: 'hiss_2',
          shake: { axis: 'y', amp: 2, periodMs: 100 },
        },
        { t: 500, shake: null, dx: 3, dy: -2, tail: null },
      ],
    };

    // t=100: key@0 active
    expect(evalPuppet(rig, anim, 100, 0)).toEqual([
      { frame: 'part/tail/puff', x: 58, y: 92 },
      { frame: 'base/idle-0', x: 0, y: 0 },
      { frame: 'part/ears/back', x: 18, y: 16 },
      { frame: 'part/eyes/stare', x: 31, y: 44 },
    ]);

    // t=300..349 (half-period 0 of 100ms): shakeY = +2, ears/tail carried forward from t=0
    expect(evalPuppet(rig, anim, 310, 0)).toEqual([
      { frame: 'part/tail/puff', x: 58, y: 94 },
      { frame: 'base/idle-0', x: 0, y: 2 },
      { frame: 'part/ears/back', x: 18, y: 18 },
      { frame: 'part/eyes/fierce_2', x: 31, y: 46 },
      { frame: 'part/mouth/hiss_2', x: 38, y: 58 },
    ]);

    // t=350..399 (half-period 1 of 100ms): shakeY = -2
    expect(evalPuppet(rig, anim, 360, 0)).toEqual([
      { frame: 'part/tail/puff', x: 58, y: 90 },
      { frame: 'base/idle-0', x: 0, y: -2 },
      { frame: 'part/ears/back', x: 18, y: 14 },
      { frame: 'part/eyes/fierce_2', x: 31, y: 42 },
      { frame: 'part/mouth/hiss_2', x: 38, y: 54 },
    ]);

    // t=550: shake cleared, dx=3 dy=-2 applied, tail explicitly nulled, eyes/mouth/ears carried forward
    expect(evalPuppet(rig, anim, 550, 0)).toEqual([
      { frame: 'base/idle-0', x: 3, y: -2 },
      { frame: 'part/ears/back', x: 21, y: 14 },
      { frame: 'part/eyes/fierce_2', x: 34, y: 42 },
      { frame: 'part/mouth/hiss_2', x: 41, y: 54 },
    ]);

    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('skips missing parts without throwing and warns only once per missing part key', () => {
    const rig = makeTestRig();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const anim: PuppetAnim = {
      base: 'idle',
      loop: false,
      durationMs: 500,
      keys: [{ t: 0, eyes: 'happy', fx: 'hiss_text' }],
    };

    const first = evalPuppet(rig, anim, 0, 0);
    const second = evalPuppet(rig, anim, 100, 1);

    expect(first.some((item) => item.frame.includes('fx/'))).toBe(false);
    expect(second.some((item) => item.frame.includes('fx/'))).toBe(false);
    expect(first.some((item) => item.frame === 'part/eyes/happy')).toBe(true);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain('fx/hiss_text');
  });
});

describe('PuppetPlayer', () => {
  it('cycles breath frames at rig.base.idle.ms, fires onEnd once after durationMs, and supports alphaAt', () => {
    const atlas = makePuppetAtlas(true);
    const fakeImg = { width: 256, height: 256, naturalWidth: 256, naturalHeight: 256 } as unknown as HTMLImageElement;

    // Build ImageData with opaque pixel inside part/eyes/fierce_2 (atlas 180..205, 82..93)
    const data = new Uint8ClampedArray(256 * 256 * 4);
    const setOpaque = (ax: number, ay: number) => {
      const idx = (ay * 256 + ax) * 4;
      data[idx] = 255;
      data[idx + 1] = 0;
      data[idx + 2] = 0;
      data[idx + 3] = 255;
    };
    setOpaque(182, 84); // local (2,2) inside fierce_2 -> native (33, 46) when breath=0, shake=0
    const imgData = { data, width: 256, height: 256, colorSpace: 'srgb' } as ImageData;

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const player = new PuppetPlayer(atlas, fakeImg, imgData);
    const ended: string[] = [];
    player.onEnd((a) => ended.push(a));

    player.play('hiss@2');
    player.update(0);
    expect(player.currentDrawList().some((d) => d.frame === 'base/idle-0')).toBe(true);

    // At t=650 (breath frame 1!), base switches to idle-1 and fierce_2 is active (shakeY = -1 at elapsed=350, half=45 -> floor(350/45)=7 -> odd -> -1)
    player.update(650);
    const list650 = player.currentDrawList();
    expect(list650.some((d) => d.frame === 'base/idle-1')).toBe(true);
    // fierce_2 anchor (31, 44) + headOffset (0, 1) + shakeY (-1) = (31, 44) -> local (2, 2) = native (33, 46)
    expect(player.alphaAt(33, 46)).toBe(255);
    expect(player.alphaAt(0, 0)).toBe(0);
    expect(ended).toEqual([]);

    // At t=1400 (durationMs), emits onEnd once
    player.update(1400);
    expect(ended).toEqual(['hiss@2']);
    player.update(2000);
    expect(ended).toEqual(['hiss@2']);
    expect(warnSpy).toHaveBeenCalledTimes(1); // missing fx/hiss_text warned once
  });

  it('draws layers in order with integer coordinates and imageSmoothingEnabled=false', () => {
    const atlas = makePuppetAtlas(true);
    const fakeImg = { width: 256, height: 256, naturalWidth: 256, naturalHeight: 256 } as unknown as HTMLImageElement;
    // In happy-dom document.createElement('canvas').getContext('2d') returns null -> exercises direct drawImage fallback cleanly
    const calls: unknown[][] = [];
    const ctx = {
      imageSmoothingEnabled: true,
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      drawImage: vi.fn((...args: unknown[]) => calls.push(args)),
    } as unknown as CanvasRenderingContext2D;

    const player = new PuppetPlayer(atlas, fakeImg);
    player.play('pet_enjoy@head');
    player.update(0);
    player.draw(ctx, 16, 16, 2);

    expect(ctx.imageSmoothingEnabled).toBe(false);
    // 5 layers: tail/rest, base/idle-0, ears/back, eyes/happy, blush/on
    expect(calls).toHaveLength(5);
    // Layer 0: tail/rest at x=60, y=96 -> dest (16 + 120, 16 + 192) = (136, 208)
    expect(calls[0]).toEqual([fakeImg, 180, 0, 20, 20, 136, 208, 40, 40]);
    // Layer 1: base/idle-0 (ox=0, oy=1) -> dest (16, 18)
    expect(calls[1]).toEqual([fakeImg, 0, 0, 87, 129, 16, 18, 174, 258]);
  });

  it('pad shifts draw so idle stays put', () => {
    const fakeImg = { width: 256, height: 256, naturalWidth: 256, naturalHeight: 256 } as unknown as HTMLImageElement;

    const runDraw = (pad?: { l: number; t: number; r: number; b: number }) => {
      const atlas = makePuppetAtlas(true);
      if (pad && atlas.puppet) {
        atlas.puppet.rig.pad = pad;
      }

      const offDraws: unknown[][] = [];
      const offCtx = {
        imageSmoothingEnabled: true,
        clearRect: vi.fn(),
        drawImage: vi.fn((...args: unknown[]) => offDraws.push(args)),
      } as unknown as CanvasRenderingContext2D;

      const origCreate = document.createElement.bind(document);
      let createdOffCanvas: HTMLCanvasElement | null = null;
      const createSpy = vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
        const el = origCreate(tag);
        if (tag === 'canvas') {
          createdOffCanvas = el as HTMLCanvasElement;
          vi.spyOn(createdOffCanvas, 'getContext').mockReturnValue(offCtx);
        }
        return el;
      }) as typeof document.createElement);

      const stageDraws: unknown[][] = [];
      const stageCtx = {
        imageSmoothingEnabled: true,
        save: vi.fn(),
        restore: vi.fn(),
        translate: vi.fn(),
        scale: vi.fn(),
        drawImage: vi.fn((...args: unknown[]) => stageDraws.push(args)),
      } as unknown as CanvasRenderingContext2D;

      const player = new PuppetPlayer(atlas, fakeImg);
      player.play('pet_enjoy@head');
      player.update(0);
      player.draw(stageCtx, 32, 24, 2);
      createSpy.mockRestore();

      expect(createdOffCanvas).not.toBeNull();
      expect(stageDraws).toHaveLength(1);
      // Layer 1 is base/idle-0 (layer 0 is tail/rest)
      const baseOffCall = offDraws[1] as [unknown, number, number, number, number, number, number, number, number];
      const stageCall = stageDraws[0] as [unknown, number, number, number, number, number, number, number, number];
      return {
        offW: createdOffCanvas!.width,
        offH: createdOffCanvas!.height,
        offDestX: baseOffCall[5],
        offDestY: baseOffCall[6],
        stageDestX: stageCall[5],
        stageDestY: stageCall[6],
        stageDestW: stageCall[7],
        stageDestH: stageCall[8],
        // Effective screen position of base/idle-0 top-left
        idleScreenX: stageCall[5] + baseOffCall[5] * 2,
        idleScreenY: stageCall[6] + baseOffCall[6] * 2,
      };
    };

    const unpadded = runDraw();
    const padded = runDraw({ l: 10, t: 6, r: 8, b: 4 });

    expect(padded.offW).toBe(unpadded.offW + 18);
    expect(padded.offH).toBe(unpadded.offH + 10);
    expect(padded.stageDestX).toBe(32 - 10 * 2);
    expect(padded.stageDestY).toBe(24 - 6 * 2);
    expect(padded.offDestX).toBe(unpadded.offDestX + 10);
    expect(padded.offDestY).toBe(unpadded.offDestY + 6);
    expect(padded.idleScreenX).toBe(unpadded.idleScreenX);
    expect(padded.idleScreenY).toBe(unpadded.idleScreenY);
  });

  it('alphaAt sees pixels outside base canvas', () => {
    const atlas = makePuppetAtlas(true);
    atlas.frames['base/lean-0'] = { x: 0, y: 0, w: 100, h: 140, ox: -5, oy: -4 };
    atlas.puppet!.rig.pad = { l: 5, t: 4, r: 6, b: 6 };
    atlas.puppet!.rig.base.lean = {
      frames: ['lean-0'],
      ms: 650,
      headOffset: [[0, 0]],
    };
    atlas.puppet!.anims.rub_head_l_0 = {
      base: 'lean',
      loop: true,
      durationMs: 650,
      keys: [{ t: 0, eyes: null, mouth: null, blush: null, ears: null, tail: null, fx: null }],
    };

    const fakeImg = { width: 256, height: 256, naturalWidth: 256, naturalHeight: 256 } as unknown as HTMLImageElement;
    const data = new Uint8ClampedArray(256 * 256 * 4);
    const setOpaque = (ax: number, ay: number) => {
      const idx = (ay * 256 + ax) * 4;
      data[idx] = 200;
      data[idx + 1] = 100;
      data[idx + 2] = 255;
      data[idx + 3] = 255;
    };
    // Frame starts at ox=-5, oy=-4 -> native (-3, 50) is frame-local (2, 54)
    setOpaque(2, 54);
    // Native (90, 134) is beyond 87x130, frame-local (95, 138)
    setOpaque(95, 138);

    const imgData = { data, width: 256, height: 256, colorSpace: 'srgb' } as ImageData;
    const player = new PuppetPlayer(atlas, fakeImg, imgData);
    player.play('rub_head_l_0');
    player.update(0);

    expect(player.alphaAt(-3, 50)).toBe(255);
    expect(player.alphaAt(90, 134)).toBe(255);
    expect(player.alphaAt(-6, 50)).toBe(0);
    expect(player.alphaAt(96, 134)).toBe(0);
  });

  it('bigStagePad uses max of default stage margins and rig.pad', () => {
    const atlasNoPuppet = makePuppetAtlas(false);
    expect(bigStagePad(atlasNoPuppet)).toEqual({ x: 8, top: 8, bottom: 4 });

    const atlasPadded = makePuppetAtlas(true);
    atlasPadded.puppet!.rig.pad = { l: 16, t: 12, r: 6, b: 2 };
    expect(bigStagePad(atlasPadded)).toEqual({ x: 16, top: 12, bottom: 4 });

    atlasPadded.puppet!.rig.pad = { l: 4, t: 3, r: 22, b: 9 };
    expect(bigStagePad(atlasPadded)).toEqual({ x: 22, top: 8, bottom: 9 });
  });
});

describe('playback selection, BigCatBrain puppet integration, and DevPreviewPanel', () => {
  it('selects sprite playback for every anim when atlas has no puppet field', () => {
    const atlasNoPuppet = makePuppetAtlas(false);
    expect(selectBigPlayback(atlasNoPuppet, 'idle')).toEqual({ mode: 'sprite', anim: 'idle' });
    expect(selectBigPlayback(atlasNoPuppet, 'pet_enjoy@head')).toEqual({ mode: 'sprite', anim: 'pet_enjoy' });
    expect(selectBigPlayback(atlasNoPuppet, 'hiss@2')).toEqual({ mode: 'sprite', anim: 'hiss' });
    expect(getAnimDurationMs(atlasNoPuppet, 'hiss')).toBe(360);
  });

  it('selects puppet playback when anim exists in atlas.puppet.anims and sprite otherwise', () => {
    const atlas = makePuppetAtlas(true);
    expect(selectBigPlayback(atlas, 'pet_enjoy@head')).toEqual({ mode: 'puppet', anim: 'pet_enjoy@head' });
    expect(selectBigPlayback(atlas, 'hiss@2')).toEqual({ mode: 'puppet', anim: 'hiss@2' });
    expect(selectBigPlayback(atlas, 'wave_oh')).toEqual({ mode: 'sprite', anim: 'wave_oh' });
    expect(selectBigPlayback(atlas, 'pet_enjoy@face')).toEqual({ mode: 'sprite', anim: 'pet_enjoy' });

    expect(resolveAnim(atlas, 'pet_enjoy', 'head')).toBe('pet_enjoy@head');
    expect(listVariants(atlas, 'hiss')).toEqual(['hiss', 'hiss@2']);
    expect(getAnimDurationMs(atlas, 'hiss@2')).toBe(1400);
    expect(getAnimDurationMs(atlas, 'wave_oh')).toBe(200);

    const listed = listAllAtlasAnims(atlas);
    expect(listed.find((a) => a.name === 'hiss@2')).toEqual({ name: 'hiss@2', mode: 'puppet' });
    expect(listed.find((a) => a.name === 'wave_oh')).toEqual({ name: 'wave_oh', mode: 'sprite' });
  });

  it('BigCatBrain plays idle_blink / idle_tail_flick when puppet defines them, and falls back to idle without puppet', () => {
    const atlasWithPuppet = makePuppetAtlas(true);
    let roll = 0.05; // blink
    const brainPuppet = new BigCatBrain({ now: 0, atlas: atlasWithPuppet, random: () => roll });
    expect(brainPuppet.update(60_000)).toBe('idle_blink');
    // Uses idle_blink durationMs = 240ms
    expect(brainPuppet.update(60_239)).toBe('idle_blink');
    expect(brainPuppet.update(60_240)).toBe('idle');

    // Next check after 5000ms (65_240) with tail_flick
    roll = 0.15;
    expect(brainPuppet.update(65_240)).toBe('idle_tail_flick');
    expect(brainPuppet.update(65_639)).toBe('idle_tail_flick');
    expect(brainPuppet.update(65_640)).toBe('idle');

    // ear_twitch is NOT defined in puppet anims -> falls back to 'idle'
    roll = 0.25;
    expect(brainPuppet.update(70_640)).toBe('idle');
    expect(brainPuppet.idleVariant).toBe('ear_twitch');

    // Hiss picks puppet hiss@2 and uses its 1400ms durationMs before sulk
    const brainHiss = new BigCatBrain({
      now: 0,
      atlas: atlasWithPuppet,
      random: () => 0.99, // picks 'hiss@2' from ['hiss', 'hiss@2']
    });
    brainHiss.rubStart(0, 'tail');
    for(let t=0;t<=11100;t+=100) brainHiss.rubStroke(t,'tail');
    const onset=brainHiss.petting.since;
    expect(brainHiss.update(onset)).toBe('hiss@2');
    expect(brainHiss.update(onset+1399)).toBe('hiss@2');
    expect(brainHiss.update(onset+1400)).toBe('sulk');
  });

  it('DevPreviewPanel lists all anims, selects on click, and resets on close', () => {
    const atlas = makePuppetAtlas(true);
    const selected: (string | null)[] = [];
    const panel = new DevPreviewPanel(listAllAtlasAnims(atlas), {
      onSelectAnim: (a) => selected.push(a),
      onToggle: () => {},
      onLayoutChange: () => {},
    });

    expect(panel.isOpen).toBe(false);
    panel.toggle();
    expect(panel.isOpen).toBe(true);

    const hissBtn = panel.element.querySelector<HTMLButtonElement>('[data-anim="hiss@2"]');
    expect(hissBtn).not.toBeNull();
    expect(hissBtn?.dataset.mode).toBe('puppet');
    hissBtn?.click();
    expect(panel.selectedAnim).toBe('hiss@2');
    expect(selected.at(-1)).toBe('hiss@2');

    // Closing resets override back to null
    panel.toggle();
    expect(panel.isOpen).toBe(false);
    expect(panel.selectedAnim).toBeNull();
    expect(selected.at(-1)).toBeNull();
  });

  it('DevPreviewPanel and playback helpers accept and list idle_act_* anims', () => {
    const atlas = makePuppetAtlas(true);
    atlas.puppet!.anims['idle_act_look_up'] = {
      base: 'idle',
      loop: false,
      durationMs: 2000,
      keys: [{ t: 0, eyes: 'eyes_open' }],
    };
    atlas.anims['idle_act_yawn'] = {
      frames: ['idle_0', 'idle_1'],
      ms: 500,
      loop: false,
    };

    expect(selectBigPlayback(atlas, 'idle_act_look_up')).toEqual({
      mode: 'puppet',
      anim: 'idle_act_look_up',
    });
    expect(selectBigPlayback(atlas, 'idle_act_yawn')).toEqual({
      mode: 'sprite',
      anim: 'idle_act_yawn',
    });
    expect(getAnimDurationMs(atlas, 'idle_act_look_up')).toBe(2000);
    expect(getAnimDurationMs(atlas, 'idle_act_yawn')).toBe(1000);

    const listed = listAllAtlasAnims(atlas);
    expect(listed.find((a) => a.name === 'idle_act_look_up')).toEqual({
      name: 'idle_act_look_up',
      mode: 'puppet',
    });
    expect(listed.find((a) => a.name === 'idle_act_yawn')).toEqual({
      name: 'idle_act_yawn',
      mode: 'sprite',
    });

    const selected: (string | null)[] = [];
    const panel = new DevPreviewPanel(listed, {
      onSelectAnim: (a) => selected.push(a),
      onToggle: () => {},
      onLayoutChange: () => {},
    });
    panel.toggle();

    const puppetBtn = panel.element.querySelector<HTMLButtonElement>('[data-anim="idle_act_look_up"]');
    const spriteBtn = panel.element.querySelector<HTMLButtonElement>('[data-anim="idle_act_yawn"]');
    expect(puppetBtn).not.toBeNull();
    expect(puppetBtn?.dataset.mode).toBe('puppet');
    expect(spriteBtn).not.toBeNull();
    expect(spriteBtn?.dataset.mode).toBe('sprite');

    puppetBtn?.click();
    expect(panel.selectedAnim).toBe('idle_act_look_up');
    expect(selected.at(-1)).toBe('idle_act_look_up');
  });
});
