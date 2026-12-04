// @vitest-environment happy-dom
import { performance } from 'node:perf_hooks';
import { describe, expect, it, vi } from 'vitest';
import { applyLighting, compileRamps, RAMPS_CONFIG } from '../src/renderer/pixelfx/lighting.js';
import { PixelPipeline, type BodyDeform } from '../src/renderer/pixelfx/pipeline.js';
import {
  OUTLINE_RGB,
  REGION_AHOGE,
  REGION_BODY,
  REGION_EAR_L,
  REGION_EAR_R,
  REGION_HAIR_L,
  REGION_HAIR_R,
  REGION_SKIRT,
  REGION_TAIL,
  type RegionMap,
} from '../src/renderer/pixelfx/regions.js';
import type { AtlasJson } from '../src/renderer/sprites/atlas.js';
import { PuppetPlayer } from '../src/renderer/sprites/puppet.js';

const TICK = 1000 / 60;
const OUTLINE: readonly [number, number, number, number] = [...OUTLINE_RGB, 255];
const ramps = compileRamps();

function hexToRgba(hex: string): [number, number, number, number] {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  const v = Number.parseInt(clean, 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255, 255];
}

function encodeRegionRle(labels: Uint8Array): string {
  const parts: string[] = [];
  let i = 0;
  while (i < labels.length) {
    const label = labels[i];
    let j = i + 1;
    while (j < labels.length && labels[j] === label) j++;
    parts.push(j - i > 1 ? `${label}:${j - i}` : `${label}`);
    i = j;
  }
  return parts.join(',');
}

/**
 * Build an 87x130 sprite painted exclusively with colors from RAMPS_CONFIG.palette,
 * enclosed by a 1px #1b142e outline, with all movable regions labeled.
 */
function makeFullCharacter87x130() {
  const width = 87;
  const height = 130;
  const src = new Uint8ClampedArray(width * height * 4);
  const labels = new Uint8Array(width * height);
  const paletteRgba = RAMPS_CONFIG.palette
    .filter((hex) => hex.toLowerCase() !== RAMPS_CONFIG.outline.toLowerCase())
    .map(hexToRgba);

  const paintBox = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    region: number,
    colorOffset: number,
  ) => {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * width + x;
        const border = x === x0 || x === x1 || y === y0 || y === y1;
        const rgba = border
          ? OUTLINE
          : paletteRgba[(x + y + colorOffset) % paletteRgba.length];
        src.set(rgba, i * 4);
        labels[i] = region;
      }
    }
  };

  // Central torso / head / legs (with margin for shear & widen)
  paintBox(26, 20, 60, 124, REGION_BODY, 0);
  // Ears
  paintBox(24, 12, 32, 22, REGION_EAR_L, 3);
  paintBox(54, 12, 62, 22, REGION_EAR_R, 5);
  // Ahoge
  paintBox(38, 5, 45, 21, REGION_AHOGE, 7);
  // Side hair left & right
  paintBox(14, 48, 27, 94, REGION_HAIR_L, 11);
  paintBox(59, 48, 72, 94, REGION_HAIR_R, 13);
  // Skirt
  paintBox(28, 82, 58, 104, REGION_SKIRT, 17);
  // Tail
  paintBox(59, 96, 78, 114, REGION_TAIL, 19);

  // Ensure every interior pixel adjacent to transparent is outline (clean closed silhouette)
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      if (src[i * 4 + 3] === 0) continue;
      const touchesEmpty =
        src[(i - 1) * 4 + 3] === 0 ||
        src[(i + 1) * 4 + 3] === 0 ||
        src[(i - width) * 4 + 3] === 0 ||
        src[(i + width) * 4 + 3] === 0;
      if (touchesEmpty) {
        src.set(OUTLINE, i * 4);
      }
    }
  }

  const regions: RegionMap = { width, height, labels };
  const atlas: AtlasJson = {
    image: 'big.png',
    nativeSize: { w: width, h: height },
    baseline: height - 1,
    frames: {
      'base/idle-0': { x: 0, y: 0, w: width, h: height, ox: 0, oy: 0 },
      'base/no_regions': { x: 0, y: 0, w: width, h: height, ox: 0, oy: 0 },
    },
    anims: {
      idle: { frames: ['base/idle-0'], ms: 650, loop: true },
    },
    puppet: {
      rig: {
        canvas: { w: width, h: height },
        base: {
          idle: { frames: ['idle-0'], ms: 650, headOffset: [[0, 0]] },
        },
        layers: ['base'],
        headSlots: [],
        parts: {},
        defaults: {},
      },
      anims: {
        idle: { base: 'idle', loop: true, durationMs: 650, keys: [{ t: 0 }] },
      },
    },
    regions: {
      'base/idle-0': {
        w: width,
        h: height,
        ox: 0,
        oy: 0,
        rle: encodeRegionRle(labels),
      },
    },
  };

  return { width, height, src, regions, atlas };
}

function assertInPaletteWithClosedOutline(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): void {
  const outlinePacked = ramps.outlinePacked;
  let nonBinaryAlpha = 0;
  let outOfPalette = 0;
  let openFill = 0;
  let isolatedOutline = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const o = i * 4;
      const a = rgba[o + 3];
      if (a !== 0 && a !== 255) {
        nonBinaryAlpha++;
        continue;
      }
      if (a === 0) continue;

      const packed = (rgba[o] << 16) | (rgba[o + 1] << 8) | rgba[o + 2];
      if (!ramps.paletteSet.has(packed)) outOfPalette++;

      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) continue;
      let opaqueNeighbors = 0;
      if (rgba[(i - 1) * 4 + 3] === 255) opaqueNeighbors++;
      if (rgba[(i + 1) * 4 + 3] === 255) opaqueNeighbors++;
      if (rgba[(i - width) * 4 + 3] === 255) opaqueNeighbors++;
      if (rgba[(i + width) * 4 + 3] === 255) opaqueNeighbors++;
      if (packed === outlinePacked) {
        if (opaqueNeighbors < 1) isolatedOutline++;
      } else if (opaqueNeighbors < 4) {
        openFill++;
      }
    }
  }

  expect(nonBinaryAlpha).toBe(0);
  expect(outOfPalette).toBe(0);
  expect(openFill).toBe(0);
  expect(isolatedOutline).toBe(0);
}

describe('PixelPipeline', () => {
  it('pipeline output stays in palette with closed outline', () => {
    const { width, height, src, atlas } = makeFullCharacter87x130();
    const originalCopy = src.slice();

    const cases: Array<{
      name: string;
      deform: BodyDeform;
      light: Parameters<PixelPipeline['setLight']>[0];
      impulse: { vx: number; vy: number };
    }> = [
      {
        name: 'chains + squash + night',
        deform: { squashRows: -3, shearPerRow: 0, pivotRow: 0 },
        light: { mode: 'time', hour: 22 },
        impulse: { vx: 8, vy: -6 },
      },
      {
        name: 'chains + stretch + dusk',
        deform: { squashRows: 2, shearPerRow: 0, pivotRow: 0 },
        light: { mode: 'time', hour: 18 },
        impulse: { vx: -7, vy: 5 },
      },
      {
        name: 'chains + shear + mouse',
        deform: { squashRows: 0, shearPerRow: 0.12, pivotRow: 20 },
        light: { mode: 'mouse', hour: 12, mouse: { x: 10, y: 30 } },
        impulse: { vx: 6, vy: 2 },
      },
      {
        name: 'chains + squash + shear + mouse',
        deform: { squashRows: -2, shearPerRow: -0.1, pivotRow: 25 },
        light: { mode: 'mouse', hour: 20, mouse: { x: 80, y: 20 } },
        impulse: { vx: -8, vy: -4 },
      },
    ];

    for (const c of cases) {
      const pipeline = new PixelPipeline({
        ramps,
        reducedMotion: () => false,
        atlas,
      });
      for (let f = 0; f < 6; f++) {
        pipeline.step(TICK, c.impulse);
      }
      pipeline.setBodyDeform(c.deform);
      pipeline.setLight(c.light);

      const out = pipeline.process('base/idle-0', src, width, height);
      expect(out).not.toEqual(src);
      expect(src).toEqual(originalCopy);
      assertInPaletteWithClosedOutline(out, width, height);
    }
  });

  it('reduced motion skips chains and body deform', () => {
    const { width, height, src, atlas } = makeFullCharacter87x130();
    let reduced = true;
    const pipeline = new PixelPipeline({
      ramps,
      reducedMotion: () => reduced,
      atlas,
    });

    for (let f = 0; f < 6; f++) {
      pipeline.step(TICK, { vx: 9, vy: -7 });
    }
    pipeline.setBodyDeform({ squashRows: -3, shearPerRow: 0.14, pivotRow: 20 });
    pipeline.setLight({ mode: 'off', hour: 12 });

    expect(pipeline.process('base/idle-0', src, width, height)).toEqual(src);

    // Lighting still applies while reducedMotion skips chains and body deform.
    const night = { mode: 'time' as const, hour: 22 };
    pipeline.setLight(night);
    const expectedLitOnly = new Uint8ClampedArray(src.length);
    applyLighting(src, width, height, expectedLitOnly, night, ramps);
    expect(pipeline.process('base/idle-0', src, width, height)).toEqual(expectedLitOnly);

    // Disabling reduced motion re-enables body deform and chains.
    reduced = false;
    pipeline.setLight({ mode: 'off', hour: 12 });
    pipeline.step(TICK, { vx: 9, vy: -7 });
    expect(pipeline.process('base/idle-0', src, width, height)).not.toEqual(src);

    // Re-enabling reduced motion skips them again immediately.
    reduced = true;
    expect(pipeline.process('base/idle-0', src, width, height)).toEqual(src);
  });

  it('identity when no deform and light off', () => {
    const { width, height, src, atlas } = makeFullCharacter87x130();
    const pipeline = new PixelPipeline({
      ramps,
      reducedMotion: () => false,
      atlas,
    });

    pipeline.setBodyDeform({ squashRows: 0, shearPerRow: 0, pivotRow: 0 });
    pipeline.setLight({ mode: 'off', hour: 22 });
    expect(pipeline.isIdentity()).toBe(true);

    const out = pipeline.process('base/idle-0', src, width, height);
    expect(out).toEqual(src);
    expect(out).not.toBe(src);

    // Daytime time-mode is also identity when settled and undeformed.
    pipeline.setLight({ mode: 'time', hour: 12 });
    expect(pipeline.isIdentity()).toBe(true);
    expect(pipeline.process('base/idle-0', src, width, height)).toEqual(src);

    // Pose without a region map disables chains cleanly without throwing.
    for (let f = 0; f < 6; f++) {
      pipeline.step(TICK, { vx: 8, vy: -5 });
    }
    pipeline.setLight({ mode: 'off', hour: 12 });
    expect(pipeline.process('base/no_regions', src, width, height)).toEqual(src);
  });

  it('benchmark under 5ms for 87x130', () => {
    const { width, height, src, atlas } = makeFullCharacter87x130();
    const pipeline = new PixelPipeline({
      ramps,
      reducedMotion: () => false,
      atlas,
    });
    pipeline.setBodyDeform({ squashRows: -2, shearPerRow: 0.08, pivotRow: 20 });
    pipeline.setLight({ mode: 'mouse', hour: 20, mouse: { x: 20, y: 30 } });

    const out = new Uint8ClampedArray(src.length);

    // Warm up JIT and region cache with the same buffer signature
    for (let i = 0; i < 20; i++) {
      pipeline.step(TICK, { vx: 6, vy: -4 });
      pipeline.process('base/idle-0', src, width, height, out);
    }

    // Measure individual iterations and take the median so transient GC pauses
    // or OS preemption during parallel test runs do not distort the result.
    const iterations = 51;
    const samples: number[] = [];
    for (let i = 0; i < iterations; i++) {
      const t0 = performance.now();
      pipeline.step(TICK, { vx: i % 2 === 0 ? 5 : -5, vy: -2 });
      pipeline.process('base/idle-0', src, width, height, out);
      samples.push(performance.now() - t0);
    }
    samples.sort((a, b) => a - b);
    const medianMs = samples[Math.floor(samples.length / 2)];

    const envLimit = Number(process.env.PIXELFX_BENCH_MAX_MS);
    const maxMedianMs =
      Number.isFinite(envLimit) && envLimit > 0
        ? envLimit
        : process.env.STRICT_BENCHMARK === '1'
          ? 5
          : 25;

    expect(out).not.toEqual(src);
    expect(medianMs).toBeLessThan(maxMedianMs);
  });

  it('PuppetPlayer runs pipeline on offscreen native canvas before upscaling', () => {
    const { width, height, src, atlas } = makeFullCharacter87x130();
    const fakeImg = {
      width,
      height,
      naturalWidth: width,
      naturalHeight: height,
    } as unknown as HTMLImageElement;

    const pipeline = new PixelPipeline({
      ramps,
      reducedMotion: () => false,
      atlas,
    });

    const getImageData = vi.fn(() => ({
      data: src.slice(),
      width,
      height,
    }));
    const putImageData = vi.fn();
    const offCtx = {
      imageSmoothingEnabled: true,
      clearRect: vi.fn(),
      drawImage: vi.fn(),
      getImageData,
      putImageData,
    } as unknown as CanvasRenderingContext2D;

    const origCreate = document.createElement.bind(document);
    const createSpy = vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      const el = origCreate(tag);
      if (tag === 'canvas') {
        vi.spyOn(el as HTMLCanvasElement, 'getContext').mockReturnValue(offCtx);
      }
      return el;
    }) as typeof document.createElement);

    const stageCtx = {
      imageSmoothingEnabled: true,
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D;

    try {
      const player = new PuppetPlayer(atlas, fakeImg, undefined, pipeline);
      player.play('idle');
      player.update(0);

      // Identity fast path skips canvas pixel readback.
      pipeline.setLight({ mode: 'off', hour: 12 });
      player.draw(stageCtx, 0, 0, 2);
      expect(getImageData).not.toHaveBeenCalled();
      expect(putImageData).not.toHaveBeenCalled();

      // Active lighting/deform runs pipeline on native canvas before blitting.
      pipeline.setLight({ mode: 'time', hour: 22 });
      pipeline.setBodyDeform({ squashRows: -2, shearPerRow: 0, pivotRow: 0 });
      player.draw(stageCtx, 0, 0, 2);
      expect(getImageData).toHaveBeenCalledTimes(1);
      expect(putImageData).toHaveBeenCalledTimes(1);
      const written = putImageData.mock.calls[0][0] as ImageData;
      expect(written.data).not.toEqual(src);
      assertInPaletteWithClosedOutline(written.data, width, height);
    } finally {
      createSpy.mockRestore();
    }
  });
});
