import type { AtlasJson } from '../sprites/atlas.js';
import { evalPuppet } from '../sprites/puppet.js';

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

const HAIRPIN_RGB_SET = new Set<number>([
  packRgb(118, 178, 248), // #76b2f8
  packRgb(154, 232, 255), // #9ae8ff
  packRgb(246, 216, 122), // #f6d87a
  packRgb(198, 158, 76),  // #c69e4c
]);

const OUTLINE_PACKED = packRgb(OUTLINE_RGB[0], OUTLINE_RGB[1], OUTLINE_RGB[2]);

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
  const lookup = new Map<number, RegionId>();
  for (let rid = 1 as RegionId; rid <= 8; rid = (rid + 1) as RegionId) {
    const [r, g, b] = REGION_RGB[rid];
    lookup.set(packRgb(r, g, b), rid);
  }
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    if (rgba[o + 3] < 128) continue;
    const key = packRgb(rgba[o], rgba[o + 1], rgba[o + 2]);
    out[i] = lookup.get(key) ?? REGION_BODY;
  }
  return out;
}

/**
 * Deterministic JS port of `art/tools/make_regions.py` so the dev spike works
 * seamlessly even without bundling git-ignored `art/source/*.regions.png`.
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

  for (let y = 48 + headDy; y <= Math.min(h - 1, 96 + headDy); y++) {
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
  for (let y = skirtY0; y <= Math.min(h - 1, skirtY1); y++) {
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

/**
 * Mark emissive pixels: star hairpin (x=55..70, y=21..39+headDy) = 1, ahoge = 2.
 */
export function buildEmissiveMask(
  rgba: Uint8ClampedArray | Uint8Array,
  regions: Uint8Array,
  w: number,
  h: number,
  headDy = 0,
): Uint8Array {
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const o = i * 4;
      if (rgba[o + 3] < 128) continue;
      if (regions[i] === REGION_AHOGE) {
        mask[i] = 2;
        continue;
      }
      if (x >= 55 && x <= 70 && y >= 21 + headDy && y <= 39 + headDy) {
        const key = packRgb(rgba[o], rgba[o + 1], rgba[o + 2]);
        if (HAIRPIN_RGB_SET.has(key)) {
          mask[i] = 1;
        }
      }
    }
  }
  return mask;
}

export type DepthSourceId = 'distance' | 'a' | 'b' | 'c';
export type ConcreteDepthSourceId = 'a' | 'b' | 'c';

export const DEPTH_MIN_OPAQUE_U16 = 4096;
export const DEPTH_MAX_OPAQUE_U16 = 65535;

/**
 * Decode a 16-bit grayscale height map buffer (0 = transparent, 4096..65535 = back..front)
 * into normalized Float32Array [0..1] (0 for transparent).
 */
export function decodeDepthFromU16(
  u16: Uint16Array,
  w: number,
  h: number,
): Float32Array {
  const n = w * h;
  const out = new Float32Array(n);
  const invSpan = 1 / (DEPTH_MAX_OPAQUE_U16 - DEPTH_MIN_OPAQUE_U16);
  for (let i = 0; i < n; i++) {
    const v = u16[i];
    if (v === 0) continue;
    const t = (v - DEPTH_MIN_OPAQUE_U16) * invSpan;
    out[i] = t < 0 ? 0.001 : t > 1 ? 1 : t;
  }
  return out;
}

/**
 * Decode an 8-bit RGBA ImageData (from a browser-decoded 16-bit grayscale PNG or
 * an editor-saved 8-bit grayscale RGBA depth layer) into normalized Float32Array [0..1].
 */
export function decodeDepthFromRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  w: number,
  h: number,
): Float32Array {
  const n = w * h;
  const out = new Float32Array(n);
  // 4096 / 65535 * 255 ~= 15.94
  const minByte = 16;
  const invSpan = 1 / (255 - minByte);
  for (let i = 0; i < n; i++) {
    const o = i << 2;
    if (rgba[o + 3] < 128) continue;
    const g = rgba[o];
    if (g === 0) continue;
    const t = (g - minByte) * invSpan;
    out[i] = t < 0 ? 0.001 : t > 1 ? 1 : t;
  }
  return out;
}

export interface IdleFrameSource {
  width: number;
  height: number;
  headDy: number;
  /** Base body + hair + ahoge + skirt + ears RGBA (87x130) */
  baseRgba: Uint8ClampedArray;
  /** Tail independent layer RGBA (87x130) */
  tailRgba: Uint8ClampedArray;
  /** Composed RGBA (tail behind base + ears) for reference */
  composedRgba: Uint8ClampedArray;
  /** Region IDs for baseRgba (body/hair_l/hair_r/ahoge/skirt/ear_l/ear_r) */
  baseRegions: Uint8Array;
  /** Region IDs for tailRgba (tail or empty) */
  tailRegions: Uint8Array;
  /** Emissive mask (1=hairpin, 2=ahoge) */
  emissiveMask: Uint8Array;
  /** Optional 2.5D height maps per source ('a' three-view, 'b' AI depth, 'c' hybrid), normalized [0..1] */
  depthMaps?: Partial<Record<ConcreteDepthSourceId, Float32Array>>;
}

export function selectSourceDepthMap(
  source: IdleFrameSource,
  depthSource: DepthSourceId,
): Float32Array | null {
  if (depthSource === 'distance') return null;
  return source.depthMaps?.[depthSource] ?? null;
}

function blitAtlasFrame(
  dst: Uint8ClampedArray,
  dstW: number,
  dstH: number,
  atlas: AtlasJson,
  atlasData: ImageData,
  frameKey: string,
  dx: number,
  dy: number,
  onOpaquePixel?: (x: number, y: number) => void,
): void {
  const frame = atlas.frames[frameKey];
  if (!frame) return;
  const ox = frame.ox ?? 0;
  const oy = frame.oy ?? 0;
  const srcW = atlasData.width;
  const src = atlasData.data;

  for (let py = 0; py < frame.h; py++) {
    const ty = dy + oy + py;
    if (ty < 0 || ty >= dstH) continue;
    const sy = frame.y + py;
    if (sy < 0 || sy >= atlasData.height) continue;
    for (let px = 0; px < frame.w; px++) {
      const tx = dx + ox + px;
      if (tx < 0 || tx >= dstW) continue;
      const sx = frame.x + px;
      if (sx < 0 || sx >= srcW) continue;
      const si = (sy * srcW + sx) * 4;
      if (src[si + 3] < 128) continue;
      const di = (ty * dstW + tx) * 4;
      dst[di] = src[si];
      dst[di + 1] = src[si + 1];
      dst[di + 2] = src[si + 2];
      dst[di + 3] = 255;
      onOpaquePixel?.(tx, ty);
    }
  }
}

/**
 * Extract the 2 idle breathing frames (base + puppet ears/tail layers) and
 * their per-pixel region maps directly from the loaded Big Cat atlas.
 */
export function buildIdleSourcesFromAtlas(
  atlas: AtlasJson,
  atlasData: ImageData,
  externalBaseRegions?: ReadonlyArray<Uint8Array | null>,
): IdleFrameSource[] {
  const puppet = atlas.puppet;
  if (puppet && puppet.rig.base.idle) {
    const rig = puppet.rig;
    const baseDef = rig.base.idle;
    const w = rig.canvas.w;
    const h = rig.canvas.h;

    // Normalize atlas ox/oy offset if pack.py added horizontal canvas padding
    const firstBaseFrame = atlas.frames[`base/${baseDef.frames[0]}`];
    const normX = firstBaseFrame && atlas.nativeSize.w > w
      ? Math.floor((atlas.nativeSize.w - w) / 2)
      : 0;
    const normY = firstBaseFrame && atlas.nativeSize.h > h
      ? atlas.nativeSize.h - h
      : 0;

    const syntheticIdleAnim = {
      base: 'idle',
      loop: true,
      durationMs: baseDef.ms * Math.max(1, baseDef.frames.length),
      keys: [{ t: 0 }],
    };

    return baseDef.frames.map((_frameId, breathIdx) => {
      const headDy = baseDef.headOffset?.[breathIdx]?.[1] ?? 0;
      const drawList = evalPuppet(rig, syntheticIdleAnim, 0, breathIdx);

      const baseOnlyRgba = new Uint8ClampedArray(w * h * 4);
      const baseRgba = new Uint8ClampedArray(w * h * 4);
      const tailRgba = new Uint8ClampedArray(w * h * 4);
      const tailRegions = new Uint8Array(w * h);
      const earPixels = new Uint8Array(w * h);

      for (const item of drawList) {
        if (item.frame.startsWith('part/tail/')) {
          blitAtlasFrame(
            tailRgba,
            w,
            h,
            atlas,
            atlasData,
            item.frame,
            item.x - normX,
            item.y - normY,
            (tx, ty) => {
              tailRegions[ty * w + tx] = REGION_TAIL;
            },
          );
        } else if (item.frame.startsWith('base/')) {
          blitAtlasFrame(
            baseOnlyRgba,
            w,
            h,
            atlas,
            atlasData,
            item.frame,
            item.x - normX,
            item.y - normY,
          );
          blitAtlasFrame(
            baseRgba,
            w,
            h,
            atlas,
            atlasData,
            item.frame,
            item.x - normX,
            item.y - normY,
          );
        } else if (item.frame.startsWith('part/ears/')) {
          blitAtlasFrame(
            baseRgba,
            w,
            h,
            atlas,
            atlasData,
            item.frame,
            item.x - normX,
            item.y - normY,
            (tx, ty) => {
              earPixels[ty * w + tx] = tx < 43 ? REGION_EAR_L : REGION_EAR_R;
            },
          );
        } else {
          blitAtlasFrame(
            baseRgba,
            w,
            h,
            atlas,
            atlasData,
            item.frame,
            item.x - normX,
            item.y - normY,
          );
        }
      }

      const ext = externalBaseRegions?.[breathIdx];
      const baseRegions =
        ext && ext.length === w * h
          ? new Uint8Array(ext)
          : classifyBaseRegions(baseOnlyRgba, w, h, headDy);

      // Overlay puppet ear regions
      for (let i = 0; i < w * h; i++) {
        if (earPixels[i] !== 0) {
          baseRegions[i] = earPixels[i];
        }
      }

      const composedRgba = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < w * h * 4; i += 4) {
        if (baseRgba[i + 3] >= 128) {
          composedRgba[i] = baseRgba[i];
          composedRgba[i + 1] = baseRgba[i + 1];
          composedRgba[i + 2] = baseRgba[i + 2];
          composedRgba[i + 3] = 255;
        } else if (tailRgba[i + 3] >= 128) {
          composedRgba[i] = tailRgba[i];
          composedRgba[i + 1] = tailRgba[i + 1];
          composedRgba[i + 2] = tailRgba[i + 2];
          composedRgba[i + 3] = 255;
        }
      }

      const emissiveMask = buildEmissiveMask(baseRgba, baseRegions, w, h, headDy);
      return {
        width: w,
        height: h,
        headDy,
        baseRgba,
        tailRgba,
        composedRgba,
        baseRegions,
        tailRegions,
        emissiveMask,
      };
    });
  }

  // Fallback when atlas has no puppet data: use standard idle frame-by-frame
  const idleAnim = atlas.anims.idle;
  const w = atlas.nativeSize.w;
  const h = atlas.nativeSize.h;
  const frameKeys = idleAnim?.frames ?? [];
  return frameKeys.map((fk, idx) => {
    const headDy = idx > 0 ? 1 : 0;
    const baseRgba = new Uint8ClampedArray(w * h * 4);
    blitAtlasFrame(baseRgba, w, h, atlas, atlasData, fk, 0, 0);
    const baseRegions = classifyBaseRegions(baseRgba, w, h, headDy);
    const tailRgba = new Uint8ClampedArray(w * h * 4);
    const tailRegions = new Uint8Array(w * h);
    const emissiveMask = buildEmissiveMask(baseRgba, baseRegions, w, h, headDy);
    return {
      width: w,
      height: h,
      headDy,
      baseRgba,
      tailRgba,
      composedRgba: new Uint8ClampedArray(baseRgba),
      baseRegions,
      tailRegions,
      emissiveMask,
    };
  });
}
