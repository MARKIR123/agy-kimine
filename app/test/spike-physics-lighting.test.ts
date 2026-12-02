import { describe, expect, it } from 'vitest';
import {
  applyPixelLighting,
  COMPILED_RAMPS,
  computeSobelNormal,
  createLightingScratch,
  DEFAULT_LIGHTING_PARAMS,
  findOutOfPalettePixels,
  RAMPS_CONFIG,
  traceHeightShadow,
  type LightingParams,
} from '../src/renderer/spike/lighting.js';
import {
  DEFAULT_PHYSICS_PARAMS,
  PixelPhysicsSim,
  type DeformOutput,
} from '../src/renderer/spike/physics.js';
import {
  buildEmissiveMask,
  classifyBaseRegions,
  decodeDepthFromRgba,
  decodeDepthFromU16,
  REGION_TAIL,
  type IdleFrameSource,
} from '../src/renderer/spike/regions.js';

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  const v = Number.parseInt(clean, 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/**
 * Build a synthetic 87x130 sprite using all 39 idle palette colors across
 * head, hair, face, sleeves, skirt, ahoge, hairpin, and tail regions.
 */
function makeSynthetic39ColorSource(): IdleFrameSource {
  const w = 87;
  const h = 130;
  const baseRgba = new Uint8ClampedArray(w * h * 4);
  const tailRgba = new Uint8ClampedArray(w * h * 4);
  const tailRegions = new Uint8Array(w * h);

  const setPx = (
    buf: Uint8ClampedArray,
    x: number,
    y: number,
    hex: string,
  ): void => {
    if (x < 0 || x >= w || y < 0 || y >= h) return;
    const [r, g, b] = hexToRgb(hex);
    const o = (y * w + x) * 4;
    buf[o] = r;
    buf[o + 1] = g;
    buf[o + 2] = b;
    buf[o + 3] = 255;
  };

  // Paint every one of the 39 palette colors inside a solid body silhouette (x=20..67, y=20..120)
  const palette = RAMPS_CONFIG.palette;
  for (let y = 20; y <= 120; y++) {
    for (let x = 20; x <= 67; x++) {
      const border = x === 20 || x === 67 || y === 20 || y === 120;
      const hex = border ? RAMPS_CONFIG.outline : palette[(x + y) % palette.length];
      setPx(baseRgba, x, y, hex);
    }
  }

  // Ahoge at x=38..44, y=3..15
  for (let y = 3; y <= 15; y++) {
    for (let x = 38; x <= 44; x++) {
      const border = x === 38 || x === 44 || y === 3;
      setPx(baseRgba, x, y, border ? '#1b142e' : '#a6a4fe');
    }
  }

  // Star hairpin at x=58..66, y=24..34
  for (let y = 24; y <= 34; y++) {
    for (let x = 58; x <= 66; x++) {
      setPx(baseRgba, x, y, (x + y) % 2 === 0 ? '#76b2f8' : '#9ae8ff');
    }
  }

  // Flowing side hair left (x=8..20, y=50..90) and right (x=68..80, y=50..90)
  for (let y = 50; y <= 90; y++) {
    for (let x = 8; x <= 20; x++) {
      setPx(baseRgba, x, y, y > 72 ? '#f7b2fb' : '#a6a4fe');
    }
    for (let x = 68; x <= 80; x++) {
      setPx(baseRgba, x, y, y > 72 ? '#f7b2fb' : '#a6a4fe');
    }
  }

  // Independent tail layer (x=58..80, y=98..114)
  for (let y = 98; y <= 114; y++) {
    for (let x = 58; x <= 80; x++) {
      const border = x === 58 || x === 80 || y === 98 || y === 114;
      setPx(tailRgba, x, y, border ? '#1b142e' : x > 70 ? '#f7b2fb' : '#a6a4fe');
      tailRegions[y * w + x] = REGION_TAIL;
    }
  }

  const baseRegions = classifyBaseRegions(baseRgba, w, h, 0);
  const emissiveMask = buildEmissiveMask(baseRgba, baseRegions, w, h, 0);

  return {
    width: w,
    height: h,
    headDy: 0,
    baseRgba,
    tailRgba,
    composedRgba: new Uint8ClampedArray(baseRgba),
    baseRegions,
    tailRegions,
    emissiveMask,
  };
}

describe('ramps.json palette coverage', () => {
  it('covers all 39 idle colors with zero duplicates and all ramp refs inside palette', () => {
    expect(RAMPS_CONFIG.palette).toHaveLength(39);
    const paletteSet = new Set(RAMPS_CONFIG.palette);
    expect(paletteSet.size).toBe(39);

    const owned = new Set<string>();
    for (const hex of RAMPS_CONFIG.unlit) {
      expect(paletteSet.has(hex)).toBe(true);
      expect(owned.has(hex)).toBe(false);
      owned.add(hex);
    }

    for (const ramp of Object.values(RAMPS_CONFIG.ramps)) {
      for (const hex of ramp.colors) {
        expect(paletteSet.has(hex)).toBe(true);
        expect(owned.has(hex)).toBe(false);
        owned.add(hex);
      }
      if (ramp.shadow) expect(paletteSet.has(ramp.shadow)).toBe(true);
      if (ramp.highlight) expect(paletteSet.has(ramp.highlight)).toBe(true);
      if (ramp.rim) expect(paletteSet.has(ramp.rim)).toBe(true);
    }

    expect(owned.size).toBe(39);
    for (const hex of [
      ...RAMPS_CONFIG.emissive.hairpin,
      RAMPS_CONFIG.emissive.hairpinGlow,
      RAMPS_CONFIG.emissive.hairpinCore,
      RAMPS_CONFIG.emissive.ahogeGlow,
      RAMPS_CONFIG.emissive.ahogeCore,
      RAMPS_CONFIG.emissive.haloOuter,
      RAMPS_CONFIG.emissive.haloInner,
    ]) {
      expect(paletteSet.has(hex)).toBe(true);
    }
  });
});

describe('pixel ramp lighting palette invariant', () => {
  it('outputs strictly palette colors across every lighting mode, preset, rim, Bayer dither, and neon state', () => {
    const src = makeSynthetic39ColorSource();
    const sim = new PixelPhysicsSim();
    const padX = 8;
    const padY = 8;
    const workW = src.width + padX * 2;
    const workH = src.height + padY * 2;

    const out: DeformOutput = {
      width: workW,
      height: workH,
      padX,
      padY,
      rgba: new Uint8ClampedArray(workW * workH * 4),
      regions: new Uint8Array(workW * workH),
      emissive: new Uint8Array(workW * workH),
    };
    const scratch = createLightingScratch(workW, workH);

    // Apply vigorous drag + toss deformation first to exercise outline repair & squash/stretch
    sim.reset(20, 20);
    sim.toss(4, -9);
    for (let i = 0; i < 18; i++) {
      sim.step(16.67, DEFAULT_PHYSICS_PARAMS, {
        minX: 0,
        maxX: 50,
        minY: 0,
        floorY: 20,
      });
    }
    sim.deform(src, DEFAULT_PHYSICS_PARAMS, out);
    expect(findOutOfPalettePixels(out.rgba, COMPILED_RAMPS)).toEqual([]);

    const baseCopy = new Uint8ClampedArray(out.rgba);

    const cases: LightingParams[] = [
      { ...DEFAULT_LIGHTING_PARAMS, mode: 'mouse', lightX: 10, lightY: 10, rimLight: true, bayerDither: true, neonThinking: false },
      { ...DEFAULT_LIGHTING_PARAMS, mode: 'mouse', lightX: 95, lightY: 120, rimLight: true, bayerDither: false, neonThinking: true, timeMs: 0 },
      { ...DEFAULT_LIGHTING_PARAMS, mode: 'preset', timePreset: 'day', rimLight: true, bayerDither: true, neonThinking: false },
      { ...DEFAULT_LIGHTING_PARAMS, mode: 'preset', timePreset: 'dusk', rimLight: true, bayerDither: true, neonThinking: false },
      { ...DEFAULT_LIGHTING_PARAMS, mode: 'preset', timePreset: 'night', rimLight: true, bayerDither: true, neonThinking: true, timeMs: 400 },
      { ...DEFAULT_LIGHTING_PARAMS, mode: 'preset', timePreset: 'night', rimLight: false, bayerDither: false, neonThinking: true, timeMs: 800 },
    ];

    for (const cfg of cases) {
      out.rgba.set(baseCopy);
      applyPixelLighting(out.rgba, out.emissive, workW, workH, cfg, scratch, COMPILED_RAMPS);
      expect(findOutOfPalettePixels(out.rgba, COMPILED_RAMPS)).toEqual([]);
    }
  });
});

describe('pixel physics Verlet simulation & squash/stretch', () => {
  it('uses clean defaults (maxDisplacement=3, bayerDither=false), trails drag, squashes on landing, and leaves zero orphan pixels', () => {
    expect(DEFAULT_PHYSICS_PARAMS.maxDisplacement).toBe(3);
    expect(DEFAULT_LIGHTING_PARAMS.bayerDither).toBe(false);

    const src = makeSynthetic39ColorSource();
    const sim = new PixelPhysicsSim();
    const bounds = { minX: 0, maxX: 60, minY: 0, floorY: 22 };
    sim.reset(26, 22);

    // Drag quickly right and up
    sim.beginDrag(26, 22);
    for (let i = 1; i <= 6; i++) {
      sim.moveDrag(26 + i * 4, 22 - i * 3);
      sim.step(16.67, DEFAULT_PHYSICS_PARAMS, bounds);
    }

    // Tail tip should lag behind (negative dx relative to rest) within maxDisplacement (3px)
    const tailTip = sim.chains.tail.nodes[sim.chains.tail.nodes.length - 1];
    const tailDx = tailTip.x - tailTip.restX;
    expect(tailDx).toBeLessThan(-0.5);
    expect(Math.hypot(tailDx, tailTip.y - tailTip.restY)).toBeLessThanOrEqual(
      DEFAULT_PHYSICS_PARAMS.maxDisplacement + 0.01,
    );

    // Deform mid-drag and assert zero isolated 4-disconnected fragments
    const padX = 8;
    const padY = 8;
    const workW = src.width + padX * 2;
    const workH = src.height + padY * 2;
    const out: DeformOutput = {
      width: workW,
      height: workH,
      padX,
      padY,
      rgba: new Uint8ClampedArray(workW * workH * 4),
      regions: new Uint8Array(workW * workH),
      emissive: new Uint8Array(workW * workH),
    };
    sim.deform(src, DEFAULT_PHYSICS_PARAMS, out);
    let orphans = 0;
    for (let y = 1; y < workH - 1; y++) {
      for (let x = 1; x < workW - 1; x++) {
        const i = y * workW + x;
        if (out.rgba[i * 4 + 3] < 128) continue;
        if (
          out.rgba[(i - workW) * 4 + 3] < 128 &&
          out.rgba[(i + workW) * 4 + 3] < 128 &&
          out.rgba[(i - 1) * 4 + 3] < 128 &&
          out.rgba[(i + 1) * 4 + 3] < 128
        ) {
          orphans++;
        }
      }
    }
    expect(orphans).toBe(0);

    // Release and step until floor landing triggers negative squashRows
    sim.endDrag();
    let sawSquash = false;
    for (let i = 0; i < 60; i++) {
      sim.step(16.67, DEFAULT_PHYSICS_PARAMS, bounds);
      if (sim.squashRows <= -0.8) {
        sawSquash = true;
        break;
      }
    }
    expect(sawSquash).toBe(true);
    expect(sim.grounded).toBe(true);
  });
});

describe('2.5D height-map Sobel normals, self-shadowing, backlight rim & palette lock', () => {
  it('computes textbook hemisphere normal directions (center +Z, left -X, right +X, top -Y, bottom +Y)', () => {
    const w = 65;
    const h = 65;
    const cx = 32;
    const cy = 32;
    const radius = 24;
    const depth = new Float32Array(w * h);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = (x - cx) / radius;
        const dy = (y - cy) / radius;
        const r2 = dx * dx + dy * dy;
        if (r2 < 1.0) {
          // Smooth hemisphere height in [0.05 .. 1.0]
          depth[y * w + x] = 0.05 + 0.95 * Math.sqrt(1.0 - r2);
        }
      }
    }

    // Center apex: normal points straight toward viewer (+Z)
    const [cnx, cny, cnz] = computeSobelNormal(depth, w, h, cx, cy, 1.0, radius);
    expect(Math.abs(cnx)).toBeLessThan(1e-4);
    expect(Math.abs(cny)).toBeLessThan(1e-4);
    expect(cnz).toBeCloseTo(1.0, 4);

    // Left slope (x < cx): normal tilts toward -X
    const [lnx, lny, lnz] = computeSobelNormal(depth, w, h, cx - 12, cy, 1.0, radius);
    expect(lnx).toBeLessThan(-0.35);
    expect(Math.abs(lny)).toBeLessThan(0.05);
    expect(lnz).toBeGreaterThan(0.5);

    // Right slope (x > cx): normal tilts toward +X (symmetric with left)
    const [rnx, rny, rnz] = computeSobelNormal(depth, w, h, cx + 12, cy, 1.0, radius);
    expect(rnx).toBeGreaterThan(0.35);
    expect(rnx).toBeCloseTo(-lnx, 4);
    expect(Math.abs(rny)).toBeLessThan(0.05);
    expect(rnz).toBeCloseTo(lnz, 4);

    // Top slope (y < cy): normal tilts toward -Y
    const [tnx, tny, tnz] = computeSobelNormal(depth, w, h, cx, cy - 12, 1.0, radius);
    expect(Math.abs(tnx)).toBeLessThan(0.05);
    expect(tny).toBeLessThan(-0.35);
    expect(tnz).toBeGreaterThan(0.5);

    // Bottom slope (y > cy): normal tilts toward +Y (symmetric with top)
    const [bnx, bny, bnz] = computeSobelNormal(depth, w, h, cx, cy + 12, 1.0, radius);
    expect(Math.abs(bnx)).toBeLessThan(0.05);
    expect(bny).toBeGreaterThan(0.35);
    expect(bny).toBeCloseTo(-tny, 4);
    expect(bnz).toBeCloseTo(tnz, 4);
  });

  it('casts height-map raymarch self-shadow from overhanging bangs onto lower forehead', () => {
    const w = 32;
    const h = 32;
    const depth = new Float32Array(w * h);
    // Flat forehead plane at z = 0.50, realistic overhanging bangs at y=6..14 with z = 0.68 (~6px overhang)
    for (let y = 6; y <= 24; y++) {
      for (let x = 6; x <= 25; x++) {
        depth[y * w + x] = y <= 14 ? 0.68 : 0.50;
      }
    }

    // 45-degree top-down light (ly = -0.71, lz = 0.71): ~6px shadow cast below y=14
    const foreheadUnderBangs = traceHeightShadow(depth, w, h, 16, 17, 0, -0.71, 0.71, 34);
    const lowerChinFarFromBangs = traceHeightShadow(depth, w, h, 16, 24, 0, -0.71, 0.71, 34);
    const bangsTop = traceHeightShadow(depth, w, h, 16, 10, 0, -0.71, 0.71, 34);

    expect(foreheadUnderBangs).toBe(true);
    expect(lowerChinFarFromBangs).toBe(false);
    expect(bangsTop).toBe(false);
  });

  it('warps depth alongside RGBA during physics deformation and keeps 100% palette lock across all 4 height modes, self-shadow, and backlight (lightZ < 0)', () => {
    const src = makeSynthetic39ColorSource();
    const n = src.width * src.height;
    const synthDepth = new Float32Array(n);
    for (let y = 0; y < src.height; y++) {
      for (let x = 0; x < src.width; x++) {
        const i = y * src.width + x;
        if (src.baseRgba[i * 4 + 3] >= 128 || src.tailRgba[i * 4 + 3] >= 128) {
          const dx = (x - 43) / 36;
          const dy = (y - 65) / 60;
          synthDepth[i] = Math.max(0.1, Math.min(1.0, 0.85 - 0.35 * (dx * dx + dy * dy)));
        }
      }
    }

    const sim = new PixelPhysicsSim();
    const padX = 8;
    const padY = 8;
    const workW = src.width + padX * 2;
    const workH = src.height + padY * 2;
    const out: DeformOutput = {
      width: workW,
      height: workH,
      padX,
      padY,
      rgba: new Uint8ClampedArray(workW * workH * 4),
      regions: new Uint8Array(workW * workH),
      emissive: new Uint8Array(workW * workH),
      depth: new Float32Array(workW * workH),
    };
    const scratch = createLightingScratch(workW, workH);

    sim.reset(20, 20);
    sim.toss(3, -8);
    for (let i = 0; i < 12; i++) {
      sim.step(16.67, DEFAULT_PHYSICS_PARAMS, { minX: 0, maxX: 50, minY: 0, floorY: 20 });
    }
    sim.deform(src, DEFAULT_PHYSICS_PARAMS, out, synthDepth);

    // Every non-zero depth pixel should align with opaque pixels
    let nonZeroDepth = 0;
    for (let i = 0; i < workW * workH; i++) {
      if (out.depth![i] > 0) {
        nonZeroDepth++;
        expect(out.rgba[i * 4 + 3]).toBe(255);
      }
    }
    expect(nonZeroDepth).toBeGreaterThan(1000);

    const baseCopy = new Uint8ClampedArray(out.rgba);
    const configs: Array<{ cfg: LightingParams; depth: Float32Array | null }> = [
      { cfg: { ...DEFAULT_LIGHTING_PARAMS, depthSource: 'distance', lightX: 16, lightY: 22, lightZ: 38 }, depth: null },
      { cfg: { ...DEFAULT_LIGHTING_PARAMS, depthSource: 'a', lightX: 16, lightY: 22, lightZ: 38, selfShadow: true }, depth: out.depth! },
      { cfg: { ...DEFAULT_LIGHTING_PARAMS, depthSource: 'b', lightX: 90, lightY: 50, lightZ: 32, selfShadow: true }, depth: out.depth! },
      { cfg: { ...DEFAULT_LIGHTING_PARAMS, depthSource: 'c', lightX: 50, lightY: 4, lightZ: 24, selfShadow: true }, depth: out.depth! },
      // Backlight (lightZ < 0) with contour rim +1/+2
      { cfg: { ...DEFAULT_LIGHTING_PARAMS, depthSource: 'c', lightX: 52, lightY: 64, lightZ: -32, selfShadow: true, rimLight: true }, depth: out.depth! },
      { cfg: { ...DEFAULT_LIGHTING_PARAMS, depthSource: 'c', mode: 'preset', timePreset: 'night', selfShadow: true, neonThinking: true }, depth: out.depth! },
    ];

    for (const { cfg, depth } of configs) {
      out.rgba.set(baseCopy);
      applyPixelLighting(out.rgba, out.emissive, workW, workH, cfg, scratch, COMPILED_RAMPS, depth);
      expect(findOutOfPalettePixels(out.rgba, COMPILED_RAMPS)).toEqual([]);
    }

    // Verify depth decoders round-trip 16-bit and 8-bit buffers cleanly
    const u16 = new Uint16Array([0, 4096, 34816, 65535]);
    const dec16 = decodeDepthFromU16(u16, 2, 2);
    expect(dec16[0]).toBe(0);
    expect(dec16[1]).toBeCloseTo(0.001, 2);
    expect(dec16[2]).toBeCloseTo(0.5, 2);
    expect(dec16[3]).toBeCloseTo(1.0, 4);

    const rgba8 = new Uint8ClampedArray([0, 0, 0, 0, 16, 16, 16, 255, 136, 136, 136, 255, 255, 255, 255, 255]);
    const dec8 = decodeDepthFromRgba(rgba8, 2, 2);
    expect(dec8[0]).toBe(0);
    expect(dec8[1]).toBeCloseTo(0.001, 2);
    expect(dec8[2]).toBeCloseTo(0.5, 1);
    expect(dec8[3]).toBeCloseTo(1.0, 4);
  });
});
