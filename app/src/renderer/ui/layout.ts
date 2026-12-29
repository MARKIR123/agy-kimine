import { screenPixel } from '../actor/placement.js';

/**
 * Pure layout & mutual-exclusion helpers for agy-mascot floating UI panels and toasts.
 * Zero DOM dependencies so every invariant (exclusivity, non-overlap, bounds clamping,
 * flip/side-shift, mini-cat toast anchoring) is directly unit-testable.
 */

export interface BoxSize {
  width: number;
  height: number;
}

export interface AnchorRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface StageBounds {
  width: number;
  height: number;
  margin: number;
}

export type PanelPlacement = 'top' | 'bottom' | 'right' | 'left';

export interface PlacedRect {
  left: number;
  top: number;
  width: number;
  height: number;
  placement: PanelPlacement;
}

export interface FloatingPanelState {
  inputOpen: boolean;
  trayOpen: boolean;
  hasProposals: boolean;
  candidateCardId: string | null;
  contextMenuOpen?: boolean;
}

export interface FloatingPanelVisibility {
  showInput: boolean;
  showTray: boolean;
  showProposal: boolean;
  activeCardId: string | null;
}

/**
 * Enforce single-floating-panel exclusivity:
 * - Only one of: Context Menu / Input Bubble / Session Tray / Proposal Card / Mini Cat Status Card is shown.
 * - Exception: Proposal Card may stack adjacent to Input Bubble (never overlapping).
 * - Whenever Context Menu, Input Bubble, Session Tray, or Proposal Card is visible, all Status Cards are hidden.
 */
export function resolveFloatingPanels(
  state: FloatingPanelState,
): FloatingPanelVisibility {
  if (state.contextMenuOpen) {
    return {
      showInput: false,
      showTray: false,
      showProposal: false,
      activeCardId: null,
    };
  }
  if (state.inputOpen) {
    return {
      showInput: true,
      showTray: false,
      showProposal: state.hasProposals,
      activeCardId: null,
    };
  }
  if (state.trayOpen) {
    return {
      showInput: false,
      showTray: true,
      showProposal: false,
      activeCardId: null,
    };
  }
  if (state.hasProposals) {
    return {
      showInput: false,
      showTray: false,
      showProposal: true,
      activeCardId: null,
    };
  }
  return {
    showInput: false,
    showTray: false,
    showProposal: false,
    activeCardId: state.candidateCardId,
  };
}

export function rectsOverlap(
  a: Pick<PlacedRect, 'left' | 'top' | 'width' | 'height'>,
  b: Pick<PlacedRect, 'left' | 'top' | 'width' | 'height'>,
): boolean {
  return (
    a.left < b.left + b.width &&
    a.left + a.width > b.left &&
    a.top < b.top + b.height &&
    a.top + a.height > b.top
  );
}

export function fitsInBounds(
  rect: Pick<PlacedRect, 'left' | 'top' | 'width' | 'height'>,
  bounds: StageBounds,
): boolean {
  return (
    rect.left >= bounds.margin &&
    rect.top >= bounds.margin &&
    rect.left + rect.width <= bounds.width - bounds.margin &&
    rect.top + rect.height <= bounds.height - bounds.margin
  );
}

function clampCoord(val: number, min: number, max: number): number {
  if (max < min) return min;
  return screenPixel(Math.min(max, Math.max(min, val)));
}

function candidateForSide(
  anchor: AnchorRect,
  panel: BoxSize,
  bounds: StageBounds,
  gap: number,
  side: PanelPlacement,
): PlacedRect {
  const maxLeft = bounds.width - bounds.margin - panel.width;
  const maxTop = bounds.height - bounds.margin - panel.height;
  const anchorCenterX = anchor.x + anchor.width / 2;
  const anchorCenterY = anchor.y + anchor.height / 2;

  switch (side) {
    case 'top':
      return {
        left: clampCoord(anchorCenterX - panel.width / 2, bounds.margin, maxLeft),
        top: screenPixel(anchor.y - gap - panel.height),
        width: panel.width,
        height: panel.height,
        placement: 'top',
      };
    case 'bottom':
      return {
        left: clampCoord(anchorCenterX - panel.width / 2, bounds.margin, maxLeft),
        top: screenPixel(anchor.y + anchor.height + gap),
        width: panel.width,
        height: panel.height,
        placement: 'bottom',
      };
    case 'right':
      return {
        left: screenPixel(anchor.x + anchor.width + gap),
        top: clampCoord(anchorCenterY - panel.height / 2, bounds.margin, maxTop),
        width: panel.width,
        height: panel.height,
        placement: 'right',
      };
    case 'left':
      return {
        left: screenPixel(anchor.x - gap - panel.width),
        top: clampCoord(anchorCenterY - panel.height / 2, bounds.margin, maxTop),
        width: panel.width,
        height: panel.height,
        placement: 'left',
      };
  }
}

const FALLBACK_ORDER: Record<PanelPlacement, PanelPlacement[]> = {
  top: ['top', 'bottom', 'right', 'left'],
  bottom: ['bottom', 'top', 'right', 'left'],
  right: ['right', 'left', 'top', 'bottom'],
  left: ['left', 'right', 'top', 'bottom'],
};

/**
 * Place a floating panel relative to an anchor, automatically flipping vertically
 * or switching sides when space is tight so the panel stays inside `bounds`.
 */
export function placeFloatingRect(
  anchor: AnchorRect,
  panel: BoxSize,
  bounds: StageBounds,
  gap: number,
  preferred: PanelPlacement = 'top',
): PlacedRect {
  const order = FALLBACK_ORDER[preferred];
  for (const side of order) {
    const cand = candidateForSide(anchor, panel, bounds, gap, side);
    if (fitsInBounds(cand, bounds)) {
      return cand;
    }
  }

  // Last resort: clamp inside bounds using preferred orientation
  const fallback = candidateForSide(anchor, panel, bounds, gap, preferred);
  return {
    left: clampCoord(
      fallback.left,
      bounds.margin,
      bounds.width - bounds.margin - panel.width,
    ),
    top: clampCoord(
      fallback.top,
      bounds.margin,
      bounds.height - bounds.margin - panel.height,
    ),
    width: panel.width,
    height: panel.height,
    placement: preferred,
  };
}

/**
 * Place two related floating panels (e.g. Input Bubble + Proposal Card) adjacent
 * to each other above the anchor, automatically switching the secondary panel to
 * the opposite side or shifting the stack if vertical space is tight.
 * Guarantees the two rects do not overlap and stay within `bounds` whenever
 * the stage can accommodate both panels.
 */
export function placeStackedPair(
  anchor: AnchorRect,
  primarySize: BoxSize,
  secondarySize: BoxSize,
  bounds: StageBounds,
  gap: number,
): { primary: PlacedRect; secondary: PlacedRect } {
  const primary = placeFloatingRect(anchor, primarySize, bounds, gap, 'top');
  const primaryAnchor: AnchorRect = {
    x: primary.left,
    y: primary.top,
    width: primary.width,
    height: primary.height,
  };

  // Try placing secondary directly adjacent to primary: top -> right -> left -> bottom
  const tryAroundPrimary = (
    p: PlacedRect,
  ): PlacedRect | null => {
    const pAnchor: AnchorRect = {
      x: p.left,
      y: p.top,
      width: p.width,
      height: p.height,
    };
    const sides: PanelPlacement[] = ['top', 'right', 'left', 'bottom'];
    for (const side of sides) {
      const cand = candidateForSide(pAnchor, secondarySize, bounds, gap, side);
      if (fitsInBounds(cand, bounds) && !rectsOverlap(cand, p)) {
        return cand;
      }
    }
    return null;
  };

  const direct = tryAroundPrimary(primary);
  if (direct) {
    return { primary, secondary: direct };
  }

  // If vertical stack fits inside stage height, pin secondary at top margin and primary right below it
  const totalStackH = secondarySize.height + gap + primarySize.height;
  if (bounds.margin * 2 + totalStackH <= bounds.height) {
    const maxSecLeft = bounds.width - bounds.margin - secondarySize.width;
    const maxPriLeft = bounds.width - bounds.margin - primarySize.width;
    const centerX = anchor.x + anchor.width / 2;
    const secondary: PlacedRect = {
      left: clampCoord(centerX - secondarySize.width / 2, bounds.margin, maxSecLeft),
      top: bounds.margin,
      width: secondarySize.width,
      height: secondarySize.height,
      placement: 'top',
    };
    const shiftedPrimary: PlacedRect = {
      left: clampCoord(centerX - primarySize.width / 2, bounds.margin, maxPriLeft),
      top: secondary.top + secondary.height + gap,
      width: primarySize.width,
      height: primarySize.height,
      placement: 'top',
    };
    return { primary: shiftedPrimary, secondary };
  }

  // If horizontal side-by-side fits inside stage width, place primary left & secondary right
  const totalSideW = primarySize.width + gap + secondarySize.width;
  if (bounds.margin * 2 + totalSideW <= bounds.width) {
    const shiftedPrimary: PlacedRect = {
      left: bounds.margin,
      top: clampCoord(
        primary.top,
        bounds.margin,
        bounds.height - bounds.margin - primarySize.height,
      ),
      width: primarySize.width,
      height: primarySize.height,
      placement: primary.placement,
    };
    const secondary: PlacedRect = {
      left: shiftedPrimary.left + shiftedPrimary.width + gap,
      top: clampCoord(
        shiftedPrimary.top,
        bounds.margin,
        bounds.height - bounds.margin - secondarySize.height,
      ),
      width: secondarySize.width,
      height: secondarySize.height,
      placement: 'right',
    };
    return { primary: shiftedPrimary, secondary };
  }

  // Absolute fallback: clamp secondary cleanly without crashing
  const fallback = placeFloatingRect(primaryAnchor, secondarySize, bounds, gap, 'right');
  return { primary, secondary: fallback };
}

/**
 * Anchor a pixel toast bubble (e.g. "已复制对话 ID") directly above the clicked
 * Mini Cat's head. If an optional `avoidRect` (such as an open card on that cat)
 * would overlap it, shift the toast directly above `avoidRect` while remaining
 * centered over the Mini Cat and inside `bounds`.
 */
export function placeToastAboveAnchor(
  anchor: AnchorRect,
  toastSize: BoxSize,
  bounds: StageBounds,
  gap: number,
  avoidRect?: Pick<PlacedRect, 'left' | 'top' | 'width' | 'height'> | null,
): PlacedRect {
  const placed = placeFloatingRect(anchor, toastSize, bounds, gap, 'top');
  if (!avoidRect || !rectsOverlap(placed, avoidRect)) {
    return placed;
  }

  const maxLeft = bounds.width - bounds.margin - toastSize.width;
  const anchorCenterX = anchor.x + anchor.width / 2;
  const centeredLeft = clampCoord(
    anchorCenterX - toastSize.width / 2,
    bounds.margin,
    maxLeft,
  );

  // Prefer directly above avoidRect
  const aboveAvoid: PlacedRect = {
    left: centeredLeft,
    top: Math.round(avoidRect.top - gap - toastSize.height),
    width: toastSize.width,
    height: toastSize.height,
    placement: 'top',
  };
  if (fitsInBounds(aboveAvoid, bounds) && !rectsOverlap(aboveAvoid, avoidRect)) {
    return aboveAvoid;
  }

  // Otherwise try directly below avoidRect
  const belowAvoid: PlacedRect = {
    left: centeredLeft,
    top: Math.round(avoidRect.top + avoidRect.height + gap),
    width: toastSize.width,
    height: toastSize.height,
    placement: 'bottom',
  };
  if (fitsInBounds(belowAvoid, bounds) && !rectsOverlap(belowAvoid, avoidRect)) {
    return belowAvoid;
  }

  return placed;
}
