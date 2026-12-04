import { describe, expect, it } from 'vitest';
import { clampPhysicsPosition, getTaskbarSide } from '../src/main/window.js';
import {
  clampRoamTarget,
  clampToDisplays,
  cursorToBigNative,
  isDrag,
} from '../src/main/window-geometry.js';

describe('pet window physics geometry', () => {
  it('detects the taskbar edge on a negative-coordinate display', () => {
    const bounds = { x: -1920, y: -100, width: 1920, height: 1080 };
    expect(getTaskbarSide(bounds, { ...bounds, height: 1040 })).toBe('bottom');
    expect(getTaskbarSide(bounds, { ...bounds, y: -60, height: 1040 })).toBe('top');
    expect(getTaskbarSide(bounds, { ...bounds, x: -1880, width: 1880 })).toBe('left');
    expect(getTaskbarSide(bounds, { ...bounds, width: 1880 })).toBe('right');
    expect(getTaskbarSide(bounds, bounds)).toBe('bottom');
  });

  it('clamps moves against the current display using the foot anchor', () => {
    const display = {
      id: 2,
      workArea: { x: -1880, y: -100, width: 1880, height: 1080 },
    };
    const stage = { width: 260, height: 324 };
    expect(clampPhysicsPosition({ x: 1920, y: 999 }, stage, 280, display))
      .toEqual({ x: -260, y: 700 });
    expect(clampPhysicsPosition({ x: -2000, y: -200 }, stage, 280, display))
      .toEqual({ x: -1880, y: -100 });
    expect(clampPhysicsPosition({ x: -500, y: 680 }, stage, 280, display))
      .toEqual({ x: -500, y: 680 });
  });
});

it('cursorToBigNative maps screen point into big-cat native space', () => {
  const bounds = { x: -900, y: 200, width: 240, height: 400 };
  const pad = { x: 24, top: 50 };
  expect(cursorToBigNative({ x: -764, y: 380 }, bounds, 2, pad)).toEqual({ x: 44, y: 40 });
  expect(cursorToBigNative({ x: -924, y: 140 }, bounds, 2, pad)).toEqual({ x: -36, y: -80 });
});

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

describe('clampRoamTarget', () => {
  const workArea = { x: 0, y: 0, width: 1920, height: 1040 };

  it('roam target clamped to work area', () => {
    // Clamped to workArea right edge so window stays completely inside
    expect(clampRoamTarget(1600, 1900, workArea, 200)).toBe(1720);

    // Clamped to workArea left edge
    expect(clampRoamTarget(200, -300, workArea, 200)).toBe(0);

    // Clamped to at most workArea.width / 2 (960) away from homeX
    expect(clampRoamTarget(1500, 100, workArea, 200)).toBe(540);
    expect(clampRoamTarget(100, 1600, workArea, 200)).toBe(1060);

    // Within both constraints remains unchanged
    expect(clampRoamTarget(1000, 700, workArea, 200)).toBe(700);

    // Negative-coordinate secondary monitor
    const leftMonitor = { x: -1920, y: 0, width: 1920, height: 1040 };
    expect(clampRoamTarget(-400, -1800, leftMonitor, 200)).toBe(-1360);
    expect(clampRoamTarget(-300, 100, leftMonitor, 200)).toBe(-200);

    // Work area shrank / monitor changed while pet was out (homeX outside new workArea)
    const smaller = { x: 0, y: 0, width: 1000, height: 800 };
    const res = clampRoamTarget(1800, 1700, smaller, 200);
    expect(res).toBeGreaterThanOrEqual(smaller.x);
    expect(res + 200).toBeLessThanOrEqual(smaller.x + smaller.width);

    // Window wider than workArea pins to workArea.x
    expect(clampRoamTarget(100, 500, smaller, 1200)).toBe(0);
  });
});
