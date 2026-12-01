import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hookReply, toBridgeEvent } from './bridge-core.mjs';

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

/**
 * Reads ~/.agy-mascot/server.json if present and valid.
 * @returns {{ port: number, token: string } | null}
 */
function readServerInfo() {
  try {
    const infoPath = path.join(os.homedir(), '.agy-mascot', 'server.json');
    const raw = fs.readFileSync(infoPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof parsed.port === 'number' &&
      Number.isInteger(parsed.port) &&
      parsed.port > 0 &&
      parsed.port <= 65535 &&
      typeof parsed.token === 'string' &&
      parsed.token.length > 0
    ) {
      return { port: parsed.port, token: parsed.token };
    }
  } catch {
    // Missing or unreadable server.json -> silent no-op
  }
  return null;
}

/**
 * Reads ~/.agy-mascot/brain.json if present and valid.
 * @returns {string | null}
 */
function readBrainId() {
  try {
    const brainPath = path.join(os.homedir(), '.agy-mascot', 'brain.json');
    const raw = fs.readFileSync(brainPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof parsed.sessionId === 'string' &&
      parsed.sessionId.trim().length > 0
    ) {
      return parsed.sessionId.trim();
    }
  } catch {
    // Missing or unreadable brain.json -> no brain session guard
  }
  return null;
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
  const serverInfo = event ? readServerInfo() : null;

  if (event && serverInfo) {
    try {
      await fetch(`http://127.0.0.1:${serverInfo.port}/hook`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-agy-mascot-token': serverInfo.token,
        },
        body: JSON.stringify(event),
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      });
    } catch {
      // Swallow all network and timeout errors so hooks never block Antigravity
    }
  }

  const brainId = ev === 'PreToolUse' && payload ? readBrainId() : null;
  const reply = JSON.stringify(hookReply(ev, payload, brainId)) + '\n';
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
