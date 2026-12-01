#!/usr/bin/env node
/**
 * Scripted fake BridgeEvent feeder for manual verification of agy-mascot UI.
 *
 * Reads ~/.agy-mascot/server.json and POSTs 3 scripted fake sessions to /hook:
 *   1. fake-done-1  (desktop)      -> working -> done (mini cat runs to report)
 *   2. fake-error-2 (external-cli) -> working -> error (shocked then reports)
 *   3. fake-wait-3  (desktop)      -> PreToolUse(run_command) backdated 35s -> maybe-waiting
 *
 * Note: Hosted session ACP `session/request_permission` requests originate from
 * AcpManager over JSON-RPC rather than /hook, so permission approval cards are
 * covered by unit tests (test/ui-logic.test.ts & test/ui-dom.test.ts) instead.
 *
 * Usage:
 *   node scripts/fake-events.mjs            # send 3 scripted sessions
 *   node scripts/fake-events.mjs --overflow # also add 5 extra sessions to show "+2" overflow badge
 *   node scripts/fake-events.mjs --fast     # minimal delay between events
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = new Set(process.argv.slice(2));
const fast = args.has('--fast');
const withOverflow = args.has('--overflow');

const infoPath = path.join(os.homedir(), '.agy-mascot', 'server.json');

function readServerInfo() {
  if (!fs.existsSync(infoPath)) {
    throw new Error(
      `找不到 ${infoPath}，请先启动桌宠（cd app && npm run dev）。`,
    );
  }
  const raw = fs.readFileSync(infoPath, 'utf8');
  const info = JSON.parse(raw);
  if (!info || typeof info.port !== 'number' || typeof info.token !== 'string') {
    throw new Error(`无效的 server.json：${infoPath}`);
  }
  return info;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function postHook(info, event) {
  const res = await fetch(`http://127.0.0.1:${info.port}/hook`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-agy-mascot-token': info.token,
    },
    body: JSON.stringify(event),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`POST /hook 失败 (${res.status}): ${text}`);
  }
}

async function main() {
  const info = readServerInfo();
  const pause = fast ? 120 : 750;
  const now = () => Date.now();

  console.log(
    `[fake-events] 目标状态服务: http://127.0.0.1:${info.port}/hook (pid=${info.pid})`,
  );

  // 1. Desktop session -> working -> done
  const s1 = 'fake-done-1';
  await postHook(info, {
    ev: 'SessionStart',
    conversationId: s1,
    t: now(),
    store: 'desktop',
    lastUserInput: '子代理A：重构渲染管线',
  });
  await postHook(info, {
    ev: 'PreToolUse',
    conversationId: s1,
    t: now(),
    store: 'desktop',
    tool: { id: 't1', name: 'read_file', label: '读 server.mjs' },
  });
  console.log('[fake-events] 1/3 fake-done-1 (desktop): working');
  await sleep(pause);

  await postHook(info, {
    ev: 'PostToolUse',
    conversationId: s1,
    t: now(),
    store: 'desktop',
    tool: { id: 't1', name: 'read_file', label: '任务完成，全部测试通过' },
  });
  await postHook(info, {
    ev: 'Stop',
    conversationId: s1,
    t: now(),
    store: 'desktop',
    fullyIdle: true,
  });
  console.log('[fake-events] 1/3 fake-done-1 (desktop): done');
  await sleep(pause);

  // 2. External CLI session -> working -> error
  const s2 = 'fake-error-2';
  await postHook(info, {
    ev: 'SessionStart',
    conversationId: s2,
    t: now(),
    store: 'cli',
    lastUserInput: '子代理B：运行单元测试',
  });
  await postHook(info, {
    ev: 'PreToolUse',
    conversationId: s2,
    t: now(),
    store: 'cli',
    tool: { id: 't2', name: 'run_command', label: '运行 vitest' },
  });
  console.log('[fake-events] 2/3 fake-error-2 (external-cli): working');
  await sleep(pause);

  await postHook(info, {
    ev: 'Stop',
    conversationId: s2,
    t: now(),
    store: 'cli',
    error: '测试仍然失败：3 个用例未通过',
    terminationReason: 'error',
  });
  console.log('[fake-events] 2/3 fake-error-2 (external-cli): error');
  await sleep(pause);

  // 3. Desktop session -> PreToolUse(run_command) backdated 35s -> maybe-waiting on next tick
  const s3 = 'fake-wait-3';
  const backdated = now() - 35_000;
  await postHook(info, {
    ev: 'SessionStart',
    conversationId: s3,
    t: backdated,
    store: 'desktop',
    lastUserInput: '子代理C：部署预览环境',
  });
  await postHook(info, {
    ev: 'PreToolUse',
    conversationId: s3,
    t: backdated,
    store: 'desktop',
    tool: { id: 't3', name: 'run_command', label: '运行 npm run deploy' },
  });
  console.log(
    '[fake-events] 3/3 fake-wait-3 (desktop): PreToolUse(run_command) 已回溯 35s，1 秒内转为 maybe-waiting',
  );

  if (withOverflow) {
    for (let i = 4; i <= 8; i++) {
      const id = `fake-extra-${i}`;
      await postHook(info, {
        ev: 'SessionStart',
        conversationId: id,
        t: now(),
        store: i % 2 === 0 ? 'cli' : 'desktop',
        lastUserInput: `子代理${i}：后台巡检任务`,
      });
      await postHook(info, {
        ev: 'PreToolUse',
        conversationId: id,
        t: now(),
        store: i % 2 === 0 ? 'cli' : 'desktop',
        tool: { id: `te-${i}`, name: 'read_file', label: `读模块 ${i}.ts` },
      });
    }
    console.log('[fake-events] --overflow: 已追加 5 个会话（共 8 个，触发 +2 溢出牌子）');
  }

  console.log(
    '[fake-events] 完成。提示：hosted 对话的 ACP 权限请求无法经由 /hook 模拟，已在单元测试覆盖。',
  );
}

main().catch((err) => {
  console.error('[fake-events] 出错:', err instanceof Error ? err.message : err);
  process.exit(1);
});
