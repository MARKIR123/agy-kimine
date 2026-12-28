import { DRAG_THRESHOLD_PX } from '../shared/config.js';
import type { DisplayWorkArea, Rect } from '../shared/types.js';

export interface Point {
  x: number;
  y: number;
}

export interface WindowSize {
  width: number;
  height: number;
}

export interface SavedPoint extends Point {
  displayId?: number;
}

/** Convert screen DIPs to native pixels relative to the big cat canvas. */
export function cursorToBigNative(
  cursor: Point,
  winBounds: Point,
  scale: number,
  stagePad: { x: number; top: number },
): Point {
  return {
    x: (cursor.x - winBounds.x) / scale - stagePad.x,
    y: (cursor.y - winBounds.y) / scale - stagePad.top,
  };
}

function clampAxis(pos: number, size: number, min: number, span: number): number {
  if (size >= span) {
    return min;
  }
  const max = min + span - size;
  return Math.min(Math.max(pos, min), max);
}

function clampToWorkArea(pos: Point, size: WindowSize, workArea: Rect): Point {
  return {
    x: Math.round(clampAxis(pos.x, size.width, workArea.x, workArea.width)),
    y: Math.round(clampAxis(pos.y, size.height, workArea.y, workArea.height)),
  };
}

/**
 * Clamp a window position into a visible display workArea.
 * - If `pos.displayId` matches one of `displays`, clamp into that display.
 * - Otherwise, clamp into `displays[0]` (primary display).
 */
export function clampToDisplays(
  pos: SavedPoint,
  size: WindowSize,
  displays: readonly DisplayWorkArea[],
): Point {
  if (displays.length === 0) {
    return { x: Math.round(pos.x), y: Math.round(pos.y) };
  }

  const target =
    pos.displayId !== undefined
      ? displays.find((d) => d.id === pos.displayId) ?? displays[0]
      : displays[0];

  return clampToWorkArea(pos, size, target.workArea);
}

/**
 * Clamp a roam target X coordinate so that:
 * 1. Distance from `homeX` does not exceed `workArea.width / 2`.
 * 2. The full window `[x, x + winW]` stays inside `workArea`.
 */
export function clampRoamTarget(
  homeX: number,
  targetX: number,
  workArea: Rect,
  winW: number,
): number {
  const maxDist = Math.floor(Math.max(0, workArea.width) / 2);
  const nearHome = Math.min(Math.max(targetX, homeX - maxDist), homeX + maxDist);
  return Math.round(clampAxis(nearHome, winW, workArea.x, workArea.width));
}

/**
 * Returns true if pointer movement distance strictly exceeds the drag threshold (4px).
 */
export function isDrag(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) > DRAG_THRESHOLD_PX;
}

/** Keep the screen-space foot and horizontal anchor fixed across grab resizes. */
export function anchorGrabResize(pos: Point, oldFoot: number, newFoot: number,
  oldInset = 0, newInset = 0): Point {
  return { x: pos.x + oldInset - newInset, y: pos.y + oldFoot - newFoot };
}
