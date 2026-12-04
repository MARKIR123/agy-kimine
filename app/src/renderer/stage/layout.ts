import {
  STAGE_MARGIN_BOTTOM,
  STAGE_MARGIN_TOP,
  STAGE_MARGIN_X,
} from '../../shared/config.js';
import { SHADOW_HEIGHT } from '../pixelfx/shadow.js';
import type { AtlasJson } from '../sprites/atlas.js';

export interface MiniLayout {
  xs: number[];
  width: number;
}

export interface StagePad {
  x: number;
  top: number;
  bottom: number;
}

export function bigStagePad(atlas: AtlasJson): StagePad {
  const pad = atlas.puppet?.rig.pad;
  const padL = Math.max(0, Math.trunc(pad?.l ?? 0));
  const padT = Math.max(0, Math.trunc(pad?.t ?? 0));
  const padR = Math.max(0, Math.trunc(pad?.r ?? 0));
  const padB = Math.max(0, Math.trunc(pad?.b ?? 0));
  return {
    x: Math.max(STAGE_MARGIN_X, padL, padR),
    top: Math.max(STAGE_MARGIN_TOP, padT),
    bottom: Math.max(STAGE_MARGIN_BOTTOM, SHADOW_HEIGHT, padB),
  };
}

export function layoutMinis(
  count: number,
  bigW: number,
  miniW: number,
  gap: number,
): MiniLayout {
  const n = count > 0 ? Math.floor(count) : 0;
  if (n === 0) {
    return { xs: [], width: bigW };
  }

  const xs: number[] = [];
  for (let i = 0; i < n; i++) {
    xs.push(bigW + gap + i * (miniW + gap));
  }
  return {
    xs,
    width: bigW + n * (gap + miniW),
  };
}
