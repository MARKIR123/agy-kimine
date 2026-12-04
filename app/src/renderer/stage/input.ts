import { isDrag } from '../../main/window-geometry.js';
import type { PetZone, PetZoneRect } from '../sprites/atlas.js';
import { hitPetZone, hitPetZoneSticky } from '../sprites/variants.js';
import { StrokeDetector, type StrokeDetectorOptions } from './rub.js';
import type { RubSide } from './rub-anims.js';

export type PointerAction = 'drag' | 'rub' | 'mini-click' | null;

export interface RubTarget {
  rubStart(now: number, zone: PetZone, side?: RubSide): void;
  rubStroke(now: number, zone: PetZone, side?: RubSide): void;
  rubEnd(now: number): void;
}

export interface RubSessionOptions {
  detector?: StrokeDetectorOptions;
  stickyMargin?: number;
}

export interface RubMoveResult {
  stroked: boolean;
  zone: PetZone;
}

/**
 * Classify a pointerdown event on the stage canvas into an interaction action:
 * - Middle button (1) on any cat -> `'drag'`
 * - Alt + Left button (0) on any cat -> `'drag'`
 * - Left button (0) on `'big'` -> `'rub'`
 * - Left button (0) on a mini cat -> `'mini-click'`
 * - Miss or other buttons -> `null`
 */
export function classifyPointerDown(
  button: number,
  altKey: boolean,
  hit: 'big' | string | null,
): PointerAction {
  if (!hit) {
    return null;
  }
  if (button === 1) {
    return 'drag';
  }
  if (button === 0) {
    if (altKey) {
      return 'drag';
    }
    return hit === 'big' ? 'rub' : 'mini-click';
  }
  return null;
}

/**
 * Derive directional rub side (`'l'` / `'r'`) for zones that care about pointer side:
 * - `head_l` -> `'l'`
 * - `head_r` -> `'r'`
 * - `face` -> `'l'` on left half of face rect, `'r'` on right half
 * - All other zones -> `undefined`
 */
export function resolveRubSide(
  zones: readonly PetZoneRect[] | undefined,
  zone: PetZone,
  nativeX: number,
): RubSide | undefined {
  if (zone === 'head_l') {
    return 'l';
  }
  if (zone === 'head_r') {
    return 'r';
  }
  if (zone === 'face') {
    const faceRect = zones?.find((rect) => rect.zone === 'face');
    if (faceRect) {
      return nativeX < faceRect.x + faceRect.w / 2 ? 'l' : 'r';
    }
  }
  return undefined;
}

/**
 * Tracks an active left-button petting session on Big Cat, translating pointer
 * coordinates into `StrokeDetector` strokes, sticky pet zones, directional side,
 * tap-to-stroke ("摸一下"), and clean `rubEnd` termination on release or cancel.
 */
export class RubSession {
  private readonly target: RubTarget;
  private readonly zones: readonly PetZoneRect[] | undefined;
  private readonly detector: StrokeDetector;
  private readonly stickyMargin: number;

  private active = false;
  private pointerId: number | null = null;
  private zone: PetZone | null = null;
  private startScreenX = 0;
  private startScreenY = 0;
  private movedBeyondDrag = false;
  private strokeCount = 0;

  constructor(
    target: RubTarget,
    zones: readonly PetZoneRect[] | undefined,
    opts: RubSessionOptions = {},
  ) {
    this.target = target;
    this.zones = zones;
    this.detector = new StrokeDetector(opts.detector);
    this.stickyMargin = opts.stickyMargin ?? 2;
  }

  get isActive(): boolean {
    return this.active;
  }

  get activePointerId(): number | null {
    return this.pointerId;
  }

  get currentZone(): PetZone | null {
    return this.zone;
  }

  start(
    pointerId: number,
    now: number,
    nativeX: number,
    nativeY: number,
    screenX: number,
    screenY: number,
  ): PetZone {
    if (this.active) {
      this.cancel(now);
    }

    const zone = hitPetZone(this.zones, nativeX, nativeY);
    const side = resolveRubSide(this.zones, zone, nativeX);

    this.active = true;
    this.pointerId = pointerId;
    this.zone = zone;
    this.startScreenX = screenX;
    this.startScreenY = screenY;
    this.movedBeyondDrag = false;
    this.strokeCount = 0;

    this.detector.reset(nativeX, nativeY);
    this.target.rubStart(now, zone, side);
    return zone;
  }

  move(
    pointerId: number,
    now: number,
    nativeX: number,
    nativeY: number,
    screenX: number,
    screenY: number,
  ): RubMoveResult | null {
    if (!this.active || this.pointerId !== pointerId) {
      return null;
    }

    if (
      !this.movedBeyondDrag &&
      isDrag(screenX - this.startScreenX, screenY - this.startScreenY)
    ) {
      this.movedBeyondDrag = true;
    }

    const stroked = this.detector.move(nativeX, nativeY);
    if (stroked) {
      const nextZone = hitPetZoneSticky(
        this.zones,
        nativeX,
        nativeY,
        this.zone,
        this.stickyMargin,
      );
      this.zone = nextZone;
      const side = resolveRubSide(this.zones, nextZone, nativeX);
      this.strokeCount += 1;
      this.target.rubStroke(now, nextZone, side);
      return { stroked: true, zone: nextZone };
    }

    return { stroked: false, zone: this.zone ?? 'body' };
  }

  end(
    pointerId: number,
    now: number,
    nativeX: number,
    nativeY: number,
    screenX: number,
    screenY: number,
  ): PetZone | null {
    if (!this.active || this.pointerId !== pointerId) {
      return null;
    }

    const didDrag =
      this.movedBeyondDrag ||
      isDrag(screenX - this.startScreenX, screenY - this.startScreenY);
    let finalZone = this.zone ?? hitPetZone(this.zones, nativeX, nativeY);

    if (!didDrag && this.strokeCount === 0) {
      finalZone = hitPetZoneSticky(
        this.zones,
        nativeX,
        nativeY,
        this.zone,
        this.stickyMargin,
      );
      const side = resolveRubSide(this.zones, finalZone, nativeX);
      this.target.rubStroke(now, finalZone, side);
    }

    this.resetState();
    this.target.rubEnd(now);
    return finalZone;
  }

  cancel(now: number, pointerId?: number): boolean {
    if (!this.active) {
      return false;
    }
    if (pointerId !== undefined && this.pointerId !== pointerId) {
      return false;
    }

    this.resetState();
    this.target.rubEnd(now);
    return true;
  }

  private resetState(): void {
    this.active = false;
    this.pointerId = null;
    this.zone = null;
    this.movedBeyondDrag = false;
    this.strokeCount = 0;
  }
}
