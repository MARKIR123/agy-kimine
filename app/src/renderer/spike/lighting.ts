import rampsData from '../../../../art/puppet/ramps.json';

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
  /** Point light position in native output canvas pixels (used when mode === 'mouse') */
  lightX: number;
  lightY: number;
  /** Normal-map dome strength (0..1.5, default 0.75 to avoid pillow shading) */
  normalStrength: number;
  /** 1px light-facing contour rim light (+2 step) */
  rimLight: boolean;
  /** 2x2 Bayer dithering at shade transitions */
  bayerDither: boolean;
  /** Neon self-emission on ahoge & hairpin (thinking state) + 1px pixel halo */
  neonThinking: boolean;
  /** Animation phase in ms (for gentle neon pulse) */
  timeMs?: number;
}

export const DEFAULT_LIGHTING_PARAMS: LightingParams = {
  enabled: true,
  mode: 'mouse',
  timePreset: 'day',
  lightX: 24,
  lightY: 28,
  normalStrength: 0.75,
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
 * Apply pixel-pure ramp lighting, automatic distance-transform normal shading,
 * 1px contour rim light (+2), optional 2x2 Bayer dithering, and neon self-emission
 * in-place on `rgba`. Every opaque output pixel is guaranteed to belong to `compiled.paletteSet`.
 */
export function applyPixelLighting(
  rgba: Uint8ClampedArray,
  emissiveMask: Uint8Array,
  width: number,
  height: number,
  params: LightingParams,
  scratch: LightingScratch,
  compiled: CompiledRamps = COMPILED_RAMPS,
): void {
  const {
    matId,
    entryIdx,
    dist,
    heightField,
    isContour,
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
      }
    }

    if (minX <= maxX && minY <= maxY) {
      // Pass 2: 2-pass Manhattan distance transform strictly inside opaque bbox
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

      // Detect outer-silhouette contour pixels (only when rimLight enabled)
      if (params.rimLight) {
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
      const isMouse = params.mode === 'mouse';
      const globalShift = isMouse ? 0 : preset.globalShift;
      const normalK = Math.max(0, Math.min(2.0, params.normalStrength));
      const pointZ = 42.0;
      const pointZSq = pointZ * pointZ;
      const plx = params.lightX;
      const ply = params.lightY;
      const presetLx = preset.lx;
      const presetLy = preset.ly;
      const presetLz = preset.lz;
      const useDither = params.bayerDither;
      const useRimFlag = params.rimLight;

      // Pass 3a: Compute N·L and base shift bands (clean hard cut by default;
      // optional Bayer dither strictly restricted to a narrow ~1px transition band)
      for (let y = minY; y <= maxY; y++) {
        const rowOff = y * width;
        const bayerRow = BAYER_2X2[y & 1];
        const globNy = (y - cy) * invHalfH;
        const dlyBase = ply - y;
        for (let x = minX; x <= maxX; x++) {
          const i = rowOff + x;
          const eIdx = entryIdx[i];
          if (eIdx < 0) continue;

          const m = matId[i];
          const hL = x > 0 && matId[i - 1] === m ? heightField[i - 1] : 0;
          const hR = x + 1 < width && matId[i + 1] === m ? heightField[i + 1] : 0;
          const hU = y > 0 && matId[i - width] === m ? heightField[i - width] : 0;
          const hD = y + 1 < height && matId[i + width] === m ? heightField[i + width] : 0;

          const globNx = (x - cx) * invHalfW;
          let nx = (-(hR - hL) * 0.72 + globNx) * normalK;
          let ny = (-(hD - hU) * 0.72 + globNy) * normalK;
          const invN = 1.0 / Math.sqrt(nx * nx + ny * ny + 1.0);
          nx *= invN;
          ny *= invN;
          const nz = invN;

          let lx: number;
          let ly: number;
          let lz: number;
          let atten = 1.0;
          if (isMouse) {
            const dlx = plx - x;
            const d = Math.sqrt(dlx * dlx + dlyBase * dlyBase + pointZSq);
            const invD = 1.0 / d;
            lx = dlx * invD;
            ly = dlyBase * invD;
            lz = pointZ * invD;
            atten = 76.0 / (d + 22.0);
            if (atten < 0.45) atten = 0.45;
            else if (atten > 1.15) atten = 1.15;
          } else {
            lx = presetLx;
            ly = presetLy;
            lz = presetLz;
          }

          const ndotl = (nx * lx + ny * ly + nz * lz) * atten;
          ndotlGrid[i] = ndotl;

          // Narrow ~1px transition band when Bayer dither is explicitly toggled on
          let litVal = ndotl;
          if (useDither) {
            const nearHi = Math.abs(ndotl - 0.62) < 0.045;
            const nearLo = Math.abs(ndotl - 0.34) < 0.045;
            if (nearHi || nearLo) {
              litVal = ndotl + bayerRow[x & 1] * 0.09;
            }
          }

          let shift = 0;
          if (litVal > 0.62) shift = 1;
          else if (litVal < 0.34) shift = -1;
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

      // Pass 3c: Write final palette-locked colors + optional 1px light-facing contour rim (+2)
      const activeShifts = useDither ? shiftGrid : shiftClean;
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

          if (useRimFlag && isContour[i] && ndotl > 0.25) {
            let lx = presetLx;
            let ly = presetLy;
            if (isMouse) {
              const dlx = plx - x;
              const invD = 1.0 / Math.sqrt(dlx * dlx + dlyBase * dlyBase + pointZSq);
              lx = dlx * invD;
              ly = dlyBase * invD;
            }
            const rx = x - cx;
            const ry = y - cy;
            const outDot = (rx * lx + ry * ly) / Math.max(1, Math.sqrt(rx * rx + ry * ry));
            if (outDot > 0.38) {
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

    // Brighten emissive interior pixels cleanly (solid tone per pulse, zero checkerboard noise)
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

    // Continuous 1px solid pixel glow edge around ahoge (transparent exterior) and hairpin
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
        const haloCol =
          adjEm === 1
            ? pulse
              ? haloInner
              : haloOuter
            : pulse
              ? haloInner
              : haloOuter;
        rgba[o] = haloCol[0];
        rgba[o + 1] = haloCol[1];
        rgba[o + 2] = haloCol[2];
        rgba[o + 3] = 255;
      }
    }
  }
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
