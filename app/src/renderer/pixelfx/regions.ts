import type { AtlasJson } from '../sprites/atlas.js';

export const REGION_EMPTY = 0;
export const REGION_BODY = 1;
export const REGION_HAIR_L = 2;
export const REGION_HAIR_R = 3;
export const REGION_TAIL = 4;
export const REGION_AHOGE = 5;
export const REGION_SKIRT = 6;
export const REGION_EAR_L = 7;
export const REGION_EAR_R = 8;

export type RegionId = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

/** One region label per native pixel, in row-major order. */
export interface RegionMap {
  width: number;
  height: number;
  labels: Uint8Array;
}

export const REGION_NAMES: Readonly<Record<RegionId, string>> = {
  0: 'empty',
  1: 'body',
  2: 'hair_l',
  3: 'hair_r',
  4: 'tail',
  5: 'ahoge',
  6: 'skirt',
  7: 'ear_l',
  8: 'ear_r',
};

export const REGION_RGB: Readonly<Record<RegionId, readonly [number, number, number]>> = {
  0: [0, 0, 0],
  1: [110, 118, 138],
  2: [80, 165, 255],
  3: [255, 110, 210],
  4: [255, 175, 55],
  5: [80, 240, 150],
  6: [250, 230, 80],
  7: [160, 120, 255],
  8: [80, 235, 235],
};

export const OUTLINE_RGB: readonly [number, number, number] = [27, 20, 46]; // #1b142e

function packRgb(r: number, g: number, b: number): number {
  return (r << 16) | (g << 8) | b;
}

const HAIR_RGB_SET = new Set<number>([
  packRgb(52, 35, 78),
  packRgb(84, 76, 142),
  packRgb(86, 56, 114),
  packRgb(112, 102, 208),
  packRgb(138, 128, 232),
  packRgb(142, 86, 184),
  packRgb(166, 112, 212),
  packRgb(166, 164, 254),
  packRgb(194, 132, 230),
  packRgb(194, 192, 255),
  packRgb(198, 160, 253),
  packRgb(216, 134, 224),
  packRgb(220, 168, 252),
  packRgb(224, 174, 248),
  packRgb(247, 178, 251),
  packRgb(255, 206, 252),
]);

const SKIN_RGB_SET = new Set<number>([
  packRgb(254, 234, 225),
  packRgb(247, 210, 204),
  packRgb(255, 204, 214),
  packRgb(250, 180, 183),
  packRgb(242, 146, 166),
  packRgb(218, 128, 150),
]);

const WHITE_RGB_SET = new Set<number>([
  packRgb(253, 250, 255),
  packRgb(232, 224, 246),
  packRgb(204, 192, 228),
  packRgb(168, 154, 204),
]);

const NAVY_GOLD_RGB_SET = new Set<number>([
  packRgb(41, 35, 78),
  packRgb(58, 52, 108),
  packRgb(84, 76, 142),
  packRgb(198, 158, 76),
  packRgb(246, 216, 122),
]);

const OUTLINE_PACKED = packRgb(OUTLINE_RGB[0], OUTLINE_RGB[1], OUTLINE_RGB[2]);
const REGION_BY_RGB = new Map<number, RegionId>();
for (const id of [REGION_BODY, REGION_HAIR_L, REGION_HAIR_R, REGION_TAIL, REGION_AHOGE, REGION_SKIRT, REGION_EAR_L, REGION_EAR_R] as const) {
  REGION_BY_RGB.set(packRgb(...REGION_RGB[id]), id);
}

function floodFromSeeds(
  allowed: Uint8Array,
  seeds: Uint8Array,
  w: number,
  h: number,
): Uint8Array {
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < w * h; i++) {
    if (allowed[i] && seeds[i]) {
      visited[i] = 1;
      queue[tail++] = i;
    }
  }
  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    if (y > 0) {
      const n = idx - w;
      if (allowed[n] && !visited[n]) {
        visited[n] = 1;
        queue[tail++] = n;
      }
    }
    if (y + 1 < h) {
      const n = idx + w;
      if (allowed[n] && !visited[n]) {
        visited[n] = 1;
        queue[tail++] = n;
      }
    }
    if (x > 0) {
      const n = idx - 1;
      if (allowed[n] && !visited[n]) {
        visited[n] = 1;
        queue[tail++] = n;
      }
    }
    if (x + 1 < w) {
      const n = idx + 1;
      if (allowed[n] && !visited[n]) {
        visited[n] = 1;
        queue[tail++] = n;
      }
    }
  }
  return visited;
}

/**
 * Decode a pre-generated `idle-<n>.regions.png` RGBA buffer back into RegionId labels.
 */
export function decodeRegionsFromRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  w: number,
  h: number,
): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    if (rgba[o + 3] < 128) continue;
    const key = packRgb(rgba[o], rgba[o + 1], rgba[o + 2]);
    out[i] = REGION_BY_RGB.get(key) ?? REGION_BODY;
  }
  return out;
}

/**
 * Infer idle-pose regions when the atlas does not contain the region image.
 */
export function classifyBaseRegions(
  rgba: Uint8ClampedArray | Uint8Array,
  w: number,
  h: number,
  headDy = 0,
): Uint8Array {
  const n = w * h;
  const labels = new Uint8Array(n);
  const opaque = new Uint8Array(n);
  const hairPx = new Uint8Array(n);
  const skinPx = new Uint8Array(n);
  const whitePx = new Uint8Array(n);
  const navyGoldPx = new Uint8Array(n);
  const outlinePx = new Uint8Array(n);

  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (rgba[o + 3] < 128) continue;
    opaque[i] = 1;
    labels[i] = REGION_BODY;
    const key = packRgb(rgba[o], rgba[o + 1], rgba[o + 2]);
    if (HAIR_RGB_SET.has(key)) hairPx[i] = 1;
    if (SKIN_RGB_SET.has(key)) skinPx[i] = 1;
    if (WHITE_RGB_SET.has(key)) whitePx[i] = 1;
    if (NAVY_GOLD_RGB_SET.has(key)) navyGoldPx[i] = 1;
    if (key === OUTLINE_PACKED) outlinePx[i] = 1;
  }

  // 1. Ahoge
  const ahogeAllowed = new Uint8Array(n);
  const ahogeSeeds = new Uint8Array(n);
  for (let y = 0; y <= Math.min(h - 1, 15 + headDy); y++) {
    for (let x = 33; x <= Math.min(w - 1, 48); x++) {
      const i = y * w + x;
      if (opaque[i]) {
        ahogeAllowed[i] = 1;
        if (y <= 12 + headDy) ahogeSeeds[i] = 1;
      }
    }
  }
  const ahogeMask = floodFromSeeds(ahogeAllowed, ahogeSeeds, w, h);
  for (let i = 0; i < n; i++) {
    if (ahogeMask[i]) labels[i] = REGION_AHOGE;
  }

  // 2. Flowing side hair (hair_l & hair_r)
  const hairLAllowed = new Uint8Array(n);
  const hairLSeeds = new Uint8Array(n);
  const hairRAllowed = new Uint8Array(n);
  const hairRSeeds = new Uint8Array(n);

  for (let y = Math.max(0, 48 + headDy); y <= Math.min(h - 1, 96 + headDy); y++) {
    const slBound = y < 65 + headDy ? 31 : Math.max(15, 32 - (y - (65 + headDy)) * 0.62);
    const srBound = y < 65 + headDy ? 56 : Math.min(72, 55 + (y - (65 + headDy)) * 0.62);
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!hairPx[i]) continue;
      if (x <= 31 && y <= 95 + headDy) {
        const minY = x <= 21 ? 48 + headDy : 54 + headDy;
        if (y >= minY && (x <= slBound + 1 || y <= 66 + headDy)) {
          hairLAllowed[i] = 1;
          if (x <= 21 || (y >= 56 + headDy && y <= 64 + headDy && x <= 27)) {
            hairLSeeds[i] = 1;
          }
        }
      }
      if (x >= 56) {
        const minY = x >= 66 ? 48 + headDy : 54 + headDy;
        if (y >= minY && (x >= srBound - 1 || y <= 66 + headDy)) {
          hairRAllowed[i] = 1;
          if (x >= 66 || (y >= 56 + headDy && y <= 64 + headDy && x >= 60)) {
            hairRSeeds[i] = 1;
          }
        }
      }
    }
  }

  const hairLMask = floodFromSeeds(hairLAllowed, hairLSeeds, w, h);
  const hairRMask = floodFromSeeds(hairRAllowed, hairRSeeds, w, h);

  // Fill 1-2px enclosed holes inside hair_l / hair_r
  for (const mask of [hairLMask, hairRMask]) {
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (!opaque[i] || whitePx[i] || skinPx[i] || mask[i]) continue;
        const n4 = mask[i - w] + mask[i + w] + mask[i - 1] + mask[i + 1];
        if (n4 >= 3) mask[i] = 1;
      }
    }
  }

  // Attach outer outline pixels bordering hair_l / hair_r (excluding sleeves/skin)
  const applyHairWithOutline = (mask: Uint8Array, rid: RegionId): void => {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (mask[i]) {
          labels[i] = rid;
          continue;
        }
        if (!outlinePx[i] || y < 48 + headDy) continue;
        let adjHair = false;
        let adjBody = false;
        const neighbors = [
          y > 0 ? i - w : -1,
          y + 1 < h ? i + w : -1,
          x > 0 ? i - 1 : -1,
          x + 1 < w ? i + 1 : -1,
        ];
        for (const ni of neighbors) {
          if (ni < 0) continue;
          if (mask[ni]) adjHair = true;
          else if (whitePx[ni] || skinPx[ni] || navyGoldPx[ni]) adjBody = true;
        }
        if (adjHair && !adjBody) {
          labels[i] = rid;
        }
      }
    }
  };
  applyHairWithOutline(hairLMask, REGION_HAIR_L);
  applyHairWithOutline(hairRMask, REGION_HAIR_R);

  // 3. Skirt
  const skirtY0 = 81 + headDy;
  const skirtYRuffle = 95;
  const skirtY1 = 105;
  const skirtAllowed = new Uint8Array(n);
  const skirtSeeds = new Uint8Array(n);
  for (let y = Math.max(0, skirtY0); y <= Math.min(h - 1, skirtY1); y++) {
    const ux0 = Math.max(28, 34 - Math.max(0, y - skirtY0) * 0.5);
    const ux1 = Math.min(59, 53 + Math.max(0, y - skirtY0) * 0.5);
    for (let x = 20; x <= Math.min(w - 1, 68); x++) {
      const i = y * w + x;
      if (!opaque[i] || labels[i] !== REGION_BODY) continue;
      const inUpper = y < skirtYRuffle && x >= ux0 && x <= ux1;
      const inLower = y >= skirtYRuffle;
      if (!inUpper && !inLower) continue;
      if (skinPx[i] && (x <= 27 || x >= 60)) continue;
      skirtAllowed[i] = 1;
      if (y >= 84 && y <= 101 && x >= 35 && x <= 52) {
        skirtSeeds[i] = 1;
      }
    }
  }
  const skirtMask = floodFromSeeds(skirtAllowed, skirtSeeds, w, h);
  for (let i = 0; i < n; i++) {
    if (skirtMask[i]) labels[i] = REGION_SKIRT;
  }

  return labels;
}

/** Infer the known idle poses from an untrimmed base or composed frame. */
export function regionsFor(atlas: AtlasJson, frameId: string, rgba: Uint8ClampedArray): RegionMap | null {
  const rig = atlas.puppet?.rig;
  const idle = rig?.base.idle;
  const id = frameId.replace(/^base\//, '');
  const idleIndex = idle?.frames.indexOf(id) ?? -1;
  const atlasIdleIndex = atlas.anims.idle?.frames.indexOf(frameId) ?? -1;
  if (idleIndex < 0 && atlasIdleIndex < 0) return null;
  if (!Object.hasOwn(atlas.frames, frameId) && !Object.hasOwn(atlas.frames, `base/${id}`)) return null;

  const canvas = rig?.canvas ?? atlas.nativeSize;
  const baseW = Math.max(atlas.nativeSize.w, canvas.w);
  const baseH = Math.max(atlas.nativeSize.h, canvas.h);
  const pad = rig?.pad;
  const left = Math.max(0, Math.trunc(pad?.l ?? 0));
  const top = Math.max(0, Math.trunc(pad?.t ?? 0));
  const paddedW = baseW + left + Math.max(0, Math.trunc(pad?.r ?? 0));
  const paddedH = baseH + top + Math.max(0, Math.trunc(pad?.b ?? 0));
  const headDy = idle?.headOffset[idleIndex >= 0 ? idleIndex : atlasIdleIndex]?.[1] ??
    (atlasIdleIndex > 0 ? 1 : 0);

  if (rgba.length === canvas.w * canvas.h * 4) {
    return { width: canvas.w, height: canvas.h, labels: classifyBaseRegions(rgba, canvas.w, canvas.h, headDy) };
  }
  const padded = rgba.length === paddedW * paddedH * 4;
  const width = padded ? paddedW : baseW;
  const height = padded ? paddedH : baseH;
  if (rgba.length !== width * height * 4) return null;

  const x = padded ? left : 0;
  const y = padded ? top : 0;
  const unpadded = new Uint8ClampedArray(canvas.w * canvas.h * 4);
  for (let row = 0; row < canvas.h; row++) {
    const start = ((row + y) * width + x) * 4;
    unpadded.set(rgba.subarray(start, start + canvas.w * 4), row * canvas.w * 4);
  }
  const innerLabels = classifyBaseRegions(unpadded, canvas.w, canvas.h, headDy);
  const labels = new Uint8Array(width * height);
  for (let i = 0; i < labels.length; i++) {
    if (rgba[i * 4 + 3] >= 128) labels[i] = REGION_BODY;
  }
  for (let row = 0; row < canvas.h; row++) {
    const start = row * canvas.w;
    labels.set(innerLabels.subarray(start, start + canvas.w), (row + y) * width + x);
  }
  return { width, height, labels };
}
