import { describe, expect, it } from 'vitest';
import { ChainSim } from '../src/renderer/pixelfx/chains.js';
import {
  OUTLINE_RGB,
  REGION_BODY,
  REGION_HAIR_L,
  type RegionMap,
} from '../src/renderer/pixelfx/regions.js';

const FILL = [166, 164, 254, 255];
const DETAIL = [247, 178, 251, 255];
const OUTLINE = [...OUTLINE_RGB, 255];
const TICK = 1000 / 60;

function makeSprite() {
  const width = 26;
  const height = 32;
  const labels = new Uint8Array(width * height);
  const regions: RegionMap = { width, height, labels };
  const src = new Uint8ClampedArray(width * height * 4);

  for (let y = 3; y <= 27; y++) {
    for (let x = 6; x <= 18; x++) {
      const i = y * width + x;
      const border = x === 6 || x === 18 || y === 3 || y === 27;
      labels[i] = x < 12 ? REGION_HAIR_L : REGION_BODY;
      src.set(border ? OUTLINE : x < 9 ? DETAIL : FILL, i * 4);
    }
  }

  return { width, height, regions, src, out: new Uint8ClampedArray(src.length) };
}

describe('chain physics', () => {
  it('chain sim settles to rest within 1.5s', () => {
    const { width, height, regions, src, out } = makeSprite();
    const sim = new ChainSim(regions);
    expect(sim.settled).toBe(true);
    sim.step(TICK, { vx: 8, vy: -6 });
    expect(sim.settled).toBe(false);

    for (let frame = 0; frame < 90; frame++) {
      sim.step(TICK, { vx: 0, vy: 0 });
    }
    expect(sim.settled).toBe(true);
    sim.deform(src, width, height, out);
    expect(out).toEqual(src);

    sim.step(TICK, { vx: 8, vy: -6 });
    sim.reset();
    expect(sim.settled).toBe(true);
    sim.deform(src, width, height, out);
    expect(out).toEqual(src);
  });

  it('deform moves pixels by whole cells only', () => {
    const { width, height, regions, src, out } = makeSprite();
    const sim = new ChainSim(regions);
    for (let frame = 0; frame < 6; frame++) {
      sim.step(TICK, { vx: 8, vy: -3 });
    }
    sim.deform(src, width, height, out);

    const leftHairPixel = (24 * width + 5) * 4;
    expect(Array.from(out.subarray(leftHairPixel, leftHairPixel + 4))).toEqual(DETAIL);
    const stationaryBodyPixel = (18 * width + 15) * 4;
    expect(Array.from(out.subarray(stationaryBodyPixel, stationaryBodyPixel + 4))).toEqual(FILL);
    const allowed = new Set(['0,0,0,0', OUTLINE.join(), FILL.join(), DETAIL.join()]);
    for (let i = 0; i < out.length; i += 4) {
      expect(allowed.has(out.subarray(i, i + 4).join())).toBe(true);
    }
  });

  it('outline stays closed after deform', () => {
    const { width, height, regions, src, out } = makeSprite();
    const sim = new ChainSim(regions);
    for (let frame = 0; frame < 8; frame++) {
      sim.step(TICK, { vx: 8, vy: -6 });
    }
    sim.deform(src, width, height, out);
    expect(out).not.toEqual(src);

    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        if (out[i * 4 + 3] === 0) continue;
        const neighbors = [i - 1, i + 1, i - width, i + width];
        const opaqueNeighbors = neighbors.filter((index) => out[index * 4 + 3] === 255);
        const isOutline = out.subarray(i * 4, i * 4 + 4).join() === OUTLINE.join();
        expect(opaqueNeighbors.length).toBeGreaterThanOrEqual(isOutline ? 1 : 4);
      }
    }
  });
});
