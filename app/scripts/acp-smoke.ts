import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Allow Node 24 native TS execution to resolve TS files imported with `.js` specifiers.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      specifier.endsWith('.js') &&
      context.parentURL?.startsWith('file:')
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const candidateTs = path.resolve(parentDir, specifier.slice(0, -3) + '.ts');
      if (fs.existsSync(candidateTs)) {
        return { url: pathToFileURL(candidateTs).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const { AcpManager } = await import('../src/main/acp/manager.js');
const { JsonRpcPeer } = await import('../src/main/acp/rpc.js');
const { SessionRegistry } = await import('../src/main/registry.js');

const tmpCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mascot-acp-smoke-'));
const createdSessionIds: string[] = [];

console.log('[smoke] temp cwd:', tmpCwd);

const registry = new SessionRegistry();
const manager = new AcpManager({
  registry,
  homeDir: tmpCwd,
});

try {
  // 1. Basic hosted conversation -> PONG
  console.log('\n=== Test 1: hosted session PONG ===');
  const chunks1: string[] = [];
  const id1 = await manager.newHosted(
    tmpCwd,
    '请只回复 PONG，不要使用任何工具。',
    { onChunk: (c) => chunks1.push(c) },
  );
  createdSessionIds.push(id1);
  const reply1 = chunks1.join('').trim();
  console.log('[Test 1] sessionId:', id1);
  console.log('[Test 1] title:', registry.get(id1)?.title);
  console.log('[Test 1] reply:', JSON.stringify(reply1));
  console.log('[Test 1] contains PONG:', reply1.includes('PONG'));

  // 2. System prompt append via _meta.antigravity.systemPrompt.append
  console.log('\n=== Test 2: _meta.antigravity.systemPrompt.append (喵 persona) ===');
  const chunks2: string[] = [];
  const id2 = await manager.newHosted(
    tmpCwd,
    '请用两句话简单打个招呼，不要使用任何工具。',
    {
      systemPromptAppend:
        '你是氖猫桌宠。严格遵守：你回复的每一句话结尾都必须加上「喵」字！绝对不能漏掉「喵」。',
      onChunk: (c) => chunks2.push(c),
    },
  );
  createdSessionIds.push(id2);
  const reply2 = chunks2.join('').trim();
  console.log('[Test 2] sessionId:', id2);
  console.log('[Test 2] title:', registry.get(id2)?.title);
  console.log('[Test 2] reply:', JSON.stringify(reply2));
  console.log('[Test 2] contains 喵:', reply2.includes('喵'));

  manager.dispose();

  // 3. Probe permission request shape with a raw JsonRpcPeer (run a harmless command)
  console.log('\n=== Test 3: permission request probe (raw JsonRpcPeer) ===');
  const child = spawn('agy acp', {
    shell: true,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const peer = new JsonRpcPeer(child.stdin!, child.stdout!);
  const permRequests: unknown[] = [];
  const updateTypes = new Set<string>();
  const toolUpdates: unknown[] = [];

  peer.onNotification('session/update', (params: unknown) => {
    const p = params as { update?: { sessionUpdate?: string } };
    const t = p?.update?.sessionUpdate;
    if (t) updateTypes.add(t);
    if (t && t.includes('tool')) {
      toolUpdates.push(p.update);
    }
  });

  peer.onRequest('session/request_permission', (params: unknown) => {
    permRequests.push(params);
    console.log('[Test 3] RECEIVED session/request_permission:', JSON.stringify(params, null, 2));
    const p = params as { options?: Array<{ optionId: string; kind: string }> };
    const rejectOpt =
      p?.options?.find((o) => o.kind.includes('reject')) ??
      p?.options?.find((o) => o.kind.includes('allow'));
    if (rejectOpt) {
      return { outcome: { outcome: 'selected', optionId: rejectOpt.optionId } };
    }
    return { outcome: { outcome: 'cancelled' } };
  });

  try {
    await peer.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      },
      clientInfo: { name: 'agy-mascot-smoke', version: '0.1.0' },
    });

    const newRes = await peer.request<{
      sessionId: string;
      modes?: { currentModeId?: string; availableModes?: unknown[] };
    }>('session/new', {
      cwd: tmpCwd,
      mcpServers: [],
    });
    const id3 = newRes.sessionId;
    createdSessionIds.push(id3);
    console.log('[Test 3] sessionId:', id3, 'currentModeId:', newRes.modes?.currentModeId);

    const promptRes = await peer.request('session/prompt', {
      sessionId: id3,
      prompt: [
        {
          type: 'text',
          text: '请使用命令行工具执行一次 `echo ACP_SMOKE_CMD`，然后只回复 DONE。',
        },
      ],
    });
    console.log('[Test 3] promptResult:', JSON.stringify(promptRes));
    console.log('[Test 3] updateTypes:', Array.from(updateTypes));
    console.log('[Test 3] toolUpdates:', JSON.stringify(toolUpdates.slice(0, 6), null, 2));
    console.log('[Test 3] permRequests count:', permRequests.length);
  } finally {
    peer.close(new Error('smoke done'));
    child.stdin?.end();
    child.kill();
  }
} finally {
  manager.dispose();
  fs.rmSync(tmpCwd, { recursive: true, force: true });
  console.log('\n=== Created session IDs (clean ONLY these) ===');
  console.log(createdSessionIds.join(' '));
}
