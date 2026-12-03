import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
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
  // The ephemeral test port may be one that fetch reserves for other protocols.
  const request = (route, { body, ...options } = {}) => new Promise((resolve, reject) => {
    const client = http.request(`http://127.0.0.1:${server.address().port}${route}`, options, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => {
        const data = response.statusCode === 204 ? null : Buffer.concat(chunks);
        resolve(new Response(data, { status: response.statusCode, headers: response.headers }));
      });
    });
    client.on('error', reject);
    client.end(body);
  });
  const save = (entry) => request('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entry) });
  const edit = (id, fields) => request(`/api/entries/${encodeURIComponent(id)}`, { method: 'PATCH',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fields) });
  const remove = (id) => request(`/api/entries?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
  return { request, save, edit, remove };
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

test('更新视频和粘贴条目的文字，保留图片、位置和编号', async (t) => {
  const { out, save, edit } = await setup(t);
  const video = await (await save(sample)).json();
  const pasted = await (await save({ kind: 'pasted', bv, rep_t: 4, roi: sample.roi,
    description: '眯眼', crop: image })).json();
  const imagePaths = [video.crop_path, video.full_path, pasted.crop_path];
  const before = await Promise.all(imagePaths.map(async (file) => ({
    bytes: await fs.readFile(file), modified: (await fs.stat(file, { bigint: true })).mtimeNs,
  })));
  const fields = { description: '挥手之后坐下', who: 'mini', angle: '3/4左', expr: '闭眼', usability: '高',
    pose: '坐下', hands: '垂手', tail: '卷起', ears: '直立', occlusion: '无', mapped_action: 'mini/idle', notes: '已复查' };
  const response = await edit(video.id, { ...fields, description: ` ${fields.description} ` });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ...video, ...fields });
  const pasteResponse = await edit(pasted.id, { notes: '来自系统截图' });
  assert.equal(pasteResponse.status, 200);
  const updatedPaste = { ...pasted, notes: '来自系统截图' };
  assert.deepEqual(await pasteResponse.json(), updatedPaste);
  const saved = JSON.parse(await fs.readFile(path.join(out, 'manual.json'), 'utf8'));
  assert.deepEqual(saved, { next_id: 3, segments: [{ ...video, ...fields }, updatedPaste] });
  for (const [index, file] of imagePaths.entries()) {
    assert.deepEqual(await fs.readFile(file), before[index].bytes);
    assert.equal((await fs.stat(file, { bigint: true })).mtimeNs, before[index].modified);
  }
});

test('拒绝修改编号、路径、时间和 ROI，拒绝无效文字', async (t) => {
  const { out, save, edit } = await setup(t);
  const original = await (await save(sample)).json();
  const invalid = [{ id: 'M-002' }, { crop_path: 'new.png' }, { full_path: 'new.png' }, { roi: [1, 1, 2, 2] },
    { rep_f: 2 }, { rep_t: 0.5 }, { bv: '' }, { notes: '第一行\n第二行' }, { hands: '猫'.repeat(161) },
    { description: ' ' }, { who: 'unknown' }];
  for (const patch of invalid) {
    assert.equal((await edit(original.id, { description: '修改', ...patch })).status, 400, JSON.stringify(patch));
  }
  const saved = JSON.parse(await fs.readFile(path.join(out, 'manual.json'), 'utf8'));
  assert.deepEqual(saved, { next_id: 2, segments: [original] });
});

test('修改不存在的条目返回 404', async (t) => {
  const { edit } = await setup(t);
  assert.equal((await edit('M-999', { description: '修改' })).status, 404);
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
