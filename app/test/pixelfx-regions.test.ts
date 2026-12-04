import { describe, expect, it } from 'vitest';
import { ChainSim } from '../src/renderer/pixelfx/chains.js';
import {
  REGION_AHOGE,
  REGION_BODY,
  REGION_EMPTY,
  REGION_HAIR_L,
  REGION_HAIR_R,
  REGION_SKIRT,
  regionsFor,
} from '../src/renderer/pixelfx/regions.js';
import type { AtlasJson, AtlasRegion } from '../src/renderer/sprites/atlas.js';

function makeAtlasWithRegions(regions?: Record<string, AtlasRegion>): AtlasJson {
  return {
    image: 'big.png',
    nativeSize: { w: 20, h: 20 },
    baseline: 19,
    frames: {
      idle_0: { x: 0, y: 0, w: 8, h: 10, ox: 6, oy: 4 },
      'base/idle-0': { x: 0, y: 0, w: 8, h: 10, ox: 6, oy: 4 },
      'base/walk_r_0': { x: 8, y: 0, w: 8, h: 10, ox: 6, oy: 4 },
      'base/new_pose_0': { x: 16, y: 0, w: 8, h: 10, ox: 6, oy: 4 },
    },
    anims: {
      idle: { frames: ['idle_0'], ms: 650, loop: true },
    },
    puppet: {
      rig: {
        canvas: { w: 20, h: 20 },
        pad: { l: 2, t: 1, r: 2, b: 1 },
        base: {
          idle: { frames: ['idle-0'], ms: 650, headOffset: [[0, 0]] },
          walk_r: { frames: ['walk_r_0'], ms: 180, headOffset: [[0, 0]] },
          new_pose: { frames: ['new_pose_0'], ms: 650, headOffset: [[0, 0]] },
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
    ...(regions ? { regions } : {}),
  };
}

describe('pixelfx packed regions', () => {
  it('pose without regions disables chains', () => {
    // 1) Atlas with packed regions for idle-0 only; new_pose_0 has no region map
    const atlas = makeAtlasWithRegions({
      'base/idle-0': {
        w: 8,
        h: 10,
        ox: 6,
        oy: 4,
        rle: '1:80',
      },
    });
    const w = 24; // 20 + padL(2) + padR(2)
    const h = 22; // 20 + padT(1) + padB(1)
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = 166;
      rgba[i * 4 + 1] = 164;
      rgba[i * 4 + 2] = 254;
      rgba[i * 4 + 3] = 255;
    }

    // Missing pose returns null without throwing
    expect(regionsFor(atlas, 'base/new_pose_0', rgba)).toBeNull();
    expect(regionsFor(atlas, 'new_pose_0', rgba)).toBeNull();

    // Atlas with no regions map at all returns null even for idle-0
    const atlasNoRegions = makeAtlasWithRegions(undefined);
    expect(regionsFor(atlasNoRegions, 'base/idle-0', rgba)).toBeNull();

    // When regionsFor returns null, chains are disabled and frame stays unchanged
    const missing = regionsFor(atlas, 'base/new_pose_0', rgba);
    const out = new Uint8ClampedArray(rgba.length);
    if (missing) {
      const sim = new ChainSim(missing);
      sim.step(1000 / 60, { vx: 10, vy: -8 });
      sim.deform(rgba, w, h, out);
    } else {
      out.set(rgba);
    }
    expect(out).toEqual(rgba);
  });

  it('decodes packed regions for a pose', () => {
    // 8x10 crop:
    // row 0: ahoge (5) x8
    // rows 1..7: hair_l (2) x2, body (1) x4, hair_r (3) x2
    // rows 8..9: skirt (6) x8
    const rows = [
      '5:8',
      ...Array.from({ length: 7 }, () => '2:2,1:4,3:2'),
      '6:16',
    ];
    const atlas = makeAtlasWithRegions({
      'base/walk_r_0': {
        w: 8,
        h: 10,
        ox: 6,
        oy: 4,
        rle: rows.join(','),
      },
    });

    // Padded offscreen canvas: 20+2+2 = 24 wide, 20+1+1 = 22 tall
    // Crop placed at (ox + padL, oy + padT) = (6 + 2, 4 + 1) = (8, 5)
    const paddedW = 24;
    const paddedH = 22;
    const paddedRgba = new Uint8ClampedArray(paddedW * paddedH * 4);

    const map = regionsFor(atlas, 'base/walk_r_0', paddedRgba);
    expect(map).not.toBeNull();
    expect(map!.width).toBe(paddedW);
    expect(map!.height).toBe(paddedH);

    // Outside the cropped placement is empty
    expect(map!.labels[0]).toBe(REGION_EMPTY);
    expect(map!.labels[4 * paddedW + 8]).toBe(REGION_EMPTY);

    // Row 0 of crop -> y = 5, x = 8..15 -> ahoge
    for (let x = 8; x < 16; x++) {
      expect(map!.labels[5 * paddedW + x]).toBe(REGION_AHOGE);
    }
    // Row 2 of crop -> y = 7 -> hair_l (8..9), body (10..13), hair_r (14..15)
    expect(map!.labels[7 * paddedW + 8]).toBe(REGION_HAIR_L);
    expect(map!.labels[7 * paddedW + 9]).toBe(REGION_HAIR_L);
    expect(map!.labels[7 * paddedW + 10]).toBe(REGION_BODY);
    expect(map!.labels[7 * paddedW + 13]).toBe(REGION_BODY);
    expect(map!.labels[7 * paddedW + 14]).toBe(REGION_HAIR_R);
    expect(map!.labels[7 * paddedW + 15]).toBe(REGION_HAIR_R);
    // Row 9 of crop -> y = 14, x = 8..15 -> skirt
    for (let x = 8; x < 16; x++) {
      expect(map!.labels[14 * paddedW + x]).toBe(REGION_SKIRT);
    }

    // Also works when called with unprefixed frameId ('walk_r_0') and unpadded native buffer (20x20)
    const nativeRgba = new Uint8ClampedArray(20 * 20 * 4);
    const nativeMap = regionsFor(atlas, 'walk_r_0', nativeRgba);
    expect(nativeMap).not.toBeNull();
    expect(nativeMap!.width).toBe(20);
    expect(nativeMap!.height).toBe(20);
    expect(nativeMap!.labels[4 * 20 + 6]).toBe(REGION_AHOGE);
    expect(nativeMap!.labels[6 * 20 + 6]).toBe(REGION_HAIR_L);
    expect(nativeMap!.labels[6 * 20 + 12]).toBe(REGION_HAIR_R);
    expect(nativeMap!.labels[13 * 20 + 10]).toBe(REGION_SKIRT);
  });
});
