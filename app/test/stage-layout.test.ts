import { describe, expect, it } from 'vitest';
import {
  computeStageDimensionsPure,
  type RequiredUiSpaceInput,
} from '../src/renderer/stage/stage-layout.js';

const BIG_SIZE = { w: 77, h: 122 };
const BASELINE = 120;
const NORMAL_PAD = { x: 26, top: 12, bottom: 10 };
const HOVER_BAR_SPACE = 18;
const OVERFLOW_BADGE_SPACE = 32;

function makeInput(
  overrides: Partial<RequiredUiSpaceInput> & { baseline?: number; grabStage?: boolean } = {},
) {
  const margin = overrides.margin ?? { x: 0, right: 0, y: 0 };
  const stagePad = overrides.stagePad ?? {
    x: NORMAL_PAD.x + margin.x,
    top: NORMAL_PAD.top + margin.y,
    bottom: NORMAL_PAD.bottom + margin.y,
  };
  return {
    scale: overrides.scale ?? 2,
    bigSize: BIG_SIZE,
    baseline: BASELINE,
    hoverBarSpace: HOVER_BAR_SPACE,
    overflowCount: 0,
    overflowBadgeSpace: OVERFLOW_BADGE_SPACE,
    margin,
    stagePad,
    grabStage: overrides.grabStage ?? Boolean(margin.x || margin.right || margin.y),
    ...overrides,
  };
}

describe('stage-layout margin accounting & UI space (Req 1A)', () => {
  it.each([1, 1.5, 2])(
    'counts grab margin.x / margin.right at most once at %sx with inputBubble open',
    (scale) => {
      const bubble = { width: Math.round(174 * scale), height: Math.round(66 * scale) };
      const idleGrab = computeStageDimensionsPure(
        makeInput({ scale, margin: { x: 144, right: 144, y: 128 } }),
      );
      const bubbleNoGrab = computeStageDimensionsPure(
        makeInput({ scale, inputBubble: bubble }),
      );
      const bubbleWithGrab = computeStageDimensionsPure(
        makeInput({ scale, margin: { x: 144, right: 144, y: 128 }, inputBubble: bubble }),
      );

      // The transparent grab margin must NOT be added multiple times on top of inputBubble width.
      const maxAllowedNativeW =
        Math.max(idleGrab.nativeW, bubbleNoGrab.nativeW + 144 + 144);
      expect(bubbleWithGrab.nativeW).toBeLessThanOrEqual(maxAllowedNativeW);

      // Logical (non-inset) physics width must match the base cat stage width within 1px
      // so releasing a drag with inputBubble open never clamps/snaps the cat back to center.
      const baseLogicalW = Math.ceil((BIG_SIZE.w + NORMAL_PAD.x * 2) * scale);
      expect(Math.abs(bubbleWithGrab.logicalWidthPx - baseLogicalW)).toBeLessThanOrEqual(1);
    },
  );

  it.each([1, 1.5, 2])(
    'counts grab margin at most once at %sx with sessionTray open',
    (scale) => {
      const tray = { width: Math.round(170 * scale), height: Math.round(96 * scale) };
      const trayNoGrab = computeStageDimensionsPure(
        makeInput({ scale, sessionTray: tray }),
      );
      const trayWithGrab = computeStageDimensionsPure(
        makeInput({ scale, margin: { x: 144, right: 144, y: 128 }, sessionTray: tray }),
      );

      expect(trayWithGrab.nativeW).toBeLessThanOrEqual(trayNoGrab.nativeW + 144 + 144);
      const baseLogicalW = Math.ceil((BIG_SIZE.w + NORMAL_PAD.x * 2) * scale);
      expect(Math.abs(trayWithGrab.logicalWidthPx - baseLogicalW)).toBeLessThanOrEqual(1);
    },
  );

  it.each([1, 1.5, 2])(
    'counts grab margin at most once at %sx with contextMenu or rightPanel open',
    (scale) => {
      const menuWithGrab = computeStageDimensionsPure(
        makeInput({
          scale,
          margin: { x: 144, right: 144, y: 128 },
          contextMenu: {
            main: { width: Math.round(92 * scale), height: Math.round(78 * scale) },
            maxSubmenu: { width: Math.round(118 * scale), height: Math.round(72 * scale) },
            anchorNativeX: NORMAL_PAD.x + 144 + BIG_SIZE.w + 3,
          },
        }),
      );
      const menuNoGrab = computeStageDimensionsPure(
        makeInput({
          scale,
          contextMenu: {
            main: { width: Math.round(92 * scale), height: Math.round(78 * scale) },
            maxSubmenu: { width: Math.round(118 * scale), height: Math.round(72 * scale) },
            anchorNativeX: NORMAL_PAD.x + BIG_SIZE.w + 3,
          },
        }),
      );
      expect(menuWithGrab.nativeW).toBeLessThanOrEqual(menuNoGrab.nativeW + 144 + 144);

      const panelNoGrab = computeStageDimensionsPure(
        makeInput({
          scale,
          rightPanel: { width: Math.round(196 * scale), height: Math.round(156 * scale) },
        }),
      );
      const panelWithGrab = computeStageDimensionsPure(
        makeInput({
          scale,
          margin: { x: 144, right: 144, y: 128 },
          rightPanel: { width: Math.round(196 * scale), height: Math.round(156 * scale) },
        }),
      );
      expect(panelWithGrab.nativeW).toBeLessThanOrEqual(panelNoGrab.nativeW + 144 + 144);
    },
  );
});

describe('context menu expansion side selection from workArea (Req 2)', () => {
  const menu = {
    main: { width: 92 * 2, height: 78 * 2 },
    maxSubmenu: { width: 118 * 2, height: 72 * 2 },
    anchorNativeX: NORMAL_PAD.x + BIG_SIZE.w + 3,
  };

  it('expands menu LEFT when parked near right edge of primary monitor', () => {
    const res = computeStageDimensionsPure(
      makeInput({
        scale: 2,
        contextMenu: menu,
        workArea: { x: 0, y: 0, width: 1920, height: 1040 },
        windowPos: { x: 1920 - 258, y: 1040 - 294 },
      }),
    );
    expect(res.contextMenuSide).toBe('left');
  });

  it('expands menu RIGHT when parked near left edge of primary monitor', () => {
    const res = computeStageDimensionsPure(
      makeInput({
        scale: 2,
        contextMenu: menu,
        workArea: { x: 0, y: 0, width: 1920, height: 1040 },
        windowPos: { x: 0, y: 1040 - 294 },
      }),
    );
    expect(res.contextMenuSide).toBe('right');
  });

  it('expands menu LEFT near right edge and RIGHT near left edge of negative secondary monitor', () => {
    const rightNeg = computeStageDimensionsPure(
      makeInput({
        scale: 2,
        contextMenu: menu,
        workArea: { x: -1920, y: 0, width: 1920, height: 1040 },
        windowPos: { x: -258, y: 1040 - 294 },
      }),
    );
    expect(rightNeg.contextMenuSide).toBe('left');

    const leftNeg = computeStageDimensionsPure(
      makeInput({
        scale: 2,
        contextMenu: menu,
        workArea: { x: -1920, y: 0, width: 1920, height: 1040 },
        windowPos: { x: -1920, y: 1040 - 294 },
      }),
    );
    expect(leftNeg.contextMenuSide).toBe('right');
  });

  it('keeps logical width equal to base stage when menu expands on either side (never pushes cat)', () => {
    const res = computeStageDimensionsPure(
      makeInput({
        scale: 2,
        contextMenu: menu,
        workArea: { x: 0, y: 0, width: 1920, height: 1040 },
        windowPos: { x: 1920 - 258, y: 1040 - 294 },
      }),
    );
    expect(res.logicalWidthPx).toBe((BIG_SIZE.w + NORMAL_PAD.x * 2) * 2);
  });

  it('keeps menu inside workArea on a narrow screen where neither side fits menu + submenu', () => {
    const res = computeStageDimensionsPure(
      makeInput({
        scale: 2,
        contextMenu: menu,
        workArea: { x: -1920, y: 0, width: 320, height: 600 },
        catScreenCenterX: -1760,
      }),
    );
    expect(res.logicalWidthPx).toBe((BIG_SIZE.w + NORMAL_PAD.x * 2) * 2);
    expect(['left', 'right']).toContain(res.contextMenuSide);
  });
});

describe('nest & bubble screen-space invariance across left/right widening (Req 3)', () => {
  it('keeps cat center, nest clip offset, nest center, and bubble anchor invariant when widening right or left', () => {
    const scale = 2;
    const baseLogicalX = 1662;
    const baseLogicalY = 746;
    const base = computeStageDimensionsPure(makeInput({ scale }));
    const catScreenXBase = baseLogicalX + base.centerOffsetX;
    const catFootYBase = baseLogicalY + base.footOffsetY;

    const anchorFor = (layout: ReturnType<typeof computeStageDimensionsPure>) => {
      const leftInset = layout.grabInset?.x ?? 0;
      const topInset = layout.grabInset?.y ?? 0;
      const winX = baseLogicalX - leftInset;
      const winY = baseLogicalY - topInset;
      const stagePadX = NORMAL_PAD.x + layout.leftExtraNative;
      return {
        winX,
        catScreenX: winX + layout.centerOffsetX,
        catFootY: winY + layout.footOffsetY,
        nestClipX: 0 - winX,
        nestClipFromWorkArea: 0 - baseLogicalX + leftInset,
        nestCenterScreenX: baseLogicalX + (stagePadX - layout.leftExtraNative + 0 + 64) * scale,
        bubbleCenterScreenX: winX + (stagePadX + BIG_SIZE.w / 2) * scale,
      };
    };

    const ref = anchorFor(base);
    const widenRight = computeStageDimensionsPure(
      makeInput({
        scale,
        margin: { x: 0, right: 144, y: 0 },
        rightPanel: { width: 196 * scale, height: 156 * scale },
      }),
    );
    const widenLeft = computeStageDimensionsPure(
      makeInput({
        scale,
        margin: { x: 144, right: 0, y: 0 },
        contextMenu: {
          main: { width: 92 * scale, height: 78 * scale },
          maxSubmenu: { width: 118 * scale, height: 72 * scale },
        },
        workArea: { x: 0, y: 0, width: 1920, height: 1040 },
        catScreenCenterX: catScreenXBase,
      }),
    );
    const widenBothWithBubble = computeStageDimensionsPure(
      makeInput({
        scale,
        margin: { x: 144, right: 144, y: 128 },
        inputBubble: { width: 174 * scale, height: 66 * scale },
      }),
    );

    for (const next of [widenRight, widenLeft, widenBothWithBubble]) {
      const a = anchorFor(next);
      expect(Math.abs(a.catScreenX - catScreenXBase)).toBeLessThanOrEqual(1);
      expect(Math.abs(a.catFootY - catFootYBase)).toBeLessThanOrEqual(1);
      expect(a.nestClipFromWorkArea).toBe(a.nestClipX);
      expect(Math.abs(a.nestCenterScreenX - ref.nestCenterScreenX)).toBeLessThanOrEqual(1);
      expect(Math.abs(a.bubbleCenterScreenX - ref.bubbleCenterScreenX)).toBeLessThanOrEqual(1);
    }
  });
});

describe('panels beside a cat standing on the taskbar', () => {
  const workArea = { x: 0, y: 0, width: 2048, height: 1104 };
  // The menu from the bug report: 2x cat, 125% display, feet on the taskbar.
  it.each(['contextMenu', 'rightPanel'] as const)('grows the stage upwards until %s fits above it', (kind) => {
    const box = { width: 408, height: 446 };
    const stageScreenY = 1104 - (NORMAL_PAD.top + BASELINE + 1) * 2;
    const res = computeStageDimensionsPure(makeInput({
      workArea, stageScreenY, catScreenCenterX: 1860,
      [kind]: kind === 'contextMenu' ? { main: box, maxSubmenu: { width: 350, height: 216 } } : box,
    }));
    const top = stageScreenY - res.topExtraNative * 2;
    expect(workArea.height - top).toBeGreaterThanOrEqual(box.height + 2 * 4 * 2);
  });

  it('adds no height when the whole stage is above the taskbar', () => {
    const contextMenu = { main: { width: 200, height: 200 }, maxSubmenu: { width: 200, height: 100 } };
    expect(computeStageDimensionsPure(makeInput({ workArea, stageScreenY: 300, catScreenCenterX: 900, contextMenu })).topExtraNative).toBe(0);
  });
});
