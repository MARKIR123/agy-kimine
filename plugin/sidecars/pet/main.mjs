import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { post } from '../../scripts/local.mjs';

const run = promisify(execFile);
const knock = '[pet] knock. If no new content follows, reply only with 。';
const options = { windowsHide: true, timeout: 15000 };

async function locate() {
  const { stdout } = await run(process.platform === 'win32' ? 'where' : 'which', ['agentapi'], options);
  return stdout.split(/\r?\n/)[0].trim();
}

export async function pollOnce(dir, find = locate) {
  const job = await post('/sidecar/next', {}, 30000, dir);
  if (!job) return;
  const { id, conversationId } = job;
  let ok = false;
  if (typeof conversationId === 'string' && /^[0-9a-f-]{36}$/i.test(conversationId)) {
    try {
      const file = await find();
      if (/\.(bat|cmd)$/i.test(file)) {
        if (/["%\r\n]/.test(file)) throw Error();
        const command = '""' + file + '" send-message ' + conversationId + ' "' + knock + '""';
        await run('cmd.exe', ['/d', '/c', command], { ...options, windowsVerbatimArguments: true });
      } else {
        await run(file, ['send-message', conversationId, knock], options);
      }
      ok = true;
    } catch { /* 不转发命令输出。 */ }
  }
  await post('/sidecar/result', { id, ok }, 3000, dir);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (;;) {
    try { await pollOnce(); }
    catch { await delay(2000); }
  }
}
