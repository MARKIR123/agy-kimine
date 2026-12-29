import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startStateServer } from '../src/main/state-server.js';
import {
  MASCOT_DATA_DIR,
  SERVER_INFO_FILE,
  SERVER_TOKEN_HEADER,
} from '../src/shared/config.js';
import type {
  BrainHttpHandlers,
  BridgeEvent,
  ProgressView,
  Proposal,
  SessionView,
} from '../src/shared/types.js';

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function makeTempHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mascot-state-test-'));
  tempDirs.push(dir);
  return dir;
}

/**
 * Reserve a blocked basePort whose next port (basePort + 1) is verified free
 * and lies outside both Linux (32768-60999) and Windows (49152-65535) ephemeral
 * ranges, preventing parallel `listen(0)` workers from grabbing basePort + 1.
 */
async function bindAdjacentTestPort(): Promise<{ basePort: number; blocker: http.Server }> {
  const minPort = 20_000;
  const span = 11_000;
  for (let attempt = 0; attempt < 50; attempt++) {
    const candidate = minPort + Math.floor(Math.random() * span);
    let blocker: http.Server | null = null;
    try {
      blocker = await bindPort(candidate, '127.0.0.1');
      const probeNext = await bindPort(candidate + 1, '127.0.0.1');
      await closeHttpServer(probeNext);
      return { basePort: candidate, blocker };
    } catch {
      if (blocker) {
        await closeHttpServer(blocker);
      }
    }
  }
  throw new Error('Failed to find an adjacent free port pair for fallback test');
}

function bindPort(port: number, host = '127.0.0.1'): Promise<http.Server> {
  return new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.on('error', reject);
    srv.listen(port, host, () => resolve(srv));
  });
}

function closeHttpServer(srv: http.Server): Promise<void> {
  return new Promise((resolve) => {
    srv.close(() => resolve());
  });
}

function makeBrainStub(overrides: Partial<BrainHttpHandlers> = {}): BrainHttpHandlers {
  const sampleSession: SessionView = {
    id: 's1',
    source: 'hosted',
    title: 'Test Session',
    status: 'working',
    label: '读 server.ts',
    startedAt: 1000,
    updatedAt: 2000,
    unread: false,
    commandable: true,
  };
  const sampleProgress: ProgressView = {
    id: 's1',
    title: 'Test Session',
    status: 'working',
    recent: [{ role: 'agent', text: 'Working on it' }],
  };
  const sampleProposal: Proposal = {
    id: 'p1',
    kind: 'send',
    targetId: 's1',
    text: 'hello',
    state: 'pending',
  };

  return {
    listSessions: overrides.listSessions ?? (() => [sampleSession]),
    readProgress: overrides.readProgress ?? (async () => sampleProgress),
    proposeSend: overrides.proposeSend ?? (() => sampleProposal),
    perform: overrides.perform ?? (() => ({ ok: true })),
    getPerformCatalog: overrides.getPerformCatalog ?? (() => ({ faces: [], poses: [] })),
    remember: overrides.remember ?? (async () => ({ ok: true, id: 'm1' })),
    recall: overrides.recall ?? (async () => []),
    forget: overrides.forget ?? (async (id) => ({ ok: true, id })),
    updateMemory: overrides.updateMemory ?? (async (id) => ({ ok: true, id })),
    proposeNewSession:
      overrides.proposeNewSession ??
      ((cwd, text) => ({
        id: 'p2',
        kind: 'new',
        cwd,
        text,
        state: 'pending',
      })),
  };
}

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) await fn();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

describe('state-server', () => {
  it('POST /brain/perform requires token and forwards action', async () => {
    const result = { ok: false, error: '没有这个姿势：跳跃' } as const;
    const perform = vi.fn(async () => result);
    const srv = await startStateServer({
      port: 0,
      onHook: () => {},
      brain: makeBrainStub({ perform }),
      homeDir: makeTempHome(),
    });
    cleanups.push(() => srv.close());

    const url = `http://127.0.0.1:${srv.port}/brain/perform`;
    const action = { kind: 'pose', name: '跳跃', ms: 500 };
    const send = (body: unknown, token?: string) => fetch(url, {
      method: 'POST',
      headers: token ? { [SERVER_TOKEN_HEADER]: token } : {},
      body: JSON.stringify(body),
    });
    expect((await send(action)).status).toBe(401);
    expect((await send({ kind: 'move', to: 'up' }, srv.token)).status).toBe(400);
    expect(perform).not.toHaveBeenCalled();

    const response = await send(action, srv.token);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(result);
    expect(perform).toHaveBeenCalledExactlyOnceWith(action);
  });

  it('returns 401 and does not call onHook when token is missing or wrong', async () => {
    const homeDir = makeTempHome();
    const onHook = vi.fn();

    const srv = await startStateServer({
      port: 0,
      onHook,
      brain: makeBrainStub(),
      homeDir,
    });
    cleanups.push(() => srv.close());

    const event: BridgeEvent = {
      ev: 'SessionStart',
      conversationId: 'c1',
      t: 123,
      store: 'cli',
    };

    const resMissing = await fetch(`http://127.0.0.1:${srv.port}/hook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(event),
    });
    expect(resMissing.status).toBe(401);

    const resWrong = await fetch(`http://127.0.0.1:${srv.port}/hook`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [SERVER_TOKEN_HEADER]: 'wrong-token',
      },
      body: JSON.stringify(event),
    });
    expect(resWrong.status).toBe(401);
    expect(onHook).not.toHaveBeenCalled();
  });

  it('returns 204 and passes BridgeEvent to onHook when token matches', async () => {
    const homeDir = makeTempHome();
    const onHook = vi.fn();

    const srv = await startStateServer({
      port: 0,
      onHook,
      brain: makeBrainStub(),
      homeDir,
    });
    cleanups.push(() => srv.close());

    const event: BridgeEvent = {
      ev: 'PostToolUse',
      conversationId: 'c1',
      t: 456,
      store: 'desktop',
      tool: { id: 't1', name: 'read_file', label: '读 server.ts' },
    };

    const res = await fetch(`http://127.0.0.1:${srv.port}/hook`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [SERVER_TOKEN_HEADER]: srv.token,
      },
      body: JSON.stringify(event),
    });

    expect(res.status).toBe(204);
    expect(onHook).toHaveBeenCalledTimes(1);
    expect(onHook).toHaveBeenCalledWith(event);
  });

  it('listens only on 127.0.0.1 and writes server.json', async () => {
    const homeDir = makeTempHome();

    const srv = await startStateServer({
      port: 0,
      onHook: () => {},
      brain: makeBrainStub(),
      homeDir,
    });
    cleanups.push(() => srv.close());

    const infoPath = path.join(homeDir, MASCOT_DATA_DIR, SERVER_INFO_FILE);
    expect(fs.existsSync(infoPath)).toBe(true);
    const info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
    expect(info).toEqual({
      port: srv.port,
      token: srv.token,
      pid: process.pid,
    });
    expect(srv.token).toMatch(/^[0-9a-f]{48}$/);

    // Verify 127.0.0.1 is occupied by our server (cannot bind 127.0.0.1:srv.port again)
    await expect(bindPort(srv.port, '127.0.0.1')).rejects.toThrow();
  });

  it('falls back to the next port when the requested port is in use', async () => {
    const homeDir = makeTempHome();
    const { basePort, blocker } = await bindAdjacentTestPort();
    cleanups.push(() => closeHttpServer(blocker));

    const srv = await startStateServer({
      port: basePort,
      onHook: () => {},
      brain: makeBrainStub(),
      homeDir,
    });
    cleanups.push(() => srv.close());

    expect(srv.port).toBe(basePort + 1);
  });

  it('routes POST /brain/* handlers with JSON in and JSON out', async () => {
    const homeDir = makeTempHome();
    const readProgress = vi.fn(async (id: string) => ({
      id,
      title: 'Session ' + id,
      status: 'done' as const,
      recent: [{ role: 'user' as const, text: 'hi' }],
    }));
    const proposeSend = vi.fn((id: string, text: string) => ({
      id: 'prop-1',
      kind: 'send' as const,
      targetId: id,
      text,
      state: 'pending' as const,
    }));
    const proposeNewSession = vi.fn((cwd: string, text: string) => ({
      id: 'prop-2',
      kind: 'new' as const,
      cwd,
      text,
      state: 'pending' as const,
    }));

    const brain = makeBrainStub({ readProgress, proposeSend, proposeNewSession });
    const srv = await startStateServer({
      port: 0,
      onHook: () => {},
      brain,
      homeDir,
    });
    cleanups.push(() => srv.close());

    const headers = {
      'content-type': 'application/json',
      [SERVER_TOKEN_HEADER]: srv.token,
    };

    const listRes = await fetch(`http://127.0.0.1:${srv.port}/brain/list_sessions`, {
      method: 'POST',
      headers,
      body: '{}',
    });
    expect(listRes.status).toBe(200);
    const sessions = await listRes.json();
    expect(sessions).toEqual(brain.listSessions());

    const progRes = await fetch(`http://127.0.0.1:${srv.port}/brain/read_progress`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ id: 'c99' }),
    });
    expect(progRes.status).toBe(200);
    expect(await progRes.json()).toEqual({
      id: 'c99',
      title: 'Session c99',
      status: 'done',
      recent: [{ role: 'user', text: 'hi' }],
    });
    expect(readProgress).toHaveBeenCalledWith('c99');

    const sendRes = await fetch(`http://127.0.0.1:${srv.port}/brain/propose_send`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ id: 'c99', text: 'continue' }),
    });
    expect(sendRes.status).toBe(200);
    expect(await sendRes.json()).toEqual({
      id: 'prop-1',
      kind: 'send',
      targetId: 'c99',
      text: 'continue',
      state: 'pending',
    });
    expect(proposeSend).toHaveBeenCalledWith('c99', 'continue');

    const newRes = await fetch(`http://127.0.0.1:${srv.port}/brain/propose_new_session`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ cwd: 'C:\\repo', text: 'fix bug' }),
    });
    expect(newRes.status).toBe(200);
    expect(await newRes.json()).toEqual({
      id: 'prop-2',
      kind: 'new',
      cwd: 'C:\\repo',
      text: 'fix bug',
      state: 'pending',
    });
    expect(proposeNewSession).toHaveBeenCalledWith('C:\\repo', 'fix bug');
  });

  it('routes memory endpoints (/brain/remember, recall, forget, update_memory) with validation', async () => {
    const homeDir = makeTempHome();
    const remember = vi.fn(async (kind: 'about_you' | 'diary' | 'self', text: string) =>
      text.includes('密码')
        ? ({ ok: false, error: '这个不能记' } as const)
        : ({ ok: true, id: `${kind}-1` } as const),
    );
    const recall = vi.fn(async () => [
      { id: 'm1', kind: 'about_you' as const, date: '2026-12-04', text: '喜欢猫' },
    ]);
    const forget = vi.fn(async (id: string) => ({ ok: true, id } as const));
    const updateMemory = vi.fn(async (id: string) => ({ ok: true, id } as const));

    const srv = await startStateServer({
      port: 0,
      onHook: () => {},
      brain: makeBrainStub({ remember, recall, forget, updateMemory }),
      homeDir,
    });
    cleanups.push(() => srv.close());

    const headers = {
      'content-type': 'application/json',
      [SERVER_TOKEN_HEADER]: srv.token,
    };

    const badKind = await fetch(`http://127.0.0.1:${srv.port}/brain/remember`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ kind: 'invalid', text: 'hi' }),
    });
    expect(badKind.status).toBe(400);

    const remRes = await fetch(`http://127.0.0.1:${srv.port}/brain/remember`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ kind: 'about_you', text: '喜欢猫' }),
    });
    expect(remRes.status).toBe(200);
    expect(await remRes.json()).toEqual({ ok: true, id: 'about_you-1' });
    expect(remember).toHaveBeenCalledWith('about_you', '喜欢猫');

    const recallRes = await fetch(`http://127.0.0.1:${srv.port}/brain/recall`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query: '猫', from: '2026-12-01', to: '2026-12-04' }),
    });
    expect(recallRes.status).toBe(200);
    expect(await recallRes.json()).toEqual([
      { id: 'm1', kind: 'about_you', date: '2026-12-04', text: '喜欢猫' },
    ]);
    expect(recall).toHaveBeenCalledWith({
      query: '猫',
      from: '2026-12-01',
      to: '2026-12-04',
    });

    const updRes = await fetch(`http://127.0.0.1:${srv.port}/brain/update_memory`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ id: 'm1', text: '非常喜欢猫' }),
    });
    expect(updRes.status).toBe(200);
    expect(await updRes.json()).toEqual({ ok: true, id: 'm1' });
    expect(updateMemory).toHaveBeenCalledWith('m1', '非常喜欢猫');

    const forgetRes = await fetch(`http://127.0.0.1:${srv.port}/brain/forget`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ id: 'm1' }),
    });
    expect(forgetRes.status).toBe(200);
    expect(await forgetRes.json()).toEqual({ ok: true, id: 'm1' });
    expect(forget).toHaveBeenCalledWith('m1');
  });

  it('returns 413 when request body exceeds 64 KB', async () => {
    const homeDir = makeTempHome();
    const onHook = vi.fn();

    const srv = await startStateServer({
      port: 0,
      onHook,
      brain: makeBrainStub(),
      homeDir,
    });
    cleanups.push(() => srv.close());

    const oversized = JSON.stringify({
      ev: 'SessionStart',
      conversationId: 'c1',
      t: 1,
      store: 'cli',
      lastUserInput: 'a'.repeat(70 * 1024),
    });

    const res = await fetch(`http://127.0.0.1:${srv.port}/hook`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [SERVER_TOKEN_HEADER]: srv.token,
      },
      body: oversized,
    });

    expect(res.status).toBe(413);
    expect(onHook).not.toHaveBeenCalled();
  });

  it('removes server.json on close() only when pid matches', async () => {
    const homeDir = makeTempHome();

    const srv = await startStateServer({
      port: 0,
      onHook: () => {},
      brain: makeBrainStub(),
      homeDir,
    });

    const infoPath = path.join(homeDir, MASCOT_DATA_DIR, SERVER_INFO_FILE);
    expect(fs.existsSync(infoPath)).toBe(true);

    await srv.close();
    expect(fs.existsSync(infoPath)).toBe(false);

    // Now start another server, overwrite server.json with a different pid, and close()
    const srv2 = await startStateServer({
      port: 0,
      onHook: () => {},
      brain: makeBrainStub(),
      homeDir,
    });
    fs.writeFileSync(
      infoPath,
      JSON.stringify({ port: srv2.port, token: 'other', pid: process.pid + 99999 }),
      'utf8',
    );
    await srv2.close();
    expect(fs.existsSync(infoPath)).toBe(true);
  });
});

it('authenticates main routes, injects only at root, and cancels disconnected polls', async () => {
  const steps = [{ userMessage: '测试' }];
  const takeInjection = vi.fn((e: BridgeEvent) => e.conversationId === 'a' ? steps : []);
  const say = vi.fn();
  const knockResult = vi.fn();
  let aborted = false;
  const nextKnock = vi.fn((signal: AbortSignal) => new Promise<null>(resolve => {
    signal.addEventListener('abort', () => { aborted = true; resolve(null); });
  }));
  const srv = await startStateServer({
    port: 0, homeDir: makeTempHome(), onHook: vi.fn(), brain: makeBrainStub(),
    main: { takeInjection, say, knockResult, nextKnock,
      look: async () => ({ ok: true, png: Buffer.from('abc'), app: 'a', title: 't' }) },
  });
  cleanups.push(() => srv.close());
  const post = (route: string, data = {}, token = srv.token, signal?: AbortSignal) =>
    fetch('http://127.0.0.1:' + srv.port + route, {
      method: 'POST', headers: token ? { [SERVER_TOKEN_HEADER]: token } : {},
      body: JSON.stringify(data), signal,
    });
  for (const url of ['/hook', '/sidecar/next', '/sidecar/result', '/pet/say', '/pet/look']) {
    expect((await post(url, {}, '')).status).toBe(401);
  }
  const e = { ev: 'PreInvocation', conversationId: 'a' };
  expect((await post('/hook', { ...e, rootConversationId: 'b' })).status).toBe(204);
  expect((await post('/hook', { ...e, ev: 'Stop' })).status).toBe(204);
  expect(takeInjection).not.toHaveBeenCalled();
  expect((await post('/hook', { ...e, conversationId: 'b' })).status).toBe(204);
  expect(await (await post('/hook', e)).json()).toEqual({ injectSteps: steps });
  expect((await post('/pet/say', { kind: 'bad', text: 'x' })).status).toBe(400);
  expect((await post('/pet/say', { kind: 'os', text: '猫'.repeat(125) })).ok).toBe(true);
  expect(say).toHaveBeenCalledWith({ kind: 'os', text: '猫'.repeat(120) });
  expect(await (await post('/pet/look')).json()).toEqual({ ok: true, app: 'a', title: 't', png: 'YWJj' });
  await post('/sidecar/result', { id: '1', ok: true });
  expect(knockResult).toHaveBeenCalledWith({ id: '1', ok: true });
  const ac = new AbortController();
  const poll = post('/sidecar/next', {}, srv.token, ac.signal).catch(() => null);
  await vi.waitFor(() => expect(nextKnock).toHaveBeenCalled());
  ac.abort();
  await poll;
  await vi.waitFor(() => expect(aborted).toBe(true));
});
