import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createPickerServer } from './server.mjs';

const bv = 'BV1241GzGEru';
const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhXkAAAAASUVORK5CYII=';
const sample = { kind: 'video', bv, rep_f: 310, roi: [0, 0, 1, 1], description: '挥手',
  who: 'big', angle: '正面', expr: '开心笑', crop: image, full: image };

async function start(t, { videos, out }) {
  const server = createPickerServer({ videosDir: videos, outDir: out });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const request = (route, options) => fetch(`http://127.0.0.1:${server.address().port}${route}`, options);
  const save = (entry) => request('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entry) });
  const remove = (id) => request(`/api/entries?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
  return { request, save, remove };
}

async function setup(t) {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-picker-'));
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  const videos = path.join(workspace, 'videos');
  const out = path.join(workspace, 'manual');
  await fs.mkdir(videos);
  await fs.writeFile(path.join(videos, `${bv}.mp4`), '0123456789');
  await fs.writeFile(path.join(videos, `${bv}.info.json`), JSON.stringify({ title: '猫', fps: 25 }));
  return { workspace, videos, out, ...await start(t, { videos, out }) };
}

test('列出视频，并支持播放器按字节读取与越界范围', async (t) => {
  const { request } = await setup(t);
  assert.deepEqual(await (await request('/api/videos')).json(), [{ bv, title: '猫', fps: 25 }]);
  const response = await request(`/api/video?bv=${bv}`, { headers: { Range: 'bytes=2-4' } });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), 'bytes 2-4/10');
  assert.equal(await response.text(), '234');
  const invalid = await request(`/api/video?bv=${bv}`, { headers: { Range: 'bytes=20-' } });
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get('content-range'), 'bytes */10');
});

test('保存视频及粘贴条目，关联图片和目录字段', async (t) => {
  const { out, request, save } = await setup(t);
  assert.deepEqual(await (await request('/api/entries')).json(), []);
  const response = await save(sample);
  assert.equal(response.status, 201);
  const entry = await response.json();
  assert.equal(entry.id, 'M-001');
  assert.equal(entry.rep_f, 310);
  assert.equal(entry.rep_t, 12.4);
  assert.equal(entry.start_t, 12.4);
  assert.equal(entry.end_t, 12.4);
  assert.equal(entry.source, 'manual');
  assert.equal(entry.description, '挥手');
  assert.equal(entry.hands, '');
  assert.deepEqual(entry.roi, sample.roi);
  const png = Buffer.from(image, 'base64');
  assert.deepEqual(await fs.readFile(path.join(out, bv, '012.40s-M-001-crop.png')), png);
  assert.deepEqual(await fs.readFile(path.join(out, bv, '012.40s-M-001-full.png')), png);
  assert.deepEqual(Buffer.from(await (await request('/api/image?id=M-001&kind=crop')).arrayBuffer()), png);

  const pasteResponse = await save({ kind: 'pasted', roi: sample.roi, description: '眯眼', crop: image });
  assert.equal(pasteResponse.status, 201);
  const paste = await pasteResponse.json();
  assert.equal(paste.id, 'M-002');
  assert.equal(paste.bv, '');
  assert.equal(paste.rep_t, null);
  assert.equal(paste.rep_f, null);
  assert.equal(paste.full_path, null);
  assert.deepEqual(await fs.readFile(path.join(out, 'pasted', 'M-002-crop.png')), png);
  const saved = JSON.parse(await fs.readFile(path.join(out, 'manual.json'), 'utf8'));
  assert.deepEqual(saved, { next_id: 3, segments: [entry, paste] });
});

test('并发保存分配不同编号，删除图片后重启仍继续递增', async (t) => {
  const { out, videos, request, save, remove } = await setup(t);
  const responses = await Promise.all([save(sample), save(sample)]);
  assert.deepEqual(responses.map((response) => response.status), [201, 201]);
  const [first, second] = (await Promise.all(responses.map((response) => response.json())))
    .sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual([first.id, second.id], ['M-001', 'M-002']);
  assert.equal((await remove(second.id)).status, 204);
  assert.deepEqual(await (await request('/api/entries')).json(), [first]);
  await assert.rejects(fs.access(second.crop_path), { code: 'ENOENT' });
  await assert.rejects(fs.access(second.full_path), { code: 'ENOENT' });
  const restarted = await start(t, { out, videos });
  assert.equal((await (await restarted.save(sample)).json()).id, 'M-003');
});

test('拒绝越界路径、输出目录链接以及无效 PNG', async (t) => {
  const { workspace, out, request, save, remove } = await setup(t);
  const traversal = '../outside';
  assert.equal((await request(`/api/video?bv=${encodeURIComponent(traversal)}`)).status, 403);
  assert.equal((await save({ ...sample, bv: '..\\outside' })).status, 403);
  assert.equal((await remove(traversal)).status, 403);
  assert.equal((await request(`/api/image?id=${encodeURIComponent(traversal)}&kind=crop`)).status, 403);
  assert.equal((await save({ ...sample, crop: Buffer.from('no PNG').toString('base64') })).status, 400);
  const outside = await fs.mkdtemp(path.join(workspace, 'outside-'));
  await fs.symlink(outside, path.join(out, bv), 'junction');
  assert.equal((await save(sample)).status, 403);
  assert.deepEqual(await fs.readdir(outside), []);
  assert.deepEqual(await (await request('/api/entries')).json(), []);
});

test('导出联系表并只接受 PNG', async (t) => {
  const { out, request } = await setup(t);
  const upload = (body) => request('/api/sheet', { method: 'POST', headers: { 'Content-Type': 'image/png' }, body });
  assert.equal((await upload('not PNG')).status, 400);
  const png = Buffer.from(image, 'base64');
  assert.equal((await upload(png)).status, 201);
  assert.deepEqual(await fs.readFile(path.join(out, 'sheet-manual.png')), png);
});
