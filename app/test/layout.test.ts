import { describe, expect, it } from 'vitest';
import { layoutMinis } from '../src/renderer/stage/layout.js';

describe('layoutMinis', () => {
  it('returns empty xs and width equal to bigW when count is 0', () => {
    expect(layoutMinis(0, 77, 48, 8)).toEqual({
      xs: [],
      width: 77,
    });
  });

  it('places mini cats to the right of big cat with consistent gap', () => {
    const res1 = layoutMinis(1, 77, 48, 8);
    expect(res1).toEqual({
      xs: [85],
      width: 133,
    });

    const res3 = layoutMinis(3, 77, 48, 8);
    expect(res3).toEqual({
      xs: [85, 141, 197],
      width: 245,
    });
    expect(res3.xs[1] - (res3.xs[0] + 48)).toBe(8);
    expect(res3.xs[2] - (res3.xs[1] + 48)).toBe(8);
    expect(res3.xs[2] + 48).toBe(res3.width);
  });

  it('does not truncate when count is 7 (truncation is handled by registry)', () => {
    const res = layoutMinis(7, 77, 48, 8);
    expect(res.xs).toHaveLength(7);
    expect(res.xs[0]).toBe(85);
    expect(res.xs[6]).toBe(77 + 8 + 6 * (48 + 8));
    expect(res.width).toBe(res.xs[6] + 48);
  });

  it('works with scaled pixel dimensions and treats negative count as 0', () => {
    const scaled = layoutMinis(2, 154, 96, 16);
    expect(scaled).toEqual({
      xs: [170, 282],
      width: 378,
    });

    expect(layoutMinis(-2, 77, 48, 8)).toEqual({
      xs: [],
      width: 77,
    });
  });
});
