// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BREATH_MS } from '../src/shared/config.js';
import {
  BIG_CAT_ANIMS,
  MINI_CAT_ANIMS,
  SpritePlayer,
  type AtlasJson,
} from '../src/renderer/sprites/atlas.js';

function makeMockCtx() {
  const calls: { method: string; args: unknown[] }[] = [];
  const ctx = {
    imageSmoothingEnabled: true,
    save: vi.fn(() => calls.push({ method: 'save', args: [] })),
    restore: vi.fn(() => calls.push({ method: 'restore', args: [] })),
    translate: vi.fn((x: number, y: number) =>
      calls.push({ method: 'translate', args: [x, y] }),
    ),
    scale: vi.fn((sx: number, sy: number) =>
      calls.push({ method: 'scale', args: [sx, sy] }),
    ),
    drawImage: vi.fn((...args: unknown[]) =>
      calls.push({ method: 'drawImage', args }),
    ),
  };
  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    spy: ctx,
    calls,
  };
}

function makeFakeImage(width: number, height: number): HTMLImageElement {
  return {
    width,
    height,
    naturalWidth: width,
    naturalHeight: height,
  } as unknown as HTMLImageElement;
}

function makeImageData(
  width: number,
  height: number,
  pixels: { x: number; y: number; r: number; g: number; b: number; a: number }[],
): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (const p of pixels) {
    const idx = (p.y * width + p.x) * 4;
    data[idx] = p.r;
    data[idx + 1] = p.g;
    data[idx + 2] = p.b;
    data[idx + 3] = p.a;
  }
  return { data, width, height, colorSpace: 'srgb' } as ImageData;
}

function makeSampleAtlas(): AtlasJson {
  return {
    image: 'sample.png',
    nativeSize: { w: 10, h: 10 },
    baseline: 9,
    frames: {
      f0: { x: 0, y: 0, w: 10, h: 10 },
      f1: { x: 10, y: 0, w: 10, h: 10 },
      f2: { x: 20, y: 0, w: 10, h: 10 },
      offsetFrame: { x: 0, y: 10, w: 4, h: 4, ox: 3, oy: 2 },
    },
    anims: {
      idle: { frames: ['f0', 'f1'], ms: 650, loop: true },
      variable: { frames: ['f0', 'f1', 'f2'], ms: [100, 250, 50], loop: true },
      once: { frames: ['f0', 'f1'], ms: [120, 80], loop: false },
      chain: { frames: ['f0', 'f1'], ms: [100, 150], loop: false, next: 'idle' },
      shifted: { frames: ['offsetFrame'], ms: 100, loop: true },
    },
  };
}

function decodePng(filePath: string): {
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
  expect(colorType).toBe(6); // RGBA

  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * 4;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    expect(filter).toBe(0);
    rgba.set(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), y * stride);
  }
  return { width, height, rgba };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('SpritePlayer', () => {
  it('advances frames with exact per-frame durations when ms is an array', () => {
    const atlas = makeSampleAtlas();
    const img = makeFakeImage(30, 20);
    const player = new SpritePlayer(atlas, img);
    const { ctx, spy } = makeMockCtx();

    player.play('variable');
    expect(player.current).toBe('variable');

    player.update(0);
    player.draw(ctx, 0, 0, 1);
    expect(spy.drawImage).toHaveBeenLastCalledWith(img, 0, 0, 10, 10, 0, 0, 10, 10);

    player.update(99);
    player.draw(ctx, 0, 0, 1);
    expect(spy.drawImage).toHaveBeenLastCalledWith(img, 0, 0, 10, 10, 0, 0, 10, 10);

    player.update(100);
    player.draw(ctx, 0, 0, 1);
    expect(spy.drawImage).toHaveBeenLastCalledWith(img, 10, 0, 10, 10, 0, 0, 10, 10);

    player.update(349);
    player.draw(ctx, 0, 0, 1);
    expect(spy.drawImage).toHaveBeenLastCalledWith(img, 10, 0, 10, 10, 0, 0, 10, 10);

    player.update(350);
    player.draw(ctx, 0, 0, 1);
    expect(spy.drawImage).toHaveBeenLastCalledWith(img, 20, 0, 10, 10, 0, 0, 10, 10);

    // After 50ms more (t = 400), loops back to frame 0
    player.update(400);
    player.draw(ctx, 0, 0, 1);
    expect(spy.drawImage).toHaveBeenLastCalledWith(img, 0, 0, 10, 10, 0, 0, 10, 10);
  });

  it('triggers onEnd once when loop:false finishes without next, staying on last frame', () => {
    const atlas = makeSampleAtlas();
    const img = makeFakeImage(30, 20);
    const player = new SpritePlayer(atlas, img);
    const ended: string[] = [];
    player.onEnd((anim) => ended.push(anim));

    player.play('once');
    player.update(0);
    player.update(120); // frame 1
    expect(ended).toEqual([]);

    player.update(199);
    expect(ended).toEqual([]);

    player.update(200); // finishes frame 1 (120 + 80)
    expect(ended).toEqual(['once']);
    expect(player.current).toBe('once');

    // Subsequent updates do not re-trigger onEnd and remain on last frame (f1)
    player.update(500);
    expect(ended).toEqual(['once']);
    const { ctx, spy } = makeMockCtx();
    player.draw(ctx, 0, 0, 1);
    expect(spy.drawImage).toHaveBeenCalledWith(img, 10, 0, 10, 10, 0, 0, 10, 10);
  });

  it('triggers onEnd and transitions to next when loop:false has next', () => {
    const atlas = makeSampleAtlas();
    const img = makeFakeImage(30, 20);
    const player = new SpritePlayer(atlas, img);
    const ended: string[] = [];
    player.onEnd((anim) => ended.push(anim));

    player.play('chain');
    player.update(1000);
    player.update(1100); // enters frame 1
    expect(player.current).toBe('chain');
    expect(ended).toEqual([]);

    player.update(1250); // finishes frame 1 (1000 + 100 + 150)
    expect(ended).toEqual(['chain']);
    expect(player.current).toBe('idle');

    // Draws frame 0 of idle
    const { ctx, spy } = makeMockCtx();
    player.draw(ctx, 0, 0, 2);
    expect(spy.drawImage).toHaveBeenCalledWith(img, 0, 0, 10, 10, 0, 0, 20, 20);
  });

  it('does not restart current anim unless restart:true is passed', () => {
    const atlas = makeSampleAtlas();
    const img = makeFakeImage(30, 20);
    const player = new SpritePlayer(atlas, img);
    const { ctx, spy } = makeMockCtx();

    player.play('idle');
    player.update(0);
    player.update(650); // now on f1
    player.play('idle'); // no restart
    player.draw(ctx, 0, 0, 1);
    expect(spy.drawImage).toHaveBeenLastCalledWith(img, 10, 0, 10, 10, 0, 0, 10, 10);

    player.play('idle', { restart: true });
    player.draw(ctx, 0, 0, 1);
    expect(spy.drawImage).toHaveBeenLastCalledWith(img, 0, 0, 10, 10, 0, 0, 10, 10);
  });

  it('draws with integer scaling, nearest-neighbor smoothing off, offsets, and horizontal flip', () => {
    const atlas = makeSampleAtlas();
    const img = makeFakeImage(30, 20);
    const player = new SpritePlayer(atlas, img);
    const { ctx, spy } = makeMockCtx();

    player.play('shifted');
    player.draw(ctx, 100, 50, 2, false);
    expect(spy.imageSmoothingEnabled).toBe(false);
    // offsetFrame: ox=3, oy=2, w=4, h=4 -> dest (100 + 6, 50 + 4, 8, 8)
    expect(spy.drawImage).toHaveBeenLastCalledWith(img, 0, 10, 4, 4, 106, 54, 8, 8);

    player.draw(ctx, 100, 50, 2, true);
    expect(spy.translate).toHaveBeenCalledWith(100 + 10 * 2, 50);
    expect(spy.scale).toHaveBeenCalledWith(-1, 1);
    expect(spy.drawImage).toHaveBeenLastCalledWith(img, 0, 10, 4, 4, 6, 4, 8, 8);
  });

  it('alphaAt returns 0 on transparent/out-of-bounds pixels and exact alpha on opaque pixels via ImageData', () => {
    const atlas = makeSampleAtlas();
    const img = makeFakeImage(30, 20);
    const imageData = makeImageData(30, 20, [
      // Frame f0 (x:0..9, y:0..9): opaque at (2, 3), semi-transparent at (4, 5)
      { x: 2, y: 3, r: 200, g: 100, b: 255, a: 255 },
      { x: 4, y: 5, r: 200, g: 100, b: 255, a: 128 },
      // Frame f1 (x:10..19, y:0..9): opaque at local (1, 1) -> atlas (11, 1)
      { x: 11, y: 1, r: 255, g: 0, b: 0, a: 255 },
      // Frame offsetFrame (x:0..3, y:10..13, ox:3, oy:2): opaque at frame-local (1, 2) -> atlas (1, 12)
      { x: 1, y: 12, r: 0, g: 255, b: 0, a: 255 },
    ]);

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
      getImageData: vi.fn(() => imageData),
    } as unknown as CanvasRenderingContext2D);

    const player = new SpritePlayer(atlas, img);
    player.play('idle');
    player.update(0);

    // Transparent pixel returns 0
    expect(player.alphaAt(0, 0)).toBe(0);
    // Opaque pixel returns 255
    expect(player.alphaAt(2, 3)).toBe(255);
    // Semi-transparent pixel returns 128
    expect(player.alphaAt(4, 5)).toBe(128);
    // Out-of-bounds pixels return 0
    expect(player.alphaAt(-1, 3)).toBe(0);
    expect(player.alphaAt(10, 3)).toBe(0);
    expect(player.alphaAt(2, -1)).toBe(0);
    expect(player.alphaAt(2, 10)).toBe(0);

    // After advancing to f1, samples f1's pixels instead of f0's
    player.update(650);
    expect(player.alphaAt(2, 3)).toBe(0);
    expect(player.alphaAt(1, 1)).toBe(255);

    // Respects ox/oy on shifted frame (ox=3, oy=2, frame-local (1,2) => sprite-local (4,4))
    player.play('shifted');
    expect(player.alphaAt(1, 2)).toBe(0);
    expect(player.alphaAt(4, 4)).toBe(255);
  });
});

describe('placeholder atlases', () => {
  const placeholderDir = path.resolve(
    import.meta.dirname,
    '../src/renderer/sprites/placeholder',
  );

  it('big placeholder atlas satisfies AtlasJson schema, dimensions, all 13 anims, and valid PNG', () => {
    const jsonPath = path.join(placeholderDir, 'big.json');
    const atlas = JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as AtlasJson;

    expect(atlas.image).toBe('big.png');
    expect(atlas.nativeSize).toEqual({ w: 77, h: 122 });
    expect(atlas.baseline).toBeGreaterThan(0);
    expect(atlas.baseline).toBeLessThanOrEqual(122);
    expect(atlas.anims.idle.ms).toBe(BREATH_MS);

    for (const animName of BIG_CAT_ANIMS) {
      const anim = atlas.anims[animName];
      expect(anim, `missing big anim ${animName}`).toBeDefined();
      expect(anim.frames.length).toBeGreaterThanOrEqual(2);
      for (const frameName of anim.frames) {
        expect(atlas.frames[frameName], `missing big frame ${frameName}`).toBeDefined();
      }
      if (anim.next) {
        expect(atlas.anims[anim.next], `invalid next ${anim.next}`).toBeDefined();
      }
    }

    const png = decodePng(path.join(placeholderDir, atlas.image));
    for (const [name, f] of Object.entries(atlas.frames)) {
      expect(f.x + f.w, `frame ${name} x out of PNG bounds`).toBeLessThanOrEqual(png.width);
      expect(f.y + f.h, `frame ${name} y out of PNG bounds`).toBeLessThanOrEqual(png.height);
    }

    // Binary alpha check (0 or 255) and both transparent & opaque pixels exist
    let hasTransparent = false;
    let hasOpaque = false;
    let nonBinaryAlpha = 0;
    for (let i = 3; i < png.rgba.length; i += 4) {
      const a = png.rgba[i];
      if (a === 0) hasTransparent = true;
      else if (a === 255) hasOpaque = true;
      else nonBinaryAlpha += 1;
    }
    expect(nonBinaryAlpha).toBe(0);
    expect(hasTransparent).toBe(true);
    expect(hasOpaque).toBe(true);

    // Verify SpritePlayer alphaAt against the actual placeholder sheet
    const imgData = {
      data: new Uint8ClampedArray(png.rgba),
      width: png.width,
      height: png.height,
      colorSpace: 'srgb',
    } as ImageData;
    const player = new SpritePlayer(atlas, makeFakeImage(png.width, png.height), imgData);
    expect(player.current).toBe('idle');
    expect(player.alphaAt(0, 0)).toBe(0);
    expect(player.alphaAt(37, 60)).toBe(255);
  });

  it('mini placeholder atlas satisfies AtlasJson schema, 48x64 baseline 62, all 8 anims, and valid PNG', () => {
    const jsonPath = path.join(placeholderDir, 'mini.json');
    const atlas = JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as AtlasJson;

    expect(atlas.image).toBe('mini.png');
    expect(atlas.nativeSize).toEqual({ w: 48, h: 64 });
    expect(atlas.baseline).toBe(62);
    expect(atlas.anims.idle.ms).toBe(BREATH_MS);

    for (const animName of MINI_CAT_ANIMS) {
      const anim = atlas.anims[animName];
      expect(anim, `missing mini anim ${animName}`).toBeDefined();
      expect(anim.frames.length).toBeGreaterThanOrEqual(2);
      for (const frameName of anim.frames) {
        expect(atlas.frames[frameName], `missing mini frame ${frameName}`).toBeDefined();
      }
      if (anim.next) {
        expect(atlas.anims[anim.next], `invalid next ${anim.next}`).toBeDefined();
      }
    }

    const png = decodePng(path.join(placeholderDir, atlas.image));
    for (const [name, f] of Object.entries(atlas.frames)) {
      expect(f.x + f.w, `frame ${name} x out of PNG bounds`).toBeLessThanOrEqual(png.width);
      expect(f.y + f.h, `frame ${name} y out of PNG bounds`).toBeLessThanOrEqual(png.height);
    }

    let hasTransparent = false;
    let hasOpaque = false;
    let nonBinaryAlpha = 0;
    for (let i = 3; i < png.rgba.length; i += 4) {
      const a = png.rgba[i];
      if (a === 0) hasTransparent = true;
      else if (a === 255) hasOpaque = true;
      else nonBinaryAlpha += 1;
    }
    expect(nonBinaryAlpha).toBe(0);
    expect(hasTransparent).toBe(true);
    expect(hasOpaque).toBe(true);

    const imgData = {
      data: new Uint8ClampedArray(png.rgba),
      width: png.width,
      height: png.height,
      colorSpace: 'srgb',
    } as ImageData;
    const player = new SpritePlayer(atlas, makeFakeImage(png.width, png.height), imgData);
    expect(player.current).toBe('idle');
    expect(player.alphaAt(0, 0)).toBe(0);
    expect(player.alphaAt(23, 32)).toBe(255);
  });
});
