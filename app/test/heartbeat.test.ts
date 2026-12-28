import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ChatEntry,
  ForegroundInfo,
  HeartbeatPayload,
  Mood,
  Settings,
} from '../src/shared/types.js';
import type { PromptBlock } from '../src/main/acp/manager.js';
import {
  buildHeartbeatPrompt,
  createBrainRunner,
  type HeartbeatBrainClient,
} from '../src/main/brain/heartbeat.js';
import { createBrainHandlers } from '../src/main/brain/tools.js';
import { MemoryStore } from '../src/main/memory-store.js';
import { SessionRegistry } from '../src/main/registry.js';
import {
  DEFAULT_MEETING_APPS,
  DEFAULT_SCREEN_BLACKLIST,
  DEFAULT_SCREEN_WATCH,
  ScreenContext,
  type ScreenContextDeps,
} from '../src/main/screen-context.js';

function makeSettings(overrides: Partial<Settings> = {}): Settings {
  return {
    scale: 2,
    brainModel: 'gemini-4-hydrogen-medium',
    reducedMotion: false,
    screenWatch: DEFAULT_SCREEN_WATCH,
    lighting: 'time',
    soundVolume: 0.5,
    soundMuted: false,
    actor3d: false,
    screenBlacklist: [...DEFAULT_SCREEN_BLACKLIST],
    meetingApps: [...DEFAULT_MEETING_APPS],
    ...overrides,
  };
}

function makeMood(overrides: Partial<Mood> = {}): Mood {
  return {
    boredom: 68,
    curiosity: 45,
    energy: 72,
    affection: 55,
    ...overrides,
  };
}

function makePayload(overrides: Partial<HeartbeatPayload> = {}): HeartbeatPayload {
  return {
    mood: makeMood(),
    moodSummary: '有点无聊，精神不错',
    events: ['被摸了头', '小氖猫完成了任务'],
    interacting: false,
    reason: 'heartbeat',
    ...overrides,
  };
}

function makeScreenDeps(
  overrides: Partial<ScreenContextDeps> = {},
): ScreenContextDeps {
  return {
    probe: vi.fn(async (): Promise<ForegroundInfo | null> => ({
      app: 'Code',
      title: 'heartbeat.ts - agy-mascot',
      fullscreen: false,
    })),
    idleSeconds: vi.fn(() => 15),
    capture: vi.fn(async () => Buffer.from('fake-png-bytes')),
    now: vi.fn(() => 1_000_000),
    ...overrides,
  };
}

it.each([
  ['Verification Required', 'Antigravity 需要验证账号'],
  ['account is not eligible', 'Antigravity 需要验证账号'],
  ['Credits balance is too low', 'Antigravity 额度用完了'],
  ['stderr', 'Antigravity 额度用完了'],
])('verification and credit errors show friendly hint and are not recorded in history (%s)', async (error, hint) => {
  const onChatEntry = vi.fn();
  const onBrainIssue = vi.fn();
  const failTurn = (): never => {
    if (error === 'stderr') runner.reportStderrIssue(hint);
    throw new Error(error);
  };
  const runner = createBrainRunner({
    getAcp: () => ({
      ensureBrain: async () => 'brain',
      askBrain: async () => failTurn(),
      askBrainBlocks: async () => failTurn(),
    }),
    screen: new ScreenContext(makeScreenDeps()),
    getSettings: () => makeSettings(),
    getPersona: () => '喵',
    onBrainChunk: vi.fn(),
    onSpeech: vi.fn(),
    onBrainIssue,
    onChatEntry,
  });
  await runner.ask('在吗');
  expect(await runner.heartbeat(makePayload())).toBe('error');
  expect(onBrainIssue.mock.calls).toEqual([['ask', hint], ['heartbeat', hint]]);
  expect(onChatEntry.mock.calls).toEqual([[expect.objectContaining({ role: 'user', text: '在吗' })]]);
});

describe('buildHeartbeatPrompt', () => {
  it('heartbeat prompt lists mood, screen and events', () => {
    const prompt = buildHeartbeatPrompt({
      moodSummary: '有点无聊，精神不错',
      mood: { boredom: 68.4, curiosity: 44.6, energy: 72, affection: 55 },
      hour: 15,
      fg: { app: 'Code', title: 'heartbeat.ts - agy-mascot', fullscreen: false },
      mode: 'peek',
      events: [
        '事件1',
        '事件2',
        '事件3',
        '事件4',
        '事件5',
        '事件6',
      ],
      hasImage: false,
    });

    expect(prompt.startsWith('【心跳】')).toBe(true);
    expect(prompt).toContain('有点无聊，精神不错');
    expect(prompt).toContain('68');
    expect(prompt).toContain('45');
    expect(prompt).toContain('72');
    expect(prompt).toContain('55');
    expect(prompt).toContain('下午');
    expect(prompt).toContain('Code');
    expect(prompt).toContain('heartbeat.ts - agy-mascot');

    // Only the latest 5 events are included
    expect(prompt).not.toContain('事件1');
    expect(prompt).toContain('事件2');
    expect(prompt).toContain('事件6');

    expect(prompt.trimEnd().endsWith('想说就说一两句，不想打扰就只做表演或什么都不做') ||
      prompt.trimEnd().endsWith('想说就说一两句，不想打扰就只做表演或什么都不做。')).toBe(true);
  });

  it('off mode says cannot see screen', () => {
    const prompt = buildHeartbeatPrompt({
      moodSummary: '状态平静',
      mood: makeMood(),
      hour: 23,
      fg: { app: 'Code', title: 'secret-file.ts', fullscreen: false },
      mode: 'off',
      events: [],
      hasImage: false,
    });

    expect(prompt).toContain('现在看不到屏幕');
    expect(prompt).not.toContain('Code');
    expect(prompt).not.toContain('secret-file.ts');
    expect(prompt).toContain('深夜');
  });
});

describe('BrainRunner heartbeat', () => {
  it('image block attached only when capture returned', async () => {
    const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
    const capturedBlocks: PromptBlock[][] = [];
    const speechEvents: Array<[string, boolean]> = [];

    const acp: HeartbeatBrainClient = {
      ensureBrain: vi.fn(async () => 'brain-1'),
      askBrain: vi.fn(async () => {}),
      askBrainBlocks: vi.fn(async (blocks, onChunk) => {
        capturedBlocks.push(blocks);
        onChunk('在写代码呀');
        onChunk('喵~');
      }),
    };

    // 1. watch mode with capture returning PNG -> attaches image block
    const watchScreen = new ScreenContext(
      makeScreenDeps({ capture: vi.fn(async () => pngBuf) }),
    );
    const watchRunner = createBrainRunner({
      getAcp: () => acp,
      screen: watchScreen,
      getSettings: () => makeSettings({ screenWatch: 'watch' }),
      getPersona: () => 'persona',
      onBrainChunk: vi.fn(),
      onSpeech: (chunk, done) => speechEvents.push([chunk, done]),
      now: () => new Date(2026, 11, 4, 14, 0, 0),
    });

    await expect(watchRunner.heartbeat(makePayload())).resolves.toBe('sent');
    expect(capturedBlocks).toHaveLength(1);
    expect(capturedBlocks[0]).toHaveLength(2);
    expect(capturedBlocks[0][0].type).toBe('text');
    expect(capturedBlocks[0][1]).toEqual({
      type: 'image',
      mimeType: 'image/png',
      data: pngBuf.toString('base64'),
    });
    expect(speechEvents).toEqual([
      ['在写代码呀', false],
      ['喵~', false],
      ['', true],
    ]);

    // 2. watch mode when capture returns null -> only text block
    const nullCapScreen = new ScreenContext(
      makeScreenDeps({ capture: vi.fn(async () => null) }),
    );
    const nullCapRunner = createBrainRunner({
      getAcp: () => acp,
      screen: nullCapScreen,
      getSettings: () => makeSettings({ screenWatch: 'watch' }),
      getPersona: () => 'persona',
      onBrainChunk: vi.fn(),
      onSpeech: vi.fn(),
      now: () => new Date(2026, 11, 4, 14, 0, 0),
    });

    await expect(nullCapRunner.heartbeat(makePayload())).resolves.toBe('sent');
    expect(capturedBlocks).toHaveLength(2);
    expect(capturedBlocks[1]).toHaveLength(1);
    expect(capturedBlocks[1][0].type).toBe('text');

    // 3. blacklisted window -> no image block and prompt says cannot see screen
    const blockedScreen = new ScreenContext(
      makeScreenDeps({
        probe: vi.fn(async () => ({
          app: '1Password',
          title: 'Vault',
          fullscreen: false,
        })),
        capture: vi.fn(async () => pngBuf),
      }),
    );
    const blockedRunner = createBrainRunner({
      getAcp: () => acp,
      screen: blockedScreen,
      getSettings: () => makeSettings({ screenWatch: 'watch' }),
      getPersona: () => 'persona',
      onBrainChunk: vi.fn(),
      onSpeech: vi.fn(),
      now: () => new Date(2026, 11, 4, 14, 0, 0),
    });

    await expect(blockedRunner.heartbeat(makePayload())).resolves.toBe('sent');
    expect(capturedBlocks).toHaveLength(3);
    expect(capturedBlocks[2]).toHaveLength(1);
    const blockedText = capturedBlocks[2][0];
    expect(blockedText.type).toBe('text');
    if (blockedText.type === 'text') {
      expect(blockedText.text).toContain('现在看不到屏幕');
      expect(blockedText.text).not.toContain('1Password');
      expect(blockedText.text).not.toContain('Vault');
    }

    // 4. summon mode with reason 'summon' ignores idle DND and attaches image
    const summonScreen = new ScreenContext(
      makeScreenDeps({
        idleSeconds: vi.fn(() => 0),
        capture: vi.fn(async () => pngBuf),
      }),
    );
    const summonRunner = createBrainRunner({
      getAcp: () => acp,
      screen: summonScreen,
      getSettings: () => makeSettings({ screenWatch: 'summon' }),
      getPersona: () => 'persona',
      onBrainChunk: vi.fn(),
      onSpeech: vi.fn(),
      now: () => new Date(2026, 11, 4, 14, 0, 0),
    });

    await expect(
      summonRunner.heartbeat(makePayload({ reason: 'summon', interacting: true })),
    ).resolves.toBe('sent');
    expect(capturedBlocks).toHaveLength(4);
    expect(capturedBlocks[3]).toHaveLength(2);
    expect(capturedBlocks[3][1]).toEqual({
      type: 'image',
      mimeType: 'image/png',
      data: pngBuf.toString('base64'),
    });
  });

  it('heartbeat dropped under do-not-disturb', async () => {
    const deps = makeScreenDeps({
      probe: vi.fn(async () => ({
        app: 'zoom',
        title: 'Zoom Workplace',
        fullscreen: false,
      })),
    });
    const screen = new ScreenContext(deps);
    const acp: HeartbeatBrainClient = {
      ensureBrain: vi.fn(async () => 'brain-1'),
      askBrain: vi.fn(async () => {}),
      askBrainBlocks: vi.fn(async () => {}),
    };
    const onSpeech = vi.fn();

    const runner = createBrainRunner({
      getAcp: () => acp,
      screen,
      getSettings: () => makeSettings({ screenWatch: 'watch' }),
      getPersona: () => 'persona',
      onBrainChunk: vi.fn(),
      onSpeech,
    });

    await expect(runner.heartbeat(makePayload())).resolves.toBe('dropped');
    expect(deps.capture).not.toHaveBeenCalled();
    expect(acp.ensureBrain).not.toHaveBeenCalled();
    expect(acp.askBrainBlocks).not.toHaveBeenCalled();
    expect(onSpeech).not.toHaveBeenCalled();
  });

  it('heartbeat not dropped just because the user is typing', async () => {
    const deps = makeScreenDeps({ idleSeconds: vi.fn(() => 0) });
    const screen = new ScreenContext(deps);
    const acp: HeartbeatBrainClient = {
      ensureBrain: vi.fn(async () => 'brain-1'),
      askBrain: vi.fn(async () => {}),
      askBrainBlocks: vi.fn(async (_blocks, onChunk) => {
        onChunk('在敲代码呀');
      }),
    };
    const onSpeech = vi.fn();

    const runner = createBrainRunner({
      getAcp: () => acp,
      screen,
      getSettings: () => makeSettings({ screenWatch: 'peek' }),
      getPersona: () => 'persona',
      onBrainChunk: vi.fn(),
      onSpeech,
    });

    await expect(runner.heartbeat(makePayload())).resolves.toBe('sent');
    expect(acp.askBrainBlocks).toHaveBeenCalledTimes(1);
    expect(onSpeech).toHaveBeenCalledWith('在敲代码呀', false);
    expect(onSpeech).toHaveBeenCalledWith('', true);
  });

  it('heartbeat queues behind user turn', async () => {
    const order: string[] = [];
    let releaseAsk!: () => void;
    const askGate = new Promise<void>((resolve) => {
      releaseAsk = resolve;
    });

    const acp: HeartbeatBrainClient = {
      ensureBrain: vi.fn(async () => 'brain-1'),
      askBrain: vi.fn(async (_text, onChunk) => {
        order.push('ask:start');
        onChunk('回答中');
        await askGate;
        order.push('ask:end');
      }),
      askBrainBlocks: vi.fn(async (_blocks, onChunk) => {
        order.push('heartbeat:start');
        onChunk('主动搭话');
        order.push('heartbeat:end');
      }),
    };

    const brainChunks: Array<[string, boolean]> = [];
    const speechChunks: Array<[string, boolean]> = [];

    const runner = createBrainRunner({
      getAcp: () => acp,
      screen: new ScreenContext(makeScreenDeps()),
      getSettings: () => makeSettings({ screenWatch: 'peek' }),
      getPersona: () => 'persona',
      onBrainChunk: (c, d) => brainChunks.push([c, d]),
      onSpeech: (c, d) => speechChunks.push([c, d]),
    });

    const askPromise = runner.ask('帮我看看状态');
    // Allow askBrain to enter before queueing heartbeat
    await Promise.resolve();
    await Promise.resolve();

    const hbPromise = runner.heartbeat(makePayload());

    // Heartbeat must not have started while user turn is in flight
    await new Promise((r) => setTimeout(r, 20));
    expect(order).toEqual(['ask:start']);
    expect(acp.askBrainBlocks).not.toHaveBeenCalled();
    expect(speechChunks).toEqual([]);

    releaseAsk();
    await Promise.all([askPromise, hbPromise]);

    expect(order).toEqual([
      'ask:start',
      'ask:end',
      'heartbeat:start',
      'heartbeat:end',
    ]);
    expect(brainChunks).toEqual([
      ['回答中', false],
      ['', true],
    ]);
    expect(speechChunks).toEqual([
      ['主动搭话', false],
      ['', true],
    ]);
  });

  it('ask records user text and full reply', async () => {
    const recorded: ChatEntry[] = [];
    let tick = 1_700_000_000_000;
    const acp: HeartbeatBrainClient = {
      ensureBrain: vi.fn(async () => 'brain-1'),
      askBrain: vi.fn(async (_text, onChunk) => {
        onChunk('你好，');
        onChunk('今天辛苦啦~');
      }),
      askBrainBlocks: vi.fn(async () => {}),
    };

    const runner = createBrainRunner({
      getAcp: () => acp,
      screen: new ScreenContext(makeScreenDeps()),
      getSettings: () => makeSettings(),
      getPersona: () => 'persona',
      onBrainChunk: vi.fn(),
      onSpeech: vi.fn(),
      now: () => new Date((tick += 1000)),
      onChatEntry: (entry) => {
        recorded.push(entry);
      },
    });

    await runner.ask('氖猫在干嘛');

    expect(recorded).toEqual([
      { ts: 1_700_000_001_000, role: 'user', kind: 'chat', text: '氖猫在干嘛' },
      { ts: 1_700_000_002_000, role: 'cat', kind: 'chat', text: '你好，今天辛苦啦~' },
    ]);
  });

  it('heartbeat reply recorded with kind heartbeat', async () => {
    const recorded: ChatEntry[] = [];
    const acp: HeartbeatBrainClient = {
      ensureBrain: vi.fn(async () => 'brain-1'),
      askBrain: vi.fn(async () => {}),
      askBrainBlocks: vi.fn(async (_blocks, onChunk) => {
        onChunk('写代码别忘喝水');
        onChunk('喵');
      }),
    };

    const runner = createBrainRunner({
      getAcp: () => acp,
      screen: new ScreenContext(makeScreenDeps()),
      getSettings: () => makeSettings({ screenWatch: 'peek' }),
      getPersona: () => 'persona',
      onBrainChunk: vi.fn(),
      onSpeech: vi.fn(),
      now: () => new Date(2026, 11, 4, 15, 30, 0),
      onChatEntry: (entry) => {
        recorded.push(entry);
      },
    });

    await expect(runner.heartbeat(makePayload({ reason: 'heartbeat' }))).resolves.toBe('sent');
    expect(recorded).toEqual([
      {
        ts: new Date(2026, 11, 4, 15, 30, 0).getTime(),
        role: 'cat',
        kind: 'heartbeat',
        text: '写代码别忘喝水喵',
      },
    ]);
  });

  it('summon reply recorded with kind summon', async () => {
    const recorded: ChatEntry[] = [];
    const acp: HeartbeatBrainClient = {
      ensureBrain: vi.fn(async () => 'brain-1'),
      askBrain: vi.fn(async () => {}),
      askBrainBlocks: vi.fn(async (_blocks, onChunk) => {
        onChunk('我看到你在改测试啦');
      }),
    };

    const runner = createBrainRunner({
      getAcp: () => acp,
      screen: new ScreenContext(makeScreenDeps()),
      getSettings: () => makeSettings({ screenWatch: 'summon' }),
      getPersona: () => 'persona',
      onBrainChunk: vi.fn(),
      onSpeech: vi.fn(),
      now: () => new Date(2026, 11, 4, 16, 0, 0),
      onChatEntry: (entry) => {
        recorded.push(entry);
      },
    });

    await expect(
      runner.heartbeat(makePayload({ reason: 'summon', interacting: true })),
    ).resolves.toBe('sent');
    expect(recorded).toEqual([
      {
        ts: new Date(2026, 11, 4, 16, 0, 0).getTime(),
        role: 'cat',
        kind: 'summon',
        text: '我看到你在改测试啦',
      },
    ]);
  });

  it('dropped heartbeat is not recorded', async () => {
    const recorded: ChatEntry[] = [];
    const acp: HeartbeatBrainClient = {
      ensureBrain: vi.fn(async () => 'brain-1'),
      askBrain: vi.fn(async () => {}),
      askBrainBlocks: vi.fn(async (_blocks, onChunk) => {
        onChunk('不应该被记下来');
      }),
    };

    const runner = createBrainRunner({
      getAcp: () => acp,
      screen: new ScreenContext(
        makeScreenDeps({
          probe: vi.fn(async () => ({
            app: 'vlc',
            title: 'Movie',
            fullscreen: true,
          })),
        }),
      ),
      getSettings: () => makeSettings({ screenWatch: 'watch' }),
      getPersona: () => 'persona',
      onBrainChunk: vi.fn(),
      onSpeech: vi.fn(),
      onChatEntry: (entry) => {
        recorded.push(entry);
      },
    });

    await expect(runner.heartbeat(makePayload({ reason: 'heartbeat' }))).resolves.toBe('dropped');
    expect(recorded).toEqual([]);
  });

  it('empty reply is not recorded', async () => {
    const recorded: ChatEntry[] = [];
    const acp: HeartbeatBrainClient = {
      ensureBrain: vi.fn(async () => 'brain-1'),
      askBrain: vi.fn(async (_text, onChunk) => {
        onChunk('   \n\t  ');
      }),
      askBrainBlocks: vi.fn(async (_blocks, onChunk) => {
        onChunk('   ');
      }),
    };

    const runner = createBrainRunner({
      getAcp: () => acp,
      screen: new ScreenContext(makeScreenDeps()),
      getSettings: () => makeSettings({ screenWatch: 'peek' }),
      getPersona: () => 'persona',
      onBrainChunk: vi.fn(),
      onSpeech: vi.fn(),
      onChatEntry: (entry) => {
        recorded.push(entry);
      },
    });

    await runner.ask('在吗');
    await runner.heartbeat(makePayload({ reason: 'heartbeat' }));

    // Only the user prompt from ask() is recorded; whitespace-only replies are ignored
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({ role: 'user', kind: 'chat', text: '在吗' });
  });

  it('heartbeat prompt text is never recorded', async () => {
    const recorded: ChatEntry[] = [];
    const pngBuf = Buffer.from('fake-secret-screenshot-bytes');
    const acp: HeartbeatBrainClient = {
      ensureBrain: vi.fn(async () => 'brain-1'),
      askBrain: vi.fn(async () => {}),
      askBrainBlocks: vi.fn(async (_blocks, onChunk) => {
        onChunk('喵呜~');
      }),
    };

    const runner = createBrainRunner({
      getAcp: () => acp,
      screen: new ScreenContext(makeScreenDeps({ capture: vi.fn(async () => pngBuf) })),
      getSettings: () => makeSettings({ screenWatch: 'watch' }),
      getPersona: () => 'persona',
      onBrainChunk: vi.fn(),
      onSpeech: vi.fn(),
      onChatEntry: (entry) => {
        recorded.push(entry);
      },
    });

    await expect(runner.heartbeat(makePayload({ reason: 'heartbeat' }))).resolves.toBe('sent');
    expect(recorded).toHaveLength(1);
    expect(recorded[0].role).toBe('cat');
    expect(recorded[0].text).toBe('喵呜~');
    const serialized = JSON.stringify(recorded);
    expect(serialized).not.toContain('【心跳】');
    expect(serialized).not.toContain(pngBuf.toString('base64'));
  });
});

describe('BrainRunner memory summary injection', () => {
  const tempDirs: string[] = [];

  function makeMemoryStore(getNow: () => Date): MemoryStore {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mascot-hb-mem-'));
    tempDirs.push(dir);
    return new MemoryStore({ dir, now: getNow, git: null });
  }

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeFakeAcp() {
    let epoch = 0;
    let sessionAlive = false;
    const askPrompts: string[] = [];
    const blockPrompts: PromptBlock[][] = [];
    const client: HeartbeatBrainClient & {
      resetSession: () => void;
      askPrompts: string[];
      blockPrompts: PromptBlock[][];
    } = {
      askPrompts,
      blockPrompts,
      resetSession() {
        sessionAlive = false;
      },
      getBrainSessionEpoch() {
        return epoch;
      },
      async ensureBrain() {
        if (!sessionAlive) {
          sessionAlive = true;
          epoch += 1;
        }
        return 'brain-1';
      },
      async askBrain(text, onChunk) {
        askPrompts.push(text);
        onChunk('收到喵');
      },
      async askBrainBlocks(blocks, onChunk) {
        blockPrompts.push(blocks);
        onChunk('主动搭话喵');
      },
    };
    return client;
  }

  it('injects memory summary on the first prompt after a new brain session', async () => {
    const now = new Date(2026, 11, 4, 10, 0, 0);
    const store = makeMemoryStore(() => now);
    await store.remember('about_you', '喜欢在深夜写代码');

    const acp = makeFakeAcp();
    const recorded: ChatEntry[] = [];
    const runner = createBrainRunner({
      getAcp: () => acp,
      screen: new ScreenContext(makeScreenDeps()),
      getSettings: () => makeSettings(),
      getPersona: () => 'persona',
      onBrainChunk: vi.fn(),
      onSpeech: vi.fn(),
      onChatEntry: (entry) => {
        recorded.push(entry);
      },
      memory: store,
      now: () => now,
    });

    await runner.ask('你好');
    expect(acp.askPrompts).toHaveLength(1);
    expect(acp.askPrompts[0]).toContain('【记忆】');
    expect(acp.askPrompts[0]).toContain('喜欢在深夜写代码');
    expect(acp.askPrompts[0]).toMatch(/喜欢在深夜写代码\n\n你好$/);
    // Chat history records only the user's raw text, never the injected summary
    expect(recorded[0]).toMatchObject({ role: 'user', text: '你好' });

    // Second prompt in the same session does NOT re-inject
    await runner.ask('第二句话');
    expect(acp.askPrompts[1]).toBe('第二句话');

    // After brain session restarts / reloads (epoch bumps), injects again
    acp.resetSession();
    await runner.ask('重启后第一句');
    expect(acp.askPrompts[2]).toContain('【记忆】');
    expect(acp.askPrompts[2]).toMatch(/\n\n重启后第一句$/);
  });

  it('injects again after a panel edit (revision bump)', async () => {
    const now = new Date(2026, 11, 4, 10, 0, 0);
    const store = makeMemoryStore(() => now);
    const first = await store.remember('about_you', '喜欢喝美式');
    if ('rejected' in first) throw new Error('unexpected reject');

    const acp = makeFakeAcp();
    const runner = createBrainRunner({
      getAcp: () => acp,
      screen: new ScreenContext(makeScreenDeps()),
      getSettings: () => makeSettings(),
      getPersona: () => 'persona',
      onBrainChunk: vi.fn(),
      onSpeech: vi.fn(),
      memory: store,
      now: () => now,
    });

    await runner.ask('第一句');
    expect(acp.askPrompts[0]).toContain('喜欢喝美式');

    await runner.ask('第二句');
    expect(acp.askPrompts[1]).toBe('第二句');

    // Panel edits the store directly -> bumps store.revision without calling syncMemoryRevision
    await store.update(first.id, '改喝热拿铁了');

    await runner.ask('第三句');
    expect(acp.askPrompts[2]).toContain('【记忆】');
    expect(acp.askPrompts[2]).toContain('改喝热拿铁了');
    expect(acp.askPrompts[2]).toMatch(/\n\n第三句$/);

    await runner.ask('第四句');
    expect(acp.askPrompts[3]).toBe('第四句');
  });

  it("does not re-inject after the brain's own remember", async () => {
    const now = new Date(2026, 11, 4, 10, 0, 0);
    const store = makeMemoryStore(() => now);
    await store.remember('about_you', '已有记忆');

    const acp = makeFakeAcp();
    const runner = createBrainRunner({
      getAcp: () => acp,
      screen: new ScreenContext(makeScreenDeps()),
      getSettings: () => makeSettings(),
      getPersona: () => 'persona',
      onBrainChunk: vi.fn(),
      onSpeech: vi.fn(),
      memory: store,
      now: () => now,
    });

    const handlers = createBrainHandlers({
      registry: new SessionRegistry(),
      acp: {
        send: async () => {},
        newHosted: async () => 'h1',
      },
      memory: store,
      onMemoryWrite: (rev) => runner.syncMemoryRevision(rev),
    });

    await runner.ask('第一句');
    expect(acp.askPrompts[0]).toContain('已有记忆');

    // Brain itself writes via remember tool -> syncs revision -> should NOT re-inject
    const written = await handlers.remember('self', '我喜欢晒太阳');
    expect(written.ok).toBe(true);

    await runner.ask('第二句');
    expect(acp.askPrompts[1]).toBe('第二句');
  });

  it('injects once per new local day', async () => {
    let now = new Date(2026, 11, 4, 23, 55, 0);
    const store = makeMemoryStore(() => now);
    await store.remember('about_you', '在开发桌宠');

    const acp = makeFakeAcp();
    const runner = createBrainRunner({
      getAcp: () => acp,
      screen: new ScreenContext(makeScreenDeps()),
      getSettings: () => makeSettings(),
      getPersona: () => 'persona',
      onBrainChunk: vi.fn(),
      onSpeech: vi.fn(),
      memory: store,
      now: () => now,
    });

    await runner.ask('今天第一句');
    expect(acp.askPrompts[0]).toContain('【记忆】');

    now = new Date(2026, 11, 4, 23, 59, 0);
    await runner.ask('今天第二句');
    expect(acp.askPrompts[1]).toBe('今天第二句');

    // Roll over to next local day
    now = new Date(2026, 11, 5, 0, 5, 0);
    await runner.ask('明天第一句');
    expect(acp.askPrompts[2]).toContain('【记忆】');
    expect(acp.askPrompts[2]).toMatch(/\n\n明天第一句$/);

    now = new Date(2026, 11, 5, 9, 0, 0);
    await runner.ask('明天第二句');
    expect(acp.askPrompts[3]).toBe('明天第二句');
  });

  it('no injection when the summary is empty', async () => {
    const now = new Date(2026, 11, 4, 10, 0, 0);
    const store = makeMemoryStore(() => now);

    const acp = makeFakeAcp();
    const runner = createBrainRunner({
      getAcp: () => acp,
      screen: new ScreenContext(makeScreenDeps()),
      getSettings: () => makeSettings({ screenWatch: 'peek' }),
      getPersona: () => 'persona',
      onBrainChunk: vi.fn(),
      onSpeech: vi.fn(),
      memory: store,
      now: () => now,
    });

    await runner.ask('你好');
    expect(acp.askPrompts[0]).toBe('你好');

    acp.resetSession();
    await runner.heartbeat(makePayload());
    const firstBlock = acp.blockPrompts[0]?.[0];
    expect(firstBlock?.type).toBe('text');
    if (firstBlock?.type === 'text') {
      expect(firstBlock.text.startsWith('【心跳】')).toBe(true);
      expect(firstBlock.text).not.toContain('【记忆】');
    }
  });

  it('heartbeat and ask share the injection state', async () => {
    const now = new Date(2026, 11, 4, 14, 0, 0);
    const store = makeMemoryStore(() => now);
    await store.remember('about_you', '喜欢猫咪');

    const acp = makeFakeAcp();
    const runner = createBrainRunner({
      getAcp: () => acp,
      screen: new ScreenContext(makeScreenDeps()),
      getSettings: () => makeSettings({ screenWatch: 'peek' }),
      getPersona: () => 'persona',
      onBrainChunk: vi.fn(),
      onSpeech: vi.fn(),
      memory: store,
      now: () => now,
    });

    // First turn is heartbeat -> gets memory injection
    await expect(runner.heartbeat(makePayload())).resolves.toBe('sent');
    const hbFirst = acp.blockPrompts[0]?.[0];
    expect(hbFirst?.type).toBe('text');
    if (hbFirst?.type === 'text') {
      expect(hbFirst.text).toContain('【记忆】');
      expect(hbFirst.text).toContain('喜欢猫咪');
      expect(hbFirst.text).toContain('\n\n【心跳】');
    }

    // Immediate ask in same session/day/revision -> does NOT re-inject
    await runner.ask('在干嘛');
    expect(acp.askPrompts[0]).toBe('在干嘛');

    // Panel edit -> next heartbeat injects again
    await store.remember('diary', '一起修了 bug');
    await expect(runner.heartbeat(makePayload())).resolves.toBe('sent');
    const hbSecond = acp.blockPrompts[1]?.[0];
    expect(hbSecond?.type).toBe('text');
    if (hbSecond?.type === 'text') {
      expect(hbSecond.text).toContain('【记忆】');
      expect(hbSecond.text).toContain('一起修了 bug');
      expect(hbSecond.text).toContain('\n\n【心跳】');
    }

    // Subsequent ask -> does NOT re-inject
    await runner.ask('辛苦了');
    expect(acp.askPrompts[1]).toBe('辛苦了');
  });
});
