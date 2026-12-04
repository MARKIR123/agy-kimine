import {
  REGION_AHOGE,
  REGION_BODY,
  REGION_EAR_L,
  REGION_EAR_R,
  REGION_EMPTY,
  REGION_HAIR_L,
  REGION_HAIR_R,
  REGION_SKIRT,
  REGION_TAIL,
} from '../pixelfx/regions.js';
import {
  cleanIsolatedFragments,
  repairOuterOutline,
  VerletChains,
  type BoneChain,
  type PhysicsParams,
} from '../pixelfx/chains.js';
import type { IdleFrameSource } from './regions.js';

export {
  cleanIsolatedFragments,
  DEFAULT_PHYSICS_PARAMS,
  repairOuterOutline,
  type BoneChain,
  type BoneNode,
  type PhysicsParams,
} from '../pixelfx/chains.js';

export interface DeformOutput {
  width: number;
  height: number;
  padX: number;
  padY: number;
  rgba: Uint8ClampedArray;
  regions: Uint8Array;
  emissive: Uint8Array;
  /** Optional deformed 2.5D height map (width * height, normalized [0..1], 0 = transparent) */
  depth?: Float32Array;
  /** Optional pre-allocated scratch mask (width * height) for zero-GC outline repair */
  outlineScratch?: Uint8Array;
}

export class PixelPhysicsSim extends VerletChains {
  /** Body position & velocity in native sandbox pixels (used for drag/drop) */
  bodyX = 0;
  bodyY = 0;
  bodyVx = 0;
  bodyVy = 0;
  dragging = false;
  grounded = true;

  /**
   * Squash/stretch row delta (negative = landing squash deleting 1-2 torso rows,
   * positive = jump/drop stretch duplicating 1-2 torso rows).
   */
  squashRows = 0;
  private squashVel = 0;
  private lastBodyX = 0;
  private lastBodyY = 0;

  reset(bodyX = 0, bodyY = 0): void {
    this.bodyX = bodyX;
    this.bodyY = bodyY;
    this.lastBodyX = bodyX;
    this.lastBodyY = bodyY;
    this.bodyVx = 0;
    this.bodyVy = 0;
    this.dragging = false;
    this.grounded = true;
    this.squashRows = 0;
    this.squashVel = 0;
    super.reset();
  }

  /** Trigger a test jump/toss upward so user can see stretch + gravity fall + landing squash. */
  toss(vx = 2.8, vy = -8.5): void {
    this.dragging = false;
    this.grounded = false;
    this.bodyVx = vx;
    this.bodyVy = vy;
    this.squashRows = 2.0; // stretch on takeoff (+2 rows)
    this.squashVel = 0;
    this.applyImpulse(-vx * 0.4, -vy * 0.35);
  }

  /** Start dragging body to pointer. */
  beginDrag(x: number, y: number): void {
    this.dragging = true;
    this.grounded = false;
    this.bodyVx = 0;
    this.bodyVy = 0;
    this.lastBodyX = this.bodyX;
    this.lastBodyY = this.bodyY;
    this.bodyX = x;
    this.bodyY = y;
  }

  moveDrag(x: number, y: number): void {
    if (!this.dragging) return;
    this.bodyX = x;
    this.bodyY = y;
  }

  endDrag(): void {
    if (!this.dragging) return;
    this.dragging = false;
    this.bodyVx = Math.max(-10, Math.min(10, this.bodyVx));
    this.bodyVy = Math.max(-10, Math.min(8, this.bodyVy));
  }

  /**
   * Advance rigid body drag/drop, squash/stretch spring, and Verlet bone chains.
   * `dtMs` is normalized around 16.67ms (clamped for stability).
   */
  step(
    dtMs: number,
    params: PhysicsParams,
    sandboxBounds: { minX: number; maxX: number; minY: number; floorY: number },
  ): void {
    const dt = Math.max(0.25, Math.min(2.0, dtMs / 16.6667));

    if (!params.enabled) {
      this.squashRows = 0;
      this.squashVel = 0;
      super.reset();
      return;
    }

    // 1. Update body kinematics (drag inertia or free fall + floor bounce)
    let moveDx: number;
    let moveDy: number;

    if (this.dragging) {
      this.bodyX = Math.max(sandboxBounds.minX, Math.min(sandboxBounds.maxX, this.bodyX));
      this.bodyY = Math.max(sandboxBounds.minY, Math.min(sandboxBounds.floorY, this.bodyY));
      moveDx = this.bodyX - this.lastBodyX;
      moveDy = this.bodyY - this.lastBodyY;
      this.bodyVx = moveDx / dt;
      this.bodyVy = moveDy / dt;
      // Gentle stretch while lifting fast upward
      if (moveDy < -2.2) {
        this.squashRows = Math.min(1.6, this.squashRows + 0.35 * dt);
      }
    } else {
      if (!this.grounded || this.bodyY < sandboxBounds.floorY - 0.05 || Math.abs(this.bodyVy) > 0.05) {
        this.grounded = false;
        this.bodyVy += 0.62 * dt; // body fall gravity
        this.bodyVx *= Math.pow(0.96, dt);
        this.bodyX += this.bodyVx * dt;
        this.bodyY += this.bodyVy * dt;

        // Horizontal walls
        if (this.bodyX < sandboxBounds.minX) {
          this.bodyX = sandboxBounds.minX;
          this.bodyVx = Math.abs(this.bodyVx) * 0.45;
        } else if (this.bodyX > sandboxBounds.maxX) {
          this.bodyX = sandboxBounds.maxX;
          this.bodyVx = -Math.abs(this.bodyVx) * 0.45;
        }
        if (this.bodyY < sandboxBounds.minY) {
          this.bodyY = sandboxBounds.minY;
          this.bodyVy = Math.abs(this.bodyVy) * 0.3;
        }

        // Mid-air stretch during fast fall or jump
        if (Math.abs(this.bodyVy) > 4.0) {
          this.squashRows += (1.5 - this.squashRows) * 0.18 * dt;
        }

        // Landing impact on floor
        if (this.bodyY >= sandboxBounds.floorY) {
          const impactVy = this.bodyVy;
          this.bodyY = sandboxBounds.floorY;
          this.bodyVy = 0;
          this.bodyVx *= 0.4;
          this.grounded = true;
          if (impactVy > 1.8) {
            const squashMag = Math.min(2.2, 0.9 + impactVy * 0.18);
            this.squashRows = -squashMag; // delete 1-2 torso rows on landing!
            this.squashVel = 0;
            this.applyImpulse(-this.bodyVx * 0.25, Math.min(4.2, impactVy * 0.42));
          }
        }
      } else {
        // Slide to rest horizontally on floor
        this.bodyVx *= Math.pow(0.8, dt);
        if (Math.abs(this.bodyVx) < 0.05) this.bodyVx = 0;
        this.bodyX = Math.max(
          sandboxBounds.minX,
          Math.min(sandboxBounds.maxX, this.bodyX + this.bodyVx * dt),
        );
      }

      moveDx = this.bodyX - this.lastBodyX;
      moveDy = this.bodyY - this.lastBodyY;
    }

    this.lastBodyX = this.bodyX;
    this.lastBodyY = this.bodyY;

    // 2. Squash/stretch damped spring back to 0
    const squashForce = -0.34 * this.squashRows - 0.32 * this.squashVel;
    this.squashVel += squashForce * dt;
    this.squashRows += this.squashVel * dt;
    if (Math.abs(this.squashRows) < 0.03 && Math.abs(this.squashVel) < 0.03) {
      this.squashRows = 0;
      this.squashVel = 0;
    }

    // 3. Verlet bone chains in character-local coordinates
    this.advanceChains(dt, params, moveDx, moveDy);
  }

  private tmpDx = 0;
  private tmpDy = 0;

  /**
   * Sample interpolated displacement (dx, dy) along a bone chain for a pixel at (x, y).
   * Writes directly to `this.tmpDx` / `this.tmpDy` to avoid per-pixel array allocations.
   */
  private sampleChainDispInto(
    chain: BoneChain,
    x: number,
    y: number,
    maxDisp: number,
  ): void {
    const nodes = chain.nodes;
    const len = nodes.length;
    if (len < 2) {
      this.tmpDx = 0;
      this.tmpDy = 0;
      return;
    }

    let bestDistSq = 1e12;
    let bestDx = 0;
    let bestDy = 0;

    for (let i = 0; i < len - 1; i++) {
      const a = nodes[i];
      const b = nodes[i + 1];
      const abx = b.restX - a.restX;
      const aby = b.restY - a.restY;
      const abLenSq = abx * abx + aby * aby;
      let t = 0;
      if (abLenSq > 1e-5) {
        t = ((x - a.restX) * abx + (y - a.restY) * aby) / abLenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
      }
      const px = a.restX + abx * t;
      const py = a.restY + aby * t;
      const rx = x - px;
      const ry = y - py;
      const dSq = rx * rx + ry * ry;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        const dax = a.x - a.restX;
        const day = a.y - a.restY;
        const dbx = b.x - b.restX;
        const dby = b.y - b.restY;
        bestDx = dax + (dbx - dax) * t;
        bestDy = day + (dby - day) * t;
      }
    }

    let rdx = Math.round(bestDx);
    let rdy = Math.round(bestDy);
    if (rdx < -maxDisp) rdx = -maxDisp;
    else if (rdx > maxDisp) rdx = maxDisp;
    if (rdy < -maxDisp) rdy = -maxDisp;
    else if (rdy > maxDisp) rdy = maxDisp;
    this.tmpDx = rdx;
    this.tmpDy = rdy;
  }

  private readonly hairLDx = new Int8Array(160);
  private readonly hairLDy = new Int8Array(160);
  private readonly hairRDx = new Int8Array(160);
  private readonly hairRDy = new Int8Array(160);
  private readonly tailDx = new Int8Array(128);
  private readonly tailDy = new Int8Array(128);

  /**
   * Build a smooth 1D Lipschitz-1 integer displacement LUT parameterized by `y`
   * along a vertical bone chain (hair_l / hair_r). Guaranteeing |dx(y)-dx(y-1)|<=1
   * and |dy(y)-dy(y-1)|<=1 ensures every horizontal hair slice moves coherently and
   * thin 1px hair wisps never shatter into isolated dots.
   */
  private buildVerticalDispLut(
    chain: BoneChain,
    maxDisp: number,
    outDx: Int8Array,
    outDy: Int8Array,
    maxY: number,
  ): void {
    const nodes = chain.nodes;
    const lastIdx = nodes.length - 1;
    const rootY = nodes[0].restY;
    let prevDx = 0;
    let prevDy = 0;

    for (let y = 0; y < maxY; y++) {
      let fdx = 0;
      let fdy = 0;
      if (y <= rootY) {
        fdx = 0;
        fdy = 0;
      } else if (y >= nodes[lastIdx].restY) {
        fdx = nodes[lastIdx].x - nodes[lastIdx].restX;
        fdy = nodes[lastIdx].y - nodes[lastIdx].restY;
      } else {
        for (let i = 0; i < lastIdx; i++) {
          const a = nodes[i];
          const b = nodes[i + 1];
          if (y >= a.restY && y <= b.restY) {
            const span = Math.max(1e-4, b.restY - a.restY);
            const t = (y - a.restY) / span;
            const dax = a.x - a.restX;
            const day = a.y - a.restY;
            const dbx = b.x - b.restX;
            const dby = b.y - b.restY;
            fdx = dax + (dbx - dax) * t;
            fdy = day + (dby - day) * t;
            break;
          }
        }
      }

      let rdx = Math.round(fdx);
      let rdy = Math.round(fdy);
      if (rdx < -maxDisp) rdx = -maxDisp;
      else if (rdx > maxDisp) rdx = maxDisp;
      if (rdy < -maxDisp) rdy = -maxDisp;
      else if (rdy > maxDisp) rdy = maxDisp;

      // Enforce Lipschitz-1 step limit from previous scanline (prevents 1px curl tearing)
      if (y > 0) {
        if (rdx > prevDx + 1) rdx = prevDx + 1;
        else if (rdx < prevDx - 1) rdx = prevDx - 1;
        // Never allow dy to increase by >0 in 1 row if it would skip 2 source rows,
        // and clamp step to [-1, +1]
        if (rdy > prevDy + 1) rdy = prevDy + 1;
        else if (rdy < prevDy - 1) rdy = prevDy - 1;
      }

      outDx[y] = rdx;
      outDy[y] = rdy;
      prevDx = rdx;
      prevDy = rdy;
    }
  }

  /**
   * Build a smooth 1D Lipschitz-1 integer displacement LUT parameterized by `x`
   * along the horizontal tail bone chain (root x=59 -> tip x=78).
   */
  private buildHorizontalDispLut(
    chain: BoneChain,
    maxDisp: number,
    outDx: Int8Array,
    outDy: Int8Array,
    maxX: number,
  ): void {
    const nodes = chain.nodes;
    const lastIdx = nodes.length - 1;
    const rootX = nodes[0].restX;
    let prevDx = 0;
    let prevDy = 0;

    for (let x = 0; x < maxX; x++) {
      let fdx = 0;
      let fdy = 0;
      if (x <= rootX) {
        fdx = 0;
        fdy = 0;
      } else if (x >= nodes[lastIdx].restX) {
        fdx = nodes[lastIdx].x - nodes[lastIdx].restX;
        fdy = nodes[lastIdx].y - nodes[lastIdx].restY;
      } else {
        for (let i = 0; i < lastIdx; i++) {
          const a = nodes[i];
          const b = nodes[i + 1];
          if (x >= a.restX && x <= b.restX) {
            const span = Math.max(1e-4, b.restX - a.restX);
            const t = (x - a.restX) / span;
            const dax = a.x - a.restX;
            const day = a.y - a.restY;
            const dbx = b.x - b.restX;
            const dby = b.y - b.restY;
            fdx = dax + (dbx - dax) * t;
            fdy = day + (dby - day) * t;
            break;
          }
        }
      }

      let rdx = Math.round(fdx);
      let rdy = Math.round(fdy);
      if (rdx < -maxDisp) rdx = -maxDisp;
      else if (rdx > maxDisp) rdx = maxDisp;
      if (rdy < -maxDisp) rdy = -maxDisp;
      else if (rdy > maxDisp) rdy = maxDisp;

      if (x > 0) {
        if (rdx > prevDx + 1) rdx = prevDx + 1;
        else if (rdx < prevDx - 1) rdx = prevDx - 1;
        if (rdy > prevDy + 1) rdy = prevDy + 1;
        else if (rdy < prevDy - 1) rdy = prevDy - 1;
      }

      outDx[x] = rdx;
      outDy[x] = rdy;
      prevDx = rdx;
      prevDy = rdy;
    }
  }

  /**
   * Deform `source` (87x130) onto `out` (with native-pixel padding `padX`, `padY`)
   * using strictly nearest-neighbor inverse mapping + integer torso row squash/stretch
   * + orphan fragment cleanup + optional 1px auto outline repair.
   * When `srcDepth` and `out.depth` are provided, the height map is warped with the
   * exact same inverse pixel mapping alongside RGBA.
   */
  deform(
    source: IdleFrameSource,
    params: PhysicsParams,
    out: DeformOutput,
    srcDepth?: Float32Array | null,
  ): void {
    const sw = source.width;
    const sh = source.height;
    const ow = out.width;
    const oh = out.height;
    const padX = out.padX;
    const padY = out.padY;

    const outRgba = out.rgba;
    const outRegions = out.regions;
    const outEmissive = out.emissive;
    const outDepth = out.depth && srcDepth && srcDepth.length === sw * sh ? out.depth : null;
    const inDepth = outDepth ? srcDepth! : null;
    const baseRgba = source.baseRgba;
    const baseRegions = source.baseRegions;
    const baseEmissive = source.emissiveMask;
    const tailRgba = source.tailRgba;
    const tailRegions = source.tailRegions;

    outRgba.fill(0);
    outRegions.fill(REGION_EMPTY);
    outEmissive.fill(0);
    if (out.depth) {
      out.depth.fill(0);
    }

    const enabled = params.enabled;
    const maxD = enabled ? Math.max(1, Math.round(params.maxDisplacement)) : 0;
    const squashInt = enabled
      ? Math.max(-2, Math.min(2, Math.round(this.squashRows)))
      : 0;

    const torsoSplitY = 82;
    const mapDestYToSrcY = (srcSpaceY: number): number => {
      if (squashInt === 0) return srcSpaceY;
      if (squashInt < 0) {
        const del = -squashInt;
        return srcSpaceY < torsoSplitY ? srcSpaceY - del : srcSpaceY;
      }
      const dup = squashInt;
      if (srcSpaceY < torsoSplitY - dup) return srcSpaceY + dup;
      if (srcSpaceY < torsoSplitY) return torsoSplitY;
      return srcSpaceY;
    };

    // Precompute smooth Lipschitz-1 1D displacement tables for hair_l, hair_r, and tail
    let ahogeDx = 0, ahogeDy = 0;
    let earLDx = 0, earLDy = 0;
    let earRDx = 0, earRDy = 0;
    let skLDx = 0, skLDy = 0;
    let skRDx = 0, skRDy = 0;
    if (enabled) {
      this.buildVerticalDispLut(this.chains.hair_l, maxD, this.hairLDx, this.hairLDy, sh + 16);
      this.buildVerticalDispLut(this.chains.hair_r, maxD, this.hairRDx, this.hairRDy, sh + 16);
      this.buildHorizontalDispLut(this.chains.tail, maxD, this.tailDx, this.tailDy, sw + 16);

      this.sampleChainDispInto(this.chains.ahoge, 42, 4, maxD);
      ahogeDx = this.tmpDx; ahogeDy = this.tmpDy;
      this.sampleChainDispInto(this.chains.ear_l, 21, 14, maxD);
      earLDx = this.tmpDx; earLDy = this.tmpDy;
      this.sampleChainDispInto(this.chains.ear_r, 65, 14, maxD);
      earRDx = this.tmpDx; earRDy = this.tmpDy;
      this.sampleChainDispInto(this.chains.skirt_l, 28, 102, maxD);
      skLDx = this.tmpDx; skLDy = this.tmpDy;
      this.sampleChainDispInto(this.chains.skirt_r, 60, 102, maxD);
      skRDx = this.tmpDx; skRDy = this.tmpDy;
    }

    // Layer 1: Tail (independent layer behind body, smooth 1D horizontal LUT)
    if (enabled) {
      const txMin = Math.max(0, padX + 48 - maxD);
      const txMax = Math.min(ow - 1, padX + 86 + maxD);
      const tyMin = Math.max(0, padY + 92 - maxD);
      const tyMax = Math.min(oh - 1, padY + 120 + maxD);
      const tDx = this.tailDx;
      const tDy = this.tailDy;
      for (let dy = tyMin; dy <= tyMax; dy++) {
        const yLocal = dy - padY;
        const dRow = dy * ow;
        for (let dx = txMin; dx <= txMax; dx++) {
          const xLocal = dx - padX;
          const lutX = xLocal < 0 ? 0 : xLocal >= sw + 15 ? sw + 15 : xLocal;
          const sx = xLocal - tDx[lutX];
          const sy = yLocal - tDy[lutX];
          if (sx < 0 || sx >= sw || sy < 0 || sy >= sh) continue;
          const si = sy * sw + sx;
          if (tailRegions[si] !== REGION_TAIL) continue;
          const so = si << 2;
          const di = dRow + dx;
          const dO = di << 2;
          outRgba[dO] = tailRgba[so];
          outRgba[dO + 1] = tailRgba[so + 1];
          outRgba[dO + 2] = tailRgba[so + 2];
          outRgba[dO + 3] = 255;
          outRegions[di] = REGION_TAIL;
          if (outDepth && inDepth) outDepth[di] = inDepth[si];
        }
      }
    } else {
      for (let sy = 92; sy < sh; sy++) {
        const sRow = sy * sw;
        const dRow = (sy + padY) * ow;
        for (let sx = 50; sx < sw; sx++) {
          const si = sRow + sx;
          if (tailRegions[si] !== REGION_TAIL) continue;
          const so = si << 2;
          const di = dRow + sx + padX;
          const dO = di << 2;
          outRgba[dO] = tailRgba[so];
          outRgba[dO + 1] = tailRgba[so + 1];
          outRgba[dO + 2] = tailRgba[so + 2];
          outRgba[dO + 3] = 255;
          outRegions[di] = REGION_TAIL;
          if (outDepth && inDepth) outDepth[di] = inDepth[si];
        }
      }
    }

    // Layer 2: Flowing hair_l & hair_r (drawn behind body sleeves; coherent scanline shifts!)
    const hairYMin = Math.max(0, padY + 44 - maxD);
    const hairYMax = Math.min(oh - 1, padY + 102 + maxD);
    const hlXMin = Math.max(0, padX - maxD);
    const hlXMax = Math.min(ow - 1, padX + 35 + maxD);
    const hrXMin = Math.max(0, padX + 52 - maxD);
    const hrXMax = Math.min(ow - 1, padX + sw - 1 + maxD);
    const hlDx = this.hairLDx;
    const hlDy = this.hairLDy;
    const hrDx = this.hairRDx;
    const hrDy = this.hairRDy;

    for (let dy = hairYMin; dy <= hairYMax; dy++) {
      const ySquashed = mapDestYToSrcY(dy - padY);
      const lutY = ySquashed < 0 ? 0 : ySquashed >= sh + 15 ? sh + 15 : ySquashed;
      const dRow = dy * ow;

      const lOx = enabled ? hlDx[lutY] : 0;
      const lSy = ySquashed - (enabled ? hlDy[lutY] : 0);
      if (lSy >= 0 && lSy < sh) {
        const sRow = lSy * sw;
        for (let dx = hlXMin; dx <= hlXMax; dx++) {
          const sx = dx - padX - lOx;
          if (sx < 0 || sx >= sw) continue;
          const si = sRow + sx;
          if (baseRegions[si] !== REGION_HAIR_L) continue;
          const so = si << 2;
          const di = dRow + dx;
          const dO = di << 2;
          outRgba[dO] = baseRgba[so];
          outRgba[dO + 1] = baseRgba[so + 1];
          outRgba[dO + 2] = baseRgba[so + 2];
          outRgba[dO + 3] = 255;
          outRegions[di] = REGION_HAIR_L;
          outEmissive[di] = baseEmissive[si];
          if (outDepth && inDepth) outDepth[di] = inDepth[si];
        }
      }

      const rOx = enabled ? hrDx[lutY] : 0;
      const rSy = ySquashed - (enabled ? hrDy[lutY] : 0);
      if (rSy >= 0 && rSy < sh) {
        const sRow = rSy * sw;
        for (let dx = hrXMin; dx <= hrXMax; dx++) {
          const sx = dx - padX - rOx;
          if (sx < 0 || sx >= sw) continue;
          const si = sRow + sx;
          if (baseRegions[si] !== REGION_HAIR_R) continue;
          const so = si << 2;
          const di = dRow + dx;
          const dO = di << 2;
          outRgba[dO] = baseRgba[so];
          outRgba[dO + 1] = baseRgba[so + 1];
          outRgba[dO + 2] = baseRgba[so + 2];
          outRgba[dO + 3] = 255;
          outRegions[di] = REGION_HAIR_R;
          outEmissive[di] = baseEmissive[si];
          if (outDepth && inDepth) outDepth[di] = inDepth[si];
        }
      }
    }

    // Layer 3: Body (with integer torso row squash/stretch)
    const bodyYMin = Math.max(0, padY - 2);
    const bodyYMax = Math.min(oh - 1, padY + sh - 1);
    for (let dy = bodyYMin; dy <= bodyYMax; dy++) {
      const sy = mapDestYToSrcY(dy - padY);
      if (sy < 0 || sy >= sh) continue;
      const sRow = sy * sw;
      const dRow = dy * ow;
      for (let sx = 0; sx < sw; sx++) {
        const si = sRow + sx;
        if (baseRegions[si] !== REGION_BODY) continue;
        const dx = sx + padX;
        if (dx < 0 || dx >= ow) continue;
        const so = si << 2;
        const di = dRow + dx;
        const dO = di << 2;
        outRgba[dO] = baseRgba[so];
        outRgba[dO + 1] = baseRgba[so + 1];
        outRgba[dO + 2] = baseRgba[so + 2];
        outRgba[dO + 3] = 255;
        outRegions[di] = REGION_BODY;
        outEmissive[di] = baseEmissive[si];
        if (outDepth && inDepth) outDepth[di] = inDepth[si];
      }
    }

    // Layer 4: Skirt (smooth left-right bone blend across waist->hem so center never splits)
    const skYMin = Math.max(0, padY + 78 - maxD);
    const skYMax = Math.min(oh - 1, padY + 109 + maxD);
    const skXMin = Math.max(0, padX + 16 - maxD);
    const skXMax = Math.min(ow - 1, padX + 72 + maxD);
    for (let dy = skYMin; dy <= skYMax; dy++) {
      const syBase = mapDestYToSrcY(dy - padY);
      const tVert = Math.max(0, Math.min(1, (syBase - 81) / 22));
      const dRow = dy * ow;
      for (let dx = skXMin; dx <= skXMax; dx++) {
        const xLocal = dx - padX;
        let ox = 0;
        let oy = 0;
        if (enabled && tVert > 0) {
          const blendR = Math.max(0, Math.min(1, (xLocal - 36) / 16));
          const blendL = 1 - blendR;
          ox = Math.round((skLDx * blendL + skRDx * blendR) * tVert);
          oy = Math.round((skLDy * blendL + skRDy * blendR) * tVert);
          if (ox < -maxD) ox = -maxD;
          else if (ox > maxD) ox = maxD;
          if (oy < -maxD) oy = -maxD;
          else if (oy > maxD) oy = maxD;
        }
        const sx = xLocal - ox;
        const sy = syBase - oy;
        if (sx < 0 || sx >= sw || sy < 0 || sy >= sh) continue;
        const si = sy * sw + sx;
        if (baseRegions[si] !== REGION_SKIRT) continue;
        const so = si << 2;
        const di = dRow + dx;
        const dO = di << 2;
        outRgba[dO] = baseRgba[so];
        outRgba[dO + 1] = baseRgba[so + 1];
        outRgba[dO + 2] = baseRgba[so + 2];
        outRgba[dO + 3] = 255;
        outRegions[di] = REGION_SKIRT;
        outEmissive[di] = baseEmissive[si];
        if (outDepth && inDepth) outDepth[di] = inDepth[si];
      }
    }

    // Layer 5: Ahoge + Ears (attached to squashed head height)
    const headYMin = Math.max(0, padY - 4 - maxD);
    const headYMax = Math.min(oh - 1, padY + 30 + maxD);
    const aXMin = Math.max(0, padX + 30 - maxD);
    const aXMax = Math.min(ow - 1, padX + 52 + maxD);
    const elXMin = Math.max(0, padX + 14 - maxD);
    const elXMax = Math.min(ow - 1, padX + 42 + maxD);
    const erXMin = Math.max(0, padX + 43 - maxD);
    const erXMax = Math.min(ow - 1, padX + 72 + maxD);

    for (let dy = headYMin; dy <= headYMax; dy++) {
      const syBase = mapDestYToSrcY(dy - padY);
      const dRow = dy * ow;

      const tAhoge = Math.max(0, Math.min(1, (15 - syBase) / 13));
      const aOx = Math.round(ahogeDx * tAhoge);
      const aSy = syBase - Math.round(ahogeDy * tAhoge);
      if (aSy >= 0 && aSy < sh) {
        const sRow = aSy * sw;
        for (let dx = aXMin; dx <= aXMax; dx++) {
          const sx = dx - padX - aOx;
          if (sx < 0 || sx >= sw) continue;
          const si = sRow + sx;
          if (baseRegions[si] !== REGION_AHOGE) continue;
          const so = si << 2;
          const di = dRow + dx;
          const dO = di << 2;
          outRgba[dO] = baseRgba[so];
          outRgba[dO + 1] = baseRgba[so + 1];
          outRgba[dO + 2] = baseRgba[so + 2];
          outRgba[dO + 3] = 255;
          outRegions[di] = REGION_AHOGE;
          outEmissive[di] = baseEmissive[si];
          if (outDepth && inDepth) outDepth[di] = inDepth[si];
        }
      }

      const tEar = Math.max(0, Math.min(1, (25 - syBase) / 13));
      const elOx = Math.round(earLDx * tEar);
      const elSy = syBase - Math.round(earLDy * tEar);
      if (elSy >= 0 && elSy < sh) {
        const sRow = elSy * sw;
        for (let dx = elXMin; dx <= elXMax; dx++) {
          const sx = dx - padX - elOx;
          if (sx < 0 || sx >= sw) continue;
          const si = sRow + sx;
          if (baseRegions[si] !== REGION_EAR_L) continue;
          const so = si << 2;
          const di = dRow + dx;
          const dO = di << 2;
          outRgba[dO] = baseRgba[so];
          outRgba[dO + 1] = baseRgba[so + 1];
          outRgba[dO + 2] = baseRgba[so + 2];
          outRgba[dO + 3] = 255;
          outRegions[di] = REGION_EAR_L;
          outEmissive[di] = baseEmissive[si];
          if (outDepth && inDepth) outDepth[di] = inDepth[si];
        }
      }

      const erOx = Math.round(earRDx * tEar);
      const erSy = syBase - Math.round(earRDy * tEar);
      if (erSy >= 0 && erSy < sh) {
        const sRow = erSy * sw;
        for (let dx = erXMin; dx <= erXMax; dx++) {
          const sx = dx - padX - erOx;
          if (sx < 0 || sx >= sw) continue;
          const si = sRow + sx;
          if (baseRegions[si] !== REGION_EAR_R) continue;
          const so = si << 2;
          const di = dRow + dx;
          const dO = di << 2;
          outRgba[dO] = baseRgba[so];
          outRgba[dO + 1] = baseRgba[so + 1];
          outRgba[dO + 2] = baseRgba[so + 2];
          outRgba[dO + 3] = 255;
          outRegions[di] = REGION_EAR_R;
          outEmissive[di] = baseEmissive[si];
          if (outDepth && inDepth) outDepth[di] = inDepth[si];
        }
      }
    }

    // Layer 6: Clean any isolated 1px deformed fragments, then repair 1px outer outline
    if (enabled) {
      cleanIsolatedFragments(out);
      if (params.outlineRepair) {
        repairOuterOutline(out);
      }
    }
  }
}
