import { describe, expect, it } from 'vitest';
import {
  applyLighting,
  compileRamps,
  RAMPS_CONFIG,
  type LightState,
} from '../src/renderer/pixelfx/lighting.js';

const ORIGINAL = [138, 128, 232, 255]; // #8a80e8
const DARKER = [112, 102, 208, 255]; // #7066d0
const LIGHTER = [166, 164, 254, 255]; // #a6a4fe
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
