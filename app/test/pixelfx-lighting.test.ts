import { describe, expect, it } from 'vitest';
import {
  applyLighting,
  bigLightState,
  compileRamps,
  isLightingActive,
  miniLightState,
  RAMPS_CONFIG,
  type LightState,
} from '../src/renderer/pixelfx/lighting.js';

const ORIGINAL = [138, 128, 232, 255]; // #8a80e8
const DARKER = [112, 102, 208, 255]; // #7066d0
const LIGHTER = [166, 164, 254, 255]; // #a6a4fe
const SKIN = [247, 210, 204, 255]; // #f7d2cc
const SKIN_WARMER = [218, 128, 150, 255]; // #da8096
const MINI_UNMAPPED = [132, 208, 251, 255]; // #84d0fb (mini hairpin cyan, not in big ramps)
const OUTLINE = [27, 20, 46, 255];
const TRANSPARENT = [0, 0, 0, 0];
const ramps = compileRamps();

describe('pixel lighting', () => {
  it('time mode at noon leaves colors unchanged', () => {
    const src = new Uint8ClampedArray([...OUTLINE, ...ORIGINAL, ...TRANSPARENT]);
    const out = new Uint8ClampedArray(src.length);
    applyLighting(src, 3, 1, out, { mode: 'time', hour: 12 }, ramps);
    expect(out).toEqual(src);
  });

  it('night mode darkens one ramp step', () => {
    const src = new Uint8ClampedArray([...OUTLINE, ...ORIGINAL, ...TRANSPARENT]);
    const out = new Uint8ClampedArray(src.length);
    applyLighting(src, 3, 1, out, { mode: 'time', hour: 22 }, ramps);
    expect(Array.from(out)).toEqual([...OUTLINE, ...DARKER, ...TRANSPARENT]);
    expect(Array.from(src)).toEqual([...OUTLINE, ...ORIGINAL, ...TRANSPARENT]);
  });

  it('mouse mode lights the side facing the cursor', () => {
    const src = new Uint8ClampedArray([...ORIGINAL, ...ORIGINAL, ...ORIGINAL]);
    const out = new Uint8ClampedArray(src.length);
    applyLighting(src, 3, 1, out, { mode: 'mouse', hour: 12, mouse: { x: 6, y: 0 } }, ramps);
    expect(Array.from(out)).toEqual([...DARKER, ...ORIGINAL, ...LIGHTER]);
    applyLighting(src, 3, 1, out, { mode: 'mouse', hour: 12, mouse: { x: -4, y: 0 } }, ramps);
    expect(Array.from(out)).toEqual([...LIGHTER, ...ORIGINAL, ...DARKER]);
  });

  it('dusk warms one step', () => {
    const src = new Uint8ClampedArray([...OUTLINE, ...ORIGINAL, ...SKIN, ...TRANSPARENT]);
    const out = new Uint8ClampedArray(src.length);

    applyLighting(src, 4, 1, out, { mode: 'time', hour: 16 }, ramps);
    expect(Array.from(out)).toEqual([...OUTLINE, ...ORIGINAL, ...SKIN, ...TRANSPARENT]);

    for (const hour of [17, 18]) {
      applyLighting(src, 4, 1, out, { mode: 'time', hour }, ramps);
      expect(Array.from(out)).toEqual([...OUTLINE, ...LIGHTER, ...SKIN_WARMER, ...TRANSPARENT]);
    }

    applyLighting(src, 4, 1, out, { mode: 'time', hour: 19 }, ramps);
    expect(Array.from(out)).toEqual([...OUTLINE, ...DARKER, ...SKIN_WARMER, ...TRANSPARENT]);
  });

  it('mini cats use time lighting', () => {
    expect(miniLightState('time', 22)).toEqual({ mode: 'time', hour: 22 });
    expect(miniLightState('mouse', 18)).toEqual({ mode: 'time', hour: 18 });
    expect(miniLightState('off', 22)).toEqual({ mode: 'off', hour: 22 });

    const src = new Uint8ClampedArray([
      ...OUTLINE,
      ...ORIGINAL,
      ...MINI_UNMAPPED,
      ...TRANSPARENT,
    ]);
    const out = new Uint8ClampedArray(src.length);

    // Even when Big Cat is in mouse mode, mini cats follow time-of-day lighting
    // and keep unmapped colors unchanged.
    applyLighting(src, 4, 1, out, miniLightState('mouse', 22), ramps);
    expect(Array.from(out)).toEqual([...OUTLINE, ...DARKER, ...MINI_UNMAPPED, ...TRANSPARENT]);

    applyLighting(src, 4, 1, out, miniLightState('mouse', 18), ramps);
    expect(Array.from(out)).toEqual([...OUTLINE, ...LIGHTER, ...MINI_UNMAPPED, ...TRANSPARENT]);

    applyLighting(src, 4, 1, out, miniLightState('off', 22), ramps);
    expect(Array.from(out)).toEqual(Array.from(src));
  });

  it('bigLightState maps cursor into padded native canvas coordinates and skips off/daytime', () => {
    expect(bigLightState('mouse', 12, { x: 10, y: 20 }, { x: 4, top: 6 })).toEqual({
      mode: 'mouse',
      hour: 12,
      mouse: { x: 14, y: 26 },
    });
    expect(bigLightState('time', 18, { x: 10, y: 20 }, { x: 4, top: 6 })).toEqual({
      mode: 'time',
      hour: 18,
    });
    expect(bigLightState('off', 22, { x: 10, y: 20 }, { x: 4, top: 6 })).toEqual({
      mode: 'off',
      hour: 22,
    });
    expect(bigLightState('mouse', 12, null, { x: 4, top: 6 })).toEqual({
      mode: 'mouse',
      hour: 12,
    });

    expect(isLightingActive({ mode: 'off', hour: 22 })).toBe(false);
    expect(isLightingActive({ mode: 'time', hour: 12 })).toBe(false);
    expect(isLightingActive({ mode: 'time', hour: 18 })).toBe(true);
    expect(isLightingActive({ mode: 'time', hour: 22 })).toBe(true);
    expect(isLightingActive({ mode: 'mouse', hour: 12 })).toBe(false);
    expect(isLightingActive({ mode: 'mouse', hour: 12, mouse: { x: 5, y: 5 } })).toBe(true);
  });

  it('lighting output stays in palette', () => {
    const palette = new Set(RAMPS_CONFIG.palette);
    expect(palette.size).toBe(39);
    const colors = [...palette].flatMap((hex) => {
      const rgb = Number.parseInt(hex.slice(1), 16);
      return [rgb >> 16, (rgb >> 8) & 255, rgb & 255, 255];
    });
    const src = new Uint8ClampedArray([...colors, ...TRANSPARENT]);
    const out = new Uint8ClampedArray(src.length);
    const modes: LightState[] = [
      { mode: 'off', hour: 22 },
      { mode: 'time', hour: 6 },
      { mode: 'time', hour: 17 },
      { mode: 'time', hour: 19 },
      { mode: 'mouse', hour: 12, mouse: { x: -10, y: 0 } },
      { mode: 'mouse', hour: 12, mouse: { x: 45, y: 0 } },
    ];

    for (const mode of modes) {
      applyLighting(src, src.length / 4, 1, out, mode, ramps);
      for (let i = 0; i < out.length; i += 4) {
        expect(out[i + 3]).toBe(src[i + 3]);
        if (out[i + 3] === 0) continue;
        const rgb = (out[i] << 16) | (out[i + 1] << 8) | out[i + 2];
        expect(palette.has(`#${rgb.toString(16).padStart(6, '0')}`)).toBe(true);
      }
    }
  });
});
