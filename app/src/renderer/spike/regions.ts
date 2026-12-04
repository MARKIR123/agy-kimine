import type { AtlasJson } from '../sprites/atlas.js';
import { evalPuppet } from '../sprites/puppet.js';
import {
  classifyBaseRegions,
  REGION_AHOGE,
  REGION_EAR_L,
  REGION_EAR_R,
  REGION_TAIL,
} from '../pixelfx/regions.js';
import type { DepthSourceId } from '../pixelfx/lighting.js';

export {
  classifyBaseRegions,
  decodeRegionsFromRgba,
  OUTLINE_RGB,
  REGION_AHOGE,
  REGION_BODY,
  REGION_EAR_L,
  REGION_EAR_R,
  REGION_EMPTY,
  REGION_HAIR_L,
  REGION_HAIR_R,
  REGION_NAMES,
  REGION_RGB,
  REGION_SKIRT,
  REGION_TAIL,
  type RegionId,
} from '../pixelfx/regions.js';
export type { DepthSourceId } from '../pixelfx/lighting.js';

function packRgb(r: number, g: number, b: number): number {
  return (r << 16) | (g << 8) | b;
}

const HAIRPIN_RGB_SET = new Set<number>([
  packRgb(118, 178, 248), // #76b2f8
  packRgb(154, 232, 255), // #9ae8ff
  packRgb(246, 216, 122), // #f6d87a
  packRgb(198, 158, 76),  // #c69e4c
]);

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
    out[i] = Math.max(0.001, Math.min(1, t));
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
    out[i] = Math.max(0.001, Math.min(1, t));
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
