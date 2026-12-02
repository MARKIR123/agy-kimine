import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

import { createEditorServer, parseCheckOutput, parseCliArgs, resolveSafePath } from './server.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REAL_CHECK_PY = path.resolve(__dirname, '../check.py');

/**
 * Minimal pure-Node RGBA PNG encoder for test fixtures (zero dependencies).
 */
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function makeSolidPng(width, height, rgba4) {
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = rgba4[0];
    data[i * 4 + 1] = rgba4[1];
    data[i * 4 + 2] = rgba4[2];
    data[i * 4 + 3] = rgba4[3];
  }
  return encodePng(width, height, data);
}

function makeOrphanPng() {
  // 4x4 transparent image with a single isolated opaque pixel at (1,1) -> fails check.py orphan check
  const data = Buffer.alloc(4 * 4 * 4);
  const off = (1 * 4 + 1) * 4;
  data[off] = 200;
  data[off + 1] = 50;
  data[off + 2] = 100;
  data[off + 3] = 255;
  return encodePng(4, 4, data);
}

async function startServer(opts) {
  const server = createEditorServer(opts);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

describe('server.mjs security and endpoints', () => {
  let tmpBase;
  let rootDir;
  let secretFile;
  let srv;

  before(async () => {
    tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-editor-test-'));
    rootDir = path.join(tmpBase, 'source');
    secretFile = path.join(tmpBase, 'outside-secret.txt');
    await fs.writeFile(secretFile, 'DO_NOT_LEAK', 'utf8');

    await fs.mkdir(path.join(rootDir, 'big'), { recursive: true });
    await fs.mkdir(path.join(rootDir, 'edit', 'big'), { recursive: true });

    const initialSprite = makeSolidPng(4, 4, [120, 80, 200, 255]);
    const refPng = makeSolidPng(4, 4, [150, 90, 210, 255]);
    const diffPng = makeSolidPng(4, 4, [0, 0, 0, 0]);

    await fs.writeFile(path.join(rootDir, 'big', 'idle-0.png'), initialSprite);
    await fs.writeFile(path.join(rootDir, 'edit', 'big', 'idle-0.ref.png'), refPng);
    await fs.writeFile(path.join(rootDir, 'edit', 'big', 'idle-0.diff.png'), diffPng);

    const manifest = {
      frames: [
        {
          who: 'big',
          anim: 'idle',
          n: 0,
          sprite: 'big/idle-0.png',
          ref: 'edit/big/idle-0.ref.png',
          diff: 'edit/big/idle-0.diff.png',
          baseline: 3,
          ms: 650,
        },
      ],
      idle: { big: 'big/idle-0.png' },
    };
    await fs.writeFile(
      path.join(rootDir, 'edit', 'manifest.json'),
      JSON.stringify(manifest, null, 2),
      'utf8'
    );

    srv = await startServer({ rootDir, checkScript: REAL_CHECK_PY });
  });

  after(async () => {
    if (srv) await srv.close();
    if (tmpBase) await fs.rm(tmpBase, { recursive: true, force: true });
  });

  it('rejects path traversal on resolveSafePath and HTTP endpoints', async () => {
    const attacks = [
      '../outside-secret.txt',
      '..\\outside-secret.txt',
      'big/../../outside-secret.txt',
      '/etc/passwd',
      'C:\\Windows\\win.ini',
      'big/idle-0.png\0.png',
    ];

    for (const attack of attacks) {
      await assert.rejects(() => resolveSafePath(rootDir, attack), /路径|穿越|根目录|空字符/);

      const getResp = await fetch(
        `${srv.baseUrl}/api/file?path=${encodeURIComponent(attack)}`
      );
      assert.equal(getResp.status, 403, `GET should reject ${attack}`);

      const saveResp = await fetch(
        `${srv.baseUrl}/api/save?path=${encodeURIComponent(attack)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'image/png' },
          body: makeSolidPng(2, 2, [255, 0, 0, 255]),
        }
      );
      assert.equal(saveResp.status, 403, `POST /api/save should reject ${attack}`);

      const checkResp = await fetch(`${srv.baseUrl}/api/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: attack }),
      });
      assert.equal(checkResp.status, 403, `POST /api/check should reject ${attack}`);
    }

    // Secret file must remain untouched
    assert.equal(await fs.readFile(secretFile, 'utf8'), 'DO_NOT_LEAK');
  });

  it('serves manifest and sprite files cleanly', async () => {
    const manifestResp = await fetch(`${srv.baseUrl}/api/manifest`);
    assert.equal(manifestResp.status, 200);
    const manifest = await manifestResp.json();
    assert.equal(manifest.frames.length, 1);
    assert.equal(manifest.frames[0].sprite, 'big/idle-0.png');

    const imgResp = await fetch(`${srv.baseUrl}/api/file?path=big/idle-0.png`);
    assert.equal(imgResp.status, 200);
    assert.equal(imgResp.headers.get('content-type'), 'image/png');
    assert.equal(imgResp.headers.get('cache-control'), 'no-store');
    const bytes = Buffer.from(await imgResp.arrayBuffer());
    assert.equal(bytes[0], 0x89);
    assert.equal(bytes[1], 0x50);
  });

  it('backs up existing file to _backup/<timestamp>/<relPath> before saving new PNG', async () => {
    const beforeBytes = await fs.readFile(path.join(rootDir, 'big', 'idle-0.png'));
    const updatedPng = makeSolidPng(4, 4, [20, 200, 140, 255]);

    // Invalid PNG bytes are rejected with 400
    const badResp = await fetch(`${srv.baseUrl}/api/save?path=big/idle-0.png`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: Buffer.from('not-a-png'),
    });
    assert.equal(badResp.status, 400);

    // Valid PNG save
    const saveResp = await fetch(`${srv.baseUrl}/api/save?path=big/idle-0.png`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: updatedPng,
    });
    assert.equal(saveResp.status, 200);
    const result = await saveResp.json();
    assert.equal(result.ok, true);
    assert.equal(result.path, 'big/idle-0.png');
    assert.match(result.backupPath, /^_backup\/[^/]+\/big\/idle-0\.png$/);

    // Verify backup contains exact original bytes
    const backupAbs = path.join(rootDir, ...result.backupPath.split('/'));
    const backupBytes = await fs.readFile(backupAbs);
    assert.equal(backupBytes.equals(beforeBytes), true);

    // Verify target contains exact new bytes
    const afterBytes = await fs.readFile(path.join(rootDir, 'big', 'idle-0.png'));
    assert.equal(afterBytes.equals(updatedPng), true);
  });

  it('runs check.py and parses pass/fail results cleanly', async () => {
    // Current big/idle-0.png is a solid 4x4 sprite -> PASS
    const passResp = await fetch(`${srv.baseUrl}/api/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'big/idle-0.png' }),
    });
    assert.equal(passResp.status, 200);
    const passData = await passResp.json();
    assert.equal(passData.ok, true);
    assert.equal(passData.passed, true);
    assert.equal(passData.parsed.orphanPx, 0);
    assert.equal(passData.parsed.colorCount, 1);

    // Save a sprite with an orphan pixel -> FAIL without crashing server
    const orphanPng = makeOrphanPng();
    await fs.writeFile(path.join(rootDir, 'big', 'orphan.png'), orphanPng);
    const failResp = await fetch(`${srv.baseUrl}/api/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'big/orphan.png' }),
    });
    assert.equal(failResp.status, 200);
    const failData = await failResp.json();
    assert.equal(failData.ok, true);
    assert.equal(failData.passed, false);
    assert.equal(failData.parsed.orphanPx, 1);
  });

  it('returns error text without crashing when check.py is missing or errors', async () => {
    const missingSrv = await startServer({
      rootDir,
      checkScript: path.join(tmpBase, 'nonexistent-check.py'),
    });
    try {
      const resp = await fetch(`${missingSrv.baseUrl}/api/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: 'big/idle-0.png' }),
      });
      assert.equal(resp.status, 200);
      const data = await resp.json();
      assert.equal(data.ok, false);
      assert.equal(data.passed, false);
      assert.match(data.output, /不存在/);
    } finally {
      await missingSrv.close();
    }

    // Broken script that throws an exception
    const brokenScript = path.join(tmpBase, 'broken_check.py');
    await fs.writeFile(brokenScript, 'import sys\nsys.stderr.write("boom error\\n")\nsys.exit(2)\n');
    const brokenSrv = await startServer({ rootDir, checkScript: brokenScript });
    try {
      const resp = await fetch(`${brokenSrv.baseUrl}/api/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: 'big/idle-0.png' }),
      });
      assert.equal(resp.status, 200);
      const data = await resp.json();
      assert.equal(data.ok, false);
      assert.match(data.output, /boom error/);
    } finally {
      await brokenSrv.close();
    }
  });

  it('parseCheckOutput extracts key metrics', () => {
    const sample =
      '[FAIL] big/idle-0.png size=77x122 bbox=60x110 baseline=121 non_binary_alpha_px=0 orphan_px=2 colors=19/48 components=3\n       orphans: [(10, 12), (40, 8)]';
    const parsed = parseCheckOutput(sample);
    assert.equal(parsed.passed, false);
    assert.deepEqual(parsed.size, [77, 122]);
    assert.equal(parsed.baseline, 121);
    assert.equal(parsed.orphanPx, 2);
    assert.equal(parsed.colorCount, 19);
    assert.equal(parsed.maxColors, 48);
    assert.equal(parsed.components, 3);
  });

  it('supports standalone clean-review manifest via --manifest or --root, blocks .orig.png overwrite, and runs speckle summary', async () => {
    const reviewDir = path.join(tmpBase, 'clean-review');
    await fs.mkdir(path.join(reviewDir, 'big'), { recursive: true });
    const cleanPng = makeSolidPng(6, 6, [253, 250, 255, 255]);
    await fs.writeFile(path.join(reviewDir, 'big', 'idle-0.png'), cleanPng);
    await fs.writeFile(path.join(reviewDir, 'big', 'idle-0.orig.png'), cleanPng);
    await fs.writeFile(
      path.join(reviewDir, 'manifest.json'),
      JSON.stringify({
        mode: 'clean-review',
        frames: [
          {
            who: 'big',
            anim: 'idle',
            n: 0,
            sprite: 'big/idle-0.png',
            ref: 'big/idle-0.orig.png',
            orig: 'big/idle-0.orig.png',
            changed: null,
            uncertain: null,
            baseline: 5,
            ms: 650,
          },
        ],
        idle: { big: 'big/idle-0.png' },
      }),
      'utf8'
    );

    const parsedCli = parseCliArgs(['--manifest', path.join(reviewDir, 'manifest.json')]);
    assert.equal(parsedCli.rootDir, reviewDir);

    const reviewSrv = await startServer({
      manifestPath: path.join(reviewDir, 'manifest.json'),
      checkScript: REAL_CHECK_PY,
    });
    try {
      const mResp = await fetch(`${reviewSrv.baseUrl}/api/manifest`);
      assert.equal(mResp.status, 200);
      const manifest = await mResp.json();
      assert.equal(manifest.mode, 'clean-review');
      assert.equal(manifest.frames[0].orig, 'big/idle-0.orig.png');

      // Refuses overwriting read-only .orig.png
      const origSave = await fetch(`${reviewSrv.baseUrl}/api/save?path=big/idle-0.orig.png`, {
        method: 'POST',
        headers: { 'Content-Type': 'image/png' },
        body: cleanPng,
      });
      assert.equal(origSave.status, 403);

      // Refuses path traversal on /api/speckle
      const spAttack = await fetch(`${reviewSrv.baseUrl}/api/speckle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: '../outside-secret.txt' }),
      });
      assert.equal(spAttack.status, 403);

      // Runs real px.py speckle summary cleanly
      const spResp = await fetch(`${reviewSrv.baseUrl}/api/speckle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: 'big/idle-0.png' }),
      });
      assert.equal(spResp.status, 200);
      const spData = await spResp.json();
      assert.equal(spData.ok, true);
      assert.equal(typeof spData.count, 'number');
    } finally {
      await reviewSrv.close();
    }
  });
});
