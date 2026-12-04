// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { BREATH_MS } from '../src/shared/config.js';
import {
  BIG_CAT_ANIMS,
  MINI_CAT_ANIMS,
  SpritePlayer,
  type AtlasJson,
} from '../src/renderer/sprites/atlas.js';
import { selectAtlasAsset } from '../src/renderer/sprites/loader.js';
import placeholderBigRaw from '../src/renderer/sprites/placeholder/big.json';
import placeholderMiniRaw from '../src/renderer/sprites/placeholder/mini.json';

const neonDir = path.resolve(
  import.meta.dirname,
  '../src/renderer/sprites/neon',
);
const hasNeonAtlas =
  fs.existsSync(path.join(neonDir, 'big.json')) &&
  fs.existsSync(path.join(neonDir, 'big.png')) &&
  fs.existsSync(path.join(neonDir, 'mini.json')) &&
  fs.existsSync(path.join(neonDir, 'mini.png'));

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodeRgbaPng(filePath: string): {
  width: number;
  height: number;
  rgba: Uint8Array;
} {
  const buf = fs.readFileSync(filePath);
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < sig.length; i++) {
    expect(buf[i]).toBe(sig[i]);
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks: Buffer[] = [];

  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buf.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;

    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  expect(bitDepth).toBe(8);
  expect(colorType).toBe(6); // 8-bit RGBA

  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const bpp = 4;
  const stride = width * bpp;
  const rgba = new Uint8Array(height * stride);

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowInStart = y * (stride + 1) + 1;
    const rowOutStart = y * stride;

    for (let x = 0; x < stride; x++) {
      const val = raw[rowInStart + x];
      const left = x >= bpp ? rgba[rowOutStart + x - bpp] : 0;
      const up = y > 0 ? rgba[rowOutStart - stride + x] : 0;
      const upLeft = y > 0 && x >= bpp ? rgba[rowOutStart - stride + x - bpp] : 0;

      let recon = val;
      if (filter === 1) recon = (val + left) & 0xff;
      else if (filter === 2) recon = (val + up) & 0xff;
      else if (filter === 3) recon = (val + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) recon = (val + paethPredictor(left, up, upLeft)) & 0xff;
      else expect(filter).toBe(0);

      rgba[rowOutStart + x] = recon;
    }
  }

  return { width, height, rgba };
}

function makeFakeImage(width: number, height: number): HTMLImageElement {
  return {
    width,
    height,
    naturalWidth: width,
    naturalHeight: height,
  } as unknown as HTMLImageElement;
}

function validateNeonAtlas(
  role: 'big' | 'mini',
  requiredAnims: readonly string[],
): void {
  const jsonPath = path.join(neonDir, `${role}.json`);
  const atlas = JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as AtlasJson;

  expect(atlas.image).toBe(`${role}.png`);
  expect(atlas.nativeSize.w).toBeGreaterThan(0);
  expect(atlas.nativeSize.h).toBeGreaterThan(0);
  expect(atlas.baseline).toBeGreaterThanOrEqual(0);
  expect(atlas.baseline).toBeLessThan(atlas.nativeSize.h);
  expect(atlas.anims.idle?.ms).toBe(BREATH_MS);

  for (const animName of requiredAnims) {
    const anim = atlas.anims[animName];
    expect(anim, `missing ${role} anim "${animName}"`).toBeDefined();
    expect(anim.frames.length, `${role} anim "${animName}" has no frames`).toBeGreaterThanOrEqual(1);
    for (const frameName of anim.frames) {
      expect(
        atlas.frames[frameName],
        `${role} anim "${animName}" references missing frame "${frameName}"`,
      ).toBeDefined();
    }
    if (anim.next) {
      expect(
        atlas.anims[anim.next],
        `${role} anim "${animName}" has invalid next "${anim.next}"`,
      ).toBeDefined();
    }
  }

  const png = decodeRgbaPng(path.join(neonDir, atlas.image));
  expect(png.width).toBeGreaterThan(0);
  expect(png.height).toBeGreaterThan(0);

  // Oversize puppet base poses may extend into rig.pad around the native canvas.
  const pad = atlas.puppet?.rig.pad ?? { l: 0, t: 0, r: 0, b: 0 };
  for (const [name, f] of Object.entries(atlas.frames)) {
    expect(f.x, `${role} frame ${name} x < 0`).toBeGreaterThanOrEqual(0);
    expect(f.y, `${role} frame ${name} y < 0`).toBeGreaterThanOrEqual(0);
    expect(f.w, `${role} frame ${name} w <= 0`).toBeGreaterThan(0);
    expect(f.h, `${role} frame ${name} h <= 0`).toBeGreaterThan(0);
    expect(f.x + f.w, `${role} frame ${name} exceeds PNG width`).toBeLessThanOrEqual(png.width);
    expect(f.y + f.h, `${role} frame ${name} exceeds PNG height`).toBeLessThanOrEqual(png.height);

    const ox = f.ox ?? 0;
    const oy = f.oy ?? 0;
    expect(ox, `${role} frame ${name} ox < -pad.l`).toBeGreaterThanOrEqual(-pad.l);
    expect(oy, `${role} frame ${name} oy < -pad.t`).toBeGreaterThanOrEqual(-pad.t);
    expect(ox + f.w, `${role} frame ${name} exceeds nativeSize.w + pad.r`).toBeLessThanOrEqual(
      atlas.nativeSize.w + pad.r,
    );
    expect(oy + f.h, `${role} frame ${name} exceeds nativeSize.h + pad.b`).toBeLessThanOrEqual(
      atlas.nativeSize.h + pad.b,
    );
  }

  let nonBinaryAlpha = 0;
  let hasOpaque = false;
  let hasTransparent = false;
  for (let i = 3; i < png.rgba.length; i += 4) {
    const a = png.rgba[i];
    if (a === 0) hasTransparent = true;
    else if (a === 255) hasOpaque = true;
    else nonBinaryAlpha += 1;
  }
  expect(nonBinaryAlpha).toBe(0);
  expect(hasOpaque).toBe(true);
  expect(hasTransparent).toBe(true);

  if (atlas.petZones) {
    const validZones = new Set([
      'head_l',
      'head_m',
      'head_r',
      'ear',
      'face',
      'chin',
      'belly',
      'tail',
      'body',
    ]);
    for (const rect of atlas.petZones) {
      expect(validZones.has(rect.zone), `invalid petZone ${rect.zone}`).toBe(true);
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.w).toBeGreaterThan(0);
      expect(rect.h).toBeGreaterThan(0);
      expect(rect.x + rect.w).toBeLessThanOrEqual(atlas.nativeSize.w);
      expect(rect.y + rect.h).toBeLessThanOrEqual(atlas.nativeSize.h);
    }
  }

  // Verify SpritePlayer can play every required animation without error
  const imgData = {
    data: new Uint8ClampedArray(png.rgba),
    width: png.width,
    height: png.height,
    colorSpace: 'srgb',
  } as ImageData;
  const player = new SpritePlayer(atlas, makeFakeImage(png.width, png.height), imgData);
  for (const animName of requiredAnims) {
    player.play(animName, { restart: true });
    player.update(0);
    player.update(1000);
  }
}

describe.skipIf(!hasNeonAtlas)('neon packed atlases', () => {
  it('big neon atlas satisfies AtlasJson schema, all BIG_CAT_ANIMS, bounds, and baseline', () => {
    validateNeonAtlas('big', BIG_CAT_ANIMS);
  });

  it('mini neon atlas satisfies AtlasJson schema, all MINI_CAT_ANIMS, bounds, and baseline', () => {
    validateNeonAtlas('mini', MINI_CAT_ANIMS);
  });
});

describe('sprite atlas loader fallback', () => {
  const placeholderBig = placeholderBigRaw as AtlasJson;
  const placeholderMini = placeholderMiniRaw as AtlasJson;

  it('falls back to placeholder when neon glob maps are empty', () => {
    const big = selectAtlasAsset('big', {}, {}, placeholderBig, '/placeholder/big.png');
    expect(big.source).toBe('placeholder');
    expect(big.atlas).toBe(placeholderBig);
    expect(big.imageUrl).toBe('/placeholder/big.png');

    const mini = selectAtlasAsset('mini', {}, {}, placeholderMini, '/placeholder/mini.png');
    expect(mini.source).toBe('placeholder');
    expect(mini.atlas).toBe(placeholderMini);
    expect(mini.imageUrl).toBe('/placeholder/mini.png');
  });

  it('prefers neon atlas when both json and png are present and valid', () => {
    const big = selectAtlasAsset(
      'big',
      { './neon/big.json': placeholderBig },
      { './neon/big.png': '/neon/big.png' },
      placeholderBig,
      '/placeholder/big.png',
    );
    expect(big.source).toBe('neon');
    expect(big.imageUrl).toBe('/neon/big.png');
  });

  it('falls back to placeholder when neon json is incomplete or png is missing', () => {
    const brokenAtlas = { ...placeholderBig, anims: {} } as AtlasJson;
    const resBroken = selectAtlasAsset(
      'big',
      { './neon/big.json': brokenAtlas },
      { './neon/big.png': '/neon/big.png' },
      placeholderBig,
      '/placeholder/big.png',
    );
    expect(resBroken.source).toBe('placeholder');

    const resNoPng = selectAtlasAsset(
      'mini',
      { './neon/mini.json': placeholderMini },
      {},
      placeholderMini,
      '/placeholder/mini.png',
    );
    expect(resNoPng.source).toBe('placeholder');
  });
});
