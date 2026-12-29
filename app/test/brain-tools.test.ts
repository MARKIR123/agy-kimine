import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBrainHandlers, formatPerformAppendix, ProposalQueue } from '../src/main/brain/tools.js';
import { MemoryStore } from '../src/main/memory-store.js';
import { SessionRegistry } from '../src/main/registry.js';
import type { Proposal } from '../src/shared/types.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mascot-brain-tools-'));
  tempDirs.push(dir);
  return dir;
}

function makeAcpStub() {
  return {
    send: vi.fn<(id: string, text: string) => Promise<void>>(async () => {}),
    newHosted: vi.fn<(cwd: string, text: string) => Promise<string>>(
      async () => 'new-hosted-1',
    ),
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('createBrainHandlers & ProposalQueue', () => {
  it('includes the current performance catalog in the persona appendix', () => {
    const appendix = formatPerformAppendix({ faces: ['smug', 'sleepy'], poses: ['stretch'] });
    expect(appendix).toContain('emote：smug、sleepy');
    expect(appendix).toContain('pose：stretch');
  });

  it('listSessions excludes brain sessions and returns active non-brain sessions', () => {
    const registry = new SessionRegistry();
    registry.registerHosted('brain-1', 'brain', '大氖猫');
    registry.registerHosted('hosted-1', 'hosted', '修测试');
    registry.applyHook({
      ev: 'PreInvocation',
      conversationId: 'desk-1',
      t: 1000,
      store: 'desktop',
      lastUserInput: '帮我查个 bug',
    });
    registry.applyHook({
      ev: 'PreInvocation',
      conversationId: 'cli-1',
      t: 1001,
      store: 'cli',
      lastUserInput: '跑构建',
    });

    const handlers = createBrainHandlers({ registry, acp: makeAcpStub() });
    const list = handlers.listSessions();

    expect(list.map((s) => s.id)).toEqual(['hosted-1', 'desk-1', 'cli-1']);
    expect(list.some((s) => s.source === 'brain')).toBe(false);
  });

  it('readProgress merges registry state with readTranscriptTail output', async () => {
    const dir = makeTempDir();
    const transcriptFile = path.join(dir, 'transcript_full.jsonl');
    const lines = [
      JSON.stringify({ type: 'USER_INPUT', source: 'USER', content: '修一下登录接口' }),
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        source: 'MODEL',
        content: '正在查看 auth.ts',
        tool_calls: [{ name: 'read_file' }],
      }),
    ];
    fs.writeFileSync(transcriptFile, lines.join('\n') + '\n', 'utf8');

    const registry = new SessionRegistry();
    registry.registerHosted('h1', 'hosted', '修复登录');
    registry.applyHook({
      ev: 'PreToolUse',
      conversationId: 'h1',
      t: 2000,
      store: 'cli',
      transcriptPath: transcriptFile,
      tool: { id: 't1', name: 'read_file', label: '读 auth.ts' },
    });

    const handlers = createBrainHandlers({ registry, acp: makeAcpStub() });
    const progress = await handlers.readProgress('h1');

    expect(progress).toEqual({
      id: 'h1',
      title: '修复登录',
      status: 'working',
      recent: [
        { role: 'user', text: '修一下登录接口' },
        { role: 'agent', text: '正在查看 auth.ts' },
        { role: 'tool', text: 'read_file' },
      ],
    });
  });

  it('readProgress returns empty recent when transcriptPath is absent and throws for unknown id', async () => {
    const registry = new SessionRegistry();
    registry.registerHosted('h2', 'hosted', '空记录');

    const handlers = createBrainHandlers({ registry, acp: makeAcpStub() });
    const progress = await handlers.readProgress('h2');

    expect(progress).toEqual({
      id: 'h2',
      title: '空记录',
      status: 'idle',
      recent: [],
    });

    await expect(handlers.readProgress('non-existent')).rejects.toThrow();
  });

  it('proposeSend rejects non-hosted sessions with a message explaining it is view-only', () => {
    const registry = new SessionRegistry();
    registry.registerHosted('brain-1', 'brain', '大脑');
    registry.applyHook({
      ev: 'SessionStart',
      conversationId: 'desk-1',
      t: 1000,
      store: 'desktop',
    });
    registry.applyHook({
      ev: 'SessionStart',
      conversationId: 'cli-1',
      t: 1001,
      store: 'cli',
    });

    const acp = makeAcpStub();
    const handlers = createBrainHandlers({ registry, acp });

    expect(() => handlers.proposeSend('desk-1', '继续')).toThrow(
      '这个对话只能去看看',
    );
    expect(() => handlers.proposeSend('cli-1', '继续')).toThrow(
      '这个对话只能去看看',
    );
    expect(() => handlers.proposeSend('brain-1', '继续')).toThrow(
      '这个对话只能去看看',
    );
    expect(handlers.proposals.list()).toEqual([]);
    expect(acp.send).not.toHaveBeenCalled();
  });

  it('proposeSend queues pending proposal and only calls acp.send on accept, never on reject', async () => {
    const registry = new SessionRegistry();
    registry.registerHosted('h1', 'hosted', '前端重构');
    const acp = makeAcpStub();
    const handlers = createBrainHandlers({ registry, acp });

    expect(handlers.proposals).toBeInstanceOf(ProposalQueue);

    const snapshots: Proposal[][] = [];
    handlers.proposals.on('change', (items) => {
      snapshots.push(items);
    });

    const p1 = handlers.proposeSend('h1', '跑一遍单测');
    expect(p1).toMatchObject({
      kind: 'send',
      targetId: 'h1',
      text: '跑一遍单测',
      state: 'pending',
    });
    expect(typeof p1.id).toBe('string');
    expect(p1.id.length).toBeGreaterThan(0);
    expect(handlers.proposals.list()).toEqual([p1]);
    expect(acp.send).not.toHaveBeenCalled();

    const p2 = handlers.proposeSend('h1', '顺便看下覆盖率');
    expect(handlers.proposals.list()).toHaveLength(2);
    expect(acp.send).not.toHaveBeenCalled();

    // Reject p2 -> removed, acp.send never called
    handlers.proposals.reject(p2.id);
    expect(handlers.proposals.list()).toEqual([p1]);
    expect(acp.send).not.toHaveBeenCalled();

    // Accept p1 -> calls acp.send and removes from queue
    await handlers.proposals.accept(p1.id);
    expect(acp.send).toHaveBeenCalledTimes(1);
    expect(acp.send).toHaveBeenCalledWith('h1', '跑一遍单测');
    expect(handlers.proposals.list()).toEqual([]);
    expect(snapshots.length).toBe(4);
  });

  it('proposeNewSession queues pending proposal and only calls acp.newHosted on accept, never on reject', async () => {
    const registry = new SessionRegistry();
    const acp = makeAcpStub();
    const handlers = createBrainHandlers({ registry, acp });

    const p1 = handlers.proposeNewSession('C:\\repo\\demo', '帮我初始化项目');
    const p2 = handlers.proposeNewSession('C:\\repo\\other', '不要执行这个');

    expect(p1).toMatchObject({
      kind: 'new',
      cwd: 'C:\\repo\\demo',
      text: '帮我初始化项目',
      state: 'pending',
    });
    expect(handlers.proposals.list()).toHaveLength(2);
    expect(acp.newHosted).not.toHaveBeenCalled();

    handlers.proposals.reject(p2.id);
    expect(acp.newHosted).not.toHaveBeenCalled();
    expect(handlers.proposals.list()).toEqual([p1]);

    await handlers.proposals.accept(p1.id);
    expect(acp.newHosted).toHaveBeenCalledTimes(1);
    expect(acp.newHosted).toHaveBeenCalledWith('C:\\repo\\demo', '帮我初始化项目');
    expect(handlers.proposals.list()).toEqual([]);
  });

  it('remember tool writes through the store and returns the id', async () => {
    const dir = makeTempDir();
    const store = new MemoryStore({
      dir,
      now: () => new Date(2026, 11, 4, 10, 0, 0),
      git: null,
    });
    const onMemoryWrite = vi.fn();
    const handlers = createBrainHandlers({
      registry: new SessionRegistry(),
      acp: makeAcpStub(),
      memory: store,
      onMemoryWrite,
    });

    const res = await handlers.remember('about_you', '用户喜欢喝冰美式');
    expect(res).toEqual({ ok: true, id: expect.any(String) });
    if (!res.ok) throw new Error('expected ok');
    expect(res.id.length).toBeGreaterThan(0);

    const items = await store.list('about_you');
    expect(items).toEqual([
      {
        id: res.id,
        kind: 'about_you',
        date: '2026-12-04',
        text: '用户喜欢喝冰美式',
      },
    ]);
    expect(onMemoryWrite).toHaveBeenCalledExactlyOnceWith(store.revision);

    const updated = await handlers.updateMemory(res.id, '用户喜欢喝热拿铁');
    expect(updated).toEqual({ ok: true, id: res.id });
    expect((await store.list('about_you'))[0]?.text).toBe('用户喜欢喝热拿铁');

    const forgotten = await handlers.forget(res.id);
    expect(forgotten).toEqual({ ok: true, id: res.id });
    expect(await store.list('about_you')).toEqual([]);
  });

  it('sensitive remember returns a refusal', async () => {
    const dir = makeTempDir();
    const store = new MemoryStore({
      dir,
      now: () => new Date(2026, 11, 4, 10, 0, 0),
      git: null,
    });
    const onMemoryWrite = vi.fn();
    const handlers = createBrainHandlers({
      registry: new SessionRegistry(),
      acp: makeAcpStub(),
      memory: store,
      onMemoryWrite,
    });

    const res = await handlers.remember('about_you', '我的密码是 superSecret123');
    expect(res).toEqual({ ok: false, error: '这个不能记' });
    expect(await store.list()).toEqual([]);
    expect(onMemoryWrite).not.toHaveBeenCalled();
  });

  it('recall returns at most 20 items', async () => {
    const dir = makeTempDir();
    const store = new MemoryStore({
      dir,
      now: () => new Date(2026, 11, 4, 10, 0, 0),
      git: null,
    });
    for (let i = 1; i <= 25; i++) {
      await store.remember('diary', `第 ${i} 条项目进展记录`);
    }

    const handlers = createBrainHandlers({
      registry: new SessionRegistry(),
      acp: makeAcpStub(),
      memory: store,
    });

    const items = await handlers.recall({ query: '项目进展' });
    expect(items).toHaveLength(20);
  }, 20000); // 连续写 25 次文件，全量并行时会很慢
});
