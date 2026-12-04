import type { CursorPosition } from '../../shared/types.js';
import type { AtlasJson } from '../sprites/atlas.js';
import { hasAnyAnim } from '../sprites/variants.js';

const HEAD_CENTER = { x: 44, y: 40 };
const RANGE = 120;
const START_DELAY_MS = 300;
const TURN_DELAY_MS = 250;
const STILL_TIMEOUT_MS = 4000;
const RETURN_DELAY_MS = 600;
const SECTOR_DEGREES = 45;
const HYSTERESIS_DEGREES = 10;
// Clockwise from right because screen Y increases downwards.
const DIRECTIONS = ['r', 'dr', 'd', 'dl', 'l', 'ul', 'u', 'ur'] as const;

export type GazeDir = (typeof DIRECTIONS)[number];
export type GazeAnim = `gaze_${GazeDir}`;

const FALLBACKS: Record<GazeDir, readonly GazeAnim[]> = {
  l: ['gaze_l'],
  ul: ['gaze_ul', 'gaze_u', 'gaze_l'],
  u: ['gaze_u'],
  ur: ['gaze_ur', 'gaze_u', 'gaze_r'],
  r: ['gaze_r'],
  dr: ['gaze_dr', 'gaze_r', 'gaze_d'],
  d: ['gaze_d'],
  dl: ['gaze_dl', 'gaze_l', 'gaze_d'],
};

function angleDegrees(dx: number, dy: number): number {
  return Math.atan2(dy, dx) * 180 / Math.PI;
}

function directionAt(angle: number): GazeDir {
  const sector = Math.round(angle / SECTOR_DEGREES);
  return DIRECTIONS[(sector + DIRECTIONS.length) % DIRECTIONS.length];
}

export function pickGazeDir(dx: number, dy: number): GazeDir {
  return directionAt(angleDegrees(dx, dy));
}

export function resolveGazeAnim(atlas: AtlasJson, dir: GazeDir): GazeAnim | null {
  return FALLBACKS[dir].find((anim) => hasAnyAnim(atlas, anim)) ?? null;
}

export function hasGazeAnims(atlas: AtlasJson): boolean {
  return DIRECTIONS.some((dir) => hasAnyAnim(atlas, `gaze_${dir}`));
}

export class GazeController {
  private lastCursor: CursorPosition | null = null;
  private lastMovedAt = 0;
  private nearSince: number | null = null;
  private releaseAt: number | null = null;
  private dir: GazeDir | null = null;
  private pending: { dir: GazeDir; since: number } | null = null;

  constructor(private readonly atlas: AtlasJson) {}

  update(
    now: number,
    cursor: CursorPosition | null,
    { busyWithOtherAnim, overCat = false }: { busyWithOtherAnim: boolean; overCat?: boolean },
  ): GazeAnim | null {
    if (cursor?.x !== this.lastCursor?.x || cursor?.y !== this.lastCursor?.y) {
      this.lastCursor = cursor;
      this.lastMovedAt = now;
    }

    const dx = cursor === null ? 0 : cursor.x - HEAD_CENTER.x;
    const dy = cursor === null ? 0 : cursor.y - HEAD_CENTER.y;
    const stillAt = this.lastMovedAt + STILL_TIMEOUT_MS;
    const blocked = busyWithOtherAnim || overCat;
    const inRange = cursor !== null && Math.hypot(dx, dy) <= RANGE;
    const tracking = !blocked && inRange && now < stillAt;

    if (!tracking) {
      this.nearSince = null;
      this.pending = null;
      if (blocked) {
        this.releaseAt = now;
      } else if (this.dir !== null) {
        this.releaseAt ??= (inRange ? stillAt : now) + RETURN_DELAY_MS;
      }
    }
    if (this.releaseAt !== null && now >= this.releaseAt) {
      this.dir = null;
      this.releaseAt = null;
    }

    if (tracking) {
      this.releaseAt = null;
      this.nearSince ??= now;
      if (this.dir !== null) {
        this.trackDirection(now, angleDegrees(dx, dy), this.dir);
      } else if (now - this.nearSince >= START_DELAY_MS) {
        this.dir = pickGazeDir(dx, dy);
      }
    }

    return this.dir === null ? null : resolveGazeAnim(this.atlas, this.dir);
  }

  private trackDirection(now: number, angle: number, current: GazeDir): void {
    const center = DIRECTIONS.indexOf(current) * SECTOR_DEGREES;
    const offset = ((angle - center + 540) % 360) - 180;
    if (Math.abs(offset) <= SECTOR_DEGREES / 2 + HYSTERESIS_DEGREES) {
      this.pending = null;
      return;
    }

    const next = directionAt(angle);
    if (this.pending?.dir !== next) {
      this.pending = { dir: next, since: now };
    } else if (now - this.pending.since >= TURN_DELAY_MS) {
      this.dir = next;
      this.pending = null;
    }
  }
}
