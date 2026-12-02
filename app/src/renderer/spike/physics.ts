import {
  OUTLINE_RGB,
  REGION_AHOGE,
  REGION_BODY,
  REGION_EAR_L,
  REGION_EAR_R,
  REGION_EMPTY,
  REGION_HAIR_L,
  REGION_HAIR_R,
  REGION_SKIRT,
  REGION_TAIL,
  type IdleFrameSource,
} from './regions.js';

export interface PhysicsParams {
  enabled: boolean;
  /** Maximum per-pixel displacement in native pixels (1..10, default 5). */
  maxDisplacement: number;
  /** Spring stiffness back to rest pose (0.05..0.60, default 0.26). */
  stiffness: number;
  /** Velocity damping factor per 60Hz tick (0.60..0.97, default 0.86). */
  damping: number;
  /** Gravity pull on dangling chains (0..1.0, default 0.35). */
  gravity: number;
  /** Enable auto 1px outline repair after deformation (default true). */
  outlineRepair: boolean;
}

export const DEFAULT_PHYSICS_PARAMS: PhysicsParams = {
  enabled: true,
  maxDisplacement: 3,
  stiffness: 0.26,
  damping: 0.86,
  gravity: 0.35,
  outlineRepair: true,
};

export interface BoneNode {
  restX: number;
  restY: number;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  pinned: boolean;
}

export interface BoneChain {
  id:
    | 'tail'
    | 'hair_l'
    | 'hair_r'
    | 'ahoge'
    | 'skirt_l'
    | 'skirt_r'
    | 'ear_l'
    | 'ear_r';
  nodes: BoneNode[];
  lengths: number[];
  /** Relative stiffness multiplier for this chain */
  stiffnessScale: number;
  /** Relative gravity multiplier (negative for buoyant ahoge/ears) */
  gravityScale: number;
}

function createChain(
  id: BoneChain['id'],
  points: ReadonlyArray<readonly [number, number]>,
  stiffnessScale: number,
  gravityScale: number,
): BoneChain {
  const nodes: BoneNode[] = points.map(([x, y], idx) => ({
    restX: x,
    restY: y,
    x,
    y,
    prevX: x,
    prevY: y,
    pinned: idx === 0,
  }));
  const lengths: number[] = [];
  for (let i = 1; i < nodes.length; i++) {
    const dx = nodes[i].restX - nodes[i - 1].restX;
    const dy = nodes[i].restY - nodes[i - 1].restY;
    lengths.push(Math.hypot(dx, dy));
  }
  return { id, nodes, lengths, stiffnessScale, gravityScale };
}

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

export class PixelPhysicsSim {
  readonly chains: Record<BoneChain['id'], BoneChain>;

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

  constructor() {
    // Coordinates in 87x130 canonical idle-0 native pixel space
    this.chains = {
      // 5 points along fluffy tail curve from root (59,106) to pink tip (78,99)
      tail: createChain(
        'tail',
        [
          [59, 106],
          [65, 110],
          [71, 111],
          [76, 106],
          [78, 99],
        ],
        0.72,
        0.55,
      ),
      // 4 points along left flowing hair
      hair_l: createChain(
        'hair_l',
        [
          [24, 52],
          [19, 64],
          [14, 77],
          [12, 90],
        ],
        0.85,
        0.8,
      ),
      // 4 points along right flowing hair
      hair_r: createChain(
        'hair_r',
        [
          [63, 52],
          [68, 64],
          [73, 77],
          [75, 90],
        ],
        0.85,
        0.8,
      ),
      // 2 points: crown root to curved ahoge tip
      ahoge: createChain(
        'ahoge',
        [
          [39, 15],
          [42, 4],
        ],
        1.15,
        -0.15,
      ),
      // 2 points each for left & right skirt hem
      skirt_l: createChain(
        'skirt_l',
        [
          [34, 83],
          [28, 102],
        ],
        1.05,
        0.45,
      ),
      skirt_r: createChain(
        'skirt_r',
        [
          [54, 83],
          [60, 102],
        ],
        1.05,
        0.45,
      ),
      // 1 free tip point (+ root anchor) for each cat ear
      ear_l: createChain(
        'ear_l',
        [
          [26, 23],
          [21, 14],
        ],
        1.35,
        -0.1,
      ),
      ear_r: createChain(
        'ear_r',
        [
          [60, 23],
          [65, 14],
        ],
        1.35,
        -0.1,
      ),
    };
  }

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
    for (const chain of Object.values(this.chains)) {
      for (const n of chain.nodes) {
        n.x = n.restX;
        n.y = n.restY;
        n.prevX = n.restX;
        n.prevY = n.restY;
      }
    }
  }

  /**
   * Inject an instantaneous impulse into all free bone nodes (e.g., landing impact or test shake).
   */
  applyImpulse(ix: number, iy: number): void {
    for (const chain of Object.values(this.chains)) {
      const last = Math.max(1, chain.nodes.length - 1);
      for (let i = 1; i < chain.nodes.length; i++) {
        const w = i / last;
        chain.nodes[i].prevX -= ix * w;
        chain.nodes[i].prevY -= iy * w;
      }
    }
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
      for (const chain of Object.values(this.chains)) {
        for (const n of chain.nodes) {
          n.x = n.restX;
          n.y = n.restY;
          n.prevX = n.restX;
          n.prevY = n.restY;
        }
      }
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
    // Inertia opposite to body motion makes hair/tail/skirt/ahoge lag behind!
    const inertiaX = Math.max(-7, Math.min(7, -moveDx * 0.58));
    const inertiaY = Math.max(-7, Math.min(7, -moveDy * 0.52));
    const damp = Math.pow(Math.max(0.5, Math.min(0.99, params.damping)), dt);
    const maxD = Math.max(1, params.maxDisplacement);

    for (const chain of Object.values(this.chains)) {
      const kSpring = Math.min(0.85, params.stiffness * chain.stiffnessScale) * dt;
      const gPull = params.gravity * chain.gravityScale * dt;

      for (let i = 1; i < chain.nodes.length; i++) {
        const node = chain.nodes[i];
        const vx = (node.x - node.prevX) * damp;
        const vy = (node.y - node.prevY) * damp;
        node.prevX = node.x;
        node.prevY = node.y;

        // Rest-pose spring + inertial drag lag + gravity
        const springX = (node.restX - node.x) * kSpring;
        const springY = (node.restY - node.y) * kSpring;

        node.x += vx + springX + inertiaX * 0.45;
        node.y += vy + springY + inertiaY * 0.45 + gPull;
      }

      // Distance constraints (3 relaxation iterations)
      for (let iter = 0; iter < 3; iter++) {
        for (let i = 1; i < chain.nodes.length; i++) {
          const a = chain.nodes[i - 1];
          const b = chain.nodes[i];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.hypot(dx, dy);
          if (dist < 1e-4) continue;
          const diff = (dist - chain.lengths[i - 1]) / dist;
          if (a.pinned) {
            b.x -= dx * diff;
            b.y -= dy * diff;
          } else {
            a.x += dx * diff * 0.35;
            a.y += dy * diff * 0.35;
            b.x -= dx * diff * 0.65;
            b.y -= dy * diff * 0.65;
          }
        }
      }

      // Clamp every node's displacement from rest pose to maxDisplacement
      for (let i = 1; i < chain.nodes.length; i++) {
        const node = chain.nodes[i];
        const ddx = node.x - node.restX;
        const ddy = node.y - node.restY;
        const mag = Math.hypot(ddx, ddy);
        if (mag > maxD) {
          const s = maxD / mag;
          node.x = node.restX + ddx * s;
          node.y = node.restY + ddy * s;
        }
      }
    }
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

/**
 * Remove isolated 1px fragments (opaque pixels with 0 opaque 4-neighbors) in
 * deformable regions before outline repair so hair wisps never shatter into dots.
 */
export function cleanIsolatedFragments(out: DeformOutput): void {
  const { width: w, height: h, rgba, regions, emissive, depth } = out;
  for (let y = 1; y < h - 1; y++) {
    const rowOff = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = rowOff + x;
      const o = i << 2;
      if (rgba[o + 3] < 128) continue;
      if (regions[i] === REGION_BODY) continue;
      if (
        rgba[((i - w) << 2) + 3] < 128 &&
        rgba[((i + w) << 2) + 3] < 128 &&
        rgba[((i - 1) << 2) + 3] < 128 &&
        rgba[((i + 1) << 2) + 3] < 128
      ) {
        rgba[o] = 0;
        rgba[o + 1] = 0;
        rgba[o + 2] = 0;
        rgba[o + 3] = 0;
        regions[i] = REGION_EMPTY;
        emissive[i] = 0;
        if (depth) depth[i] = 0;
      }
    }
  }
}

/**
 * Any transparent pixel 4-adjacent to a non-outline opaque fill pixel gets filled
 * with the exact idle outline color (#1b142e), ensuring outer hair, tail, skirt,
 * and ahoge edges never lose their crisp 1px contour during deformation.
 */
export function repairOuterOutline(out: DeformOutput): void {
  const { width: w, height: h, rgba, regions, depth } = out;
  const or = OUTLINE_RGB[0];
  const og = OUTLINE_RGB[1];
  const ob = OUTLINE_RGB[2];

  let addMask = out.outlineScratch;
  if (!addMask || addMask.length !== w * h) {
    addMask = new Uint8Array(w * h);
    out.outlineScratch = addMask;
  } else {
    addMask.fill(0);
  }

  let anyAdded = false;
  for (let y = 1; y < h - 1; y++) {
    const rowOff = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = rowOff + x;
      if (rgba[(i << 2) + 3] >= 128) continue;

      let reg = 0;
      let neighborZ = 0;
      const n0 = i - w;
      const o0 = n0 << 2;
      if (rgba[o0 + 3] >= 128 && (rgba[o0] !== or || rgba[o0 + 1] !== og || rgba[o0 + 2] !== ob)) {
        reg = regions[n0] || REGION_BODY;
        if (depth) neighborZ = depth[n0];
      } else {
        const n1 = i + w;
        const o1 = n1 << 2;
        if (rgba[o1 + 3] >= 128 && (rgba[o1] !== or || rgba[o1 + 1] !== og || rgba[o1 + 2] !== ob)) {
          reg = regions[n1] || REGION_BODY;
          if (depth) neighborZ = depth[n1];
        } else {
          const n2 = i - 1;
          const o2 = n2 << 2;
          if (rgba[o2 + 3] >= 128 && (rgba[o2] !== or || rgba[o2 + 1] !== og || rgba[o2 + 2] !== ob)) {
            reg = regions[n2] || REGION_BODY;
            if (depth) neighborZ = depth[n2];
          } else {
            const n3 = i + 1;
            const o3 = n3 << 2;
            if (rgba[o3 + 3] >= 128 && (rgba[o3] !== or || rgba[o3 + 1] !== og || rgba[o3 + 2] !== ob)) {
              reg = regions[n3] || REGION_BODY;
              if (depth) neighborZ = depth[n3];
            }
          }
        }
      }

      if (reg !== 0) {
        addMask[i] = reg;
        if (depth) depth[i] = neighborZ;
        anyAdded = true;
      }
    }
  }

  if (anyAdded) {
    for (let i = 0; i < w * h; i++) {
      const reg = addMask[i];
      if (reg === 0) continue;
      const o = i << 2;
      rgba[o] = or;
      rgba[o + 1] = og;
      rgba[o + 2] = ob;
      rgba[o + 3] = 255;
      regions[i] = reg;
    }
  }

  // Final sweep: drop any isolated 0-neighbor stray outline dot
  for (let y = 1; y < h - 1; y++) {
    const rowOff = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = rowOff + x;
      const o = i << 2;
      if (rgba[o + 3] < 128) continue;
      if (rgba[o] !== or || rgba[o + 1] !== og || rgba[o + 2] !== ob) continue;
      if (
        rgba[((i - w) << 2) + 3] < 128 &&
        rgba[((i + w) << 2) + 3] < 128 &&
        rgba[((i - 1) << 2) + 3] < 128 &&
        rgba[((i + 1) << 2) + 3] < 128
      ) {
        rgba[o] = 0;
        rgba[o + 1] = 0;
        rgba[o + 2] = 0;
        rgba[o + 3] = 0;
        regions[i] = REGION_EMPTY;
        if (depth) depth[i] = 0;
      }
    }
  }
}
