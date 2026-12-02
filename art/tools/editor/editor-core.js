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

/**
 * Normalize a hex color string (`#rgb`, `rgb`, `#rrggbb`, `rrggbb`) to lowercase `#rrggbb`.
 * Returns `null` if invalid.
 */
export function normalizeHex(input) {
  if (typeof input !== 'string') return null;
  const clean = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    const expanded = clean
      .split('')
      .map((ch) => ch + ch)
      .join('');
    return `#${expanded.toLowerCase()}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `#${clean.toLowerCase()}`;
  }
  return null;
}

export function isValidHex(input) {
  return normalizeHex(input) !== null;
}

export function hexToRgba(hex) {
  const norm = normalizeHex(hex);
  if (!norm) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  const clean = norm.slice(1);
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
    255,
  ];
}

export function rgbToHsv(r, g, b) {
  const rn = Math.max(0, Math.min(255, r)) / 255;
  const gn = Math.max(0, Math.min(255, g)) / 255;
  const bn = Math.max(0, Math.min(255, b)) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;

  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : (d / max) * 100;
  const v = max * 100;
  return {
    h: Math.round(h) % 360,
    s: Math.round(s),
    v: Math.round(v),
  };
}

export function hsvToRgb(h, s, v) {
  const hh = (((Number(h) || 0) % 360) + 360) % 360;
  const ss = Math.max(0, Math.min(100, Number(s) || 0)) / 100;
  const vv = Math.max(0, Math.min(100, Number(v) || 0)) / 100;

  const c = vv * ss;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = vv - c;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hh < 60) [r1, g1, b1] = [c, x, 0];
  else if (hh < 120) [r1, g1, b1] = [x, c, 0];
  else if (hh < 180) [r1, g1, b1] = [0, c, x];
  else if (hh < 240) [r1, g1, b1] = [0, x, c];
  else if (hh < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];

  return [
    Math.round((r1 + m) * 255),
    Math.round((g1 + m) * 255),
    Math.round((b1 + m) * 255),
  ];
}

/**
 * Canonical 39-color idle-0 palette grouped by usage per art/CHARACTER.md.
 */
export const STANDARD_PALETTE = Object.freeze([
  // 描边与暗部 (6)
  { group: '描边与暗部', hex: '#1b142e', rgb: [27, 20, 46], usage: '主外轮廓 1px 深紫黑描边、眼睫' },
  { group: '描边与暗部', hex: '#29234e', rgb: [41, 35, 78], usage: '藏青裙暗部、鞋面暗部、次级深描边' },
  { group: '描边与暗部', hex: '#34234e', rgb: [52, 35, 78], usage: '偏暖深紫阴影（袖口/发丝交界）' },
  { group: '描边与暗部', hex: '#3a346c', rgb: [58, 52, 108], usage: '藏青裙主色、鞋面主色、柔和眉毛' },
  { group: '描边与暗部', hex: '#544c8e', rgb: [84, 76, 142], usage: '藏青亮部、发侧深紫阴影' },
  { group: '描边与暗部', hex: '#563872', rgb: [86, 56, 114], usage: '蝴蝶结与发尾暖紫暗影' },
  // 头发渐变（紫→粉）(9)
  { group: '头发渐变（紫→粉）', hex: '#7066d0', rgb: [112, 102, 208], usage: '长发内层暗紫、尾巴根部主色' },
  { group: '头发渐变（紫→粉）', hex: '#8a80e8', rgb: [138, 128, 232], usage: '长发中深蓝紫过渡' },
  { group: '头发渐变（紫→粉）', hex: '#a6a4fe', rgb: [166, 164, 254], usage: '头部与中上层长发主蓝紫色（占比最高）' },
  { group: '头发渐变（紫→粉）', hex: '#c2c0ff', rgb: [194, 192, 255], usage: '头顶天使环高光、发髻亮部' },
  { group: '头发渐变（紫→粉）', hex: '#c6a0fd', rgb: [198, 160, 253], usage: '中段薰衣草紫过渡、鞋底紫' },
  { group: '头发渐变（紫→粉）', hex: '#dca8fc', rgb: [220, 168, 252], usage: '中下段粉紫发色、蝴蝶结中调' },
  { group: '头发渐变（紫→粉）', hex: '#e0aef8', rgb: [224, 174, 248], usage: '柔和丁香紫发丝与尾巴中段' },
  { group: '头发渐变（紫→粉）', hex: '#f7b2fb', rgb: [247, 178, 251], usage: '发尾与尾尖亮粉色、后腰大蝴蝶结主色' },
  { group: '头发渐变（紫→粉）', hex: '#ffcefc', rgb: [255, 206, 252], usage: '发尾与蝴蝶结最亮粉高光' },
  // 蝴蝶结与紫饰阴影 (4)
  { group: '蝴蝶结与紫饰阴影', hex: '#8e56b8', rgb: [142, 86, 184], usage: '胸前/后腰蝴蝶结深紫折痕' },
  { group: '蝴蝶结与紫饰阴影', hex: '#a670d4', rgb: [166, 112, 212], usage: '蝴蝶结中暗紫阴影' },
  { group: '蝴蝶结与紫饰阴影', hex: '#c284e6', rgb: [194, 132, 230], usage: '蝴蝶结与发卷粉紫暗调' },
  { group: '蝴蝶结与紫饰阴影', hex: '#d886e0', rgb: [216, 134, 224], usage: '粉紫蝴蝶结过渡阴影' },
  // 皮肤与腮红/耳内 (6)
  { group: '皮肤与腮红/耳内', hex: '#feeae1', rgb: [254, 234, 225], usage: '脸、手、大腿主肤色' },
  { group: '皮肤与腮红/耳内', hex: '#f7d2cc', rgb: [247, 210, 204], usage: '肤色暖阴影' },
  { group: '皮肤与腮红/耳内', hex: '#ffccd6', rgb: [255, 204, 214], usage: '浅粉过渡（腮红边缘/耳内柔光）' },
  { group: '皮肤与腮红/耳内', hex: '#fab4b7', rgb: [250, 180, 183], usage: '猫耳内粉、脸颊腮红主色' },
  { group: '皮肤与腮红/耳内', hex: '#f292a6', rgb: [242, 146, 166], usage: '腮红深点、口腔浅粉' },
  { group: '皮肤与腮红/耳内', hex: '#da8096', rgb: [218, 128, 150], usage: '耳内阴影、口腔/嘴部暖红' },
  // 白色衣物与眼白 (4)
  { group: '白色衣物与眼白', hex: '#fdfaff', rgb: [253, 250, 255], usage: '眼白、耳内绒毛、白袖、蕾丝裙边、白袜主色' },
  { group: '白色衣物与眼白', hex: '#e8e0f6', rgb: [232, 224, 246], usage: '白色衣物浅紫灰阴影' },
  { group: '白色衣物与眼白', hex: '#ccc0e4', rgb: [204, 192, 228], usage: '白色衣物/蕾丝/白袜中灰紫阴影' },
  { group: '白色衣物与眼白', hex: '#a89acc', rgb: [168, 154, 204], usage: '白色衣物深灰紫折痕' },
  // 左眼玫红虹膜 (3)
  { group: '左眼玫红虹膜', hex: '#6e1c42', rgb: [110, 28, 66], usage: '左眼瞳孔深酒红' },
  { group: '左眼玫红虹膜', hex: '#c62a6c', rgb: [198, 42, 108], usage: '左眼虹膜深玫红' },
  { group: '左眼玫红虹膜', hex: '#f46a9e', rgb: [244, 106, 158], usage: '左眼虹膜主玫红（侧面朝右时的可见眼）' },
  // 右眼琥珀虹膜 (3)
  { group: '右眼琥珀虹膜', hex: '#98561c', rgb: [152, 86, 28], usage: '右眼虹膜上缘深棕琥珀' },
  { group: '右眼琥珀虹膜', hex: '#e89e2c', rgb: [232, 158, 44], usage: '右眼虹膜中暖琥珀' },
  { group: '右眼琥珀虹膜', hex: '#ffda60', rgb: [255, 218, 96], usage: '右眼虹膜亮琥珀金' },
  // 服装金边 (2)
  { group: '服装金边', hex: '#c69e4c', rgb: [198, 158, 76], usage: '金边暗金过渡' },
  { group: '服装金边', hex: '#f6d87a', rgb: [246, 216, 122], usage: '藏青裙/袖口/发卡金边与小星星' },
  // 星形发卡青蓝高光 (2)
  { group: '星形发卡青蓝高光', hex: '#76b2f8', rgb: [118, 178, 248], usage: '前右刘海四角星发卡蓝色切面' },
  { group: '星形发卡青蓝高光', hex: '#9ae8ff', rgb: [154, 232, 255], usage: '四角星发卡青白亮面（亦可用于泪光高光）' },
]);

const STANDARD_PALETTE_BY_HEX = new Map(
  STANDARD_PALETTE.map((entry) => [entry.hex.toLowerCase(), entry])
);

export function getStandardPaletteGroups(palette = STANDARD_PALETTE) {
  const groups = [];
  const byName = new Map();
  for (const item of palette) {
    let bucket = byName.get(item.group);
    if (!bucket) {
      bucket = { group: item.group, items: [] };
      byName.set(item.group, bucket);
      groups.push(bucket);
    }
    bucket.items.push(item);
  }
  return groups;
}

export function findStandardColor(hex) {
  const norm = normalizeHex(hex);
  if (!norm) return null;
  return STANDARD_PALETTE_BY_HEX.get(norm) || null;
}

export function findClosestStandardColor(hexOrRgb, palette = STANDARD_PALETTE) {
  const targetRgb =
    typeof hexOrRgb === 'string' ? hexToRgba(hexOrRgb) : [hexOrRgb[0], hexOrRgb[1], hexOrRgb[2]];
  let bestEntry = null;
  let bestDist = Infinity;
  for (const entry of palette) {
    const dist = colorDistance(targetRgb, entry.rgb);
    if (dist < bestDist) {
      bestDist = dist;
      bestEntry = entry;
    }
  }
  return {
    entry: bestEntry,
    distance: Math.round(bestDist * 100) / 100,
    exact: bestDist === 0,
  };
}

export function pushRecentColor(list, hex, max = 8) {
  const norm = normalizeHex(hex);
  if (!norm) return Array.isArray(list) ? [...list] : [];
  const next = [norm];
  if (Array.isArray(list)) {
    for (const item of list) {
      const existing = normalizeHex(item);
      if (existing && existing !== norm) {
        next.push(existing);
      }
      if (next.length >= max) break;
    }
  }
  return next.slice(0, max);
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
 * Replace all opaque pixels matching `fromHexOrRgb` (within optional RGB tolerance)
 * with `toHexOrRgb`, either across the entire frame or restricted to `region` (`{ x0, y0, x1, y1 }`).
 */
export function replaceColor(sprite, fromHexOrRgb, toHexOrRgb, options = {}) {
  if (!sprite) return { changed: false, count: 0 };
  const fromRgb =
    typeof fromHexOrRgb === 'string'
      ? hexToRgba(fromHexOrRgb)
      : [fromHexOrRgb[0] & 255, fromHexOrRgb[1] & 255, fromHexOrRgb[2] & 255, 255];
  const toRgb =
    typeof toHexOrRgb === 'string'
      ? hexToRgba(toHexOrRgb)
      : [toHexOrRgb[0] & 255, toHexOrRgb[1] & 255, toHexOrRgb[2] & 255, 255];

  const tol = Math.max(0, Number(options.tolerance) || 0);
  const { width: w, height: h, data } = sprite;
  const reg = options.region || null;
  const x0 = reg ? Math.max(0, Math.min(w, Math.floor(Math.min(reg.x0, reg.x1)))) : 0;
  const y0 = reg ? Math.max(0, Math.min(h, Math.floor(Math.min(reg.y0, reg.y1)))) : 0;
  const x1 = reg ? Math.max(0, Math.min(w, Math.ceil(Math.max(reg.x0, reg.x1)))) : w;
  const y1 = reg ? Math.max(0, Math.min(h, Math.ceil(Math.max(reg.y0, reg.y1)))) : h;

  let count = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const off = (y * w + x) * 4;
      if (data[off + 3] === 0) continue;
      const dist =
        tol === 0
          ? data[off] === fromRgb[0] &&
            data[off + 1] === fromRgb[1] &&
            data[off + 2] === fromRgb[2]
            ? 0
            : Infinity
          : colorDistance([data[off], data[off + 1], data[off + 2]], fromRgb);
      if (dist <= tol) {
        if (
          data[off] !== toRgb[0] ||
          data[off + 1] !== toRgb[1] ||
          data[off + 2] !== toRgb[2] ||
          data[off + 3] !== 255
        ) {
          data[off] = toRgb[0];
          data[off + 1] = toRgb[1];
          data[off + 2] = toRgb[2];
          data[off + 3] = 255;
          count++;
        }
      }
    }
  }
  return { changed: count > 0, count };
}

/**
 * Extract coordinates of all non-transparent pixels in an overlay buffer
 * (used for drawing thin crisp outline boxes around `changed` and `uncertain` pixels).
 */
export function extractOpaqueCoords(buf) {
  if (!buf) return [];
  const coords = [];
  const { width: w, height: h, data } = buf;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 0) {
        coords.push({ x, y });
      }
    }
  }
  return coords;
}

/**
 * Compute synchronized side-by-side compare pane layout and centered fit view.
 */
export function computeCompareLayout(
  stageWidth,
  stageHeight,
  imgWidth,
  imgHeight,
  options = {}
) {
  const gap = Math.max(0, Number(options.gap ?? 12));
  const headerH = Math.max(0, Number(options.headerH ?? 26));
  const minZoom = Number(options.minZoom ?? 2);
  const maxZoom = Number(options.maxZoom ?? 32);

  const paneW = Math.max(1, Math.floor((stageWidth - gap) / 2));
  const paneH = Math.max(1, Math.floor(stageHeight - headerH));
  const leftPane = { x: 0, y: headerH, w: paneW, h: paneH };
  const rightPane = { x: paneW + gap, y: headerH, w: Math.max(1, stageWidth - paneW - gap), h: paneH };

  const margin = 32;
  const availW = Math.max(40, paneW - margin);
  const availH = Math.max(40, paneH - margin);
  const ideal = Math.floor(Math.min(availW / Math.max(1, imgWidth), availH / Math.max(1, imgHeight)));
  const zoom = Math.max(minZoom, Math.min(maxZoom, ideal || minZoom));
  const panX = Math.round((paneW - imgWidth * zoom) / 2);
  const panY = Math.round((paneH - imgHeight * zoom) / 2);

  return {
    headerH,
    gap,
    dividerX: paneW + Math.floor(gap / 2),
    leftPane,
    rightPane,
    fit: { zoom, panX, panY },
  };
}

/**
 * Map a stage-local CSS pointer position `(localX, localY)` in side-by-side compare mode
 * into synchronized image pixel coordinates `{ side: 'left' | 'right', x, y }` or `null`.
 */
export function mapComparePointer(
  localX,
  localY,
  stageWidth,
  stageHeight,
  panX,
  panY,
  zoom,
  imgWidth,
  imgHeight,
  options = {}
) {
  const layout = computeCompareLayout(stageWidth, stageHeight, imgWidth, imgHeight, options);
  const { leftPane, rightPane } = layout;

  let side = null;
  let relX = 0;
  let relY = 0;
  if (
    localX >= leftPane.x &&
    localX < leftPane.x + leftPane.w &&
    localY >= leftPane.y &&
    localY < leftPane.y + leftPane.h
  ) {
    side = 'left';
    relX = localX - leftPane.x;
    relY = localY - leftPane.y;
  } else if (
    localX >= rightPane.x &&
    localX < rightPane.x + rightPane.w &&
    localY >= rightPane.y &&
    localY < rightPane.y + rightPane.h
  ) {
    side = 'right';
    relX = localX - rightPane.x;
    relY = localY - rightPane.y;
  } else {
    return null;
  }

  const px = Math.floor((relX - panX) / zoom);
  const py = Math.floor((relY - panY) / zoom);
  if (px < 0 || py < 0 || px >= imgWidth || py >= imgHeight) {
    return null;
  }
  return { side, x: px, y: py };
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
