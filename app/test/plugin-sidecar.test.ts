import { it, expect } from 'vitest';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { pollOnce } from '../../plugin/sidecars/pet/main.mjs';

it('executes only the fake program with fixed args and reloads server info', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fake pet '));
  const win = process.platform === 'win32';
  const exe = join(dir, win ? 'agentapi.bat' : 'agentapi');
  const log = join(dir, 'args');
  // 让子进程记录实际 argv，避免 cmd 重定向按本机代码页转码。
  writeFileSync(join(dir, 'record.cjs'),
    "require('fs').appendFileSync(require('path').join(__dirname,'args'),JSON.stringify(process.argv.slice(2)))");
  writeFileSync(exe, win ? '@echo off\r\n"' + process.execPath + '" "%~dp0record.cjs" %*\r\n'
    : '#!/bin/sh\n"' + process.execPath + '" "' + join(dir, 'record.cjs') + '" "$@"\n', { mode: 0o700 });
  const id = '12345678-1234-abcd-1234-123456789012';
  const results: unknown[] = [];
  try {
    for (const conversationId of [id, 'bad&command']) {
      const server = createServer((req, res) => {
        if (req.headers['x-agy-mascot-token'] !== 'test') return res.writeHead(401).end();
        let data = '';
        req.on('data', chunk => { data += chunk; });
        req.on('end', () => {
          if (req.url === '/sidecar/next') return res.end(JSON.stringify({ id: 'k', conversationId, text: 'ignore' }));
          results.push(JSON.parse(data));
          res.writeHead(204).end();
        });
      });
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
      try {
        const port = (server.address() as import('node:net').AddressInfo).port;
        writeFileSync(join(dir, 'server.json'), JSON.stringify({ port, token: 'test' }));
        await pollOnce(dir, async () => exe);
      } finally { server.close(); }
    }
    expect(results).toMatchObject([{ id: 'k', ok: true }, { id: 'k', ok: false }]);
    expect(JSON.parse(readFileSync(log, 'utf8'))).toEqual(['send-message', id,
      '[pet] knock. If no new content follows, reply only with 。']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
