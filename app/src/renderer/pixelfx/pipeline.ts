import type { AtlasJson } from '../sprites/atlas.js';
import { rowShearOffset, type BodyDeform } from '../stage/body-physics.js';
import { ChainSim, repairOuterOutline, type PhysicsParams } from './chains.js';
import {
  applyLighting,
  COMPILED_RAMPS,
  isLightingActive,
  type CompiledRamps,
  type LightState,
} from './lighting.js';
import {
  REGION_AHOGE,
  REGION_BODY,
  REGION_EAR_L,
  REGION_EAR_R,
  REGION_HAIR_L,
  REGION_HAIR_R,
  REGION_SKIRT,
  REGION_TAIL,
  regionsFor,
  type RegionMap,
} from './regions.js';

export type { BodyDeform };

export interface ChainImpulse {
  vx: number;
  vy: number;
}

export interface PixelPipelineOptions {
  ramps?: CompiledRamps;
  reducedMotion: () => boolean;
  atlas?: AtlasJson;
  resolveRegions?: (
    frameId: string,
    rgba: Uint8ClampedArray,
    w: number,
    h: number,
  ) => RegionMap | null;
  baseline?: number;
  padTop?: number;
  chainParams?: Partial<PhysicsParams>;
}

export interface BodyDeformOptions {
  baseline?: number;
  padTop?: number;
  outlineScratch?: Uint8Array;
  tempBuffer?: Uint8ClampedArray;
}

interface RecordedStep {
  dtMs: number;
  vx: number;
  vy: number;
}

const MAX_HISTORY_MS = 2000;
const ZERO_DEFORM: BodyDeform = { squashRows: 0, shearPerRow: 0, pivotRow: 0 };

function makeMasterRegions(): RegionMap {
  // Minimal 8x1 region map covering every movable chain so masterSim tracks global settled state.
  return {
    width: 8,
    height: 1,
    labels: new Uint8Array([
      REGION_BODY,
      REGION_HAIR_L,
      REGION_HAIR_R,
      REGION_TAIL,
      REGION_AHOGE,
      REGION_SKIRT,
      REGION_EAR_L,
      REGION_EAR_R,
    ]),
  };
}

/**
 * Pure native-grid body deformation:
 * - squash (<0): deletes whole rows above torso seam (feet fixed) and widens body by 1 column
 * - stretch (>0): duplicates whole rows at torso seam (feet fixed)
 * - shear: shifts each row horizontally by an integer pixel offset around pivotRow
 * Always repairs 1px outer outline so contour stays closed and strictly within palette.
 */
export function applyBodyDeform(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  out: Uint8ClampedArray,
  deform: BodyDeform,
  opts: BodyDeformOptions = {},
): void {
  const squash = Number.isFinite(deform.squashRows) ? Math.trunc(deform.squashRows) : 0;
  const shear = Number.isFinite(deform.shearPerRow) ? deform.shearPerRow : 0;
  if (squash === 0 && shear === 0) {
    if (out !== src) out.set(src);
    return;
  }

  const expectedLen = w * h * 4;
  if (w <= 0 || h <= 0 || src.length < expectedLen || out.length < expectedLen) {
    if (out !== src) out.set(src);
    return;
  }

  const padTop = Math.max(0, Math.trunc(opts.padTop ?? 0));
  const rowBytes = w * 4;
  const needTemp = (squash !== 0 && shear !== 0) || src.buffer === out.buffer;
  const tmp = needTemp
    ? (opts.tempBuffer && opts.tempBuffer.length === expectedLen
      ? opts.tempBuffer
      : new Uint8ClampedArray(expectedLen))
    : null;

  let cur: Uint8ClampedArray = src;

  if (squash !== 0) {
    const target = shear !== 0 ? tmp! : out;
    if (cur.buffer === target.buffer) {
      tmp!.set(cur);
      cur = tmp!;
    }
    target.fill(0);

    const baseSpan = opts.baseline !== undefined ? opts.baseline : Math.max(0, h - 1 - padTop);
    const seam = Math.max(1, Math.min(h - 1, padTop + Math.round(baseSpan * 0.62)));

    if (squash < 0) {
      const removed = Math.min(-squash, seam);
      for (let y = 0; y < seam - removed; y++) {
        const srcRow = y * rowBytes;
        const dstRow = (y + removed) * rowBytes;
        target.set(cur.subarray(srcRow, srcRow + rowBytes), dstRow);
      }
      for (let y = seam; y < h; y++) {
        const row = y * rowBytes;
        target.set(cur.subarray(row, row + rowBytes), row);
      }

      // Widen silhouette by 1 whole column when horizontal margin is available.
      let minX = w;
      let maxX = -1;
      for (let y = 0; y < h; y++) {
        const rowStart = y * rowBytes;
        for (let x = 0; x < w; x++) {
          if (target[rowStart + x * 4 + 3] >= 128) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
          }
        }
      }
      if (maxX >= minX) {
        const mid = Math.floor((minX + maxX) / 2);
        if (maxX < w - 1) {
          for (let y = 0; y < h; y++) {
            const rowStart = y * rowBytes;
            target.copyWithin(
              rowStart + (mid + 1) * 4,
              rowStart + mid * 4,
              rowStart + (maxX + 1) * 4,
            );
          }
        } else if (minX > 0) {
          for (let y = 0; y < h; y++) {
            const rowStart = y * rowBytes;
            target.copyWithin(
              rowStart + (minX - 1) * 4,
              rowStart + minX * 4,
              rowStart + (mid + 1) * 4,
            );
          }
        }
      }
    } else {
      const added = Math.min(squash, seam);
      for (let y = 0; y < seam - added; y++) {
        const srcRow = (y + added) * rowBytes;
        const dstRow = y * rowBytes;
        target.set(cur.subarray(srcRow, srcRow + rowBytes), dstRow);
      }
      const seamSlice = cur.subarray(seam * rowBytes, seam * rowBytes + rowBytes);
      for (let y = seam - added; y < seam; y++) {
        target.set(seamSlice, y * rowBytes);
      }
      for (let y = seam; y < h; y++) {
        const row = y * rowBytes;
        target.set(cur.subarray(row, row + rowBytes), row);
      }
    }

    cur = target;
  }

  if (shear !== 0) {
    if (cur.buffer === out.buffer) {
      tmp!.set(cur);
      cur = tmp!;
    }
    out.fill(0);
    for (let y = 0; y < h; y++) {
      const shift = rowShearOffset(y - padTop, deform);
      const rowStart = y * rowBytes;
      if (shift === 0) {
        out.set(cur.subarray(rowStart, rowStart + rowBytes), rowStart);
      } else if (shift > 0 && shift < w) {
        out.set(
          cur.subarray(rowStart, rowStart + (w - shift) * 4),
          rowStart + shift * 4,
        );
      } else if (shift < 0 && -shift < w) {
        const cut = -shift;
        out.set(
          cur.subarray(rowStart + cut * 4, rowStart + rowBytes),
          rowStart,
        );
      }
    }
  }

  repairOuterOutline({
    width: w,
    height: h,
    rgba: out,
    outlineScratch: opts.outlineScratch,
  });
}

/**
 * Unified per-frame native pixel pipeline:
 *   bone chains -> body deform (squash/stretch + shear) -> palette-ramp lighting.
 */
export class PixelPipeline {
  private readonly ramps: CompiledRamps;
  private readonly reducedMotion: () => boolean;
  private readonly resolveRegions?: (
    frameId: string,
    rgba: Uint8ClampedArray,
    w: number,
    h: number,
  ) => RegionMap | null;
  private readonly baseline?: number;
  private readonly padTop: number;
  private readonly chainParams?: Partial<PhysicsParams>;

  private readonly masterSim: ChainSim;
  private readonly sims = new Map<string, ChainSim | null>();
  private readonly history: RecordedStep[] = [];
  private historyMs = 0;
  private currentSimKey: string | null = null;
  private currentSim: ChainSim | null = null;

  private bodyDeform: BodyDeform = { ...ZERO_DEFORM };
  private light: LightState = { mode: 'off', hour: 12 };

  private bufA = new Uint8ClampedArray(0);
  private bufB = new Uint8ClampedArray(0);
  private deformTemp = new Uint8ClampedArray(0);
  private outlineScratch = new Uint8Array(0);

  constructor(opts: PixelPipelineOptions) {
    this.ramps = opts.ramps ?? COMPILED_RAMPS;
    this.reducedMotion = opts.reducedMotion;
    this.resolveRegions =
      opts.resolveRegions ??
      (opts.atlas ? (frameId, rgba) => regionsFor(opts.atlas!, frameId, rgba) : undefined);
    this.baseline = opts.baseline ?? opts.atlas?.baseline;
    this.padTop = Math.max(0, Math.trunc(opts.padTop ?? opts.atlas?.puppet?.rig.pad?.t ?? 0));
    this.chainParams = opts.chainParams;
    this.masterSim = new ChainSim(makeMasterRegions(), this.chainParams);
  }

  setBodyDeform(d: BodyDeform): void {
    this.bodyDeform = {
      squashRows: Number.isFinite(d.squashRows) ? Math.trunc(d.squashRows) : 0,
      shearPerRow: Number.isFinite(d.shearPerRow) ? d.shearPerRow : 0,
      pivotRow: Number.isFinite(d.pivotRow) ? Math.round(d.pivotRow) : 0,
    };
  }

  setLight(l: LightState): void {
    this.light = l.mouse
      ? { mode: l.mode, hour: l.hour, mouse: { x: l.mouse.x, y: l.mouse.y } }
      : { mode: l.mode, hour: l.hour };
  }

  step(dtMs: number, impulse: ChainImpulse): void {
    if (this.reducedMotion()) {
      this.resetChains();
      return;
    }
    if (!Number.isFinite(dtMs) || dtMs <= 0) return;
    const vx = Number.isFinite(impulse.vx) ? impulse.vx : 0;
    const vy = Number.isFinite(impulse.vy) ? impulse.vy : 0;
    if (this.masterSim.settled && vx === 0 && vy === 0) return;

    this.masterSim.step(dtMs, { vx, vy });
    if (this.masterSim.settled) {
      this.history.length = 0;
      this.historyMs = 0;
      this.currentSim?.reset();
      return;
    }

    this.history.push({ dtMs, vx, vy });
    this.historyMs += dtMs;
    while (this.historyMs > MAX_HISTORY_MS && this.history.length > 1) {
      this.historyMs -= this.history.shift()!.dtMs;
    }
    this.currentSim?.step(dtMs, { vx, vy });
  }

  resetChains(): void {
    this.masterSim.reset();
    this.history.length = 0;
    this.historyMs = 0;
    this.currentSim?.reset();
    this.currentSimKey = null;
    this.currentSim = null;
  }

  reset(): void {
    this.bodyDeform = { ...ZERO_DEFORM };
    this.resetChains();
  }

  isIdentity(): boolean {
    const reduced = this.reducedMotion();
    const chainsActive = !reduced && !this.masterSim.settled;
    const bodyActive =
      !reduced && (this.bodyDeform.squashRows !== 0 || this.bodyDeform.shearPerRow !== 0);
    return !chainsActive && !bodyActive && !isLightingActive(this.light);
  }

  process(
    frameId: string,
    rgba: Uint8ClampedArray,
    w: number,
    h: number,
    out?: Uint8ClampedArray,
  ): Uint8ClampedArray {
    const expectedLen = w * h * 4;
    if (w <= 0 || h <= 0 || rgba.length < expectedLen) {
      if (out) {
        if (out !== rgba) out.set(rgba);
        return out;
      }
      return rgba.slice();
    }

    this.ensureScratch(w, h);

    const reduced = this.reducedMotion();
    let cur: Uint8ClampedArray = rgba;

    // 1. Bone chains (auto-disabled when reducedMotion, settled, or pose has no regions)
    if (!reduced && !this.masterSim.settled && frameId.length > 0 && this.resolveRegions) {
      const sim = this.resolveSim(frameId, cur, w, h);
      if (sim && !sim.settled) {
        sim.deform(cur, w, h, this.bufA);
        cur = this.bufA;
      }
    }

    // 2. Body deform (squash/stretch + shear)
    if (!reduced && (this.bodyDeform.squashRows !== 0 || this.bodyDeform.shearPerRow !== 0)) {
      const next = cur === this.bufA ? this.bufB : this.bufA;
      applyBodyDeform(cur, w, h, next, this.bodyDeform, {
        baseline: this.baseline,
        padTop: this.padTop,
        outlineScratch: this.outlineScratch,
        tempBuffer: this.deformTemp,
      });
      cur = next;
    }

    // 3. Palette-ramp lighting
    if (isLightingActive(this.light)) {
      const next = cur === this.bufA ? this.bufB : this.bufA;
      applyLighting(cur, w, h, next, this.light, this.ramps);
      cur = next;
    }

    if (out) {
      if (cur !== out) out.set(cur);
      return out;
    }
    return cur.slice();
  }

  private ensureScratch(w: number, h: number): void {
    const pixels = w * h;
    const bytes = pixels * 4;
    if (this.bufA.length !== bytes) {
      this.bufA = new Uint8ClampedArray(bytes);
      this.bufB = new Uint8ClampedArray(bytes);
      this.deformTemp = new Uint8ClampedArray(bytes);
    }
    if (this.outlineScratch.length !== pixels) {
      this.outlineScratch = new Uint8Array(pixels);
    }
  }

  private resolveSim(
    frameId: string,
    rgba: Uint8ClampedArray,
    w: number,
    h: number,
  ): ChainSim | null {
    const key = `${frameId}:${w}x${h}`;
    let sim = this.sims.get(key);
    if (sim === undefined) {
      const regions = this.resolveRegions ? this.resolveRegions(frameId, rgba, w, h) : null;
      sim = regions ? new ChainSim(regions, this.chainParams) : null;
      this.sims.set(key, sim);
    }
    if (!sim) return null;

    if (this.currentSimKey !== key) {
      sim.reset();
      for (const step of this.history) {
        sim.step(step.dtMs, { vx: step.vx, vy: step.vy });
      }
      this.currentSimKey = key;
      this.currentSim = sim;
    }
    return sim;
  }
}
