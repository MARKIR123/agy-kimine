import { describe, expect, it, vi } from 'vitest';
import {
  SHADOW_BASE_ALPHA,
  SHADOW_COLOR,
  SHADOW_HEIGHT,
  drawShadow,
  shadowRect,
} from '../src/renderer/pixelfx/shadow.js';
import type { AtlasJson } from '../src/renderer/sprites/atlas.js';
import { bigStagePad } from '../src/renderer/stage/layout.js';

function makeMinimalAtlas(padB?: number): AtlasJson {
  const atlas: AtlasJson = {
    image: 'big.png',
    nativeSize: { w: 87, h: 130 },
    baseline: 129,
    frames: { idle_0: { x: 0, y: 0, w: 87, h: 130 } },
    anims: { idle: { frames: ['idle_0'], ms: 650, loop: true } },
  };
  if (padB !== undefined) {
    atlas.puppet = {
      rig: {
        canvas: { w: 87, h: 130 },
        pad: { l: 0, t: 0, r: 0, b: padB },
        base: {},
        layers: ['base'],
        headSlots: [],
        parts: {},
        defaults: {},
      },
      anims: {},
    };
  }
  return atlas;
}

describe('pixelfx shadow', () => {
  it('full size on the ground', () => {
    const r100 = shadowRect(100, 0);
    expect(r100.w).toBe(60);
    expect(r100.h).toBe(3);
    expect(r100.alpha).toBeCloseTo(0.35, 6);

    const r87 = shadowRect(87, 0);
    expect(r87.w).toBe(Math.round(87 * 0.6));
    expect(r87.h).toBe(3);
    expect(r87.alpha).toBeCloseTo(0.35, 6);

    // Negative height clamps to ground level
    const rNeg = shadowRect(100, -15);
    expect(rNeg).toEqual(r100);
  });

  it('shrinks and fades with height (floors 0.4 / 0.25)', () => {
    const r0 = shadowRect(100, 0);
    const r30 = shadowRect(100, 30);
    const r40 = shadowRect(100, 40);
    const r60 = shadowRect(100, 60);
    const r80 = shadowRect(100, 80);
    const r300 = shadowRect(100, 300);

    // Intermediate values follow spec: w * max(0.4, 1 - h/80), alpha * max(0.25, 1 - h/60)
    expect(r30.w).toBe(Math.round(100 * 0.6 * (1 - 30 / 80)));
    expect(r30.alpha).toBeCloseTo(0.35 * 0.5, 6);
    expect(r40.w).toBe(30);
    expect(r40.h).toBe(3);
    expect(r40.alpha).toBeCloseTo(0.35 * (1 - 40 / 60), 6);

    // Monotonic shrink & fade
    expect(r0.w).toBeGreaterThan(r30.w);
    expect(r30.w).toBeGreaterThan(r40.w);
    expect(r40.w).toBeGreaterThan(r80.w);
    expect(r0.alpha).toBeGreaterThan(r30.alpha);
    expect(r30.alpha).toBeGreaterThan(r40.alpha);
    expect(r40.alpha).toBeGreaterThan(r60.alpha);

    // Alpha hits 0.25 floor at h >= 45 (1 - 45/60 = 0.25)
    expect(r60.alpha).toBeCloseTo(0.35 * 0.25, 6);
    expect(r80.alpha).toBeCloseTo(0.35 * 0.25, 6);
    expect(r300.alpha).toBeCloseTo(0.35 * 0.25, 6);

    // Width hits 0.4 floor at h >= 48 (1 - 48/80 = 0.4)
    expect(r80.w).toBe(Math.round(100 * 0.6 * 0.4));
    expect(r300.w).toBe(Math.round(100 * 0.6 * 0.4));
    expect(r300.h).toBe(3);
  });

  it('stage bottom pad leaves room for shadow', () => {
    const noPuppetPad = bigStagePad(makeMinimalAtlas());
    expect(noPuppetPad.bottom).toBeGreaterThanOrEqual(3);
    expect(noPuppetPad.bottom).toBeGreaterThanOrEqual(SHADOW_HEIGHT);

    const zeroPad = bigStagePad(makeMinimalAtlas(0));
    expect(zeroPad.bottom).toBeGreaterThanOrEqual(3);
    expect(zeroPad.bottom).toBeGreaterThanOrEqual(SHADOW_HEIGHT);

    const largePad = bigStagePad(makeMinimalAtlas(9));
    expect(largePad.bottom).toBe(9);
  });

  it('draws a pixel-aligned 3-row ellipse with #1b142e and rect alpha', () => {
    const rects: Array<{ x: number; y: number; w: number; h: number; fillStyle: string; alpha: number }> = [];
    const ctx = {
      fillStyle: '#ffffff',
      globalAlpha: 1,
      save: vi.fn(),
      restore: vi.fn(),
      fillRect: vi.fn(function (
        this: { fillStyle: string; globalAlpha: number },
        x: number,
        y: number,
        w: number,
        h: number,
      ) {
        rects.push({ x, y, w, h, fillStyle: this.fillStyle, alpha: this.globalAlpha });
      }),
    };

    const rect = shadowRect(87, 0);
    drawShadow(ctx as unknown as CanvasRenderingContext2D, 100, 260, 2, rect);

    expect(ctx.save).toHaveBeenCalledTimes(1);
    expect(ctx.restore).toHaveBeenCalledTimes(1);
    expect(rects).toHaveLength(3);

    for (const r of rects) {
      expect(r.fillStyle).toBe(SHADOW_COLOR);
      expect(r.fillStyle).toBe('#1b142e');
      expect(r.alpha).toBeCloseTo(SHADOW_BASE_ALPHA, 6);
      expect(r.h).toBe(2);
      // Strictly aligned to native pixel grid (scale = 2)
      expect(r.x % 2).toBe(0);
      expect(r.y % 2).toBe(0);
      expect(r.w % 2).toBe(0);
    }

    // Middle row is full width, top & bottom rows are symmetric and narrower
    expect(rects[1].w).toBe(rect.w * 2);
    expect(rects[0].w).toBeLessThan(rects[1].w);
    expect(rects[0].w).toBe(rects[2].w);
    expect(rects[0].x).toBe(rects[2].x);
    // Rows are contiguous vertically with middle row at groundY
    expect(rects[0].y).toBe(258);
    expect(rects[1].y).toBe(260);
    expect(rects[2].y).toBe(262);

    // Zero width or zero alpha is a no-op
    ctx.fillRect.mockClear();
    drawShadow(ctx as unknown as CanvasRenderingContext2D, 100, 260, 2, { w: 0, h: 3, alpha: 0.35 });
    drawShadow(ctx as unknown as CanvasRenderingContext2D, 100, 260, 2, { w: 20, h: 3, alpha: 0 });
    expect(ctx.fillRect).not.toHaveBeenCalled();
  });
});
