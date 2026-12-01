import { describe, expect, it } from 'vitest';
import {
  fitsInBounds,
  placeFloatingRect,
  placeStackedPair,
  placeToastAboveAnchor,
  rectsOverlap,
  resolveFloatingPanels,
  type AnchorRect,
  type StageBounds,
} from '../src/renderer/ui/layout.js';

describe('resolveFloatingPanels (mutual exclusion)', () => {
  it('hides status cards and tray when input bubble is open, while allowing proposal alongside input', () => {
    expect(
      resolveFloatingPanels({
        inputOpen: true,
        trayOpen: true,
        hasProposals: false,
        candidateCardId: 'mini-2',
      }),
    ).toEqual({
      showInput: true,
      showTray: false,
      showProposal: false,
      activeCardId: null,
    });

    expect(
      resolveFloatingPanels({
        inputOpen: true,
        trayOpen: false,
        hasProposals: true,
        candidateCardId: 'mini-2',
      }),
    ).toEqual({
      showInput: true,
      showTray: false,
      showProposal: true,
      activeCardId: null,
    });
  });

  it('hides status cards and proposal when session tray is open', () => {
    expect(
      resolveFloatingPanels({
        inputOpen: false,
        trayOpen: true,
        hasProposals: true,
        candidateCardId: 'mini-1',
      }),
    ).toEqual({
      showInput: false,
      showTray: true,
      showProposal: false,
      activeCardId: null,
    });
  });

  it('hides status cards when a standalone proposal is pending', () => {
    expect(
      resolveFloatingPanels({
        inputOpen: false,
        trayOpen: false,
        hasProposals: true,
        candidateCardId: 'mini-1',
      }),
    ).toEqual({
      showInput: false,
      showTray: false,
      showProposal: true,
      activeCardId: null,
    });
  });

  it('shows the single focused status card only when input, tray, and proposal are closed', () => {
    expect(
      resolveFloatingPanels({
        inputOpen: false,
        trayOpen: false,
        hasProposals: false,
        candidateCardId: 'mini-3',
      }),
    ).toEqual({
      showInput: false,
      showTray: false,
      showProposal: false,
      activeCardId: 'mini-3',
    });
  });
});

describe('placeFloatingRect (flip & bounds clamping)', () => {
  const bounds: StageBounds = { width: 640, height: 480, margin: 6 };

  it('places centered above anchor when there is enough top space', () => {
    const anchor: AnchorRect = { x: 260, y: 260, width: 96, height: 128 };
    const placed = placeFloatingRect(anchor, { width: 280, height: 140 }, bounds, 10);

    expect(placed.placement).toBe('top');
    expect(placed.top).toBe(260 - 10 - 140);
    expect(placed.left).toBe(Math.round(260 + 48 - 140));
    expect(fitsInBounds(placed, bounds)).toBe(true);
  });

  it('flips vertically to bottom when top space is insufficient', () => {
    const anchor: AnchorRect = { x: 240, y: 40, width: 96, height: 128 };
    const placed = placeFloatingRect(anchor, { width: 260, height: 140 }, bounds, 10);

    expect(placed.placement).toBe('bottom');
    expect(placed.top).toBe(40 + 128 + 10);
    expect(fitsInBounds(placed, bounds)).toBe(true);
  });

  it('switches to side when neither top nor bottom fits inside stage height', () => {
    const tightVertical: StageBounds = { width: 700, height: 220, margin: 6 };
    const anchor: AnchorRect = { x: 40, y: 40, width: 120, height: 140 };
    const placed = placeFloatingRect(
      anchor,
      { width: 260, height: 140 },
      tightVertical,
      10,
    );

    expect(placed.placement).toBe('right');
    expect(placed.left).toBe(40 + 120 + 10);
    expect(fitsInBounds(placed, tightVertical)).toBe(true);
  });

  it('clamps horizontally inside left and right stage margins', () => {
    const nearLeft: AnchorRect = { x: 10, y: 260, width: 80, height: 120 };
    const pLeft = placeFloatingRect(nearLeft, { width: 300, height: 120 }, bounds, 10);
    expect(pLeft.left).toBe(bounds.margin);
    expect(fitsInBounds(pLeft, bounds)).toBe(true);

    const nearRight: AnchorRect = { x: 550, y: 260, width: 80, height: 120 };
    const pRight = placeFloatingRect(nearRight, { width: 300, height: 120 }, bounds, 10);
    expect(pRight.left + pRight.width).toBe(bounds.width - bounds.margin);
    expect(fitsInBounds(pRight, bounds)).toBe(true);
  });
});

describe('placeStackedPair (input + proposal never overlap or overflow)', () => {
  it('stacks proposal directly above input bubble when vertical space permits', () => {
    const bounds: StageBounds = { width: 720, height: 640, margin: 6 };
    const bigAnchor: AnchorRect = { x: 16, y: 380, width: 154, height: 244 };

    const { primary, secondary } = placeStackedPair(
      bigAnchor,
      { width: 336, height: 180 },
      { width: 328, height: 120 },
      bounds,
      10,
    );

    expect(fitsInBounds(primary, bounds)).toBe(true);
    expect(fitsInBounds(secondary, bounds)).toBe(true);
    expect(rectsOverlap(primary, secondary)).toBe(false);
    expect(secondary.top + secondary.height).toBeLessThanOrEqual(primary.top);
  });

  it('automatically shifts proposal to the side when vertical space cannot hold both stacked', () => {
    const bounds: StageBounds = { width: 760, height: 420, margin: 6 };
    const bigAnchor: AnchorRect = { x: 16, y: 170, width: 154, height: 244 };

    const { primary, secondary } = placeStackedPair(
      bigAnchor,
      { width: 336, height: 150 },
      { width: 328, height: 130 },
      bounds,
      10,
    );

    expect(fitsInBounds(primary, bounds)).toBe(true);
    expect(fitsInBounds(secondary, bounds)).toBe(true);
    expect(rectsOverlap(primary, secondary)).toBe(false);
    expect(secondary.placement).toBe('right');
  });
});

describe('placeToastAboveAnchor (anchored to clicked mini cat)', () => {
  const bounds: StageBounds = { width: 760, height: 420, margin: 6 };

  it('centers the toast directly above the clicked mini cat head', () => {
    const mini1: AnchorRect = { x: 186, y: 240, width: 96, height: 128 };
    const mini3: AnchorRect = { x: 410, y: 240, width: 96, height: 128 };
    const toastSize = { width: 200, height: 34 };

    const t1 = placeToastAboveAnchor(mini1, toastSize, bounds, 8);
    const t3 = placeToastAboveAnchor(mini3, toastSize, bounds, 8);

    expect(t1.placement).toBe('top');
    expect(t1.top + t1.height + 8).toBe(mini1.y);
    expect(t1.left + t1.width / 2).toBeCloseTo(mini1.x + mini1.width / 2, 0);
    expect(fitsInBounds(t1, bounds)).toBe(true);

    expect(t3.placement).toBe('top');
    expect(t3.top + t3.height + 8).toBe(mini3.y);
    expect(t3.left + t3.width / 2).toBeCloseTo(mini3.x + mini3.width / 2, 0);
    expect(t3.left).toBeGreaterThan(t1.left);
    expect(fitsInBounds(t3, bounds)).toBe(true);
  });

  it('shifts above an open card on the same mini cat so toast never overlaps card buttons', () => {
    const mini2: AnchorRect = { x: 298, y: 240, width: 96, height: 128 };
    const openCard = { left: 200, top: 80, width: 292, height: 150 };
    const toastSize = { width: 200, height: 34 };

    const toast = placeToastAboveAnchor(mini2, toastSize, bounds, 8, openCard);
    expect(fitsInBounds(toast, bounds)).toBe(true);
    expect(rectsOverlap(toast, openCard)).toBe(false);
    expect(toast.left + toast.width / 2).toBeCloseTo(mini2.x + mini2.width / 2, 0);
    expect(toast.top + toast.height + 8).toBe(openCard.top);
  });
});
