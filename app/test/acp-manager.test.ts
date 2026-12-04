import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AcpManager, NotCommandableError } from '../src/main/acp/manager.js';
import { SessionRegistry } from '../src/main/registry.js';
import { MASCOT_DATA_DIR } from '../src/shared/config.js';
import type { BrainDebugInfo, SessionView } from '../src/shared/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FAKE_AGENT_PATH = path.resolve(__dirname, 'fixtures/fake-agent.mjs');

const tempDirs: string[] = [];
const managers: AcpManager[] = [];
const TEST_TIMEOUT_MS = 15_000;

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

interface AgentLogEntry {
  pid: number;
  kind: string;
  method?: string;
  params?: Record<string, unknown>;
  sessionId?: string;
  response?: { outcome?: { outcome: string; optionId?: string } };
  env?: Record<string, string | undefined>;
}

function readAgentLog(logFile: string): AgentLogEntry[] {
  if (!fs.existsSync(logFile)) return [];
  return fs
    .readFileSync(logFile, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as AgentLogEntry);
}

function createManager(opts: {
  registry: SessionRegistry;
  homeDir?: string;
  logFile?: string;
  env?: NodeJS.ProcessEnv;
  onDebugUpdate?: (update: BrainDebugInfo) => void;
  onStderrIssue?: (message: string) => void;
}): AcpManager {
  if (opts.logFile) {
    process.env.FAKE_AGENT_LOG = opts.logFile;
  } else {
    delete process.env.FAKE_AGENT_LOG;
  }
  const manager = new AcpManager({
    command: process.execPath,
    args: [FAKE_AGENT_PATH],
    registry: opts.registry,
    mcpServer: {
      command: process.execPath,
      args: ['mcp/pet-tools.mjs'],
      env: { AGY_MASCOT_PORT: '47900', AGY_MASCOT_TOKEN: 'secret' },
    },
    homeDir: opts.homeDir,
    env: opts.env ? { ...process.env, ...opts.env } : undefined,
    onDebugUpdate: opts.onDebugUpdate,
    onStderrIssue: opts.onStderrIssue,
    restartGraceMs: 4_000,
    restartTimeoutMs: 10_000,
  });
  managers.push(manager);
  return manager;
}

async function waitFor<T>(fn: () => T | undefined, timeoutMs = 3000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = fn();
    if (val !== undefined) return val;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('Timed out waiting for condition');
}

afterEach(() => {
  while (managers.length > 0) {
    managers.pop()?.dispose();
  }
  delete process.env.FAKE_AGENT_LOG;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

describe('AcpManager', () => {
  it('collects non-json stdout and stderr lines into a 500-line ring', async () => {
    const manager = createManager({
      registry: new SessionRegistry(),
      homeDir: makeTempDir('agy-acp-home-'),
      env: { FAKE_AGENT_DEBUG_OUTPUT: '1' },
    });
    await manager.ensureBrain('喵');
    const startupLogs = manager.getDebugInfo().logs;
    expect(startupLogs).toContainEqual(expect.objectContaining({ source: 'stdout', text: 'debug stdout' }));
    expect(startupLogs).toContainEqual(expect.objectContaining({ source: 'stdout', text: '{"diagnostic":true}' }));
    await manager.askBrain('DEBUG_FILL_RING', () => {});
    const logs = await waitFor(() => {
      const entries = manager.getDebugInfo().logs;
      return entries.some((line) => line.text === 'debug stderr 500') ? entries : undefined;
    });
    expect(logs).toHaveLength(500);
    expect(logs[0]).toMatchObject({ ts: expect.any(Number) });
    expect(logs).toContainEqual(expect.objectContaining({ source: 'stderr', text: 'debug stderr 500' }));
    expect(logs.some((line) => line.text === 'debug stderr 0')).toBe(false);
  });

  it('rpc summary never includes prompt or reply text', async () => {
    const manager = createManager({
      registry: new SessionRegistry(),
      homeDir: makeTempDir('agy-acp-home-'),
    });
    await manager.ensureBrain('喵');
    await manager.askBrain('private prompt', () => {});
    await expect(manager.askBrain('DEBUG_RPC_ERROR', () => {})).rejects.toThrow('Verification Required');
    const { logs, lastError } = manager.getDebugInfo();
    const entries = logs.flatMap((line) => line.rpc ? [line.rpc] : []);
    expect(entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ direction: 'send', method: 'session/prompt', id: expect.any(Number), error: false }),
      expect.objectContaining({ direction: 'receive', method: 'session/update', id: null, error: false }),
      expect.objectContaining({ direction: 'receive', method: 'session/prompt', id: expect.any(Number), error: true, errorMessage: 'Verification Required' }),
    ]));
    expect(JSON.stringify(logs)).not.toMatch(/private prompt|part1:|part2/);
    expect(lastError).toBe('Verification Required');
  });

  it('restart kills the child and respawns on next request', async () => {
    const homeDir = makeTempDir('agy-acp-home-');
    const logFile = path.join(homeDir, 'agent.log');
    const manager = createManager({ registry: new SessionRegistry(), homeDir, logFile });
    const id = await manager.ensureBrain('喵');
    const oldPid = manager.getDebugInfo().pid!;
    expect(readAgentLog(logFile)[0]?.pid).toBe(oldPid);
    const restarted = manager.restart();
    expect(manager.restart()).toBe(restarted);
    await restarted;
    expect(manager.getDebugInfo()).toMatchObject({ status: 'exited', pid: oldPid, exitCode: 0 });
    expect(() => process.kill(oldPid, 0)).toThrow();
    expect(readAgentLog(logFile).filter(({ method }) => method === 'initialize')).toHaveLength(1);
    expect(await manager.ensureBrain('喵')).toBe(id);
    const newPid = manager.getDebugInfo().pid;
    expect(newPid).not.toBe(oldPid);
    expect(readAgentLog(logFile)).toContainEqual(expect.objectContaining({
      pid: newPid,
      method: 'session/load',
      params: expect.objectContaining({ sessionId: id }),
    }));
  }, TEST_TIMEOUT_MS);

  it('debug info exposes pid, start time and initialize response', async () => {
    const manager = createManager({
      registry: new SessionRegistry(),
      homeDir: makeTempDir('agy-acp-home-'),
    });
    expect(manager.getDebugInfo().status).toBe('not-started');
    const before = Date.now();
    await manager.ensureBrain('喵');
    const info = manager.getDebugInfo();
    expect(info).toMatchObject({
      status: 'running',
      commandLine: expect.stringContaining('fake-agent.mjs'),
      pid: expect.any(Number),
      exitCode: null,
      initializeResponse: {
        protocolVersion: 1,
        agentInfo: { name: 'Fake ACP Server', version: '0.1.0' },
        agentCapabilities: { loadSession: true },
        authMethods: [{ id: 'example', name: 'Example auth' }],
      },
    });
    expect(info.startedAt).toBeGreaterThanOrEqual(before);
    expect(info.startedAt).toBeLessThanOrEqual(Date.now());
  });

  it('account hint extracted from an email in stderr', async () => {
    const manager = createManager({
      registry: new SessionRegistry(),
      homeDir: makeTempDir('agy-acp-home-'),
      env: { FAKE_AGENT_ACCOUNT: 'cat+desk@example.test' },
    });
    await manager.ensureBrain('喵');
    expect(await waitFor(() => {
      const account = manager.getDebugInfo().accountHint;
      return account === 'cat+desk@example.test' ? account : undefined;
    })).toBe('cat+desk@example.test');
  });

  it('account hint unknown when none reported', async () => {
    const manager = createManager({
      registry: new SessionRegistry(),
      homeDir: makeTempDir('agy-acp-home-'),
    });
    await manager.ensureBrain('喵');
    expect(manager.getDebugInfo().accountHint).toBe('未知（agy 未报告）');
  });

  it('reports a stderr account issue split across writes', async () => {
    const onStderrIssue = vi.fn();
    const manager = createManager({
      registry: new SessionRegistry(),
      homeDir: makeTempDir('agy-acp-home-'),
      onStderrIssue,
    });
    await manager.ensureBrain('喵');
    await manager.askBrain('DEBUG_STDERR_ISSUE', () => {});
    await waitFor(() => onStderrIssue.mock.calls.length ? true : undefined);
    expect(onStderrIssue.mock.calls).toEqual([['Antigravity 额度用完了']]);
    expect(manager.getDebugInfo().logs).toContainEqual(expect.objectContaining({
      source: 'stderr', text: 'credits balance is too low',
    }));
  });

  it('batches debug log additions at most once per 500 ms', async () => {
    const updates: BrainDebugInfo[] = [];
    const manager = createManager({
      registry: new SessionRegistry(),
      homeDir: makeTempDir('agy-acp-home-'),
      onDebugUpdate: (update) => updates.push(update),
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await manager.ensureBrain('喵');
      await manager.askBrain('hello', () => {});
      vi.advanceTimersByTime(499);
      expect(updates).toHaveLength(0);
      vi.advanceTimersByTime(1);
      expect(updates).toHaveLength(1);
      expect(updates[0].logs).toEqual(manager.getDebugInfo().logs);

      await manager.askBrain('again', () => {});
      vi.advanceTimersByTime(499);
      expect(updates).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(updates).toHaveLength(2);
      expect(updates[1].logs.length).toBeGreaterThan(0);
      expect(updates[1].logs[0].seq).toBeGreaterThan(updates[0].revision);
    } finally {
      vi.useRealTimers();
    }
  });

  it('newHosted registers hosted session, sends prompt, assembles chunks, and updates title', async () => {
    const registry = new SessionRegistry();
    const registerSpy = vi.spyOn(registry, 'registerHosted');
    const setTitleSpy = vi.spyOn(registry, 'setTitle');
    const homeDir = makeTempDir('agy-acp-home-');
    const workDir = makeTempDir('agy-acp-cwd-');
    const manager = createManager({ registry, homeDir });

    const id = await manager.newHosted(workDir, 'SET_TITLE:Neon Task\nhello');

    expect(registerSpy).toHaveBeenCalledWith(id, 'hosted');
    expect(setTitleSpy).toHaveBeenCalledWith(id, 'Neon Task');
    expect(registry.get(id)?.source).toBe('hosted');
    expect(registry.get(id)?.title).toBe('Neon Task');
    expect(manager.getLastReply(id)).toBe('part1:part2(SET_TITLE:Neon Task\nhello)');
  });

  it('handles hosted session permission request via registry and answerPermission', async () => {
    const registry = new SessionRegistry();
    const setPermSpy = vi.spyOn(registry, 'setPermission');
    const homeDir = makeTempDir('agy-acp-home-');
    const workDir = makeTempDir('agy-acp-cwd-');
    const logFile = path.join(homeDir, 'agent.log');
    const manager = createManager({ registry, homeDir, logFile });

    const promptPromise = manager.newHosted(workDir, 'NEED_PERMISSION');

    const waitingView = await waitFor<SessionView>(() => {
      const { shown } = registry.visible();
      return shown.find((s) => s.permission !== undefined);
    });

    expect(waitingView.status).toBe('waiting');
    expect(waitingView.permission?.options.map((o) => o.optionId)).toContain('allow-once');

    manager.answerPermission(waitingView.id, 'allow-once');
    const id = await promptPromise;

    expect(id).toBe(waitingView.id);
    expect(setPermSpy).toHaveBeenLastCalledWith(id, undefined);
    expect(registry.get(id)?.permission).toBeUndefined();

    const logs = readAgentLog(logFile);
    const permLog = logs.find((e) => e.kind === 'permission_response');
    expect(permLog?.response).toEqual({
      outcome: { outcome: 'selected', optionId: 'allow-once' },
    });

    // Null optionId cancels permission.
    const cancelPrompt = manager.send(id, 'NEED_PERMISSION');
    await waitFor(() => registry.get(id)?.permission);
    manager.answerPermission(id, null);
    await cancelPrompt;
    expect(registry.get(id)?.permission).toBeUndefined();
    const cancelLogs = readAgentLog(logFile).filter((e) => e.kind === 'permission_response');
    expect(cancelLogs[cancelLogs.length - 1]?.response).toEqual({
      outcome: { outcome: 'cancelled' },
    });
  });

  it('isolates brain: auto-rejects non-pet tools without calling setPermission, allows pet-tools', async () => {
    const registry = new SessionRegistry();
    const setPermSpy = vi.spyOn(registry, 'setPermission');
    const homeDir = makeTempDir('agy-acp-home-');
    const logFile = path.join(homeDir, 'agent.log');
    const manager = createManager({ registry, homeDir, logFile });

    const brainId = await manager.ensureBrain('你是大氖猫总管，每句话结尾带喵。');
    expect(registry.get(brainId)?.source).toBe('brain');

    // Non-pet tool with reject option -> auto-reject
    const chunks1: string[] = [];
    await manager.askBrain('NEED_PERMISSION', (c) => chunks1.push(c));
    expect(chunks1.join('')).toContain('"optionId":"reject-once"');
    expect(setPermSpy).not.toHaveBeenCalled();

    // Non-pet tool with NO reject option -> auto-cancel
    const chunks2: string[] = [];
    await manager.askBrain('NEED_PERMISSION_NO_REJECT', (c) => chunks2.push(c));
    expect(chunks2.join('')).toContain('"outcome":"cancelled"');
    expect(setPermSpy).not.toHaveBeenCalled();

    // Pet-tools MCP tool -> auto-allow
    const chunks3: string[] = [];
    await manager.askBrain('NEED_PERMISSION_PET_TOOL', (c) => chunks3.push(c));
    expect(chunks3.join('')).toContain('"optionId":"allow-once"');
    expect(setPermSpy).not.toHaveBeenCalled();

    // Non-pet tool spoofing a pet tool name in title -> still auto-reject
    const chunksSpoof: string[] = [];
    await manager.askBrain('NEED_PERMISSION_SPOOF_TITLE', (c) => chunksSpoof.push(c));
    expect(chunksSpoof.join('')).toContain('"optionId":"reject-once"');
    expect(setPermSpy).not.toHaveBeenCalled();

    // Verify brain.json persisted and second manager uses session/load without leaking replayed history.
    const brainFile = path.join(homeDir, MASCOT_DATA_DIR, 'brain.json');
    expect(fs.existsSync(brainFile)).toBe(true);
    manager.dispose();

    const registry2 = new SessionRegistry();
    const manager2 = createManager({ registry: registry2, homeDir, logFile });
    const reloadedId = await manager2.ensureBrain('你是大氖猫总管，每句话结尾带喵。');
    expect(reloadedId).toBe(brainId);

    const chunks4: string[] = [];
    await manager2.askBrain('你好', (c) => chunks4.push(c));
    expect(chunks4.join('')).toBe('part1:part2(你好)');
    expect(chunks4.join('')).not.toContain('REPLAYED_HISTORY');

    const logs = readAgentLog(logFile);
    expect(logs.some((e) => e.kind === 'request' && e.method === 'session/new')).toBe(true);
    expect(logs.some((e) => e.kind === 'request' && e.method === 'session/load')).toBe(true);
  }, TEST_TIMEOUT_MS);

  it('throws NotCommandableError for non-hosted/non-brain session without calling fake agent', async () => {
    const registry = new SessionRegistry();
    registry.applyHook({
      ev: 'SessionStart',
      conversationId: 'some-desktop-id',
      t: 1000,
      store: 'desktop',
    });
    registry.applyHook({
      ev: 'SessionStart',
      conversationId: 'some-external-cli-id',
      t: 1001,
      store: 'cli',
    });
    const homeDir = makeTempDir('agy-acp-home-');
    const logFile = path.join(homeDir, 'agent.log');
    const manager = createManager({ registry, homeDir, logFile });

    await expect(manager.send('some-desktop-id', 'do something')).rejects.toThrow(
      NotCommandableError,
    );
    await expect(manager.send('some-external-cli-id', 'do something')).rejects.toThrow(
      NotCommandableError,
    );
    await expect(manager.send('unknown-id', 'do something')).rejects.toThrow(
      NotCommandableError,
    );

    const logs = readAgentLog(logFile);
    expect(logs.filter((e) => e.method?.startsWith('session/'))).toHaveLength(0);
  });

  it('marks hosted session as error on agent crash, then restarts and session/loads on next send', async () => {
    const registry = new SessionRegistry();
    const markErrorSpy = vi.spyOn(registry, 'markError');
    const homeDir = makeTempDir('agy-acp-home-');
    const workDir = makeTempDir('agy-acp-cwd-');
    const logFile = path.join(homeDir, 'agent.log');
    const manager = createManager({ registry, homeDir, logFile });

    const id = await manager.newHosted(workDir, 'initial hello');
    await expect(manager.send(id, 'CRASH')).rejects.toThrow();

    expect(markErrorSpy).toHaveBeenCalledWith(id, expect.any(String));
    expect(registry.get(id)?.status).toBe('error');

    // Next send should respawn process, call session/load, and succeed.
    await expect(manager.send(id, 'recovered')).resolves.toBeUndefined();
    expect(manager.getLastReply(id)).toBe('part1:part2(recovered)');

    const logs = readAgentLog(logFile);
    const loadReq = logs.find(
      (e) =>
        e.kind === 'request' &&
        e.method === 'session/load' &&
        e.params?.sessionId === id,
    );
    expect(loadReq).toBeDefined();
    const pids = new Set(logs.map((e) => e.pid));
    expect(pids.size).toBe(2);
  }, TEST_TIMEOUT_MS);

  it('ensureBrain falls back to session/new if saved brain.json session is missing', async () => {
    const registry = new SessionRegistry();
    const homeDir = makeTempDir('agy-acp-home-');
    const mascotDir = path.join(homeDir, MASCOT_DATA_DIR);
    fs.mkdirSync(mascotDir, { recursive: true });
    fs.writeFileSync(
      path.join(mascotDir, 'brain.json'),
      JSON.stringify({ sessionId: 'missing-old-brain' }),
      'utf8',
    );
    const manager = createManager({ registry, homeDir });

    const newId = await manager.ensureBrain('人设测试');
    expect(newId).not.toBe('missing-old-brain');
    expect(registry.get(newId)?.source).toBe('brain');

    const saved = JSON.parse(
      fs.readFileSync(path.join(mascotDir, 'brain.json'), 'utf8'),
    ) as { sessionId: string };
    expect(saved.sessionId).toBe(newId);
  });

  it('listAll returns sessions from session/list', async () => {
    const registry = new SessionRegistry();
    const homeDir = makeTempDir('agy-acp-home-');
    const manager = createManager({ registry, homeDir });

    const sessions = await manager.listAll();
    expect(sessions.some((s) => s.sessionId === 'listed-external-1' && s.title === 'External Listed Session')).toBe(
      true,
    );
  });

  it('strips ORCA_ and CLAUDE_CODE_ env vars from spawned ACP child process', async () => {
    const registry = new SessionRegistry();
    const homeDir = makeTempDir('agy-acp-home-');
    const logFile = path.join(homeDir, 'agent-env.log');
    process.env.FAKE_AGENT_LOG = logFile;

    const manager = new AcpManager({
      command: process.execPath,
      args: [FAKE_AGENT_PATH],
      registry,
      homeDir,
      env: {
        ...process.env,
        FAKE_AGENT_LOG: logFile,
        ORCA_TERMINAL_HANDLE: 'term_parent_123',
        ORCA_WORKTREE: 'C:\\orca\\wt',
        CLAUDE_CODE_ENTRYPOINT: 'cli',
        CLAUDE_CODE_SESSION_ID: 'cc_456',
        AGY_TEST_KEEP: 'still-here',
      },
    });
    managers.push(manager);

    await manager.listAll();

    const logs = readAgentLog(logFile);
    const snap = logs.find((e) => e.kind === 'env_snapshot');
    expect(snap?.env).toBeDefined();
    expect(snap?.env?.AGY_TEST_KEEP).toBe('still-here');
    expect(snap?.env?.ORCA_TERMINAL_HANDLE).toBeUndefined();
    expect(snap?.env?.ORCA_WORKTREE).toBeUndefined();
    expect(snap?.env?.CLAUDE_CODE_ENTRYPOINT).toBeUndefined();
    expect(snap?.env?.CLAUDE_CODE_SESSION_ID).toBeUndefined();
    expect(
      Object.keys(snap?.env ?? {}).some((k) => /^(ORCA_|CLAUDE_CODE_)/i.test(k)),
    ).toBe(false);
  });

  it('runPrompt sends image blocks verbatim', async () => {
    const registry = new SessionRegistry();
    const homeDir = makeTempDir('agy-acp-home-');
    const logFile = path.join(homeDir, 'agent-blocks.log');
    const manager = createManager({ registry, homeDir, logFile });

    await manager.ensureBrain('你是大氖猫总管。');

    const blocks = [
      { type: 'text' as const, text: '看看当前屏幕' },
      {
        type: 'image' as const,
        mimeType: 'image/png' as const,
        data: Buffer.from('png-test-payload').toString('base64'),
      },
    ];
    const chunks: string[] = [];
    await manager.askBrainBlocks(blocks, (c) => chunks.push(c));

    expect(chunks.join('')).toBe('part1:part2(看看当前屏幕)');

    const logs = readAgentLog(logFile);
    const promptReq = logs.find(
      (e) => e.kind === 'request' && e.method === 'session/prompt',
    );
    expect(promptReq?.params?.prompt).toEqual(blocks);
  });

  it('getBrainSessionEpoch increments on new brain session and after restart/reload', async () => {
    const homeDir = makeTempDir('agy-acp-home-');
    const manager = createManager({ registry: new SessionRegistry(), homeDir });

    expect(manager.getBrainSessionEpoch()).toBe(0);

    await manager.ensureBrain('喵');
    expect(manager.getBrainSessionEpoch()).toBe(1);

    // Reusing the already-loaded brain session does not bump the epoch
    await manager.ensureBrain('喵');
    expect(manager.getBrainSessionEpoch()).toBe(1);

    // Restarting and reloading bumps the epoch
    await manager.restart();
    await manager.ensureBrain('喵');
    expect(manager.getBrainSessionEpoch()).toBe(2);
  }, TEST_TIMEOUT_MS);

  function formatLocalDate(d: Date): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function daysAgoDate(days: number): Date {
    const d = new Date();
    d.setDate(d.getDate() - days);
    return d;
  }

  it('debug log lines are appended to a dated file', async () => {
    const homeDir = makeTempDir('agy-acp-home-');
    const workDir = makeTempDir('agy-acp-cwd-');
    const manager = createManager({
      registry: new SessionRegistry(),
      homeDir,
      env: {
        FAKE_AGENT_DEBUG_OUTPUT: '1',
        FAKE_AGENT_ACCOUNT: 'cat@example.test',
      },
    });

    await manager.ensureBrain('喵');
    const hostedId = await manager.newHosted(workDir, 'hello hosted');
    await expect(manager.askBrain('DEBUG_RPC_ERROR', () => {})).rejects.toThrow(
      'Verification Required',
    );

    const expectedFileName = `agy-${formatLocalDate(new Date())}.log`;
    expect(manager.getDebugInfo().logFile).toBe(expectedFileName);

    const logPath = path.join(homeDir, MASCOT_DATA_DIR, 'logs', expectedFileName);
    const content = await waitFor(() => {
      if (!fs.existsSync(logPath)) return undefined;
      const raw = fs.readFileSync(logPath, 'utf8');
      return raw.includes('Verification Required') && raw.includes('stopReason=end_turn')
        ? raw
        : undefined;
    });

    expect(content).toMatch(/\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\] \[stdout\] debug stdout/);
    expect(content).toMatch(/\[stderr\] Signed in as cat@example\.test/);
    expect(content).toMatch(/\[rpc:send\] session\/prompt #\d+ sid=fake-ses/);
    expect(content).toContain(`hosted_session_created session=${hostedId}`);
    expect(content).toContain(`cwd=${workDir}`);
    expect(content).toContain('model=gemini-4-neon-high');
    expect(content).toContain(`session_prompt_end session=${hostedId} stopReason=end_turn`);
    expect(content).toContain('session_error');
    expect(content).toContain('Verification Required');
  });

  it('rotates at 2 MB and keeps 7 days', async () => {
    const homeDir = makeTempDir('agy-acp-home-');
    const logsDir = path.join(homeDir, MASCOT_DATA_DIR, 'logs');
    fs.mkdirSync(logsDir, { recursive: true });

    const todayStr = formatLocalDate(new Date());
    const keepStr = formatLocalDate(daysAgoDate(6));
    const oldStr = formatLocalDate(daysAgoDate(7));
    const veryOldStr = formatLocalDate(daysAgoDate(10));

    const baseLog = path.join(logsDir, `agy-${todayStr}.log`);
    const rotated1 = path.join(logsDir, `agy-${todayStr}-1.log`);
    const rotated2 = path.join(logsDir, `agy-${todayStr}-2.log`);
    const keepFile = path.join(logsDir, `agy-${keepStr}.log`);
    const oldFile = path.join(logsDir, `agy-${oldStr}.log`);
    const veryOldFile = path.join(logsDir, `agy-${veryOldStr}-1.log`);

    const twoMb = 2 * 1024 * 1024;
    fs.writeFileSync(baseLog, 'a'.repeat(twoMb - 16), 'utf8');
    fs.writeFileSync(keepFile, 'keep\n', 'utf8');
    fs.writeFileSync(oldFile, 'old\n', 'utf8');
    fs.writeFileSync(veryOldFile, 'very old\n', 'utf8');

    const manager1 = createManager({ registry: new SessionRegistry(), homeDir });
    await manager1.ensureBrain('喵');

    await waitFor(() =>
      fs.existsSync(rotated1) && !fs.existsSync(oldFile) && !fs.existsSync(veryOldFile)
        ? true
        : undefined,
    );

    expect(fs.existsSync(rotated1)).toBe(true);
    expect(fs.readFileSync(rotated1, 'utf8')).toContain('[rpc:');
    expect(manager1.getDebugInfo().logFile).toBe(`agy-${todayStr}-1.log`);
    expect(fs.existsSync(keepFile)).toBe(true);
    expect(fs.existsSync(oldFile)).toBe(false);
    expect(fs.existsSync(veryOldFile)).toBe(false);
    manager1.dispose();

    // Fill -1.log up to 2 MB so the next manager rotates to -2.log
    fs.writeFileSync(rotated1, 'b'.repeat(twoMb - 16), 'utf8');
    const manager2 = createManager({ registry: new SessionRegistry(), homeDir });
    await manager2.ensureBrain('喵');

    await waitFor(() => (fs.existsSync(rotated2) ? true : undefined));
    expect(fs.readFileSync(rotated2, 'utf8')).toContain('[rpc:');
    expect(manager2.getDebugInfo().logFile).toBe(`agy-${todayStr}-2.log`);
  }, TEST_TIMEOUT_MS);

  it('permission request and answer are logged with session id', async () => {
    const registry = new SessionRegistry();
    const homeDir = makeTempDir('agy-acp-home-');
    const workDir = makeTempDir('agy-acp-cwd-');
    const manager = createManager({ registry, homeDir });

    const p1 = manager.newHosted(workDir, 'NEED_PERMISSION');
    const waitingView = await waitFor<SessionView>(() =>
      registry.visible().shown.find((s) => s.permission !== undefined),
    );
    const sid = waitingView.id;
    manager.answerPermission(sid, 'allow-once');
    await p1;

    const p2 = manager.send(sid, 'NEED_PERMISSION');
    await waitFor(() => registry.get(sid)?.permission);
    manager.answerPermission(sid, null);
    await p2;

    const logPath = path.join(
      homeDir,
      MASCOT_DATA_DIR,
      'logs',
      `agy-${formatLocalDate(new Date())}.log`,
    );
    const content = await waitFor(() => {
      if (!fs.existsSync(logPath)) return undefined;
      const raw = fs.readFileSync(logPath, 'utf8');
      return raw.includes('cancelled') && raw.includes('allow-once') ? raw : undefined;
    });

    expect(content).toContain(`permission_request session=${sid}`);
    expect(content).toContain('run_command');
    expect(content).toContain('dir');
    expect(content).toContain(`permission_answer session=${sid} selected option=allow-once`);
    expect(content).toContain(`permission_answer session=${sid} cancelled`);
    expect(content).toContain(`session/request_permission`);
    expect(content).toContain(`sid=${sid.slice(0, 8)}`);
  });

  it('prompt and reply text never reach the log file', async () => {
    const homeDir = makeTempDir('agy-acp-home-');
    const workDir = makeTempDir('agy-acp-cwd-');
    const manager = createManager({ registry: new SessionRegistry(), homeDir });

    await manager.ensureBrain('喵');
    await manager.askBrain('TOP_SECRET_BRAIN_PROMPT_9911', () => {});
    const hostedId = await manager.newHosted(workDir, 'TOP_SECRET_HOSTED_PROMPT_8822');

    const logsDir = path.join(homeDir, MASCOT_DATA_DIR, 'logs');
    const logPath = path.join(logsDir, `agy-${formatLocalDate(new Date())}.log`);
    await waitFor(() => {
      if (!fs.existsSync(logPath)) return undefined;
      const raw = fs.readFileSync(logPath, 'utf8');
      return raw.includes(`session_prompt_end session=${hostedId}`) ? raw : undefined;
    });

    const allLogs = fs
      .readdirSync(logsDir)
      .map((name) => fs.readFileSync(path.join(logsDir, name), 'utf8'))
      .join('\n');

    expect(allLogs).not.toContain('TOP_SECRET_BRAIN_PROMPT_9911');
    expect(allLogs).not.toContain('TOP_SECRET_HOSTED_PROMPT_8822');
    expect(allLogs).not.toContain('part1:');
    expect(allLogs).not.toContain('part2(');
  });
});
