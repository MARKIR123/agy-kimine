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
  type RegionMap,
} from './regions.js';

export interface PhysicsParams {
  enabled: boolean;
  /** Maximum per-pixel displacement in native pixels (1..10, default 3). */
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

export class VerletChains {
  readonly chains: Record<BoneChain['id'], BoneChain>;
  private readonly allChains: BoneChain[];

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
    this.allChains = Object.values(this.chains);
  }

  reset(): void {
    for (const chain of this.allChains) {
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
    for (const chain of this.allChains) {
      const last = Math.max(1, chain.nodes.length - 1);
      for (let i = 1; i < chain.nodes.length; i++) {
        const w = i / last;
        chain.nodes[i].prevX -= ix * w;
        chain.nodes[i].prevY -= iy * w;
      }
    }
  }

  advanceChains(dt: number, params: PhysicsParams, moveDx: number, moveDy: number, gravity = params.gravity): void {
    // Inertia opposite to body motion makes hair/tail/skirt/ahoge lag behind!
    const inertiaX = Math.max(-7, Math.min(7, -moveDx * 0.58));
    const inertiaY = Math.max(-7, Math.min(7, -moveDy * 0.52));
    const damp = Math.pow(Math.max(0.5, Math.min(0.99, params.damping)), dt);
    const maxD = Math.max(1, params.maxDisplacement);

    for (const chain of this.allChains) {
      const kSpring = Math.min(0.85, params.stiffness * chain.stiffnessScale) * dt;
      const gPull = gravity * chain.gravityScale * dt;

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
}

const TICK_MS = 1000 / 60;
const MAX_FRAME_MS = 250;
const REST_DISPLACEMENT = 0.35;
const REST_VELOCITY = 0.12;

interface RegionStrips {
  id: number;
  nodes: readonly BoneNode[];
  otherNodes?: readonly BoneNode[];
  columns: boolean;
  reversed: boolean;
  first: number;
  last: number;
  crossFirst: number;
  crossLast: number;
  shiftAlong: Int32Array;
  shiftAcross: Int32Array;
}

function buildRegionStrips(regions: RegionMap, bones: VerletChains): RegionStrips[] {
  const { width, height, labels } = regions;
  const { tail, hair_l, hair_r, skirt_l, skirt_r, ahoge, ear_l, ear_r } = bones.chains;
  const strips = [
    { id: REGION_TAIL, nodes: tail.nodes, columns: true },
    { id: REGION_HAIR_L, nodes: hair_l.nodes },
    { id: REGION_HAIR_R, nodes: hair_r.nodes },
    { id: REGION_SKIRT, nodes: skirt_l.nodes, otherNodes: skirt_r.nodes },
    { id: REGION_AHOGE, nodes: ahoge.nodes, reversed: true },
    { id: REGION_EAR_L, nodes: ear_l.nodes, reversed: true },
    { id: REGION_EAR_R, nodes: ear_r.nodes, reversed: true },
  ].map(({ id, nodes, otherNodes, columns = false, reversed = false }): RegionStrips => ({
    id,
    nodes,
    otherNodes,
    columns,
    reversed,
    first: columns ? width : height,
    last: -1,
    crossFirst: columns ? height : width,
    crossLast: -1,
    shiftAlong: new Int32Array(columns ? width : height),
    shiftAcross: new Int32Array(columns ? width : height),
  }));
  const byId = new Map(strips.map((strip) => [strip.id, strip]));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const strip = byId.get(labels[y * width + x]);
      if (!strip) continue;
      const along = strip.columns ? x : y;
      const across = strip.columns ? y : x;
      strip.first = Math.min(strip.first, along);
      strip.last = Math.max(strip.last, along);
      strip.crossFirst = Math.min(strip.crossFirst, across);
      strip.crossLast = Math.max(strip.crossLast, across);
    }
  }
  return strips.filter((strip) => strip.last >= 0);
}

function fillStripShifts(strip: RegionStrips, start: number, end: number, max: number): boolean {
  const { first, last, nodes, otherNodes, columns, reversed, shiftAlong, shiftAcross } = strip;
  let moved = false;
  let prevAlong = 0;
  let prevAcross = 0;

  for (let i = start; i <= end; i++) {
    // Fit the idle chain to this pose's labeled pixels. Keep the root pinned.
    const fraction = Math.min(1, Math.max(0, (i - first) / Math.max(1, last - first)));
    const position = (reversed ? 1 - fraction : fraction) * (nodes.length - 1);
    const index = Math.min(nodes.length - 2, Math.floor(position));
    const t = position - index;
    const a = nodes[index];
    const b = nodes[index + 1];
    let dx = (a.x - a.restX) * (1 - t) + (b.x - b.restX) * t;
    let dy = (a.y - a.restY) * (1 - t) + (b.y - b.restY) * t;
    if (otherNodes) {
      // Both skirt chains drive the same rows so the hem cannot split.
      const left = otherNodes[index];
      const right = otherNodes[index + 1];
      dx = (dx + (left.x - left.restX) * (1 - t) + (right.x - right.restX) * t) * 0.5;
      dy = (dy + (left.y - left.restY) * (1 - t) + (right.y - right.restY) * t) * 0.5;
    }

    let along = Math.max(-max, Math.min(max, Math.round(columns ? dx : dy)));
    let across = Math.max(-max, Math.min(max, Math.round(columns ? dy : dx)));
    if (i > start) {
      along = Math.max(prevAlong - 1, Math.min(prevAlong + 1, along));
      across = Math.max(prevAcross - 1, Math.min(prevAcross + 1, across));
    }
    shiftAlong[i] = prevAlong = along;
    shiftAcross[i] = prevAcross = across;
    moved ||= along !== 0 || across !== 0;
  }
  return moved;
}

export class ChainSim {
  private readonly bones = new VerletChains();
  private readonly params: PhysicsParams;
  private readonly strips: RegionStrips[];
  private readonly contour: ContourBuffers & { regions: Uint8Array };
  private active = false;
  private elapsed = 0;
  private motionX = 0;
  private motionY = 0;
  private sourceCopy?: Uint8ClampedArray;

  constructor(private readonly regions: RegionMap, params?: Partial<PhysicsParams>) {
    this.params = { ...DEFAULT_PHYSICS_PARAMS, ...params };
    this.strips = buildRegionStrips(regions, this.bones);
    const { width, height } = regions;
    this.contour = {
      width,
      height,
      rgba: new Uint8ClampedArray(0),
      regions: new Uint8Array(width * height),
    };
  }

  /** Body motion is supplied in native pixels per 60 Hz tick. */
  step(dtMs: number, impulse: { vx: number; vy: number }): void {
    if (!this.params.enabled || this.strips.length === 0 || !Number.isFinite(dtMs)) return;
    const vx = Number.isFinite(impulse.vx) ? impulse.vx : 0;
    const vy = Number.isFinite(impulse.vy) ? impulse.vy : 0;
    let remaining = Math.min(dtMs, MAX_FRAME_MS);
    while (remaining > 0) {
      const slice = Math.min(remaining, TICK_MS - this.elapsed);
      this.elapsed += slice;
      this.motionX += vx * (slice / TICK_MS);
      this.motionY += vy * (slice / TICK_MS);
      remaining -= slice;
      if (this.elapsed < TICK_MS - 1e-8) break;

      const moving = this.motionX !== 0 || this.motionY !== 0;
      if (this.active || moving) {
        // Gravity bends the chains during movement. A stationary pose returns to its authored pixels.
        this.bones.advanceChains(
          1,
          this.params,
          this.motionX,
          this.motionY,
          moving ? this.params.gravity : 0,
        );
        this.active = moving || this.strips.some(({ nodes, otherNodes }) =>
          nodes.some(nodeIsMoving) || otherNodes?.some(nodeIsMoving),
        );
        if (!this.active) this.bones.reset();
      }
      this.elapsed = this.motionX = this.motionY = 0;
    }
  }

  deform(src: Uint8ClampedArray, w: number, h: number, out: Uint8ClampedArray): void {
    const { width, height, labels } = this.regions;
    const max = Math.max(0, Math.floor(this.params.maxDisplacement));
    if (this.settled || w !== width || h !== height || max === 0) {
      out.set(src);
      return;
    }

    let moved = false;
    for (const strip of this.strips) {
      const start = Math.max(0, strip.first - max);
      const end = Math.min(strip.shiftAlong.length - 1, strip.last + max);
      moved = fillStripShifts(strip, start, end, max) || moved;
    }
    if (!moved) {
      out.set(src);
      return;
    }

    // Copy source pixels before clearing their old locations if the caller reuses the buffer.
    if (src.buffer === out.buffer) {
      this.sourceCopy ??= new Uint8ClampedArray(src.length);
      this.sourceCopy.set(src);
      src = this.sourceCopy;
    }
    out.set(src);
    const outLabels = this.contour.regions;
    outLabels.set(labels);
    for (let i = 0; i < labels.length; i++) {
      if (labels[i] <= REGION_BODY || src[i * 4 + 3] === 0) continue;
      out.fill(0, i * 4, i * 4 + 4);
      outLabels[i] = REGION_EMPTY;
    }

    for (const strip of this.strips) {
      const { columns, first, last, crossFirst, crossLast, shiftAlong, shiftAcross, id } = strip;
      const end = Math.min(shiftAlong.length - 1, last + max);
      const crossEnd = Math.min((columns ? h : w) - 1, crossLast + max);
      const behindBody = id === REGION_TAIL || id === REGION_HAIR_L || id === REGION_HAIR_R;
      for (let along = Math.max(0, first - max); along <= end; along++) {
        const sourceAlong = along - shiftAlong[along];
        if (sourceAlong < first || sourceAlong > last) continue;
        for (let across = Math.max(0, crossFirst - max); across <= crossEnd; across++) {
          const sourceAcross = across - shiftAcross[along];
          if (sourceAcross < crossFirst || sourceAcross > crossLast) continue;
          const sourceIndex = columns ? sourceAcross * w + sourceAlong : sourceAlong * w + sourceAcross;
          if (labels[sourceIndex] !== id || src[sourceIndex * 4 + 3] === 0) continue;
          const destIndex = columns ? across * w + along : along * w + across;
          if (behindBody && outLabels[destIndex] === REGION_BODY && out[destIndex * 4 + 3] !== 0) continue;
          const from = sourceIndex * 4;
          const to = destIndex * 4;
          out[to] = src[from];
          out[to + 1] = src[from + 1];
          out[to + 2] = src[from + 2];
          out[to + 3] = src[from + 3];
          outLabels[destIndex] = id;
        }
      }
    }

    this.contour.rgba = out;
    cleanIsolatedFragments(this.contour);
    if (this.params.outlineRepair) repairOuterOutline(this.contour);
  }

  reset(): void {
    this.bones.reset();
    this.active = false;
    this.elapsed = this.motionX = this.motionY = 0;
  }

  get settled(): boolean {
    return !this.active && this.motionX === 0 && this.motionY === 0;
  }
}

function nodeIsMoving(node: BoneNode): boolean {
  return (
    Math.abs(node.x - node.restX) > REST_DISPLACEMENT ||
    Math.abs(node.y - node.restY) > REST_DISPLACEMENT ||
    Math.abs(node.x - node.prevX) > REST_VELOCITY ||
    Math.abs(node.y - node.prevY) > REST_VELOCITY
  );
}

interface ContourBuffers {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  regions?: Uint8Array;
  emissive?: Uint8Array;
  depth?: Float32Array;
  outlineScratch?: Uint8Array;
}

function opaque(rgba: Uint8ClampedArray, pixel: number): boolean {
  return rgba[pixel * 4 + 3] >= 128;
}

function isOutline(rgba: Uint8ClampedArray, pixel: number): boolean {
  const offset = pixel * 4;
  return rgba[offset] === OUTLINE_RGB[0] &&
    rgba[offset + 1] === OUTLINE_RGB[1] &&
    rgba[offset + 2] === OUTLINE_RGB[2];
}

function hasOpaqueNeighbor(rgba: Uint8ClampedArray, i: number, x: number, y: number, w: number, h: number): boolean {
  return (x > 0 && opaque(rgba, i - 1)) ||
    (x + 1 < w && opaque(rgba, i + 1)) ||
    (y > 0 && opaque(rgba, i - w)) ||
    (y + 1 < h && opaque(rgba, i + w));
}

function clearPixel(out: ContourBuffers, i: number): void {
  out.rgba.fill(0, i * 4, i * 4 + 4);
  if (out.regions) out.regions[i] = REGION_EMPTY;
  if (out.emissive) out.emissive[i] = 0;
  if (out.depth) out.depth[i] = 0;
}

/** Drop isolated single pixels produced by a chain shift. */
export function cleanIsolatedFragments(out: ContourBuffers): void {
  const { width: w, height: h, rgba, regions } = out;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!opaque(rgba, i) || regions?.[i] === REGION_BODY) continue;
      if (!hasOpaqueNeighbor(rgba, i, x, y, w, h)) clearPixel(out, i);
    }
  }
}

/** Close one-pixel contour gaps with the sprite's outline color. */
export function repairOuterOutline(out: ContourBuffers): void {
  const { width: w, height: h, rgba, regions, depth } = out;
  if (!out.outlineScratch || out.outlineScratch.length !== w * h) {
    out.outlineScratch = new Uint8Array(w * h);
  }
  const addMask = out.outlineScratch;
  addMask.fill(0);
  const hasFill = (i: number) => opaque(rgba, i) && !isOutline(rgba, i);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (opaque(rgba, i)) continue;
      let neighbor: number;
      if (y > 0 && hasFill(i - w)) neighbor = i - w;
      else if (y + 1 < h && hasFill(i + w)) neighbor = i + w;
      else if (x > 0 && hasFill(i - 1)) neighbor = i - 1;
      else if (x + 1 < w && hasFill(i + 1)) neighbor = i + 1;
      else continue;
      addMask[i] = regions?.[neighbor] || REGION_BODY;
      if (depth) depth[i] = depth[neighbor];
    }
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (addMask[i] !== 0) {
        const offset = i * 4;
        rgba[offset] = OUTLINE_RGB[0];
        rgba[offset + 1] = OUTLINE_RGB[1];
        rgba[offset + 2] = OUTLINE_RGB[2];
        rgba[offset + 3] = 255;
        if (regions) regions[i] = addMask[i];
      } else if (
        opaque(rgba, i) && isOutline(rgba, i) &&
        !hasOpaqueNeighbor(rgba, i, x, y, w, h) &&
        !(x + 1 < w && addMask[i + 1]) &&
        !(y + 1 < h && addMask[i + w])
      ) {
        clearPixel(out, i);
      }
    }
  }
}
