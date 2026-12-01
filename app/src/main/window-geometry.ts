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
 * Returns true if pointer movement distance strictly exceeds the drag threshold (4px).
 */
export function isDrag(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) > DRAG_THRESHOLD_PX;
}
