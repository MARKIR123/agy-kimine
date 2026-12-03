import http from 'node:http';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { isPngBuffer, PathTraversalError, resolveSafePath } from '../editor/server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(here, '../../..');
const defaults = {
  videosDir: 'art/source/videos',
  outDir: 'art/source/catalog/manual',
  port: 47960,
};
const host = '127.0.0.1';
const bvPattern = /^BV[0-9A-Za-z]{10}$/;
const textFields = ['description', 'who', 'angle', 'pose', 'hands', 'tail', 'ears',
  'expr', 'occlusion', 'usability', 'mapped_action', 'notes'];
const staticTypes = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/picker.css', ['picker.css', 'text/css; charset=utf-8']],
  ['/picker.js', ['picker.js', 'text/javascript; charset=utf-8']],
  ['/player-controls.mjs', ['player-controls.mjs', 'text/javascript; charset=utf-8']],
]);

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

function sendJson(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

async function readBody(req, contentType) {
  if (req.headers['content-type']?.split(';')[0].trim() !== contentType) {
    throw httpError(415, `需要 ${contentType}`);
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 64 * 1024 * 1024) {
      req.resume();
      throw httpError(413, '上传超过 64 MB');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function pngSize(bytes) {
  if (!isPngBuffer(bytes) || bytes.length < 33 || bytes.toString('ascii', 12, 16) !== 'IHDR') {
    throw httpError(400, '需要有效的 PNG 签名和图像头');
  }
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (!width || !height) throw httpError(400, 'PNG 尺寸无效');
  return [width, height];
}

function decodePng(value) {
  if (typeof value !== 'string') throw httpError(400, '缺少 PNG 图片');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value) throw httpError(400, 'PNG 编码无效');
  return bytes;
}

async function readVideoInfo(videosDir, bv) {
  const { absPath } = await resolveSafePath(videosDir, `${bv}.info.json`);
  let info;
  try {
    info = JSON.parse(await fs.readFile(absPath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
  const fps = Number(info?.fps);
  return { bv, title: typeof info?.title === 'string' ? info.title : bv,
    fps: Number.isFinite(fps) && fps > 0 ? fps : 30 };
}

async function videoFile(videosDir, bv) {
  if (!bvPattern.test(bv)) throw httpError(403, '无效的 BV 号');
  const { absPath } = await resolveSafePath(videosDir, `${bv}.mp4`);
  const stat = await fs.stat(absPath);
  if (!stat.isFile()) throw httpError(404, '找不到视频');
  return { absPath, size: stat.size };
}

async function listVideos(videosDir) {
  let names;
  try {
    names = await fs.readdir(videosDir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const bvs = names.filter((item) => item.isFile() && item.name.endsWith('.mp4'))
    .map((item) => item.name.slice(0, -4)).filter((bv) => bvPattern.test(bv)).sort();
  return Promise.all(bvs.map((bv) => readVideoInfo(videosDir, bv)));
}

async function streamVideo(req, res, videosDir, bv) {
  const { absPath, size } = await videoFile(videosDir, bv);
  const headers = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes' };
  let start = 0;
  let end = size - 1;
  if (req.headers.range) {
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (range?.[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(Number(range[2]), end);
    } else if (range?.[2]) {
      start = Math.max(0, size - Number(range[2]));
    }
    if (!range || (!range[1] && !range[2]) || start > end) {
      res.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}` });
      res.end();
      return;
    }
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length'] = end - start + 1;
  res.writeHead(req.headers.range ? 206 : 200, headers);
  if (req.method === 'HEAD' || size === 0) res.end();
  else await pipeline(createReadStream(absPath, { start, end }), res);
}

// All names below are fixed or server-generated. Reject links at every output level.
async function outputPath(outDir, relative) {
  const { absPath, segments } = await resolveSafePath(outDir, relative);
  let current = outDir;
  for (const segment of segments) {
    current = path.join(current, segment);
    const stat = await fs.lstat(current).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (stat?.isSymbolicLink()) throw httpError(403, '输出路径不能使用符号链接');
  }
  return absPath;
}

async function atomicWrite(target, bytes) {
  const temp = path.join(path.dirname(target), `.picker-${randomUUID()}.tmp`);
  const file = await fs.open(temp, 'wx');
  try {
    try {
      await file.writeFile(bytes);
    } finally {
      await file.close();
    }
    await fs.rename(temp, target);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

async function readCatalog(outDir) {
  let catalog;
  try {
    await fs.stat(outDir);
    const target = await outputPath(outDir, 'manual.json');
    catalog = JSON.parse(await fs.readFile(target, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return { next_id: 1, segments: [] };
    throw error;
  }
  if (!Array.isArray(catalog?.segments) || !Number.isSafeInteger(catalog.next_id) || catalog.next_id < 1) {
    throw httpError(500, 'manual.json 格式无效');
  }
  return catalog;
}

function entryFiles({ kind, id, bv, rep_t }) {
  if (kind === 'pasted') return { crop: `pasted/${id}-crop.png` };
  const time = rep_t.toFixed(2).padStart(6, '0');
  const prefix = `${bv}/${time}s-${id}`;
  return { crop: `${prefix}-crop.png`, full: `${prefix}-full.png` };
}

function catalogPath(outDir, relative) {
  const absolute = path.join(outDir, relative);
  const fromRepo = path.relative(repoRoot, absolute);
  const outside = fromRepo.startsWith(`..${path.sep}`) || path.isAbsolute(fromRepo);
  return (outside ? absolute : fromRepo).replaceAll(path.sep, '/');
}

function readText(input, key) {
  const value = input[key] ?? '';
  if (typeof value !== 'string' || value.length > 160 || /[\r\n]/.test(value)) {
    throw httpError(400, `${key} 需要一行文字，最多 160 字符`);
  }
  return value.trim();
}

function readEntryJson(raw) {
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    throw httpError(400, '条目 JSON 无效');
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw httpError(400, '条目 JSON 无效');
  return input;
}

function readTextFields(input, keys) {
  const fields = Object.fromEntries(keys.map((key) => [key, readText(input, key)]));
  if (Object.hasOwn(fields, 'description') && !fields.description) throw httpError(400, '请输入描述');
  if (fields.who && !['big', 'mini'].includes(fields.who)) throw httpError(400, '角色大小无效');
  return fields;
}

function parsePatch(raw) {
  const input = readEntryJson(raw);
  const keys = Object.keys(input);
  if (!keys.length) throw httpError(400, '请提供要修改的文字字段');
  if (keys.some((key) => !textFields.includes(key))) throw httpError(400, '只能修改文字字段');
  return readTextFields(input, keys);
}

async function parseEntry(raw, videosDir) {
  const input = readEntryJson(raw);
  const { kind, bv = '', roi } = input;
  if (kind !== 'video' && kind !== 'pasted') throw httpError(400, '来源类型无效');
  if (typeof bv !== 'string' || (bv && !bvPattern.test(bv))) throw httpError(403, '无效的 BV 号');
  const fields = readTextFields(input, textFields);

  const crop = decodePng(input.crop);
  const [cropWidth, cropHeight] = pngSize(crop);
  let full;
  let rep_t = input.rep_t ?? null;
  let rep_f = null;
  if (kind === 'video') {
    await videoFile(videosDir, bv);
    const { fps } = await readVideoInfo(videosDir, bv);
    rep_f = input.rep_f;
    if (!Number.isSafeInteger(rep_f) || rep_f < 0) throw httpError(400, '帧号无效');
    rep_t = Number((rep_f / fps).toFixed(3));
    full = decodePng(input.full);
  } else if (bv) {
    await videoFile(videosDir, bv);
  }
  if (rep_t !== null && (!Number.isFinite(rep_t) || rep_t < 0 || rep_t >= 1e9)) {
    throw httpError(400, '时间无效');
  }

  const [width, height] = full ? pngSize(full) : [Infinity, Infinity];
  if (!Array.isArray(roi) || roi.length !== 4 || !roi.every(Number.isSafeInteger) ||
      roi[0] < 0 || roi[1] < 0 || roi[2] <= roi[0] || roi[3] <= roi[1] || roi[2] > width || roi[3] > height ||
      roi[2] - roi[0] > cropWidth || roi[3] - roi[1] > cropHeight) {
    throw httpError(400, '框选范围超出图像');
  }
  return {
    entry: { kind, bv, source: 'manual', ...fields, start_t: rep_t, end_t: rep_t, rep_t, rep_f, roi },
    images: full ? { crop, full } : { crop },
  };
}

async function writeCatalog(outDir, catalog) {
  await atomicWrite(await outputPath(outDir, 'manual.json'), JSON.stringify(catalog, null, 2) + '\n');
}

async function saveEntry(outDir, parsed) {
  const catalog = await readCatalog(outDir);
  const id = `M-${String(catalog.next_id).padStart(3, '0')}`;
  const entry = { ...parsed.entry, id };
  const files = entryFiles(entry);
  entry.crop_path = catalogPath(outDir, files.crop);
  entry.full_path = files.full ? catalogPath(outDir, files.full) : null;
  const written = [];
  try {
    for (const [kind, relative] of Object.entries(files)) {
      const target = await outputPath(outDir, relative);
      await fs.mkdir(path.dirname(target), { recursive: true });
      const file = await fs.open(target, 'wx');
      written.push(target);
      try {
        await file.writeFile(parsed.images[kind]);
      } finally {
        await file.close();
      }
    }
    catalog.next_id += 1;
    catalog.segments.push(entry);
    await writeCatalog(outDir, catalog);
    return entry;
  } catch (error) {
    await Promise.all(written.map((target) => fs.rm(target, { force: true })));
    throw error;
  }
}

function findEntry(catalog, id) {
  if (!/^M-\d{3,}$/.test(id)) throw httpError(403, '无效的条目编号');
  const entry = catalog.segments.find((item) => item.id === id);
  if (!entry) throw httpError(404, '找不到条目');
  return entry;
}

async function updateEntry(outDir, id, text) {
  const catalog = await readCatalog(outDir);
  const entry = findEntry(catalog, id);
  Object.assign(entry, text);
  await writeCatalog(outDir, catalog);
  return entry;
}

async function deleteEntry(outDir, id) {
  const catalog = await readCatalog(outDir);
  const entry = findEntry(catalog, id);
  const moved = [];
  try {
    for (const relative of Object.values(entryFiles(entry))) {
      const target = await outputPath(outDir, relative);
      const temp = path.join(path.dirname(target), `.picker-${randomUUID()}.tmp`);
      try {
        await fs.rename(target, temp);
        moved.push({ target, temp });
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    catalog.segments = catalog.segments.filter((item) => item !== entry);
    await writeCatalog(outDir, catalog);
  } catch (error) {
    await Promise.all(moved.map(({ target, temp }) => fs.rename(temp, target)));
    throw error;
  }
  await Promise.all(moved.map(({ temp }) => fs.unlink(temp)));
}

export function createPickerServer(options = {}) {
  const videosDir = path.resolve(repoRoot, options.videosDir ?? defaults.videosDir);
  const outDir = path.resolve(repoRoot, options.outDir ?? defaults.outDir);
  let pending = Promise.resolve();
  // Assign IDs and replace the catalog in request order, even across browser tabs.
  function mutate(operation) {
    const result = pending.then(async () => {
      await fs.mkdir(outDir, { recursive: true });
      return operation();
    });
    pending = result.catch(() => {});
    return result;
  }

  return http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      const authority = req.headers.host;
      if (![`${host}:${req.socket.localPort}`, `localhost:${req.socket.localPort}`].includes(authority) ||
          (req.headers.origin && req.headers.origin !== `http://${authority}`)) {
        throw httpError(403, '仅接受本地页面请求');
      }
      const url = new URL(req.url, `http://${host}`);
      const { pathname } = url;
      const method = req.method;
      if (method === 'GET' && staticTypes.has(pathname)) {
        const [filename, type] = staticTypes.get(pathname);
        const body = await fs.readFile(path.join(here, filename));
        res.writeHead(200, { 'Content-Type': type });
        res.end(body);
      } else if (method === 'GET' && pathname === '/api/videos') {
        sendJson(res, 200, await listVideos(videosDir));
      } else if (['GET', 'HEAD'].includes(method) && pathname === '/api/video') {
        await streamVideo(req, res, videosDir, url.searchParams.get('bv') ?? '');
      } else if (pathname === '/api/entries' && method === 'GET') {
        sendJson(res, 200, (await readCatalog(outDir)).segments);
      } else if (pathname === '/api/entries' && method === 'POST') {
        const parsed = await parseEntry(await readBody(req, 'application/json'), videosDir);
        sendJson(res, 201, await mutate(() => saveEntry(outDir, parsed)));
      } else if (pathname === '/api/entries' && method === 'DELETE') {
        await mutate(() => deleteEntry(outDir, url.searchParams.get('id') ?? ''));
        res.writeHead(204).end();
      } else if (method === 'PATCH' && pathname.startsWith('/api/entries/')) {
        const id = pathname.slice('/api/entries/'.length);
        const text = parsePatch(await readBody(req, 'application/json'));
        sendJson(res, 200, await mutate(() => updateEntry(outDir, id, text)));
      } else if (pathname === '/api/image' && method === 'GET') {
        const entry = findEntry(await readCatalog(outDir), url.searchParams.get('id') ?? '');
        const kind = url.searchParams.get('kind');
        if (!['crop', 'full'].includes(kind)) throw httpError(400, '图片类型无效');
        const relative = entryFiles(entry)[kind];
        if (!relative) throw httpError(404, '找不到图片');
        const body = await fs.readFile(await outputPath(outDir, relative));
        res.writeHead(200, { 'Content-Type': 'image/png' }).end(body);
      } else if (pathname === '/api/sheet' && method === 'POST') {
        const png = await readBody(req, 'image/png');
        pngSize(png);
        await mutate(async () => atomicWrite(await outputPath(outDir, 'sheet-manual.png'), png));
        sendJson(res, 201, { path: catalogPath(outDir, 'sheet-manual.png') });
      } else {
        throw httpError(404, '找不到页面');
      }
    } catch (error) {
      if (res.headersSent || res.destroyed) {
        if (!res.destroyed) res.destroy();
        return;
      }
      const status = error.status ?? (error instanceof PathTraversalError ? 403 : error.code === 'ENOENT' ? 404 : 500);
      if (status === 500 && !error.status) console.error(error);
      sendJson(res, status, { error: status === 500 && !error.status ? '文件操作失败，请查看终端' : error.message });
    }
  });
}

function parseArgs(argv) {
  const options = { ...defaults, open: true };
  const flags = { '--videos': 'videosDir', '--out': 'outDir', '--port': 'port' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--no-open') options.open = false;
    else if (Object.hasOwn(flags, arg) && argv[i + 1] && !argv[i + 1].startsWith('--')) {
      options[flags[arg]] = argv[++i];
    } else {
      throw new Error(`无效的启动参数：${arg}`);
    }
  }
  options.port = Number(options.port);
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) throw new Error('端口必须介于 1 至 65535');
  return options;
}

function openBrowser(url) {
  const [command, ...args] = process.platform === 'win32' ? ['cmd', '/c', 'start', '', url]
    : process.platform === 'darwin' ? ['open', url] : ['xdg-open', url];
  const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => console.error(`请手动打开 ${url}`));
  child.unref();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseArgs(process.argv.slice(2));
    const server = createPickerServer(options);
    server.on('error', (error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
    server.listen(options.port, host, () => {
      const url = `http://${host}:${options.port}`;
      console.log(`氖猫帧标注 ${url}\n视频 ${path.resolve(repoRoot, options.videosDir)}\n输出 ${path.resolve(repoRoot, options.outDir)}`);
      if (options.open) openBrowser(url);
    });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
