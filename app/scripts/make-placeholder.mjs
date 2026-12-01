import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(
  SCRIPT_DIR,
  '../src/renderer/sprites/placeholder',
);

// 5x7 crisp bitmap font for action marker letters
const FONT_5X7 = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '!': ['00100', '00100', '00100', '00100', '00100', '00000', '00100'],
};

// Standard IEEE 802.3 CRC32 table for PNG chunk checksums
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter: None
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function createCanvas(width, height) {
  const rgba = Buffer.alloc(width * height * 4);
  const setPixel = (x, y, color) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || iy < 0 || ix >= width || iy >= height) return;
    const idx = (iy * width + ix) * 4;
    rgba[idx] = color[0];
    rgba[idx + 1] = color[1];
    rgba[idx + 2] = color[2];
    rgba[idx + 3] = color[3];
  };
  const fillRect = (x, y, w, h, color) => {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        setPixel(x + dx, y + dy, color);
      }
    }
  };
  const fillEllipse = (cx, cy, rx, ry, color) => {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const nx = (x - cx) / rx;
        const ny = (y - cy) / ry;
        if (nx * nx + ny * ny <= 1) {
          setPixel(x, y, color);
        }
      }
    }
  };
  const fillTriangle = (x0, y0, x1, y1, x2, y2, color) => {
    const minX = Math.floor(Math.min(x0, x1, x2));
    const maxX = Math.ceil(Math.max(x0, x1, x2));
    const minY = Math.floor(Math.min(y0, y1, y2));
    const maxY = Math.ceil(Math.max(y0, y1, y2));
    const edge = (ax, ay, bx, by, px, py) =>
      (px - ax) * (by - ay) - (py - ay) * (bx - ax);
    const area = edge(x0, y0, x1, y1, x2, y2);
    if (area === 0) return;
    const sign = area > 0 ? 1 : -1;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const w0 = edge(x0, y0, x1, y1, x, y) * sign;
        const w1 = edge(x1, y1, x2, y2, x, y) * sign;
        const w2 = edge(x2, y2, x0, y0, x, y) * sign;
        if (w0 >= 0 && w1 >= 0 && w2 >= 0) {
          setPixel(x, y, color);
        }
      }
    }
  };
  const drawLetter = (ox, oy, ch, scale, color) => {
    const glyph = FONT_5X7[ch] ?? FONT_5X7['?'];
    if (!glyph) return;
    for (let r = 0; r < glyph.length; r++) {
      for (let c = 0; c < glyph[r].length; c++) {
        if (glyph[r][c] === '1') {
          fillRect(ox + c * scale, oy + r * scale, scale, scale, color);
        }
      }
    }
  };
  return {
    rgba,
    setPixel,
    fillRect,
    fillEllipse,
    fillTriangle,
    drawLetter,
  };
}

function drawSilhouetteCell(canvas, ox, oy, w, h, baseline, color, letter, frameIdx) {
  const outline = [32, 24, 48, 255];
  const labelColor = [255, 255, 255, 255];
  const drop = frameIdx === 1 ? 1 : 0; // 1px breathing compression on frame 1

  // Build silhouette in a local binary mask so we can stamp a crisp 1px outline
  const mask = new Uint8Array(w * h);
  const mark = (x, y) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 1 || iy < 1 || ix >= w - 1 || iy >= h - 1) return;
    mask[iy * w + ix] = 1;
  };
  const markRect = (x, y, rw, rh) => {
    for (let dy = 0; dy < rh; dy++) {
      for (let dx = 0; dx < rw; dx++) {
        mark(x + dx, y + dy);
      }
    }
  };
  const markEllipse = (cx, cy, rx, ry) => {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const nx = (x - cx) / rx;
        const ny = (y - cy) / ry;
        if (nx * nx + ny * ny <= 1) mark(x, y);
      }
    }
  };
  const markTriangle = (x0, y0, x1, y1, x2, y2) => {
    const minX = Math.floor(Math.min(x0, x1, x2));
    const maxX = Math.ceil(Math.max(x0, x1, x2));
    const minY = Math.floor(Math.min(y0, y1, y2));
    const maxY = Math.ceil(Math.max(y0, y1, y2));
    const edge = (ax, ay, bx, by, px, py) =>
      (px - ax) * (by - ay) - (py - ay) * (bx - ax);
    const area = edge(x0, y0, x1, y1, x2, y2);
    if (area === 0) return;
    const sign = area > 0 ? 1 : -1;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        if (
          edge(x0, y0, x1, y1, x, y) * sign >= 0 &&
          edge(x1, y1, x2, y2, x, y) * sign >= 0 &&
          edge(x2, y2, x0, y0, x, y) * sign >= 0
        ) {
          mark(x, y);
        }
      }
    }
  };

  const cx = Math.floor(w * 0.48);
  const headRx = Math.floor(w * 0.28);
  const headRy = Math.floor(h * 0.19);
  const headCy = Math.floor(h * 0.27) + drop;

  // Cat ears
  const earBaseY = headCy - Math.floor(headRy * 0.6);
  const earTipY = Math.max(3, headCy - headRy - Math.floor(h * 0.11));
  markTriangle(
    cx - headRx + 2,
    earBaseY,
    cx - Math.floor(headRx * 0.25),
    earBaseY - 3,
    cx - Math.floor(headRx * 0.85),
    earTipY,
  );
  markTriangle(
    cx + Math.floor(headRx * 0.25),
    earBaseY - 3,
    cx + headRx - 2,
    earBaseY,
    cx + Math.floor(headRx * 0.85),
    earTipY,
  );

  // Head
  markEllipse(cx, headCy, headRx, headRy);

  // Torso / skirt silhouette
  const bodyTop = headCy + Math.floor(headRy * 0.7);
  const legTop = Math.floor(baseline - h * 0.16);
  const torsoHalfTop = Math.floor(w * 0.2);
  const torsoHalfBot = Math.floor(w * 0.28);
  for (let y = bodyTop; y <= legTop; y++) {
    const t = (y - bodyTop) / Math.max(1, legTop - bodyTop);
    const half = Math.round(torsoHalfTop + (torsoHalfBot - torsoHalfTop) * t);
    markRect(cx - half, y, half * 2, 1);
  }

  // Two legs resting directly on baseline
  const legW = Math.max(4, Math.floor(w * 0.11));
  const legGap = Math.max(3, Math.floor(w * 0.08));
  const legH = Math.max(4, baseline - legTop);
  markRect(cx - legGap - legW, legTop, legW, legH);
  markRect(cx + legGap, legTop, legW, legH);

  // Tail on the right side, wagging slightly on frame 1
  const tailX = cx + torsoHalfBot - 2;
  const tailY = legTop - Math.floor(h * 0.08);
  const tailW = Math.max(4, Math.floor(w * 0.14));
  const tailH = Math.max(3, Math.floor(h * 0.05));
  const tailShiftY = frameIdx === 1 ? -2 : 0;
  markRect(tailX, tailY + tailShiftY, tailW, tailH);
  markRect(
    tailX + tailW - Math.max(2, Math.floor(tailH * 0.8)),
    tailY + tailShiftY - tailH,
    Math.max(2, Math.floor(tailH * 0.8)),
    tailH + 1,
  );

  // Paint 1px dark outline around silhouette and solid fill inside
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x] === 1) {
        canvas.setPixel(ox + x, oy + y, color);
      } else {
        const hasNeighbor =
          (x > 0 && mask[y * w + (x - 1)] === 1) ||
          (x + 1 < w && mask[y * w + (x + 1)] === 1) ||
          (y > 0 && mask[(y - 1) * w + x] === 1) ||
          (y + 1 < h && mask[(y + 1) * w + x] === 1);
        if (hasNeighbor) {
          canvas.setPixel(ox + x, oy + y, outline);
        }
      }
    }
  }

  // Stamp letter marker centered in the torso
  const fontScale = w >= 64 ? 3 : 2;
  const glyphW = 5 * fontScale;
  const glyphH = 7 * fontScale;
  const lx = ox + cx - Math.floor(glyphW / 2);
  const ly =
    oy + Math.floor((bodyTop + legTop) / 2) - Math.floor(glyphH / 2) + drop;
  // Dark shadow behind letter for legibility
  canvas.drawLetter(lx + 1, ly + 1, letter, fontScale, outline);
  canvas.drawLetter(lx, ly, letter, fontScale, labelColor);
}

function generateAtlas({ name, width, height, baseline, specs }) {
  const cols = 2; // 2 frames per action side by side
  const rows = specs.length;
  const sheetW = width * cols;
  const sheetH = height * rows;
  const canvas = createCanvas(sheetW, sheetH);

  const frames = {};
  const anims = {};

  specs.forEach((spec, rowIdx) => {
    const f0 = `${spec.name}_0`;
    const f1 = `${spec.name}_1`;
    const y = rowIdx * height;

    drawSilhouetteCell(canvas, 0, y, width, height, baseline, spec.color, spec.letter, 0);
    drawSilhouetteCell(canvas, width, y, width, height, baseline, spec.color, spec.letter, 1);

    frames[f0] = { x: 0, y, w: width, h: height };
    frames[f1] = { x: width, y, w: width, h: height };

    const anim = {
      frames: [f0, f1],
      ms: spec.ms,
      loop: spec.loop,
    };
    if (spec.next) {
      anim.next = spec.next;
    }
    anims[spec.name] = anim;
  });

  const atlas = {
    image: `${name}.png`,
    nativeSize: { w: width, h: height },
    baseline,
    frames,
    anims,
  };

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, `${name}.png`), encodePng(sheetW, sheetH, canvas.rgba));
  fs.writeFileSync(
    path.join(OUT_DIR, `${name}.json`),
    JSON.stringify(atlas, null, 2) + '\n',
    'utf8',
  );
}

const BIG_SPECS = [
  { name: 'idle', letter: 'I', color: [154, 114, 214, 255], ms: 650, loop: true },
  { name: 'doze', letter: 'Z', color: [110, 122, 178, 255], ms: 900, loop: true },
  { name: 'pet_enjoy', letter: 'E', color: [236, 134, 186, 255], ms: 320, loop: true },
  { name: 'pet_annoyed', letter: 'A', color: [224, 152, 92, 255], ms: 220, loop: true },
  { name: 'hiss', letter: 'H', color: [222, 76, 86, 255], ms: [180, 220], loop: false, next: 'sulk' },
  { name: 'sulk', letter: 'S', color: [132, 96, 158, 255], ms: 500, loop: true },
  { name: 'wave_oh', letter: 'O', color: [244, 198, 72, 255], ms: 240, loop: true },
  { name: 'cheer', letter: 'C', color: [96, 206, 156, 255], ms: 220, loop: true },
  { name: 'shocked', letter: 'X', color: [242, 116, 78, 255], ms: 200, loop: true },
  { name: 'cry', letter: 'Y', color: [98, 168, 232, 255], ms: 300, loop: true },
  { name: 'listen', letter: 'L', color: [122, 196, 224, 255], ms: 650, loop: true },
  { name: 'think', letter: 'T', color: [176, 140, 236, 255], ms: 500, loop: true },
  { name: 'dragged', letter: 'D', color: [216, 120, 216, 255], ms: 180, loop: true },
];

const MINI_SPECS = [
  { name: 'walk', letter: 'W', color: [134, 176, 236, 255], ms: 200, loop: true },
  { name: 'work', letter: 'K', color: [108, 196, 164, 255], ms: 350, loop: true },
  { name: 'think', letter: 'T', color: [182, 144, 234, 255], ms: 450, loop: true },
  { name: 'wait', letter: '!', color: [244, 194, 74, 255], ms: 240, loop: true },
  { name: 'shocked', letter: 'X', color: [232, 94, 94, 255], ms: 180, loop: true },
  { name: 'run_report', letter: 'R', color: [238, 140, 188, 255], ms: 160, loop: true },
  { name: 'leave', letter: 'L', color: [152, 164, 192, 255], ms: 300, loop: false },
  { name: 'idle', letter: 'I', color: [164, 126, 218, 255], ms: 650, loop: true },
];

generateAtlas({
  name: 'big',
  width: 77,
  height: 122,
  baseline: 120,
  specs: BIG_SPECS,
});

generateAtlas({
  name: 'mini',
  width: 48,
  height: 64,
  baseline: 62,
  specs: MINI_SPECS,
});

console.log(`Generated placeholder sprites in ${OUT_DIR}`);
