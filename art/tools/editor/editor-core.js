/**
 * Pure pixel-editing core shared by the browser UI and node:test unit tests.
 * Zero DOM dependencies; operates on `{ width, height, data: Uint8ClampedArray }`.
 */

export function createPixelBuffer(width, height, data = null) {
  const expected = width * height * 4;
  if (data) {
    if (data.length !== expected) {
      throw new Error(`Invalid buffer length: expected ${expected}, got ${data.length}`);
    }
    return { width, height, data: new Uint8ClampedArray(data) };
  }
  return { width, height, data: new Uint8ClampedArray(expected) };
}

export function clonePixelBuffer(buf) {
  return {
    width: buf.width,
    height: buf.height,
    data: new Uint8ClampedArray(buf.data),
  };
}

export function inBounds(buf, x, y) {
  return (
    Number.isInteger(x) &&
    Number.isInteger(y) &&
    x >= 0 &&
    y >= 0 &&
    x < buf.width &&
    y < buf.height
  );
}

export function getPixel(buf, x, y) {
  if (!inBounds(buf, x, y)) return null;
  const idx = (y * buf.width + x) * 4;
  return [buf.data[idx], buf.data[idx + 1], buf.data[idx + 2], buf.data[idx + 3]];
}

export function setPixel(buf, x, y, rgba) {
  if (!inBounds(buf, x, y)) return false;
  const idx = (y * buf.width + x) * 4;
  const r = rgba[0] & 255;
  const g = rgba[1] & 255;
  const b = rgba[2] & 255;
  const a = rgba[3] & 255;
  if (
    buf.data[idx] === r &&
    buf.data[idx + 1] === g &&
    buf.data[idx + 2] === b &&
    buf.data[idx + 3] === a
  ) {
    return false;
  }
  buf.data[idx] = r;
  buf.data[idx + 1] = g;
  buf.data[idx + 2] = b;
  buf.data[idx + 3] = a;
  return true;
}

export function rgbaToHex(r, g, b) {
  const toHex = (n) => Math.max(0, Math.min(255, n | 0)).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function hexToRgba(hex) {
  const clean = String(hex || '').trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
    255,
  ];
}

export function colorDistance(c1, c2) {
  const dr = c1[0] - c2[0];
  const dg = c1[1] - c2[1];
  const db = c1[2] - c2[2];
  return Math.hypot(dr, dg, db);
}

/**
 * Copy a single pixel from ref into sprite (snapping alpha to 0 or 255 so
 * edited sprites always satisfy check.py's binary-alpha constraint).
 */
export function restorePixel(sprite, ref, x, y) {
  if (!ref || !inBounds(sprite, x, y) || !inBounds(ref, x, y)) {
    return { changed: false, count: 0 };
  }
  const px = getPixel(ref, x, y);
  const alpha = px[3] >= 128 ? 255 : 0;
  const target = alpha === 255 ? [px[0], px[1], px[2], 255] : [0, 0, 0, 0];
  const changed = setPixel(sprite, x, y, target);
  return { changed, count: changed ? 1 : 0 };
}

/**
 * Erase a single pixel in sprite (set fully transparent).
 */
export function erasePixel(sprite, x, y) {
  if (!inBounds(sprite, x, y)) {
    return { changed: false, count: 0 };
  }
  const changed = setPixel(sprite, x, y, [0, 0, 0, 0]);
  return { changed, count: changed ? 1 : 0 };
}

/**
 * Paint a single pixel in sprite with an opaque color.
 */
export function paintPixel(sprite, x, y, rgba) {
  if (!inBounds(sprite, x, y)) {
    return { changed: false, count: 0 };
  }
  const alpha = rgba.length >= 4 ? (rgba[3] >= 128 ? 255 : 0) : 255;
  const target = alpha === 255 ? [rgba[0], rgba[1], rgba[2], 255] : [0, 0, 0, 0];
  const changed = setPixel(sprite, x, y, target);
  return { changed, count: changed ? 1 : 0 };
}

/**
 * Enumerate unique pixels covered by a square brush of `size` dragged from (x0, y0) to (x1, y1).
 */
export function forEachBrushPoint(x0, y0, x1, y1, size, width, height, callback) {
  const brushSize = Math.max(1, Math.floor(size || 1));
  const halfBefore = Math.floor((brushSize - 1) / 2);
  const visited = new Set();

  let cx = Math.round(x0);
  let cy = Math.round(y0);
  const tx = Math.round(x1);
  const ty = Math.round(y1);

  const dx = Math.abs(tx - cx);
  const dy = Math.abs(ty - cy);
  const sx = cx < tx ? 1 : -1;
  const sy = cy < ty ? 1 : -1;
  let err = dx - dy;

  const stamp = (px, py) => {
    for (let oy = 0; oy < brushSize; oy++) {
      for (let ox = 0; ox < brushSize; ox++) {
        const bx = px - halfBefore + ox;
        const by = py - halfBefore + oy;
        if (bx < 0 || by < 0 || bx >= width || by >= height) continue;
        const key = by * width + bx;
        if (!visited.has(key)) {
          visited.add(key);
          callback(bx, by);
        }
      }
    }
  };

  while (true) {
    stamp(cx, cy);
    if (cx === tx && cy === ty) break;
    const e2 = err * 2;
    if (e2 > -dy) {
      err -= dy;
      cx += sx;
    }
    if (e2 < dx) {
      err += dx;
      cy += sy;
    }
  }
}

/**
 * Apply a drag/click stroke for 'restore' | 'erase' | 'brush'.
 */
export function applyStroke(sprite, ref, tool, x0, y0, x1, y1, options = {}) {
  const { size = 1, color = [0, 0, 0, 255] } = options;
  let count = 0;
  forEachBrushPoint(x0, y0, x1, y1, size, sprite.width, sprite.height, (x, y) => {
    let res;
    if (tool === 'restore') {
      res = restorePixel(sprite, ref, x, y);
    } else if (tool === 'erase') {
      res = erasePixel(sprite, x, y);
    } else if (tool === 'brush') {
      res = paintPixel(sprite, x, y, color);
    } else {
      return;
    }
    if (res.changed) count += res.count;
  });
  return { changed: count > 0, count };
}

/**
 * 4-connected flood fill starting from (startX, startY) on `ref`, matching pixels
 * whose RGB Euclidean distance to the seed ref pixel is <= `tolerance`, then
 * restoring all matched pixels from `ref` into `sprite`.
 */
export function regionRestore(sprite, ref, startX, startY, tolerance = 24) {
  if (!ref || !inBounds(sprite, startX, startY) || !inBounds(ref, startX, startY)) {
    return { changed: false, count: 0, matched: 0 };
  }
  const w = sprite.width;
  const h = sprite.height;
  if (ref.width !== w || ref.height !== h) {
    return { changed: false, count: 0, matched: 0 };
  }

  const seed = getPixel(ref, startX, startY);
  if (seed[3] < 128) {
    return { changed: false, count: 0, matched: 0 };
  }
  const tol = Math.max(0, Number(tolerance) || 0);
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  const startIdx = startY * w + startX;
  visited[startIdx] = 1;
  queue[tail++] = startIdx;

  let changedCount = 0;
  let matchedCount = 0;

  while (head < tail) {
    const pos = queue[head++];
    const x = pos % w;
    const y = (pos - x) / w;
    const off = pos * 4;

    matchedCount++;
    const r = ref.data[off];
    const g = ref.data[off + 1];
    const b = ref.data[off + 2];
    if (
      sprite.data[off] !== r ||
      sprite.data[off + 1] !== g ||
      sprite.data[off + 2] !== b ||
      sprite.data[off + 3] !== 255
    ) {
      sprite.data[off] = r;
      sprite.data[off + 1] = g;
      sprite.data[off + 2] = b;
      sprite.data[off + 3] = 255;
      changedCount++;
    }

    const neighbors = [
      x > 0 ? pos - 1 : -1,
      x + 1 < w ? pos + 1 : -1,
      y > 0 ? pos - w : -1,
      y + 1 < h ? pos + w : -1,
    ];
    for (let i = 0; i < 4; i++) {
      const npos = neighbors[i];
      if (npos < 0 || visited[npos]) continue;
      const noff = npos * 4;
      if (ref.data[noff + 3] < 128) continue;
      const dist = colorDistance(seed, [
        ref.data[noff],
        ref.data[noff + 1],
        ref.data[noff + 2],
      ]);
      if (dist <= tol) {
        visited[npos] = 1;
        queue[tail++] = npos;
      }
    }
  }

  return { changed: changedCount > 0, count: changedCount, matched: matchedCount };
}

/**
 * 4-connected flood fill starting from (startX, startY) on opaque pixels in `sprite`,
 * matching pixels whose RGB Euclidean distance to the seed pixel is <= `tolerance`,
 * then erasing all matched pixels to transparent.
 */
export function regionErase(sprite, startX, startY, tolerance = 24) {
  if (!inBounds(sprite, startX, startY)) {
    return { changed: false, count: 0 };
  }
  const seed = getPixel(sprite, startX, startY);
  if (seed[3] === 0) {
    return { changed: false, count: 0 };
  }

  const w = sprite.width;
  const h = sprite.height;
  const tol = Math.max(0, Number(tolerance) || 0);
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  const startIdx = startY * w + startX;
  visited[startIdx] = 1;
  queue[tail++] = startIdx;

  let count = 0;

  while (head < tail) {
    const pos = queue[head++];
    const x = pos % w;
    const y = (pos - x) / w;
    const off = pos * 4;

    sprite.data[off] = 0;
    sprite.data[off + 1] = 0;
    sprite.data[off + 2] = 0;
    sprite.data[off + 3] = 0;
    count++;

    const neighbors = [
      x > 0 ? pos - 1 : -1,
      x + 1 < w ? pos + 1 : -1,
      y > 0 ? pos - w : -1,
      y + 1 < h ? pos + w : -1,
    ];
    for (let i = 0; i < 4; i++) {
      const npos = neighbors[i];
      if (npos < 0 || visited[npos]) continue;
      const noff = npos * 4;
      if (sprite.data[noff + 3] === 0) continue;
      const dist = colorDistance(seed, [
        sprite.data[noff],
        sprite.data[noff + 1],
        sprite.data[noff + 2],
      ]);
      if (dist <= tol) {
        visited[npos] = 1;
        queue[tail++] = npos;
      }
    }
  }

  return { changed: count > 0, count };
}

/**
 * Identify "red" (likely missing) pixels in a diff hint layer.
 * Mutually exclusive with `isDiffYellow`.
 */
export function isDiffRed(r, g, b, a) {
  return a > 0 && r >= 128 && r - g >= 60 && r - b >= 60 && g < r * 0.6;
}

/**
 * Identify "yellow" (likely leftover background residue) pixels in a diff hint layer.
 * Mutually exclusive with `isDiffRed`.
 */
export function isDiffYellow(r, g, b, a) {
  return (
    a > 0 &&
    r >= 128 &&
    g >= 128 &&
    g >= r * 0.6 &&
    r >= g * 0.6 &&
    Math.min(r, g) - b >= 60
  );
}

/**
 * Copy every pixel marked red (likely missing) in `diff` from `ref` into `sprite`.
 * Leaves non-red pixels untouched and does not auto-clean orphan pixels.
 */
export function fillMissingFromDiff(sprite, ref, diff) {
  if (!sprite || !ref || !diff) {
    return { changed: false, count: 0, matched: 0 };
  }
  const { width: w, height: h } = sprite;
  if (ref.width !== w || ref.height !== h || diff.width !== w || diff.height !== h) {
    return { changed: false, count: 0, matched: 0 };
  }

  let matched = 0;
  let count = 0;
  const total = w * h * 4;
  for (let off = 0; off < total; off += 4) {
    if (
      !isDiffRed(diff.data[off], diff.data[off + 1], diff.data[off + 2], diff.data[off + 3])
    ) {
      continue;
    }
    matched++;
    const alpha = ref.data[off + 3] >= 128 ? 255 : 0;
    const r = alpha === 255 ? ref.data[off] : 0;
    const g = alpha === 255 ? ref.data[off + 1] : 0;
    const b = alpha === 255 ? ref.data[off + 2] : 0;
    if (
      sprite.data[off] !== r ||
      sprite.data[off + 1] !== g ||
      sprite.data[off + 2] !== b ||
      sprite.data[off + 3] !== alpha
    ) {
      sprite.data[off] = r;
      sprite.data[off + 1] = g;
      sprite.data[off + 2] = b;
      sprite.data[off + 3] = alpha;
      count++;
    }
  }
  return { changed: count > 0, count, matched };
}

/**
 * Erase every pixel marked yellow (likely residue) in `diff` on `sprite` to transparent.
 * Leaves non-yellow pixels untouched.
 */
export function clearResidueFromDiff(sprite, diff) {
  if (!sprite || !diff) {
    return { changed: false, count: 0, matched: 0 };
  }
  const { width: w, height: h } = sprite;
  if (diff.width !== w || diff.height !== h) {
    return { changed: false, count: 0, matched: 0 };
  }

  let matched = 0;
  let count = 0;
  const total = w * h * 4;
  for (let off = 0; off < total; off += 4) {
    if (
      !isDiffYellow(
        diff.data[off],
        diff.data[off + 1],
        diff.data[off + 2],
        diff.data[off + 3]
      )
    ) {
      continue;
    }
    matched++;
    if (
      sprite.data[off] !== 0 ||
      sprite.data[off + 1] !== 0 ||
      sprite.data[off + 2] !== 0 ||
      sprite.data[off + 3] !== 0
    ) {
      sprite.data[off] = 0;
      sprite.data[off + 1] = 0;
      sprite.data[off + 2] = 0;
      sprite.data[off + 3] = 0;
      count++;
    }
  }
  return { changed: count > 0, count, matched };
}

/**
 * Pick color at (x, y) from sprite (if opaque) or fall back to ref.
 */
export function pickColor(sprite, ref, x, y, source = 'auto') {
  if (source !== 'ref') {
    const sp = getPixel(sprite, x, y);
    if (sp && sp[3] > 0) {
      return {
        r: sp[0],
        g: sp[1],
        b: sp[2],
        a: sp[3],
        hex: rgbaToHex(sp[0], sp[1], sp[2]),
        source: 'sprite',
      };
    }
    if (source === 'sprite') return null;
  }
  if (ref) {
    const rp = getPixel(ref, x, y);
    if (rp && rp[3] > 0) {
      return {
        r: rp[0],
        g: rp[1],
        b: rp[2],
        a: rp[3],
        hex: rgbaToHex(rp[0], rp[1], rp[2]),
        source: 'ref',
      };
    }
  }
  return null;
}

/**
 * List unique opaque RGB colors currently used in `sprite`, sorted by frequency descending.
 */
export function extractPalette(sprite) {
  const counts = new Map();
  const data = sprite.data;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const palette = [];
  for (const [key, count] of counts.entries()) {
    const r = (key >> 16) & 255;
    const g = (key >> 8) & 255;
    const b = key & 255;
    palette.push({ r, g, b, hex: rgbaToHex(r, g, b), count });
  }
  palette.sort((a, b) => b.count - a.count || a.hex.localeCompare(b.hex));
  return palette;
}

/**
 * Compute lowest opaque pixel row (foot baseline). Returns -1 if fully transparent.
 */
export function computeBaseline(buf) {
  const { width, height, data } = buf;
  for (let y = height - 1; y >= 0; y--) {
    const rowOff = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (data[rowOff + x * 4 + 3] > 0) {
        return y;
      }
    }
  }
  return -1;
}

/**
 * Compute pixel offset to overlay idle-0 onion skin aligned by foot baseline.
 */
export function computeOnionSkinOffset(
  targetWidth,
  _targetHeight,
  targetBaseline,
  idleWidth,
  _idleHeight,
  idleBaseline
) {
  const dx = Math.round((targetWidth - idleWidth) / 2);
  const dy =
    Number.isFinite(targetBaseline) &&
    Number.isFinite(idleBaseline) &&
    targetBaseline >= 0 &&
    idleBaseline >= 0
      ? targetBaseline - idleBaseline
      : 0;
  return { dx, dy };
}

function buffersEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Per-frame independent undo/redo history stack with dirty-state tracking.
 */
export class FrameHistory {
  constructor(initialData, maxSteps = 100) {
    this.maxSteps = Math.max(2, maxSteps);
    const snap = new Uint8ClampedArray(initialData);
    this.entries = [snap];
    this.index = 0;
    this.savedIndex = 0;
    this.savedSnapshot = new Uint8ClampedArray(initialData);
  }

  getCurrent() {
    return new Uint8ClampedArray(this.entries[this.index]);
  }

  push(data) {
    const next = new Uint8ClampedArray(data);
    if (buffersEqual(this.entries[this.index], next)) {
      return false;
    }
    if (this.index < this.entries.length - 1) {
      this.entries.splice(this.index + 1);
      if (this.savedIndex > this.index) {
        this.savedIndex = -1;
      }
    }
    this.entries.push(next);
    this.index = this.entries.length - 1;

    if (this.entries.length > this.maxSteps) {
      const overflow = this.entries.length - this.maxSteps;
      this.entries.splice(0, overflow);
      this.index -= overflow;
      if (this.savedIndex >= 0) {
        this.savedIndex -= overflow;
        if (this.savedIndex < 0) this.savedIndex = -1;
      }
    }
    return true;
  }

  canUndo() {
    return this.index > 0;
  }

  canRedo() {
    return this.index < this.entries.length - 1;
  }

  undo() {
    if (!this.canUndo()) return null;
    this.index -= 1;
    return this.getCurrent();
  }

  redo() {
    if (!this.canRedo()) return null;
    this.index += 1;
    return this.getCurrent();
  }

  markSaved() {
    this.savedIndex = this.index;
    this.savedSnapshot = new Uint8ClampedArray(this.entries[this.index]);
  }

  isDirty() {
    if (this.savedIndex === this.index) return false;
    return !buffersEqual(this.entries[this.index], this.savedSnapshot);
  }

  revertToSaved() {
    const snap = new Uint8ClampedArray(this.savedSnapshot);
    this.entries = [snap];
    this.index = 0;
    this.savedIndex = 0;
    return new Uint8ClampedArray(snap);
  }
}
