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
  candidateCardId: string | null;
  contextMenuOpen?: boolean;
}

export interface FloatingPanelVisibility {
  showInput: boolean;
  showTray: boolean;
  activeCardId: string | null;
}

/**
 * Enforce single-floating-panel exclusivity:
 * Only the foremost panel accepts input.
 */
export function resolveFloatingPanels(
  state: FloatingPanelState,
): FloatingPanelVisibility {
  if (state.contextMenuOpen) {
    return {
      showInput: false,
      showTray: false,
      activeCardId: null,
    };
  }
  if (state.inputOpen) {
    return {
      showInput: true,
      showTray: false,
      activeCardId: null,
    };
  }
  if (state.trayOpen) {
    return {
      showInput: false,
      showTray: true,
      activeCardId: null,
    };
  }
  return {
    showInput: false,
    showTray: false,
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
