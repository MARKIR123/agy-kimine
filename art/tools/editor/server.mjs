#!/usr/bin/env node
/**
 * Zero-dependency local HTTP server for the agy-mascot pixel sprite editor.
 * Binds strictly to 127.0.0.1 and enforces root-directory containment.
 *
 * Usage:
 *   node art/tools/editor/server.mjs [--root <art/source path>] [--port 47950] [--no-open]
 */

import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 47950;
const DEFAULT_ROOT = path.resolve(__dirname, '../../source');
const DEFAULT_CHECK_SCRIPT = path.resolve(__dirname, '../check.py');
const DEFAULT_PX_SCRIPT = path.resolve(__dirname, '../px.py');
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const STATIC_FILES = new Map([
  ['/', { file: 'index.html', contentType: 'text/html; charset=utf-8' }],
  ['/index.html', { file: 'index.html', contentType: 'text/html; charset=utf-8' }],
  ['/editor.css', { file: 'editor.css', contentType: 'text/css; charset=utf-8' }],
  ['/editor.js', { file: 'editor.js', contentType: 'text/javascript; charset=utf-8' }],
  ['/editor-core.js', { file: 'editor-core.js', contentType: 'text/javascript; charset=utf-8' }],
]);

export class PathTraversalError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PathTraversalError';
  }
}

/**
 * Resolve `relPath` strictly inside `rootDir`. Rejects absolute paths, drive prefixes,
 * null bytes, `..` traversal segments, and symlink escapes.
 */
export async function resolveSafePath(rootDir, relPath) {
  if (typeof relPath !== 'string' || relPath.trim() === '') {
    throw new PathTraversalError('路径不能为空');
  }
  if (relPath.includes('\0')) {
    throw new PathTraversalError('路径包含非法空字符');
  }
  const normalizedInput = relPath.replace(/\\/g, '/').trim();
  if (
    normalizedInput.startsWith('/') ||
    /^[a-zA-Z]:/.test(normalizedInput) ||
    path.isAbsolute(relPath)
  ) {
    throw new PathTraversalError('不允许使用绝对路径');
  }

  const segments = normalizedInput.split('/').filter((s) => s.length > 0 && s !== '.');
  if (segments.length === 0) {
    throw new PathTraversalError('无效的相对路径');
  }
  for (const seg of segments) {
    if (seg === '..' || seg.includes('..') && seg === '..') {
      throw new PathTraversalError('禁止路径穿越 (..)');
    }
  }

  const rootAbs = path.resolve(rootDir);
  let rootReal = rootAbs;
  try {
    rootReal = await fs.realpath(rootAbs);
  } catch {
    // Root might not exist yet in some test setups; fall back to resolved path.
  }

  const targetAbs = path.resolve(rootAbs, ...segments);
  const relFromRoot = path.relative(rootAbs, targetAbs);
  if (
    relFromRoot === '' ||
    relFromRoot.startsWith('..') ||
    path.isAbsolute(relFromRoot)
  ) {
    throw new PathTraversalError('目标路径超出根目录范围');
  }

  // Verify symlink containment on the deepest existing ancestor.
  let probe = targetAbs;
  while (true) {
    try {
      const probeReal = await fs.realpath(probe);
      const relReal = path.relative(rootReal, probeReal);
      if (relReal.startsWith('..') || path.isAbsolute(relReal)) {
        throw new PathTraversalError('符号链接目标超出根目录范围');
      }
      break;
    } catch (err) {
      if (err instanceof PathTraversalError) throw err;
      const parent = path.dirname(probe);
      if (parent === probe) break;
      probe = parent;
    }
  }

  return {
    absPath: targetAbs,
    relPosix: segments.join('/'),
    segments,
  };
}

export function formatBackupTimestamp(date = new Date()) {
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}-` +
    `${pad(date.getMilliseconds(), 3)}`
  );
}

export function isPngBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < PNG_SIGNATURE.length) return false;
  return buf.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE);
}

export function parseCheckOutput(stdout) {
  if (!stdout || typeof stdout !== 'string') return null;
  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const summaryLine = lines.find((l) => /^\[(PASS|FAIL)\]\s/.test(l));
  if (!summaryLine) return null;

  const passed = summaryLine.startsWith('[PASS]');
  const pickInt = (re) => {
    const m = summaryLine.match(re);
    return m ? Number.parseInt(m[1], 10) : null;
  };
  const colorsMatch = summaryLine.match(/\bcolors=(\d+)\/(\d+)/);
  const sizeMatch = summaryLine.match(/\bsize=(\d+)x(\d+)/);
  const bboxMatch = summaryLine.match(/\bbbox=(\d+)x(\d+)/);
  const orphanLine = lines.find((l) => l.startsWith('orphans:'));

  return {
    passed,
    size: sizeMatch ? [Number(sizeMatch[1]), Number(sizeMatch[2])] : null,
    bboxSize: bboxMatch ? [Number(bboxMatch[1]), Number(bboxMatch[2])] : null,
    baseline: pickInt(/\bbaseline=(-?\d+)/),
    nonBinaryAlphaPx: pickInt(/\bnon_binary_alpha_px=(\d+)/),
    orphanPx: pickInt(/\borphan_px=(\d+)/),
    colorCount: colorsMatch ? Number(colorsMatch[1]) : null,
    maxColors: colorsMatch ? Number(colorsMatch[2]) : null,
    components: pickInt(/\bcomponents=(\d+)/),
    orphansText: orphanLine ? orphanLine.replace(/^orphans:\s*/, '') : null,
  };
}

function spawnCommand(cmd, args, options = {}) {
  const { timeoutMs = 15000, cwd } = options;
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let finished = false;
    let timer = null;

    let child;
    try {
      child = spawn(cmd, args, {
        cwd,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      resolve({ exitCode: null, stdout: '', stderr: '', spawnError: err });
      return;
    }

    const done = (result) => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };

    timer = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      done({
        exitCode: null,
        stdout,
        stderr,
        spawnError: new Error(`检查超时（>${timeoutMs}ms）`),
      });
    }, timeoutMs);

    child.stdout?.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      done({ exitCode: null, stdout, stderr, spawnError: err });
    });
    child.on('close', (code) => {
      done({ exitCode: code, stdout, stderr, spawnError: null });
    });
  });
}

export async function runCheckScript({
  checkScript = DEFAULT_CHECK_SCRIPT,
  targetPath,
  pythonBin = process.env.PYTHON || 'python',
  timeoutMs = 15000,
}) {
  try {
    await fs.access(checkScript);
  } catch {
    const msg = `检查脚本不存在：${checkScript}`;
    return {
      ok: false,
      passed: false,
      exitCode: null,
      stdout: '',
      stderr: msg,
      output: msg,
      error: msg,
      parsed: null,
    };
  }

  try {
    await fs.access(targetPath);
  } catch {
    const msg = `待检查文件不存在：${targetPath}`;
    return {
      ok: false,
      passed: false,
      exitCode: null,
      stdout: '',
      stderr: msg,
      output: msg,
      error: msg,
      parsed: null,
    };
  }

  let run = await spawnCommand(pythonBin, [checkScript, targetPath], { timeoutMs });
  if (run.spawnError && run.spawnError.code === 'ENOENT' && pythonBin === 'python') {
    run = await spawnCommand('python3', [checkScript, targetPath], { timeoutMs });
  }

  if (run.spawnError) {
    const msg = `无法执行检查脚本（${pythonBin}）：${run.spawnError.message}`;
    return {
      ok: false,
      passed: false,
      exitCode: null,
      stdout: run.stdout,
      stderr: run.stderr || msg,
      output: [run.stdout, run.stderr, msg].filter(Boolean).join('\n').trim(),
      error: msg,
      parsed: null,
    };
  }

  const combined = [run.stdout.trim(), run.stderr.trim()].filter(Boolean).join('\n');
  const parsed = parseCheckOutput(run.stdout);

  if (!parsed && run.exitCode !== 0) {
    const errMsg = combined || `检查脚本异常退出（exit ${run.exitCode}）`;
    return {
      ok: false,
      passed: false,
      exitCode: run.exitCode,
      stdout: run.stdout,
      stderr: run.stderr,
      output: errMsg,
      error: errMsg,
      parsed: null,
    };
  }

  const passed = parsed ? parsed.passed : run.exitCode === 0;
  return {
    ok: true,
    passed,
    exitCode: run.exitCode,
    stdout: run.stdout,
    stderr: run.stderr,
    output: combined || (passed ? '[PASS]' : '[FAIL]'),
    error: null,
    parsed,
  };
}

export async function runSpeckleSummary({
  pxScript = DEFAULT_PX_SCRIPT,
  targetPath,
  pythonBin = process.env.PYTHON || 'python',
  timeoutMs = 20000,
}) {
  try {
    await fs.access(pxScript);
  } catch {
    const msg = `px.py 不存在：${pxScript}`;
    return {
      ok: false,
      count: null,
      items: [],
      output: msg,
      error: msg,
    };
  }

  try {
    await fs.access(targetPath);
  } catch {
    const msg = `待检文件不存在：${targetPath}`;
    return {
      ok: false,
      count: null,
      items: [],
      output: msg,
      error: msg,
    };
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-editor-speckle-'));
  const tmpPng = path.join(tmpDir, 'review.png');
  const tmpJson = path.join(tmpDir, 'report.json');
  try {
    const args = [pxScript, 'speckle', targetPath, '--out', tmpPng, '--json-out', tmpJson];
    let run = await spawnCommand(pythonBin, args, { timeoutMs });
    if (run.spawnError && run.spawnError.code === 'ENOENT' && pythonBin === 'python') {
      run = await spawnCommand('python3', args, { timeoutMs });
    }
    if (run.spawnError) {
      const msg = `无法执行 px.py speckle（${pythonBin}）：${run.spawnError.message}`;
      return { ok: false, count: null, items: [], output: msg, error: msg };
    }

    const combined = [run.stdout.trim(), run.stderr.trim()].filter(Boolean).join('\n');
    let report = null;
    try {
      const raw = await fs.readFile(tmpJson, 'utf8');
      report = JSON.parse(raw);
    } catch {
      report = null;
    }

    if (!report && run.exitCode !== 0) {
      const errMsg = combined || `px.py speckle 异常退出（exit ${run.exitCode}）`;
      return { ok: false, count: null, items: [], output: errMsg, error: errMsg };
    }

    const count = report && typeof report.count === 'number' ? report.count : 0;
    const items = Array.isArray(report?.items) ? report.items.slice(0, 20) : [];
    const lines = [`[SPECKLE] 剩余疑似杂色：${count} 个像素`];
    for (const it of items.slice(0, 8)) {
      lines.push(
        `  (${it.x}, ${it.y}) ${it.orig_hex} -> ${it.suggested_hex} (conf=${it.confidence})`
      );
    }
    if (count > 8) {
      lines.push(`  ... 其余 ${count - 8} 个`);
    }

    return {
      ok: true,
      count,
      items,
      output: lines.join('\n'),
      error: null,
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readRequestBody(req, maxBytes = MAX_UPLOAD_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let rejected = false;

    req.on('data', (chunk) => {
      if (rejected) return;
      total += chunk.length;
      if (total > maxBytes) {
        rejected = true;
        reject(Object.assign(new Error('请求体过大'), { statusCode: 413 }));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!rejected) resolve(Buffer.concat(chunks));
    });
    req.on('error', (err) => {
      if (!rejected) reject(err);
    });
  });
}

function guessContentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.png':
      return 'image/png';
    case '.json':
      return 'application/json; charset=utf-8';
    case '.txt':
      return 'text/plain; charset=utf-8';
    case '.webp':
      return 'image/webp';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    default:
      return 'application/octet-stream';
  }
}

export function createEditorServer(options = {}) {
  let rootDir = path.resolve(options.rootDir || DEFAULT_ROOT);
  let manifestRelOverride = null;
  if (options.manifestPath) {
    const manifestAbs = path.resolve(options.manifestPath);
    if (!options.rootDir) {
      const mDir = path.dirname(manifestAbs);
      rootDir = path.basename(mDir) === 'edit' ? path.dirname(mDir) : mDir;
    }
    manifestRelOverride = path.relative(rootDir, manifestAbs).replace(/\\/g, '/');
  }

  const checkScript = path.resolve(options.checkScript || DEFAULT_CHECK_SCRIPT);
  const pxScript = path.resolve(options.pxScript || DEFAULT_PX_SCRIPT);
  const pythonBin = options.pythonBin || process.env.PYTHON || 'python';
  const staticDir = options.staticDir || __dirname;
  let lastBackupStamp = '';
  let backupSeq = 0;

  function nextBackupTimestamp() {
    const stamp = formatBackupTimestamp(new Date());
    if (stamp === lastBackupStamp) {
      backupSeq += 1;
      return `${stamp}-${backupSeq}`;
    }
    lastBackupStamp = stamp;
    backupSeq = 0;
    return stamp;
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
      const pathname = url.pathname;

      // 1. Static editor UI assets
      if (req.method === 'GET' && STATIC_FILES.has(pathname)) {
        const entry = STATIC_FILES.get(pathname);
        const content = await fs.readFile(path.join(staticDir, entry.file));
        res.writeHead(200, {
          'Content-Type': entry.contentType,
          'Cache-Control': 'no-store',
          'Content-Length': content.length,
        });
        res.end(content);
        return;
      }

      // 2. GET /api/manifest -> explicit --manifest, or <root>/edit/manifest.json, or <root>/manifest.json
      if (req.method === 'GET' && pathname === '/api/manifest') {
        const candidates = manifestRelOverride
          ? [manifestRelOverride]
          : ['edit/manifest.json', 'manifest.json'];
        let raw = null;
        let lastAbs = null;
        for (const cand of candidates) {
          const safe = await resolveSafePath(rootDir, cand);
          lastAbs = safe.absPath;
          try {
            raw = await fs.readFile(safe.absPath, 'utf8');
            break;
          } catch (err) {
            if (err.code === 'ENOENT') continue;
            throw err;
          }
        }
        if (raw === null) {
          sendJson(res, 404, {
            error: `未找到清单文件：${lastAbs}`,
            hint: '请确认 --root 目录中包含 edit/manifest.json 或 manifest.json，或使用 --manifest 指定清单路径',
          });
          return;
        }
        let parsed;
        try {
          parsed = JSON.parse(raw);
        } catch (err) {
          sendJson(res, 500, { error: `manifest.json 解析失败：${err.message}` });
          return;
        }
        sendJson(res, 200, parsed);
        return;
      }

      // 3. GET /api/file?path=<relPath>
      if (req.method === 'GET' && pathname === '/api/file') {
        const relPath = url.searchParams.get('path') || '';
        const safe = await resolveSafePath(rootDir, relPath);
        let data;
        try {
          const stat = await fs.stat(safe.absPath);
          if (!stat.isFile()) {
            sendJson(res, 404, { error: `不是有效文件：${safe.relPosix}` });
            return;
          }
          data = await fs.readFile(safe.absPath);
        } catch (err) {
          if (err.code === 'ENOENT') {
            sendJson(res, 404, { error: `文件不存在：${safe.relPosix}` });
            return;
          }
          throw err;
        }
        res.writeHead(200, {
          'Content-Type': guessContentType(safe.absPath),
          'Cache-Control': 'no-store',
          'Content-Length': data.length,
        });
        res.end(data);
        return;
      }

      // 4. POST /api/save?path=<relPath> (raw PNG bytes)
      if (req.method === 'POST' && pathname === '/api/save') {
        const relPath = url.searchParams.get('path') || '';
        const safe = await resolveSafePath(rootDir, relPath);
        if (safe.segments[0] === '_backup') {
          sendJson(res, 403, { error: '禁止直接覆写 _backup 备份目录' });
          return;
        }
        if (safe.relPosix.toLowerCase().endsWith('.orig.png')) {
          sendJson(res, 403, { error: '禁止覆写只读原图 (.orig.png)' });
          return;
        }

        const body = await readRequestBody(req);
        if (!isPngBuffer(body)) {
          sendJson(res, 400, { error: '无效的 PNG 文件数据' });
          return;
        }

        let backupRelPath = null;
        try {
          const stat = await fs.stat(safe.absPath);
          if (stat.isFile()) {
            const stamp = nextBackupTimestamp();
            const backupSafe = await resolveSafePath(
              rootDir,
              `_backup/${stamp}/${safe.relPosix}`
            );
            await fs.mkdir(path.dirname(backupSafe.absPath), { recursive: true });
            await fs.copyFile(safe.absPath, backupSafe.absPath);
            backupRelPath = backupSafe.relPosix;
          }
        } catch (err) {
          if (err.code !== 'ENOENT') throw err;
        }

        await fs.mkdir(path.dirname(safe.absPath), { recursive: true });
        const tmpPath = `${safe.absPath}.tmp-${process.pid}-${Date.now()}`;
        await fs.writeFile(tmpPath, body);
        try {
          await fs.rename(tmpPath, safe.absPath);
        } catch {
          await fs.writeFile(safe.absPath, body);
          await fs.unlink(tmpPath).catch(() => {});
        }

        sendJson(res, 200, {
          ok: true,
          path: safe.relPosix,
          backupPath: backupRelPath,
          bytes: body.length,
        });
        return;
      }

      // 5. POST /api/check (JSON { path } or ?path=...)
      if (req.method === 'POST' && pathname === '/api/check') {
        let relPath = url.searchParams.get('path') || '';
        if (!relPath) {
          const body = await readRequestBody(req, 64 * 1024);
          if (body.length > 0) {
            try {
              const parsed = JSON.parse(body.toString('utf8'));
              if (parsed && typeof parsed.path === 'string') {
                relPath = parsed.path;
              }
            } catch {
              sendJson(res, 400, { ok: false, error: '请求体 JSON 格式错误' });
              return;
            }
          }
        }

        const safe = await resolveSafePath(rootDir, relPath);
        const result = await runCheckScript({
          checkScript,
          targetPath: safe.absPath,
          pythonBin,
        });
        sendJson(res, 200, { path: safe.relPosix, ...result });
        return;
      }

      // 6. POST /api/speckle (JSON { path } or ?path=...)
      if (req.method === 'POST' && pathname === '/api/speckle') {
        let relPath = url.searchParams.get('path') || '';
        if (!relPath) {
          const body = await readRequestBody(req, 64 * 1024);
          if (body.length > 0) {
            try {
              const parsed = JSON.parse(body.toString('utf8'));
              if (parsed && typeof parsed.path === 'string') {
                relPath = parsed.path;
              }
            } catch {
              sendJson(res, 400, { ok: false, error: '请求体 JSON 格式错误' });
              return;
            }
          }
        }

        const safe = await resolveSafePath(rootDir, relPath);
        const result = await runSpeckleSummary({
          pxScript,
          targetPath: safe.absPath,
          pythonBin,
        });
        sendJson(res, 200, { path: safe.relPosix, ...result });
        return;
      }

      sendJson(res, 404, { error: `未知接口：${req.method} ${pathname}` });
    } catch (err) {
      if (err instanceof PathTraversalError) {
        sendJson(res, 403, { error: err.message });
        return;
      }
      if (err && err.statusCode) {
        sendJson(res, err.statusCode, { error: err.message });
        return;
      }
      sendJson(res, 500, { error: `服务器内部错误：${err?.message || String(err)}` });
    }
  });

  return server;
}

function openBrowser(url) {
  try {
    let child;
    if (process.platform === 'win32') {
      child = spawn('cmd', ['/c', 'start', '', url], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
    } else if (process.platform === 'darwin') {
      child = spawn('open', [url], { detached: true, stdio: 'ignore' });
    } else {
      child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
    }
    child.unref();
  } catch {
    // Non-fatal: user can still open URL manually.
  }
}

export function parseCliArgs(argv) {
  const opts = {
    rootDir: DEFAULT_ROOT,
    hasExplicitRoot: false,
    manifestPath: null,
    port: DEFAULT_PORT,
    checkScript: DEFAULT_CHECK_SCRIPT,
    pxScript: DEFAULT_PX_SCRIPT,
    open: true,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root' && argv[i + 1]) {
      opts.rootDir = path.resolve(argv[++i]);
      opts.hasExplicitRoot = true;
    } else if (arg.startsWith('--root=')) {
      opts.rootDir = path.resolve(arg.slice('--root='.length));
      opts.hasExplicitRoot = true;
    } else if (arg === '--manifest' && argv[i + 1]) {
      opts.manifestPath = path.resolve(argv[++i]);
    } else if (arg.startsWith('--manifest=')) {
      opts.manifestPath = path.resolve(arg.slice('--manifest='.length));
    } else if (arg === '--port' && argv[i + 1]) {
      opts.port = Number.parseInt(argv[++i], 10);
    } else if (arg.startsWith('--port=')) {
      opts.port = Number.parseInt(arg.slice('--port='.length), 10);
    } else if (arg === '--check-script' && argv[i + 1]) {
      opts.checkScript = path.resolve(argv[++i]);
    } else if (arg === '--px-script' && argv[i + 1]) {
      opts.pxScript = path.resolve(argv[++i]);
    } else if (arg === '--no-open') {
      opts.open = false;
    } else if (arg === '-h' || arg === '--help') {
      opts.help = true;
    }
  }

  if (opts.manifestPath && !opts.hasExplicitRoot) {
    const mDir = path.dirname(opts.manifestPath);
    opts.rootDir = path.basename(mDir) === 'edit' ? path.dirname(mDir) : mDir;
  }
  return opts;
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMain) {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      [
        '氖猫像素精灵编辑器服务',
        '用法：node art/tools/editor/server.mjs [选项]',
        '  --root <路径>          指定素材根目录（默认：仓库内 art/source，自动查找 edit/manifest.json 或 manifest.json）',
        '  --manifest <路径>      直接指定 manifest.json 路径（自动推导根目录）',
        '  --port <端口>          监听端口（默认：47950，仅绑定 127.0.0.1）',
        '  --check-script <路径>  指定 check.py 路径（默认：art/tools/check.py）',
        '  --px-script <路径>     指定 px.py 路径（默认：art/tools/px.py）',
        '  --no-open              启动后不自动打开浏览器',
      ].join('\n')
    );
    process.exit(0);
  }

  const server = createEditorServer({
    rootDir: opts.hasExplicitRoot ? opts.rootDir : opts.manifestPath ? undefined : opts.rootDir,
    manifestPath: opts.manifestPath,
    checkScript: opts.checkScript,
    pxScript: opts.pxScript,
  });

  server.listen(opts.port, DEFAULT_HOST, () => {
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : opts.port;
    const url = `http://${DEFAULT_HOST}:${port}/`;
    console.log(`氖猫像素编辑器已启动：${url}`);
    console.log(`素材根目录：${opts.rootDir}`);
    if (opts.open) {
      openBrowser(url);
    }
  });

  server.on('error', (err) => {
    console.error(`启动失败：${err.message}`);
    process.exit(1);
  });
}
