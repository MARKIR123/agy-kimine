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
  let injectSteps;
  if (event) {
    // 主会话丢了 PreInvocation 就送不进消息，丢了 Stop 就收不到回复，
    // 带 memoryCall 的 PreToolUse 丢了授权会 403，这些多等一会儿。
    const main = isMain(payload, mainId);
    if (!main) delete event.memoryCall;
    const needsLongTimeout = ev === 'PreInvocation' || ev === 'Stop' ||
      (ev === 'PreToolUse' && Boolean(event.memoryCall));
    const timeout = event.bindCall || (main && needsLongTimeout) ? 850 : HTTP_TIMEOUT_MS;
    try {
      const response = await post('/hook', event, timeout);
      if (main && ev === 'PreInvocation' && readData('main-session.json')?.conversationId === mainId) {
        injectSteps = response?.injectSteps;
      }
    } catch (error) {
      // A direct bind can arrive before the desktop process. Never install
      // here: summon returns consent if the runtime is missing.
      if(event.bindCall && (error.code==='ENOENT' || error.cause?.code==='ECONNREFUSED')){
        const {manage}=await import('./install.mjs');
        const ready=await manage('summon');
        if(ready.state==='running')await post('/hook',event,850);
      }
      if(main && ev==='PreInvocation' && event.store==='desktop' &&
         (error.code==='ENOENT' || error.cause?.code==='ECONNREFUSED')){
        try{
          const {submit}=await import('./auto-start.mjs');
          submit(event);
        }catch{ /* Never interfere with the original conversation. */ }
      }
    }
  }

  const reply = JSON.stringify(hookReply(ev, payload, { mainId, injectSteps })) + '\n';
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
