import rampsData from '../../../../art/puppet/ramps.json';
import type { DepthSourceId } from './regions.js';

export interface RampDef {
  label: string;
  material: string;
  colors: string[];
  shadow?: string;
  highlight?: string;
  rim?: string;
}

export interface RampsConfig {
  version: number;
  outline: string;
  palette: string[];
  unlit: string[];
  emissive: {
    hairpin: string[];
    hairpinGlow: string;
    hairpinCore: string;
    ahogeGlow: string;
    ahogeCore: string;
    haloOuter: string;
    haloInner: string;
  };
  ramps: Record<string, RampDef>;
}

export type LightMode = 'mouse' | 'preset';
export type TimePreset = 'day' | 'dusk' | 'night';

export interface LightingParams {
  enabled: boolean;
  mode: LightMode;
  timePreset: TimePreset;
  /** Height-map source ('distance' fallback | 'a' three-view | 'b' AI depth | 'c' hybrid) */
  depthSource: DepthSourceId;
  /** 3D point light position in native output canvas pixels (used when mode === 'mouse') */
  lightX: number;
  lightY: number;
  /** 3D point light Z height in native pixels (-60..+80; negative = backlight behind character) */
  lightZ: number;
  /** Normal gradient strength (0..2.0, default 0.90) */
  normalStrength: number;
  /** Physical depth span of normalized [0..1] height map in native pixels (default 34) */
  heightScale: number;
  /** Height-map raymarch self-shadowing (bangs on forehead, hair on neck/shoulders) */
  selfShadow: boolean;
  /** 1px light-facing / backlit contour rim light (+1/+2 step) */
  rimLight: boolean;
  /** 2x2 Bayer dithering at shade transitions (default false = clean hard-cut bands) */
  bayerDither: boolean;
  /** Neon self-emission on ahoge & hairpin (thinking state) + 1px solid pixel glow edge */
  neonThinking: boolean;
  /** Animation phase in ms (for gentle neon pulse) */
  timeMs?: number;
}

export const DEFAULT_LIGHTING_PARAMS: LightingParams = {
  enabled: true,
  mode: 'mouse',
  timePreset: 'day',
  depthSource: 'b',
  lightX: 24,
  lightY: 28,
  lightZ: 38,
  normalStrength: 0.9,
  heightScale: 34,
  selfShadow: true,
  rimLight: true,
  bayerDither: false,
  neonThinking: false,
  timeMs: 0,
};

export const RAMPS_CONFIG: RampsConfig = rampsData as RampsConfig;

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  const v = Number.parseInt(clean, 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function packRgb(r: number, g: number, b: number): number {
  return (r << 16) | (g << 8) | b;
}

interface ColorEntry {
  id: number;
  unlit: boolean;
  materialId: number;
  /** Precomputed RGB for ramp offsets: [-2, -1, 0, +1, +2] */
  shifted: ReadonlyArray<readonly [number, number, number]>;
  rimRgb: readonly [number, number, number];
}

export interface CompiledRamps {
  paletteSet: Set<number>;
  outlineRgb: readonly [number, number, number];
  outlinePacked: number;
  byRgb: Map<number, ColorEntry>;
  entries: ColorEntry[];
  emissive: {
    hairpinGlow: readonly [number, number, number];
    hairpinCore: readonly [number, number, number];
    ahogeGlow: readonly [number, number, number];
    ahogeCore: readonly [number, number, number];
    haloOuter: readonly [number, number, number];
    haloInner: readonly [number, number, number];
  };
}

export function compileRamps(config: RampsConfig = RAMPS_CONFIG): CompiledRamps {
  const paletteSet = new Set<number>();
  for (const hex of config.palette) {
    const [r, g, b] = parseHexRgb(hex);
    paletteSet.add(packRgb(r, g, b));
  }

  const outlineRgb = parseHexRgb(config.outline);
  const outlinePacked = packRgb(outlineRgb[0], outlineRgb[1], outlineRgb[2]);
  const byRgb = new Map<number, ColorEntry>();
  const entries: ColorEntry[] = [];

  for (const hex of config.unlit) {
    const rgb = parseHexRgb(hex);
    const packed = packRgb(rgb[0], rgb[1], rgb[2]);
    const entry: ColorEntry = {
      id: entries.length,
      unlit: true,
      materialId: 0,
      shifted: [rgb, rgb, rgb, rgb, rgb],
      rimRgb: rgb,
    };
    entries.push(entry);
    byRgb.set(packed, entry);
  }

  const materialIds = new Map<string, number>();
  let nextMatId = 1;

  for (const ramp of Object.values(config.ramps)) {
    let matId = materialIds.get(ramp.material);
    if (matId === undefined) {
      matId = nextMatId++;
      materialIds.set(ramp.material, matId);
    }
    const baseColors = ramp.colors.map(parseHexRgb);
    const shadowRgb = ramp.shadow ? parseHexRgb(ramp.shadow) : baseColors[0];
    const hiRgb = ramp.highlight
      ? parseHexRgb(ramp.highlight)
      : baseColors[baseColors.length - 1];
    const rimRgb = ramp.rim ? parseHexRgb(ramp.rim) : hiRgb;

    // Extended ramp sequence: [shadow, ...colors, highlight, rim]
    const ext = [shadowRgb, ...baseColors, hiRgb, rimRgb];
    for (let i = 0; i < baseColors.length; i++) {
      const extIdx = i + 1;
      const sampleAt = (delta: number): readonly [number, number, number] => {
        const clamped = Math.max(0, Math.min(ext.length - 1, extIdx + delta));
        return ext[clamped];
      };
      const rgb = baseColors[i];
      const packed = packRgb(rgb[0], rgb[1], rgb[2]);
      const entry: ColorEntry = {
        id: entries.length,
        unlit: false,
        materialId: matId,
        shifted: [
          sampleAt(-2),
          sampleAt(-1),
          rgb,
          sampleAt(1),
          sampleAt(2),
        ],
        rimRgb,
      };
      entries.push(entry);
      byRgb.set(packed, entry);
    }
  }

  return {
    paletteSet,
    outlineRgb,
    outlinePacked,
    byRgb,
    entries,
    emissive: {
      hairpinGlow: parseHexRgb(config.emissive.hairpinGlow),
      hairpinCore: parseHexRgb(config.emissive.hairpinCore),
      ahogeGlow: parseHexRgb(config.emissive.ahogeGlow),
      ahogeCore: parseHexRgb(config.emissive.ahogeCore),
      haloOuter: parseHexRgb(config.emissive.haloOuter),
      haloInner: parseHexRgb(config.emissive.haloInner),
    },
  };
}

export const COMPILED_RAMPS = compileRamps(RAMPS_CONFIG);

// 2x2 Bayer threshold matrix normalized to [-0.5, +0.5)
const BAYER_2X2 = [
  [-0.375, 0.125],
  [0.375, -0.125],
] as const;

export interface LightingScratch {
  width: number;
  height: number;
  matId: Uint8Array;
  entryIdx: Int8Array;
  dist: Uint8Array;
  heightField: Float32Array;
  isContour: Uint8Array;
  shadowMask: Uint8Array;
  shiftGrid: Int8Array;
  shiftClean: Int8Array;
  ndotlGrid: Float32Array;
  srcCopy: Uint8ClampedArray;
}

export function createLightingScratch(width: number, height: number): LightingScratch {
  const n = width * height;
  return {
    width,
    height,
    matId: new Uint8Array(n),
    entryIdx: new Int8Array(n),
    dist: new Uint8Array(n),
    heightField: new Float32Array(n),
    isContour: new Uint8Array(n),
    shadowMask: new Uint8Array(n),
    shiftGrid: new Int8Array(n),
    shiftClean: new Int8Array(n),
    ndotlGrid: new Float32Array(n),
    srcCopy: new Uint8ClampedArray(n * 4),
  };
}

const TIME_PRESET_LIGHT: Readonly<
  Record<TimePreset, { lx: number; ly: number; lz: number; globalShift: number }>
> = {
  day: { lx: -0.54, ly: -0.71, lz: 0.45, globalShift: 0 },
  dusk: { lx: 0.84, ly: -0.28, lz: 0.46, globalShift: 0 },
  night: { lx: 0.28, ly: -0.78, lz: 0.56, globalShift: -1 },
};

const DIST_HEIGHT_LUT = new Float32Array(256);
for (let d = 1; d < 256; d++) {
  const clamped = d < 5 ? d : 5;
  DIST_HEIGHT_LUT[d] = Math.sqrt(clamped / 5.0);
}

/**
 * Compute the unit 3D surface normal at native pixel `(x, y)` using a 3x3 Sobel
 * gradient of `depth` (normalized [0..1], where 0 means transparent).
 *
 * Coordinate convention:
 *   +X = right, +Y = down, +Z = toward viewer.
 *   For a surface z = depth(x, y) * heightScale, N = normalize(-dz/dx * k, -dz/dy * k, 1).
 *   Transparent neighbors clamp to the center pixel's Z so silhouette boundaries
 *   do not create artificial cliff spikes.
 */
export function computeSobelNormal(
  depth: Float32Array,
  width: number,
  height: number,
  x: number,
  y: number,
  normalStrength = 1.0,
  heightScale = 34.0,
): [number, number, number] {
  const cIdx = y * width + x;
  const zc = depth[cIdx];
  if (zc <= 0) return [0, 0, 1];

  const sample = (sx: number, sy: number): number => {
    if (sx < 0 || sx >= width || sy < 0 || sy >= height) return zc;
    const v = depth[sy * width + sx];
    return v > 0 ? v : zc;
  };

  const zTL = sample(x - 1, y - 1);
  const zT = sample(x, y - 1);
  const zTR = sample(x + 1, y - 1);
  const zL = sample(x - 1, y);
  const zR = sample(x + 1, y);
  const zBL = sample(x - 1, y + 1);
  const zB = sample(x, y + 1);
  const zBR = sample(x + 1, y + 1);

  const gx = (-zTL + zTR - 2 * zL + 2 * zR - zBL + zBR) * 0.125;
  const gy = (-zTL - 2 * zT - zTR + zBL + 2 * zB + zBR) * 0.125;

  const scale = heightScale * normalStrength;
  const nx = -gx * scale;
  const ny = -gy * scale;
  const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + 1.0);
  return [nx * invLen, ny * invLen, invLen];
}

/**
 * Cast a ray on the native-resolution height map from `(x, y)` toward unit light
 * direction `(lx, ly, lz)`. Returns `true` if a taller foreground pixel occludes
 * the light ray (casting a self-shadow, e.g., bangs onto forehead or hair onto neck).
 */
export function traceHeightShadow(
  depth: Float32Array,
  width: number,
  height: number,
  x: number,
  y: number,
  lx: number,
  ly: number,
  lz: number,
  heightScale = 34.0,
  maxSteps = 16,
  shadowBias = 0.032,
): boolean {
  const z0 = depth[y * width + x];
  if (z0 <= 0) return false;

  const horizLen = Math.sqrt(lx * lx + ly * ly);
  // Nearly straight-on frontal light or backlight behind character does not cast front raymarch shadow
  if (horizLen < 0.12 || lz <= 0.02) return false;

  const invHoriz = 1.0 / horizLen;
  const stepX = lx * invHoriz;
  const stepY = ly * invHoriz;
  // Normalized height rise per 1px horizontal step along ray
  const stepZ = (lz * invHoriz) / Math.max(4.0, heightScale);

  let rx = x + stepX * 1.5;
  let ry = y + stepY * 1.5;
  let rayZ = z0 + stepZ * 1.5 + shadowBias;

  for (let s = 0; s < maxSteps; s++) {
    if (rayZ >= 1.02) return false;
    const ix = Math.round(rx);
    const iy = Math.round(ry);
    if (ix < 0 || ix >= width || iy < 0 || iy >= height) return false;
    const hSample = depth[iy * width + ix];
    if (hSample > rayZ) {
      return true;
    }
    rx += stepX;
    ry += stepY;
    rayZ += stepZ;
  }
  return false;
}

/**
 * Apply pixel-pure 2.5D height-map ramp lighting (or distance-transform fallback when
 * `depth` is null/empty), 3D point light with Z height & radial attenuation, height-map
 * raymarch self-shadowing, backlight rim lighting (when lightZ < 0), optional narrow-band
 * Bayer dithering (default off), and neon self-emission in-place on `rgba`.
 *
 * Every opaque output pixel is strictly guaranteed to belong to `compiled.paletteSet`.
 */
export function applyPixelLighting(
  rgba: Uint8ClampedArray,
  emissiveMask: Uint8Array,
  width: number,
  height: number,
  params: LightingParams,
  scratch: LightingScratch,
  compiled: CompiledRamps = COMPILED_RAMPS,
  depth: Float32Array | null = null,
): void {
  const {
    matId,
    entryIdx,
    dist,
    heightField,
    isContour,
    shadowMask,
    shiftGrid,
    shiftClean,
    ndotlGrid,
    srcCopy,
  } = scratch;

  if (!params.enabled && !params.neonThinking) {
    return;
  }

  srcCopy.set(rgba);
  const entries = compiled.entries;
  const byRgb = compiled.byRgb;
  const outR = compiled.outlineRgb[0];
  const outG = compiled.outlineRgb[1];
  const outB = compiled.outlineRgb[2];

  const useDepthMap =
    params.depthSource !== 'distance' &&
    depth !== null &&
    depth.length === width * height;

  if (params.enabled) {
    // Pass 1: Extract material IDs, cache color entry index, and find tight opaque bbox
    let minX = width;
    let maxX = 0;
    let minY = height;
    let maxY = 0;
    for (let y = 0; y < height; y++) {
      const rowOff = y * width;
      for (let x = 0; x < width; x++) {
        const i = rowOff + x;
        const o = i << 2;
        if (srcCopy[o + 3] < 128) {
          matId[i] = 0;
          entryIdx[i] = -1;
          dist[i] = 0;
          isContour[i] = 0;
          shadowMask[i] = 0;
          continue;
        }
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;

        const key = (srcCopy[o] << 16) | (srcCopy[o + 1] << 8) | srcCopy[o + 2];
        const entry = byRgb.get(key);
        if (entry && !entry.unlit) {
          matId[i] = entry.materialId;
          entryIdx[i] = entry.id;
          dist[i] = 255;
        } else {
          matId[i] = 0;
          entryIdx[i] = -1;
          dist[i] = 0;
        }
        isContour[i] = 0;
        shadowMask[i] = 0;
      }
    }

    if (minX <= maxX && minY <= maxY) {
      // Pass 2: Distance transform ONLY needed when falling back to distance-bump mode
      if (!useDepthMap) {
        for (let y = minY; y <= maxY; y++) {
          const rowOff = y * width;
          for (let x = minX; x <= maxX; x++) {
            const i = rowOff + x;
            const m = matId[i];
            if (m === 0) continue;
            let d = 255;
            if (x === 0 || matId[i - 1] !== m) d = 1;
            else if (dist[i - 1] + 1 < d) d = dist[i - 1] + 1;
            if (y === 0 || matId[i - width] !== m) d = 1;
            else if (dist[i - width] + 1 < d) d = dist[i - width] + 1;
            dist[i] = d;
          }
        }
        for (let y = maxY; y >= minY; y--) {
          const rowOff = y * width;
          for (let x = maxX; x >= minX; x--) {
            const i = rowOff + x;
            const m = matId[i];
            if (m === 0) continue;
            let d = dist[i];
            if (x === width - 1 || matId[i + 1] !== m) d = 1;
            else if (dist[i + 1] + 1 < d) d = dist[i + 1] + 1;
            if (y === height - 1 || matId[i + width] !== m) d = 1;
            else if (dist[i + width] + 1 < d) d = dist[i + width] + 1;
            dist[i] = d;
            heightField[i] = DIST_HEIGHT_LUT[d];
          }
        }
      }

      const isMouse = params.mode === 'mouse';
      const lightZ = params.lightZ;
      const isBacklit = isMouse && lightZ < 0;

      // Detect outer-silhouette contour pixels (needed for rimLight OR backlight rim)
      if (params.rimLight || isBacklit) {
        const isOuterOutline = (ni: number): boolean => {
          const no = ni << 2;
          if (srcCopy[no + 3] < 128) return true;
          if (srcCopy[no] !== outR || srcCopy[no + 1] !== outG || srcCopy[no + 2] !== outB) {
            return false;
          }
          const nx = ni % width;
          const ny = (ni - nx) / width;
          if (nx <= 0 || nx >= width - 1 || ny <= 0 || ny >= height - 1) return true;
          return (
            srcCopy[((ni - 1) << 2) + 3] < 128 ||
            srcCopy[((ni + 1) << 2) + 3] < 128 ||
            srcCopy[((ni - width) << 2) + 3] < 128 ||
            srcCopy[((ni + width) << 2) + 3] < 128
          );
        };
        const yStart = Math.max(1, minY);
        const yEnd = Math.min(height - 2, maxY);
        const xStart = Math.max(1, minX);
        const xEnd = Math.min(width - 2, maxX);
        for (let y = yStart; y <= yEnd; y++) {
          const rowOff = y * width;
          for (let x = xStart; x <= xEnd; x++) {
            const i = rowOff + x;
            if (matId[i] === 0) continue;
            if (
              isOuterOutline(i - width) ||
              isOuterOutline(i + width) ||
              isOuterOutline(i - 1) ||
              isOuterOutline(i + 1)
            ) {
              isContour[i] = 1;
            }
          }
        }
      }

      const cx = (minX + maxX) * 0.5;
      const cy = (minY + maxY) * 0.5;
      const invHalfW = 0.62 / Math.max(12, (maxX - minX) * 0.5);
      const invHalfH = 0.35 / Math.max(16, (maxY - minY) * 0.5);

      const preset = TIME_PRESET_LIGHT[params.timePreset];
      const globalShift = isMouse ? 0 : preset.globalShift;
      const normalK = Math.max(0, Math.min(2.0, params.normalStrength));
      const hScale = Math.max(6.0, Math.min(80.0, params.heightScale));
      const sobelScale = hScale * normalK * 0.125;
      const plx = params.lightX;
      const ply = params.lightY;
      const plz = lightZ;
      const presetLx = preset.lx;
      const presetLy = preset.ly;
      const presetLz = preset.lz;
      const useDither = params.bayerDither;
      const useRimFlag = params.rimLight;
      const doSelfShadow = useDepthMap && params.selfShadow && (!isMouse || plz > -4);

      // Pass 3a: Compute 3D normals, 3D point light N·L, height-map raymarch self-shadows & shifts
      for (let y = minY; y <= maxY; y++) {
        const rowOff = y * width;
        const bayerRow = BAYER_2X2[y & 1];
        const globNy = (y - cy) * invHalfH;
        const dlyBase = ply - y;
        const yUp = y > 0 ? rowOff - width : rowOff;
        const yDn = y + 1 < height ? rowOff + width : rowOff;

        for (let x = minX; x <= maxX; x++) {
          const i = rowOff + x;
          const eIdx = entryIdx[i];
          if (eIdx < 0) continue;

          let nx: number;
          let ny: number;
          let nz: number;
          let zPhys = 0;

          if (useDepthMap) {
            const dArr = depth!;
            const zc = dArr[i];
            if (zc > 0) {
              const xm = x > 0 ? x - 1 : x;
              const xp = x + 1 < width ? x + 1 : x;
              const zTL = dArr[yUp + xm] || zc;
              const zT = dArr[yUp + x] || zc;
              const zTR = dArr[yUp + xp] || zc;
              const zL = dArr[rowOff + xm] || zc;
              const zR = dArr[rowOff + xp] || zc;
              const zBL = dArr[yDn + xm] || zc;
              const zB = dArr[yDn + x] || zc;
              const zBR = dArr[yDn + xp] || zc;

              const gx = -zTL + zTR - 2 * zL + 2 * zR - zBL + zBR;
              const gy = -zTL - 2 * zT - zTR + zBL + 2 * zB + zBR;

              nx = -gx * sobelScale;
              ny = -gy * sobelScale;
              const invN = 1.0 / Math.sqrt(nx * nx + ny * ny + 1.0);
              nx *= invN;
              ny *= invN;
              nz = invN;
              zPhys = (zc - 0.5) * hScale;
            } else {
              nx = 0;
              ny = 0;
              nz = 1;
            }
          } else {
            const m = matId[i];
            const hL = x > 0 && matId[i - 1] === m ? heightField[i - 1] : 0;
            const hR = x + 1 < width && matId[i + 1] === m ? heightField[i + 1] : 0;
            const hU = y > 0 && matId[i - width] === m ? heightField[i - width] : 0;
            const hD = y + 1 < height && matId[i + width] === m ? heightField[i + width] : 0;

            const globNx = (x - cx) * invHalfW;
            nx = (-(hR - hL) * 0.72 + globNx) * normalK;
            ny = (-(hD - hU) * 0.72 + globNy) * normalK;
            const invN = 1.0 / Math.sqrt(nx * nx + ny * ny + 1.0);
            nx *= invN;
            ny *= invN;
            nz = invN;
          }

          let lx: number;
          let ly: number;
          let lz: number;
          let atten = 1.0;
          if (isMouse) {
            const dlx = plx - x;
            const dlz = plz - zPhys;
            const d = Math.sqrt(dlx * dlx + dlyBase * dlyBase + dlz * dlz) + 1e-4;
            const invD = 1.0 / d;
            lx = dlx * invD;
            ly = dlyBase * invD;
            lz = dlz * invD;
            atten = 84.0 / (d + 24.0);
            if (atten < 0.42) atten = 0.42;
            else if (atten > 1.18) atten = 1.18;
          } else {
            lx = presetLx;
            ly = presetLy;
            lz = presetLz;
          }

          const rawDot = nx * lx + ny * ly + nz * lz;
          const ndotl = rawDot * atten;
          ndotlGrid[i] = ndotl;

          // Height-map raymarch self-shadowing (e.g. bangs -> forehead, hair -> neck/shoulders)
          let occluded = false;
          if (doSelfShadow && rawDot > 0.04) {
            const horizLen = Math.sqrt(lx * lx + ly * ly);
            if (horizLen > 0.14 && lz > 0.03) {
              const dArr = depth!;
              const z0 = dArr[i];
              if (z0 > 0) {
                const invH = 1.0 / horizLen;
                const sxStep = lx * invH;
                const syStep = ly * invH;
                const szStep = (lz * invH) / hScale;
                let rx = x + sxStep * 1.5;
                let ry = y + syStep * 1.5;
                let rayZ = z0 + szStep * 1.5 + 0.032;
                for (let s = 0; s < 16; s++) {
                  if (rayZ >= 1.02) break;
                  const ix = Math.round(rx);
                  const iy = Math.round(ry);
                  if (ix < 0 || ix >= width || iy < 0 || iy >= height) break;
                  if (dArr[iy * width + ix] > rayZ) {
                    occluded = true;
                    break;
                  }
                  rx += sxStep;
                  ry += syStep;
                  rayZ += szStep;
                }
              }
            }
          }
          shadowMask[i] = occluded ? 1 : 0;

          // Thresholds: clean 2-band hard-cut (shadow / base / highlight)
          const hiThresh = 0.62;
          const loThresh = 0.30;
          let litVal = ndotl;
          if (useDither) {
            const nearHi = Math.abs(ndotl - hiThresh) < 0.045;
            const nearLo = Math.abs(ndotl - loThresh) < 0.045;
            if (nearHi || nearLo) {
              litVal = ndotl + bayerRow[x & 1] * 0.09;
            }
          }

          let shift = 0;
          if (litVal > hiThresh) shift = 1;
          else if (litVal < loThresh) shift = -1;

          // Occluded pixels drop 1 ramp step (clamped to [-1, 0] for clean cast shadows
          // without crushing skin tones into blush-red -2; night globalShift still darkens cleanly)
          if (occluded) {
            shift = shift > 0 ? 0 : -1;
          }
          shiftGrid[i] = shift;
        }
      }

      // Pass 3b: De-speckle isolated 1px lighting pimples when hard-cut mode (bayerDither=false)
      if (!useDither) {
        for (let y = minY; y <= maxY; y++) {
          const rowOff = y * width;
          for (let x = minX; x <= maxX; x++) {
            const i = rowOff + x;
            if (entryIdx[i] < 0) continue;
            const s = shiftGrid[i];
            // Preserve crisp 1px cast shadow edges along bangs/neck
            if (shadowMask[i]) {
              shiftClean[i] = s;
              continue;
            }
            const m = matId[i];
            let same = 0;
            let otherCount = 0;
            let otherSum = 0;
            if (x > 0 && matId[i - 1] === m && entryIdx[i - 1] >= 0) {
              const ns = shiftGrid[i - 1];
              if (ns === s) same++; else { otherCount++; otherSum += ns; }
            }
            if (x + 1 < width && matId[i + 1] === m && entryIdx[i + 1] >= 0) {
              const ns = shiftGrid[i + 1];
              if (ns === s) same++; else { otherCount++; otherSum += ns; }
            }
            if (y > 0 && matId[i - width] === m && entryIdx[i - width] >= 0) {
              const ns = shiftGrid[i - width];
              if (ns === s) same++; else { otherCount++; otherSum += ns; }
            }
            if (y + 1 < height && matId[i + width] === m && entryIdx[i + width] >= 0) {
              const ns = shiftGrid[i + width];
              if (ns === s) same++; else { otherCount++; otherSum += ns; }
            }
            shiftClean[i] =
              same === 0 && otherCount >= 2 ? Math.round(otherSum / otherCount) : s;
          }
        }
      }

      // Pass 3c: Write final palette-locked colors + front rim / backlight contour rim (+1/+2)
      const activeShifts = useDither ? shiftGrid : shiftClean;
      const backRimStrength = isBacklit ? Math.min(1.0, -plz / 24.0) : 0;

      for (let y = minY; y <= maxY; y++) {
        const rowOff = y * width;
        const dlyBase = ply - y;
        for (let x = minX; x <= maxX; x++) {
          const i = rowOff + x;
          const eIdx = entryIdx[i];
          if (eIdx < 0) continue;

          const entry = entries[eIdx];
          const o = i << 2;
          const ndotl = ndotlGrid[i];

          // Backlight contour rim (lightZ < 0): illuminate outer contour ring +1/+2!
          if (isBacklit && isContour[i]) {
            const rx = x - cx;
            const ry = y - cy;
            const rLen = Math.max(1, Math.sqrt(rx * rx + ry * ry));
            const lcx = plx - cx;
            const lcy = ply - cy;
            const lcLen = Math.sqrt(lcx * lcx + lcy * lcy);
            // When light is centered behind body, wrap the entire silhouette with bright rim;
            // when offset to one side behind body, emphasize the light-facing rim edge (+2)
            // while keeping the rest of the contour softly rim-lit (+1).
            const align = lcLen > 6 ? (rx * lcx + ry * lcy) / (rLen * lcLen) : 1.0;
            const rimStep = align > 0.15 || backRimStrength > 0.75 ? 2 : 1;
            const col = rimStep >= 2 ? entry.rimRgb : entry.shifted[3];
            rgba[o] = col[0];
            rgba[o + 1] = col[1];
            rgba[o + 2] = col[2];
            continue;
          }

          // Standard front/side rim light on unshadowed light-facing contour
          if (useRimFlag && !isBacklit && isContour[i] && !shadowMask[i] && ndotl > 0.24) {
            let lx = presetLx;
            let ly = presetLy;
            if (isMouse) {
              const dlx = plx - x;
              const invD = 1.0 / Math.sqrt(dlx * dlx + dlyBase * dlyBase + plz * plz + 1e-4);
              lx = dlx * invD;
              ly = dlyBase * invD;
            }
            const rx = x - cx;
            const ry = y - cy;
            const outDot = (rx * lx + ry * ly) / Math.max(1, Math.sqrt(rx * rx + ry * ry));
            if (outDot > 0.36) {
              const rimShift = Math.max(-2, Math.min(2, 2 + globalShift));
              const col = rimShift >= 2 ? entry.rimRgb : entry.shifted[rimShift + 2];
              rgba[o] = col[0];
              rgba[o + 1] = col[1];
              rgba[o + 2] = col[2];
              continue;
            }
          }

          let finalShift = activeShifts[i] + globalShift;
          if (finalShift < -2) finalShift = -2;
          else if (finalShift > 2) finalShift = 2;
          const col = entry.shifted[finalShift + 2];
          rgba[o] = col[0];
          rgba[o + 1] = col[1];
          rgba[o + 2] = col[2];
        }
      }
    }
  }

  // Pass 5: Neon self-emission on ahoge & hairpin (thinking state) + continuous solid 1px glow rim
  if (params.neonThinking) {
    const pulse = Math.floor(((params.timeMs ?? 0) / 420) % 2) === 0;
    const { hairpinGlow, hairpinCore, ahogeGlow, ahogeCore, haloInner, haloOuter } =
      compiled.emissive;

    for (let y = 0; y < height; y++) {
      const rowOff = y * width;
      for (let x = 0; x < width; x++) {
        const i = rowOff + x;
        const em = emissiveMask[i];
        if (em === 0) continue;
        const o = i << 2;
        if (rgba[o + 3] < 128) continue;
        const key = (srcCopy[o] << 16) | (srcCopy[o + 1] << 8) | srcCopy[o + 2];
        if (key === compiled.outlinePacked) continue;

        const col =
          em === 1
            ? pulse
              ? hairpinCore
              : hairpinGlow
            : pulse
              ? ahogeCore
              : ahogeGlow;
        rgba[o] = col[0];
        rgba[o + 1] = col[1];
        rgba[o + 2] = col[2];
      }
    }

    for (let y = 1; y < height - 1; y++) {
      const rowOff = y * width;
      for (let x = 1; x < width - 1; x++) {
        const i = rowOff + x;
        const o = i << 2;
        if (rgba[o + 3] >= 128) continue;

        let adjEm = 0;
        if (emissiveMask[i - 1]) adjEm = emissiveMask[i - 1];
        else if (emissiveMask[i + 1]) adjEm = emissiveMask[i + 1];
        else if (emissiveMask[i - width]) adjEm = emissiveMask[i - width];
        else if (emissiveMask[i + width]) adjEm = emissiveMask[i + width];

        if (adjEm === 0) continue;
        const haloCol = pulse ? haloInner : haloOuter;
        rgba[o] = haloCol[0];
        rgba[o + 1] = haloCol[1];
        rgba[o + 2] = haloCol[2];
        rgba[o + 3] = 255;
      }
    }
  }
}

/**
 * Render a height map (or distance-transform fallback height) as a grayscale RGBA visualization
 * (brighter = closer to viewer, transparent pixels stay alpha=0) for comparison sheets.
 */
export function renderHeightVisualization(
  srcRgba: Uint8ClampedArray,
  width: number,
  height: number,
  depth: Float32Array | null,
  compiled: CompiledRamps = COMPILED_RAMPS,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  if (depth && depth.length === width * height) {
    for (let i = 0; i < width * height; i++) {
      const o = i << 2;
      if (srcRgba[o + 3] < 128) continue;
      const g = Math.max(16, Math.min(255, Math.round(depth[i] * 255)));
      out[o] = g;
      out[o + 1] = g;
      out[o + 2] = g;
      out[o + 3] = 255;
    }
    return out;
  }

  // Distance-transform fallback height visualization
  const scratch = createLightingScratch(width, height);
  const { matId, dist, heightField } = scratch;
  for (let i = 0; i < width * height; i++) {
    const o = i << 2;
    if (srcRgba[o + 3] < 128) continue;
    const key = (srcRgba[o] << 16) | (srcRgba[o + 1] << 8) | srcRgba[o + 2];
    const entry = compiled.byRgb.get(key);
    matId[i] = entry && !entry.unlit ? entry.materialId : 99;
    dist[i] = 255;
  }
  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      const i = rowOff + x;
      const m = matId[i];
      if (m === 0) continue;
      let d = 255;
      if (x === 0 || matId[i - 1] !== m) d = 1;
      else if (dist[i - 1] + 1 < d) d = dist[i - 1] + 1;
      if (y === 0 || matId[i - width] !== m) d = 1;
      else if (dist[i - width] + 1 < d) d = dist[i - width] + 1;
      dist[i] = d;
    }
  }
  for (let y = height - 1; y >= 0; y--) {
    const rowOff = y * width;
    for (let x = width - 1; x >= 0; x--) {
      const i = rowOff + x;
      const m = matId[i];
      if (m === 0) continue;
      let d = dist[i];
      if (x === width - 1 || matId[i + 1] !== m) d = 1;
      else if (dist[i + 1] + 1 < d) d = dist[i + 1] + 1;
      if (y === height - 1 || matId[i + width] !== m) d = 1;
      else if (dist[i + width] + 1 < d) d = dist[i + width] + 1;
      dist[i] = d;
      heightField[i] = DIST_HEIGHT_LUT[d];
    }
  }
  for (let i = 0; i < width * height; i++) {
    const o = i << 2;
    if (srcRgba[o + 3] < 128) continue;
    const g = Math.max(16, Math.min(255, Math.round(heightField[i] * 255)));
    out[o] = g;
    out[o + 1] = g;
    out[o + 2] = g;
    out[o + 3] = 255;
  }
  return out;
}

/**
 * Render tangent-space RGB normal map visualization (`R=(nx+1)/2`, `G=(-ny+1)/2`, `B=(nz+1)/2`)
 * for either a 2.5D height map (Sobel) or the distance-transform fallback.
 */
export function renderNormalVisualization(
  srcRgba: Uint8ClampedArray,
  width: number,
  height: number,
  depth: Float32Array | null,
  normalStrength = 0.9,
  heightScale = 34.0,
  compiled: CompiledRamps = COMPILED_RAMPS,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  if (depth && depth.length === width * height) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const o = i << 2;
        if (srcRgba[o + 3] < 128) continue;
        const [nx, ny, nz] = computeSobelNormal(depth, width, height, x, y, normalStrength, heightScale);
        out[o] = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
        out[o + 1] = Math.max(0, Math.min(255, Math.round((-ny * 0.5 + 0.5) * 255)));
        out[o + 2] = Math.max(0, Math.min(255, Math.round((nz * 0.5 + 0.5) * 255)));
        out[o + 3] = 255;
      }
    }
    return out;
  }

  // Distance-transform fallback normals
  const scratch = createLightingScratch(width, height);
  const { matId, dist, heightField } = scratch;
  let minX = width, maxX = 0, minY = height, maxY = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const o = i << 2;
      if (srcRgba[o + 3] < 128) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const key = (srcRgba[o] << 16) | (srcRgba[o + 1] << 8) | srcRgba[o + 2];
      const entry = compiled.byRgb.get(key);
      matId[i] = entry && !entry.unlit ? entry.materialId : 99;
      dist[i] = 255;
    }
  }
  for (let y = minY; y <= maxY; y++) {
    const rowOff = y * width;
    for (let x = minX; x <= maxX; x++) {
      const i = rowOff + x;
      const m = matId[i];
      if (m === 0) continue;
      let d = 255;
      if (x === 0 || matId[i - 1] !== m) d = 1;
      else if (dist[i - 1] + 1 < d) d = dist[i - 1] + 1;
      if (y === 0 || matId[i - width] !== m) d = 1;
      else if (dist[i - width] + 1 < d) d = dist[i - width] + 1;
      dist[i] = d;
    }
  }
  for (let y = maxY; y >= minY; y--) {
    const rowOff = y * width;
    for (let x = maxX; x >= minX; x--) {
      const i = rowOff + x;
      const m = matId[i];
      if (m === 0) continue;
      let d = dist[i];
      if (x === width - 1 || matId[i + 1] !== m) d = 1;
      else if (dist[i + 1] + 1 < d) d = dist[i + 1] + 1;
      if (y === height - 1 || matId[i + width] !== m) d = 1;
      else if (dist[i + width] + 1 < d) d = dist[i + width] + 1;
      dist[i] = d;
      heightField[i] = DIST_HEIGHT_LUT[d];
    }
  }
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const invHalfW = 0.62 / Math.max(12, (maxX - minX) * 0.5);
  const invHalfH = 0.35 / Math.max(16, (maxY - minY) * 0.5);
  for (let y = minY; y <= maxY; y++) {
    const rowOff = y * width;
    const globNy = (y - cy) * invHalfH;
    for (let x = minX; x <= maxX; x++) {
      const i = rowOff + x;
      const o = i << 2;
      if (srcRgba[o + 3] < 128) continue;
      const m = matId[i];
      const hL = x > 0 && matId[i - 1] === m ? heightField[i - 1] : 0;
      const hR = x + 1 < width && matId[i + 1] === m ? heightField[i + 1] : 0;
      const hU = y > 0 && matId[i - width] === m ? heightField[i - width] : 0;
      const hD = y + 1 < height && matId[i + width] === m ? heightField[i + width] : 0;
      let nx = (-(hR - hL) * 0.72 + (x - cx) * invHalfW) * normalStrength;
      let ny = (-(hD - hU) * 0.72 + globNy) * normalStrength;
      const invN = 1.0 / Math.sqrt(nx * nx + ny * ny + 1.0);
      nx *= invN;
      ny *= invN;
      const nz = invN;
      out[o] = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
      out[o + 1] = Math.max(0, Math.min(255, Math.round((-ny * 0.5 + 0.5) * 255)));
      out[o + 2] = Math.max(0, Math.min(255, Math.round((nz * 0.5 + 0.5) * 255)));
      out[o + 3] = 255;
    }
  }
  return out;
}

/**
 * Assert that every opaque pixel in `rgba` strictly belongs to the idle palette
 * (zero anti-aliasing, zero color blending, zero out-of-palette colors).
 * Returns list of any violating hex strings (empty array = pass).
 */
export function findOutOfPalettePixels(
  rgba: Uint8ClampedArray | Uint8Array,
  compiled: CompiledRamps = COMPILED_RAMPS,
): string[] {
  const bad = new Set<string>();
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3];
    if (a === 0) continue;
    if (a !== 255) {
      bad.add(`alpha:${a}`);
      continue;
    }
    const key = packRgb(rgba[i], rgba[i + 1], rgba[i + 2]);
    if (!compiled.paletteSet.has(key)) {
      bad.add(`#${key.toString(16).padStart(6, '0')}`);
    }
  }
  return [...bad];
}
