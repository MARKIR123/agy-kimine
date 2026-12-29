import { hookReply, isMain, toBridgeEvent } from './bridge-core.mjs';
import { readData, post } from './local.mjs';

const STDIN_TIMEOUT_MS = 1000;
const HTTP_TIMEOUT_MS = 300;

/**
 * Reads all of stdin with a fallback timeout, resolving at most once.
 * @param {number} timeoutMs
 * @returns {Promise<string>}
 */
function readStdin(timeoutMs = STDIN_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let settled = false;
    let chunks = '';

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.stdin.removeListener('data', onData);
      process.stdin.removeListener('end', onEnd);
      process.stdin.removeListener('error', onError);
      process.stdin.pause();
      resolve(chunks);
    };

    const onData = (chunk) => {
      chunks += chunk;
    };
    const onEnd = () => finish();
    const onError = () => finish();

    const timer = setTimeout(finish, timeoutMs);
    timer.unref?.();

    process.stdin.setEncoding('utf8');
    process.stdin.on('data', onData);
    process.stdin.on('end', onEnd);
    process.stdin.on('error', onError);
    process.stdin.resume();
  });
}

async function main() {
  const started = performance.now();
  const ev = process.argv[2] || '';
  const raw = await readStdin(STDIN_TIMEOUT_MS);

  let payload = null;
  if (raw.trim().length > 0) {
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = null;
    }
  }

  const event = toBridgeEvent(ev, payload, Date.now());
  const mainId = readData('main-session.json')?.conversationId;
  const brainId = ev === 'PreToolUse' ? readData('brain.json')?.sessionId : null;
  let injectSteps;
  if (event) {
    const mainHook = ev === 'PreInvocation' && isMain(payload, mainId);
    const timeout = mainHook ? 850 : HTTP_TIMEOUT_MS;
    const remaining = Math.floor(timeout - (performance.now() - started));
    try {
      if (remaining > 0) {
        const response = await post('/hook', event, remaining);
        if (mainHook && readData('main-session.json')?.conversationId === mainId) {
          injectSteps = response?.injectSteps;
        }
      }
    } catch { /* 桌宠离线或超时，保留默认回复。 */ }
  }

  const reply = JSON.stringify(hookReply(ev, payload, { brainId, mainId, injectSteps })) + '\n';
  process.stdout.write(reply, () => {
    process.exit(0);
  });
}

main().catch(() => {
  const ev = process.argv[2] || '';
  const reply = JSON.stringify(hookReply(ev)) + '\n';
  process.stdout.write(reply, () => {
    process.exit(0);
  });
});
