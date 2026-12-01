import { describe, expect, it } from 'vitest';
import { clampToDisplays, isDrag } from '../src/main/window-geometry.js';

describe('clampToDisplays', () => {
  const primary = {
    id: 1,
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  };
  const secondary = {
    id: 2,
    workArea: { x: 1920, y: 0, width: 1920, height: 1040 },
  };

  it('keeps position unchanged when original display is present and window fits inside', () => {
    const res = clampToDisplays(
      { x: 2100, y: 500, displayId: 2 },
      { width: 200, height: 260 },
      [primary, secondary],
    );
    expect(res).toEqual({ x: 2100, y: 500 });
  });

  it('moves window into primary display when original display was unplugged', () => {
    const res = clampToDisplays(
      { x: 2200, y: 500, displayId: 2 },
      { width: 200, height: 260 },
      [primary],
    );
    expect(res.x).toBeGreaterThanOrEqual(primary.workArea.x);
    expect(res.y).toBeGreaterThanOrEqual(primary.workArea.y);
    expect(res.x + 200).toBeLessThanOrEqual(primary.workArea.x + primary.workArea.width);
    expect(res.y + 260).toBeLessThanOrEqual(primary.workArea.y + primary.workArea.height);
  });

  it('clamps back into workArea when partially overflowing the right or bottom edge', () => {
    const res = clampToDisplays(
      { x: 1850, y: 900, displayId: 1 },
      { width: 200, height: 260 },
      [primary],
    );
    expect(res).toEqual({ x: 1720, y: 780 });
  });

  it('clamps back into workArea when overflowing top-left edge', () => {
    const res = clampToDisplays(
      { x: -50, y: -20, displayId: 1 },
      { width: 200, height: 260 },
      [primary],
    );
    expect(res).toEqual({ x: 0, y: 0 });
  });

  it('pins to workArea origin when window is larger than the display', () => {
    const res = clampToDisplays(
      { x: 100, y: 100, displayId: 1 },
      { width: 2500, height: 1500 },
      [primary],
    );
    expect(res).toEqual({ x: 0, y: 0 });
  });

  it('handles negative-coordinate secondary monitor when still attached', () => {
    const leftMonitor = {
      id: 3,
      workArea: { x: -1920, y: 0, width: 1920, height: 1040 },
    };
    const res = clampToDisplays(
      { x: -1800, y: 400, displayId: 3 },
      { width: 200, height: 260 },
      [primary, leftMonitor],
    );
    expect(res).toEqual({ x: -1800, y: 400 });
  });
});

describe('isDrag', () => {
  it('returns false when movement distance is at or below 4 pixels', () => {
    expect(isDrag(0, 0)).toBe(false);
    expect(isDrag(3, 0)).toBe(false);
    expect(isDrag(0, -4)).toBe(false);
    expect(isDrag(2, 3)).toBe(false);
  });

  it('returns true when movement distance exceeds 4 pixels', () => {
    expect(isDrag(5, 0)).toBe(true);
    expect(isDrag(-5, 0)).toBe(true);
    expect(isDrag(3, 4)).toBe(true);
  });
});
