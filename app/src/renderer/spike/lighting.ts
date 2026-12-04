import {
  COMPILED_RAMPS,
  computeSobelNormal,
  createLightingScratch,
  DIST_HEIGHT_LUT,
  packRgb,
  type CompiledRamps,
} from '../pixelfx/lighting.js';

export {
  applyPixelLighting,
  COMPILED_RAMPS,
  compileRamps,
  computeSobelNormal,
  createLightingScratch,
  DEFAULT_LIGHTING_PARAMS,
  findOutOfPalettePixels,
  RAMPS_CONFIG,
  traceHeightShadow,
  type CompiledRamps,
  type LightingParams,
  type LightingScratch,
  type LightMode,
  type RampDef,
  type RampsConfig,
  type TimePreset,
} from '../pixelfx/lighting.js';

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
