// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { SessionRegistry } from '../src/main/registry.js';
import type { BrainDebugInfo, ChatEntry, MemoryItem, Proposal, SessionView } from '../src/shared/types.js';
import type { AtlasJson } from '../src/renderer/sprites/atlas.js';
import { BigCatBrain } from '../src/renderer/stage/bigcat.js';
import { MoodEngine } from '../src/renderer/stage/mood.js';
import { BrainDebugPanel } from '../src/renderer/ui/brain-debug.js';
import { PixelToast, ProposalBubble } from '../src/renderer/ui/bubble.js';
import { StatusCardView } from '../src/renderer/ui/card.js';
import { buildContextMenuModel } from '../src/renderer/ui/context-menu.js';
import { ChatHistoryPanel } from '../src/renderer/ui/history.js';
import { HoverBar, OverflowBadge } from '../src/renderer/ui/hoverbar.js';
import { InputBubble } from '../src/renderer/ui/input.js';
import { MemoryPanel } from '../src/renderer/ui/memory-panel.js';
import {
  QUIT_FAREWELL_LINE,
  QUIT_HAPPY_LINE,
  QUIT_PLEA_LINES,
  QuitPleaBubble,
} from '../src/renderer/ui/quit-plea.js';
import { SpeechBubble } from '../src/renderer/ui/speech.js';
import { SessionTray } from '../src/renderer/ui/tray.js';

function makeBrainDebugInfo(): BrainDebugInfo {
  return {
    revision: 1,
    status: 'running',
    commandLine: 'agy acp',
    pid: 1234,
    startedAt: 1796083200000,
    exitCode: null,
    initializeResponse: { protocolVersion: 1 },
    accountHint: 'cat@example.test',
    lastError: 'Verification Required',
    logs: [{ seq: 1, ts: 1796083200000, source: 'stderr', text: 'first line' }],
  };
}

describe('BrainDebugPanel', () => {
  it('brain debug panel shows status and appends log lines', async () => {
    const info = makeBrainDebugInfo();
    const copy = vi.fn().mockResolvedValue(undefined);
    const panel = new BrainDebugPanel({
      getInfo: async () => info,
      onRestart: vi.fn(),
      copy,
      onLayoutChange: vi.fn(),
    });
    await panel.open('neon-model');
    expect(panel.element.textContent).toContain('运行中');
    expect(panel.element.textContent).toContain('1234');
    expect(panel.element.textContent).toContain('cat@example.test');
    expect(panel.element.textContent).toContain('neon-model');
    expect(panel.element.textContent).toContain('Verification Required');
    panel.update({
      ...info, revision: 2, status: 'exited', exitCode: 1,
      logs: [...info.logs, { seq: 2, ts: 1796083200001, source: 'stdout', text: 'second line' }],
    });
    expect(panel.element.textContent).toContain('已退出');
    expect(panel.logEl.textContent?.match(/first line/g)).toHaveLength(1);
    expect(panel.logEl.textContent).toContain('second line');
    expect(panel.logEl.scrollTop).toBe(panel.logEl.scrollHeight);
    panel.copyBtn.click();
    expect(copy).toHaveBeenCalledWith(expect.stringMatching(/first line[\s\S]*second line/));
    panel.close();
  });

  it('reconnect needs confirmation', async () => {
    const info = makeBrainDebugInfo();
    const onRestart = vi.fn().mockResolvedValue(undefined);
    const panel = new BrainDebugPanel({
      getInfo: async () => info,
      onRestart,
      copy: vi.fn(),
      onLayoutChange: vi.fn(),
    });
    await panel.open('neon-model');
    panel.restartBtn.click();
    expect(panel.restartBtn.textContent).toBe('确定重新连接？');
    expect(onRestart).not.toHaveBeenCalled();
    panel.restartBtn.click();
    expect(onRestart).toHaveBeenCalledTimes(1);
    panel.close();
  });

  it('brain debug panel offers open log folder', async () => {
    const info: BrainDebugInfo = {
      ...makeBrainDebugInfo(),
      logFile: 'agy-2026-12-04.log',
    };
    const onOpenLogDir = vi.fn().mockResolvedValue(undefined);
    const panel = new BrainDebugPanel({
      getInfo: async () => info,
      onRestart: vi.fn(),
      copy: vi.fn(),
      onOpenLogDir,
      onLayoutChange: vi.fn(),
    });
    await panel.open('neon-model');

    const titlebar = panel.element.querySelector('.px-titlebar-text');
    expect(titlebar?.textContent).toContain('agy-2026-12-04.log');

    const openDirBtn = Array.from(panel.element.querySelectorAll('.px-brain-debug-footer button'))
      .find((btn) => btn.textContent === '打开日志文件夹') as HTMLButtonElement | undefined;
    expect(openDirBtn).toBeDefined();
    openDirBtn!.click();
    expect(onOpenLogDir).toHaveBeenCalledTimes(1);

    panel.update({ ...info, revision: 2, logFile: 'agy-2026-12-04-1.log', logs: [] });
    expect(titlebar?.textContent).toContain('agy-2026-12-04-1.log');
    panel.close();
  });

  it('brain issue actions open status from input and speech', () => {
    const onViewBrainStatus = vi.fn();
    const input = new InputBubble({
      onSendDirect: vi.fn(),
      onAskBrain: vi.fn(),
      onOpenChange: vi.fn(),
      onThinkingChange: vi.fn(),
      onLayoutChange: vi.fn(),
      onViewBrainStatus,
    });
    const onClick = vi.fn();
    const speech = new SpeechBubble({
      onClick, onViewBrainStatus, onIgnored: vi.fn(), onLayoutChange: vi.fn(),
    });

    input.showBrainIssue('Antigravity 需要验证账号');
    const notice = input.element.querySelector('.px-input-notice');
    expect(notice?.textContent).toContain('Antigravity 需要验证账号');
    const button = notice?.querySelector('button');
    expect(button?.textContent).toBe('查看大脑状态');
    button?.click();
    input.close();

    speech.showBrainIssue('Antigravity 额度用完了');
    expect(speech.element.textContent).toContain('Antigravity 额度用完了');
    expect(speech.element.textContent).toContain('查看大脑状态');
    speech.element.click();
    expect(onViewBrainStatus).toHaveBeenCalledTimes(2);
    expect(onClick).not.toHaveBeenCalled();
  });
});

function makeSession(overrides: Partial<SessionView> & { id: string }): SessionView {
  return {
    source: 'desktop',
    title: '示例任务',
    status: 'working',
    label: '读 server.mjs',
    startedAt: 1000,
    updatedAt: 2000,
    unread: false,
    commandable: (overrides.source ?? 'desktop') === 'hosted',
    ...overrides,
  };
}

describe('InputBubble DOM & streaming flow', () => {
  const sessions: SessionView[] = [
    makeSession({ id: 's1', source: 'desktop', title: '桌面端代码', commandable: false }),
    makeSession({ id: 's2', source: 'hosted', title: '子代理B', commandable: true }),
  ];

  it('toggles open/listening, shows @ candidates with disabled non-commandable hint, routes @ vs askBrain, and streams reply', async () => {
    const onSendDirect = vi.fn().mockResolvedValue(undefined);
    const onAskBrain = vi.fn();
    const onOpenChange = vi.fn();
    const onThinkingChange = vi.fn();
    const onLayoutChange = vi.fn();

    const bubble = new InputBubble({
      onSendDirect,
      onAskBrain,
      onOpenChange,
      onThinkingChange,
      onLayoutChange,
    });
    bubble.setSessions(sessions);
    bubble.open();

    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(bubble.isOpen).toBe(true);

    const input = bubble.element.querySelector('input') as HTMLInputElement;
    expect(input).not.toBeNull();

    // Typing @ shows candidate dropdown with read-only hint on desktop session
    input.value = '@';
    input.dispatchEvent(new Event('input'));

    const items = bubble.element.querySelectorAll('.px-mention-item');
    expect(items).toHaveLength(2);
    expect((items[0] as HTMLButtonElement).disabled).toBe(true);
    expect(items[0].textContent).toContain('只能去看看');
    expect((items[1] as HTMLButtonElement).disabled).toBe(false);

    // Submitting @1号 (desktop) shows inline error without calling send or askBrain
    input.value = '@1号 停一下';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(onSendDirect).not.toHaveBeenCalled();
    expect(onAskBrain).not.toHaveBeenCalled();
    expect(bubble.element.querySelector('.px-input-notice')?.textContent).toBe(
      '这个对话只能去看看',
    );

    // Submitting @2号 跑测试 calls onSendDirect directly
    input.value = '@2号 跑测试';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(onSendDirect).toHaveBeenCalledWith('s2', '跑测试', '2号');
    expect(onAskBrain).not.toHaveBeenCalled();

    // Submitting without @ calls askBrain + sets thinking(true), then streams chunks until done
    input.value = '大家干得怎么样';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(onAskBrain).toHaveBeenCalledWith('大家干得怎么样');
    expect(onThinkingChange).toHaveBeenCalledWith(true);

    bubble.appendBrainChunk('2 号还在跑测试，', false);
    bubble.appendBrainChunk('1 号已经搞定啦。', true);
    expect(bubble.element.querySelector('.px-brain-reply-text')?.textContent).toBe(
      '2 号还在跑测试，1 号已经搞定啦。',
    );
    expect(onThinkingChange).toHaveBeenLastCalledWith(false);

    bubble.close();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(bubble.isOpen).toBe(false);
  });
});

describe('SpeechBubble DOM & streaming flow', () => {
  it('speech bubble stays 4 to 8 seconds by length and opens input on click', () => {
    const input = new InputBubble({
      onSendDirect: vi.fn(),
      onAskBrain: vi.fn(),
      onOpenChange: vi.fn(),
      onThinkingChange: vi.fn(),
      onLayoutChange: vi.fn(),
    });
    const onIgnored = vi.fn();
    const speech = new SpeechBubble({
      onClick: () => input.open(),
      onIgnored,
      onLayoutChange: vi.fn(),
    });
    vi.useFakeTimers();
    try {
      speech.show('喵');
      vi.advanceTimersByTime(4249);
      expect(speech.element.hidden).toBe(false);
      vi.advanceTimersByTime(1);
      expect(speech.element.hidden).toBe(true);

      speech.appendChunk('你在', false);
      vi.advanceTimersByTime(8000);
      expect(speech.element.hidden).toBe(false);
      speech.appendChunk('忙什么？'.repeat(4), true);
      expect(speech.element.textContent).toBe('你在' + '忙什么？'.repeat(4));
      vi.advanceTimersByTime(7999);
      expect(speech.element.hidden).toBe(false);
      vi.advanceTimersByTime(1);
      expect(speech.element.hidden).toBe(true);
      expect(onIgnored).toHaveBeenCalledTimes(2);

      speech.show('一起歇会儿？');
      speech.element.click();
      expect(speech.element.hidden).toBe(true);
      expect(input.isOpen).toBe(true);
      vi.advanceTimersByTime(8000);
      expect(onIgnored).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('clicking a streaming speech bubble keeps later chunks from reopening it', () => {
    const onClick = vi.fn();
    const onIgnored = vi.fn();
    const speech = new SpeechBubble({ onClick, onIgnored, onLayoutChange: vi.fn() });
    speech.appendChunk('喵，', false);
    speech.element.click();
    speech.appendChunk('晚点聊。', true);

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(speech.element.hidden).toBe(true);
    expect(onIgnored).not.toHaveBeenCalled();
  });

  it('offers 帮我看看 in summon mode', () => {
    const state = {
      visible: true,
      scale: 2 as const,
      brainModel: '',
      lighting: 'time' as const,
      soundVolume: 0.5,
      soundMuted: false,
      actor3d: false,
    };
    expect(buildContextMenuModel({ ...state, screenWatch: 'summon' })).toContainEqual(
      expect.objectContaining({ kind: 'action', label: '帮我看看', action: 'summonScreen' }),
    );
    expect(buildContextMenuModel({ ...state, screenWatch: 'off' })).not.toContainEqual(
      expect.objectContaining({ action: 'summonScreen' }),
    );
  });
});

describe('StatusCardView DOM & permission actions', () => {
  it('renders permission card with pixel SVG icon and approve/reject/goLook buttons', () => {
    const onApprove = vi.fn();
    const onReject = vi.fn();
    const onGoLook = vi.fn();
    const onMarkRead = vi.fn();

    const session = makeSession({
      id: 'h1',
      source: 'hosted',
      title: '托管任务',
      status: 'waiting',
      commandable: true,
      permission: {
        requestId: 'r1',
        toolName: 'run_command',
        summary: 'npm test',
        options: [
          { optionId: 'allow-once', kind: 'allow_once', name: '允许一次' },
          { optionId: 'allow-always', kind: 'allow_always', name: '总是允许' },
        ],
      },
    });

    const card = new StatusCardView(
      {
        session,
        slotIndex: 2,
        expanded: false,
        progress: null,
        loadingProgress: false,
        pinnableClose: false,
      },
      {
        onReply: vi.fn(),
        onApprove,
        onReject,
        onGoLook,
        onReadProgress: vi.fn().mockResolvedValue(null),
        onMarkRead,
        onClose: vi.fn(),
        onHoverChange: vi.fn(),
        onLayoutChange: vi.fn(),
      },
    );

    expect(card.element.querySelector('svg')).not.toBeNull();
    expect(card.element.textContent).toContain('run_command · npm test');

    const buttons = Array.from(card.element.querySelectorAll('.px-card-actions button'));
    expect(buttons.map((b) => b.textContent)).toEqual(['批准', '拒绝', '去看看', '展开']);

    (buttons[0] as HTMLButtonElement).click();
    expect(onApprove).toHaveBeenCalledWith(session, 'allow-once');

    (buttons[1] as HTMLButtonElement).click();
    expect(onReject).toHaveBeenCalledWith(session);

    (buttons[2] as HTMLButtonElement).click();
    expect(onGoLook).toHaveBeenCalledWith(session, true);
    expect(onMarkRead).toHaveBeenCalledWith('h1');
  });

  it('a freshly created hosted mini shows pending permission with approve and deny', () => {
    const registry = new SessionRegistry();
    registry.registerHosted('fresh-hosted-1', 'hosted');
    const [initialView] = registry.visible().shown;
    expect(initialView.title).toBe('');
    expect(initialView.status).toBe('idle');

    const onApprove = vi.fn();
    const onReject = vi.fn();
    const callbacks = {
      onReply: vi.fn(),
      onApprove,
      onReject,
      onGoLook: vi.fn(),
      onReadProgress: vi.fn().mockResolvedValue(null),
      onMarkRead: vi.fn(),
      onClose: vi.fn(),
      onHoverChange: vi.fn(),
      onLayoutChange: vi.fn(),
    };

    const card = new StatusCardView(
      {
        session: initialView,
        slotIndex: 1,
        expanded: false,
        progress: null,
        loadingProgress: false,
        pinnableClose: false,
      },
      callbacks,
    );

    // Immediately requests permission before any title update arrives
    registry.setPermission('fresh-hosted-1', {
      requestId: 'req-fresh-1',
      toolName: 'run_command',
      summary: 'dir',
      options: [
        { optionId: 'allow-once', kind: 'allow_once', name: 'Allow once' },
        { optionId: 'reject-once', kind: 'reject_once', name: 'Reject once' },
      ],
    });
    const [waitingView] = registry.visible().shown;
    expect(waitingView.status).toBe('waiting');
    expect(waitingView.permission).toBeDefined();

    card.update({
      session: waitingView,
      slotIndex: 1,
      expanded: false,
      progress: null,
      loadingProgress: false,
      pinnableClose: false,
    });

    expect(card.element.dataset.status).toBe('waiting');
    expect(card.element.textContent).toContain('等你批准');
    expect(card.element.textContent).toContain('小氖猫 1号');
    expect(card.element.textContent).toContain('run_command · dir');

    const buttons = Array.from(card.element.querySelectorAll('.px-card-actions button'));
    const approveBtn = buttons.find((b) => b.textContent === '批准') as HTMLButtonElement | undefined;
    const rejectBtn = buttons.find((b) => b.textContent === '拒绝') as HTMLButtonElement | undefined;
    expect(approveBtn).toBeDefined();
    expect(rejectBtn).toBeDefined();

    approveBtn!.click();
    expect(onApprove).toHaveBeenCalledWith(waitingView, 'allow-once');

    rejectBtn!.click();
    expect(onReject).toHaveBeenCalledWith(waitingView);
  });
});

describe('ProposalBubble, SessionTray, HoverBar, OverflowBadge, PixelToast', () => {
  it('renders proposal prompt and invokes accept/reject callbacks', () => {
    const onAccept = vi.fn();
    const onReject = vi.fn();
    const sessions = [
      makeSession({ id: 's1', title: '一' }),
      makeSession({ id: 's2', source: 'hosted', title: '二' }),
    ];
    const proposal: Proposal = {
      id: 'prop-1',
      kind: 'send',
      targetId: 's2',
      text: '把类型错误也修掉',
      state: 'pending',
    };

    const bubble = new ProposalBubble({
      onAccept,
      onReject,
      onLayoutChange: vi.fn(),
    });
    bubble.setSessions(sessions);
    bubble.setProposals([proposal]);

    expect(bubble.element.hidden).toBe(false);
    expect(bubble.element.textContent).toContain('要转给 2 号：把类型错误也修掉？');

    const [acceptBtn, rejectBtn] = Array.from(
      bubble.element.querySelectorAll('.px-proposal-actions button'),
    ) as HTMLButtonElement[];
    expect(acceptBtn.textContent).toBe('好');
    expect(acceptBtn.classList.contains('px-btn--gemini')).toBe(true);
    expect(rejectBtn.textContent).toBe('不要');

    acceptBtn.click();
    expect(onAccept).toHaveBeenCalledWith('prop-1');
    rejectBtn.click();
    expect(onReject).toHaveBeenCalledWith('prop-1');
  });

  it('renders SessionTray in priority order and triggers selection', () => {
    const onSelectSession = vi.fn();
    const tray = new SessionTray({
      onSelectSession,
      onClose: vi.fn(),
      onLayoutChange: vi.fn(),
    });
    const sWorking = makeSession({ id: 's1', status: 'working', title: '干活' });
    const sError = makeSession({ id: 's2', status: 'error', title: '炸了', unread: true });
    tray.setSessions([sWorking, sError]);
    tray.open();

    const rows = Array.from(tray.element.querySelectorAll('.px-tray-item')) as HTMLButtonElement[];
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('2号');
    expect(rows[0].textContent).toContain('炸了');

    rows[0].click();
    expect(onSelectSession).toHaveBeenCalledWith(sError, 2);
  });

  it('renders HoverBar pixel buttons, OverflowBadge, and PixelToast', () => {
    const onChat = vi.fn();
    const onTray = vi.fn();
    const onHide = vi.fn();
    const bar = new HoverBar({
      onChatClick: onChat,
      onTrayClick: onTray,
      onHideClick: onHide,
      onHoverChange: vi.fn(),
    });
    bar.setVisible(true);
    bar.setActiveState({ chatOpen: false, trayOpen: false, hasUnread: true });

    const btns = Array.from(bar.element.querySelectorAll('button'));
    expect(btns).toHaveLength(3);
    expect(bar.element.querySelectorAll('svg')).toHaveLength(3);
    expect((bar.element.querySelector('.px-unread-dot') as HTMLElement).hidden).toBe(false);

    btns[0].click();
    btns[1].click();
    btns[2].click();
    expect(onChat).toHaveBeenCalledTimes(1);
    expect(onTray).toHaveBeenCalledTimes(1);
    expect(onHide).toHaveBeenCalledTimes(1);

    const onBadge = vi.fn();
    const badge = new OverflowBadge(onBadge);
    badge.setCount(3);
    expect(badge.element.hidden).toBe(false);
    expect(badge.element.textContent).toBe('+3');
    badge.element.click();
    expect(onBadge).toHaveBeenCalledTimes(1);

    const toast = new PixelToast(vi.fn());
    vi.useFakeTimers();
    try {
      toast.show('已复制对话 ID', { anchorSessionId: 'mini-3' });
      expect(toast.isVisible).toBe(true);
      expect(toast.anchorSessionId).toBe('mini-3');
      expect(toast.element.textContent).toContain('已复制对话 ID');
      expect(toast.element.querySelector('.px-toast-tail')).not.toBeNull();

      vi.advanceTimersByTime(1499);
      expect(toast.isVisible).toBe(true);

      vi.advanceTimersByTime(1);
      expect(toast.isVisible).toBe(false);
      expect(toast.anchorSessionId).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ChatHistoryPanel DOM & context menu entry', () => {
  it('history panel lists entries oldest first and scrolls to newest', () => {
    const now = new Date(2026, 11, 4, 15, 0, 0);
    const panel = new ChatHistoryPanel({
      onClear: vi.fn(),
      onLayoutChange: vi.fn(),
      now: () => now,
    });

    // Simulate scrollable list height in happy-dom
    Object.defineProperty(panel.listEl, 'scrollHeight', {
      configurable: true,
      get: () => 480,
    });

    const entries: ChatEntry[] = [
      { ts: new Date(2026, 11, 4, 14, 5, 0).getTime(), role: 'cat', kind: 'heartbeat', text: '主动搭话内容' },
      { ts: new Date(2026, 11, 3, 21, 9, 0).getTime(), role: 'user', kind: 'chat', text: '昨天的提问' },
      { ts: new Date(2026, 11, 4, 14, 30, 0).getTime(), role: 'cat', kind: 'summon', text: '帮你看了屏幕' },
    ];

    panel.open(entries);

    expect(panel.isOpen).toBe(true);
    expect(panel.element.hidden).toBe(false);

    const rows = Array.from(panel.element.querySelectorAll('.px-history-item'));
    expect(rows).toHaveLength(3);

    // Oldest first: 12/3 21:09 -> 14:05 -> 14:30
    expect(rows[0].textContent).toContain('12/3 21:09');
    expect(rows[0].textContent).toContain('你');
    expect(rows[0].textContent).toContain('昨天的提问');

    expect(rows[1].textContent).toContain('14:05');
    expect(rows[1].textContent).toContain('氖猫');
    expect(rows[1].textContent).toContain('（搭话）');
    expect(rows[1].textContent).toContain('主动搭话内容');

    expect(rows[2].textContent).toContain('14:30');
    expect(rows[2].textContent).toContain('氖猫');
    expect(rows[2].textContent).toContain('（帮你看）');
    expect(rows[2].textContent).toContain('帮你看了屏幕');

    expect(panel.listEl.scrollTop).toBe(480);

    // Real-time append while open adds entry at bottom and keeps scrolled to newest
    panel.appendEntry({
      ts: new Date(2026, 11, 4, 14, 59, 0).getTime(),
      role: 'cat',
      kind: 'chat',
      text: '新来的回复',
    });
    const updatedRows = Array.from(panel.element.querySelectorAll('.px-history-item'));
    expect(updatedRows).toHaveLength(4);
    expect(updatedRows[3].textContent).toContain('14:59');
    expect(updatedRows[3].textContent).toContain('新来的回复');
    expect(panel.listEl.scrollTop).toBe(480);
  });

  it('clear needs a second click within 3 seconds', () => {
    const onClear = vi.fn();
    const panel = new ChatHistoryPanel({
      onClear,
      onLayoutChange: vi.fn(),
    });
    panel.open([
      { ts: 1000, role: 'user', kind: 'chat', text: '测试一条' },
    ]);

    const clearBtn = panel.element.querySelector('.px-history-clear-btn') as HTMLButtonElement;
    expect(clearBtn).not.toBeNull();
    expect(clearBtn.textContent).toBe('清空记录');

    vi.useFakeTimers();
    try {
      // First click arms confirmation but does not clear yet
      clearBtn.click();
      expect(clearBtn.textContent).toBe('确定清空？');
      expect(onClear).not.toHaveBeenCalled();

      // Waiting 3 seconds resets back to default without clearing
      vi.advanceTimersByTime(3000);
      expect(clearBtn.textContent).toBe('清空记录');
      expect(onClear).not.toHaveBeenCalled();

      // Click once, then again within 3 seconds -> clears
      clearBtn.click();
      expect(clearBtn.textContent).toBe('确定清空？');
      vi.advanceTimersByTime(2999);
      clearBtn.click();

      expect(onClear).toHaveBeenCalledTimes(1);
      expect(clearBtn.textContent).toBe('清空记录');
      expect(panel.element.querySelectorAll('.px-history-item')).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('context menu offers 聊天记录', () => {
    const model = buildContextMenuModel({
      visible: true,
      scale: 2,
      brainModel: '',
      screenWatch: 'peek',
      lighting: 'time',
      soundVolume: 0.5,
      soundMuted: false,
      actor3d: false,
    });
    expect(model).toContainEqual(
      expect.objectContaining({
        kind: 'action',
        label: '聊天记录',
        action: 'chatHistory',
      }),
    );
  });
});

describe('QuitPleaBubble DOM & state flow', () => {
  function makeAtlas(animNames: string[]): AtlasJson {
    const anims: AtlasJson['anims'] = {};
    for (const name of animNames) {
      anims[name] = { frames: ['f0'], ms: 100, loop: true };
    }
    return {
      image: 'big.png',
      nativeSize: { w: 77, h: 122 },
      baseline: 110,
      frames: { f0: { x: 0, y: 0, w: 10, h: 10 } },
      anims,
    };
  }

  it('confirm quits after the farewell line', () => {
    vi.useFakeTimers();
    try {
      const onQuit = vi.fn();
      const plea = new QuitPleaBubble({
        onQuit,
        onLayoutChange: vi.fn(),
        random: () => 0,
      });

      plea.requestQuit();
      expect(plea.isVisible).toBe(true);
      expect(plea.confirmBtn.textContent).toBe('真的要走');

      plea.confirmBtn.click();
      expect(plea.textEl.textContent).toBe(QUIT_FAREWELL_LINE);
      expect(plea.actionsEl.hidden).toBe(true);
      expect(onQuit).not.toHaveBeenCalled();

      vi.advanceTimersByTime(799);
      expect(onQuit).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1);
      expect(onQuit).toHaveBeenCalledTimes(1);
      expect(plea.isVisible).toBe(false);

      plea.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('stay cancels and shows a happy line', () => {
    vi.useFakeTimers();
    try {
      let now = 100;
      const atlas = makeAtlas(['idle', 'cry', 'pet_enjoy']);
      const brain = new BigCatBrain({ now: 0, atlas, random: () => 0.99 });
      const mood = new MoodEngine({ now: 0 });
      const startAffection = mood.mood.affection;
      const onQuit = vi.fn();

      const plea = new QuitPleaBubble({
        onQuit,
        onLayoutChange: vi.fn(),
        bigCat: brain,
        atlas,
        mood,
        now: () => now,
        random: () => 0,
      });

      plea.requestQuit();
      expect(brain.update(now)).toBe('cry');
      expect(plea.stayBtn.textContent).toBe('再陪陪你');

      now = 500;
      plea.stayBtn.click();
      expect(onQuit).not.toHaveBeenCalled();
      expect(plea.actionsEl.hidden).toBe(true);
      expect(plea.textEl.textContent).toBe(QUIT_HAPPY_LINE);
      expect(mood.mood.affection).toBe(startAffection + 5);
      expect(brain.update(now)).toBe('pet_enjoy');
      expect(brain.update(now + 1499)).toBe('pet_enjoy');
      expect(brain.update(now + 1500)).toBe('idle');

      vi.advanceTimersByTime(1999);
      expect(plea.isVisible).toBe(true);

      vi.advanceTimersByTime(1);
      expect(plea.isVisible).toBe(false);
      expect(onQuit).not.toHaveBeenCalled();

      plea.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('no answer in 10s cancels without affection', () => {
    vi.useFakeTimers();
    try {
      const atlas = makeAtlas(['idle', 'cry']);
      const brain = new BigCatBrain({ now: 0, atlas, random: () => 0.99 });
      const mood = new MoodEngine({ now: 0 });
      const startAffection = mood.mood.affection;
      const onQuit = vi.fn();

      const plea = new QuitPleaBubble({
        onQuit,
        onLayoutChange: vi.fn(),
        bigCat: brain,
        atlas,
        mood,
        now: () => 100,
      });

      plea.requestQuit();
      expect(plea.isVisible).toBe(true);
      expect(brain.update(100)).toBe('cry');

      vi.advanceTimersByTime(9999);
      expect(plea.isVisible).toBe(true);

      vi.advanceTimersByTime(1);
      expect(plea.isVisible).toBe(false);
      expect(plea.isPleading).toBe(false);
      expect(onQuit).not.toHaveBeenCalled();
      expect(mood.mood.affection).toBe(startAffection);
      expect(brain.update(10_200)).toBe('idle');

      plea.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('esc cancels the plea', () => {
    const atlas = makeAtlas(['idle', 'cry']);
    const brain = new BigCatBrain({ now: 0, atlas, random: () => 0.99 });
    const mood = new MoodEngine({ now: 0 });
    const startAffection = mood.mood.affection;
    const onQuit = vi.fn();

    const plea = new QuitPleaBubble({
      onQuit,
      onLayoutChange: vi.fn(),
      bigCat: brain,
      atlas,
      mood,
      now: () => 100,
    });

    plea.requestQuit();
    expect(plea.isPleading).toBe(true);
    expect(brain.update(100)).toBe('cry');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(plea.isVisible).toBe(false);
    expect(plea.isPleading).toBe(false);
    expect(onQuit).not.toHaveBeenCalled();
    expect(mood.mood.affection).toBe(startAffection);
    expect(brain.update(200)).toBe('idle');

    plea.dispose();
  });

  it('plea lines do not repeat back to back', () => {
    const plea = new QuitPleaBubble({
      onQuit: vi.fn(),
      onLayoutChange: vi.fn(),
      random: () => 0,
    });

    const seen: string[] = [];
    for (let i = 0; i < 8; i++) {
      plea.requestQuit();
      const line = plea.textEl.textContent ?? '';
      expect(QUIT_PLEA_LINES).toContain(line);
      seen.push(line);
      plea.cancel();
    }

    for (let i = 1; i < seen.length; i++) {
      expect(seen[i]).not.toBe(seen[i - 1]);
    }

    plea.dispose();
  });

  it('falls back cry -> sulk -> idle, pet_enjoy -> idle, and skips animations in reduced motion', () => {
    const sulkOnlyAtlas = makeAtlas(['idle', 'sulk']);
    const sulkBrain = new BigCatBrain({ now: 0, atlas: sulkOnlyAtlas, random: () => 0.99 });
    const sulkPlea = new QuitPleaBubble({
      onQuit: vi.fn(),
      onLayoutChange: vi.fn(),
      bigCat: sulkBrain,
      atlas: sulkOnlyAtlas,
      now: () => 100,
    });
    sulkPlea.requestQuit();
    expect(sulkBrain.update(100)).toBe('sulk');
    sulkPlea.stayBtn.click();
    expect(sulkBrain.update(200)).toBe('idle');
    sulkPlea.dispose();

    const idleOnlyAtlas = makeAtlas(['idle']);
    const idleBrain = new BigCatBrain({ now: 0, atlas: idleOnlyAtlas, random: () => 0.99 });
    const idlePlea = new QuitPleaBubble({
      onQuit: vi.fn(),
      onLayoutChange: vi.fn(),
      bigCat: idleBrain,
      atlas: idleOnlyAtlas,
      now: () => 100,
    });
    idlePlea.requestQuit();
    expect(idleBrain.update(100)).toBe('idle');
    idlePlea.dispose();

    const fullAtlas = makeAtlas(['idle', 'cry', 'pet_enjoy']);
    const rmBrain = new BigCatBrain({ now: 0, atlas: fullAtlas, random: () => 0.99 });
    const rmPlea = new QuitPleaBubble({
      onQuit: vi.fn(),
      onLayoutChange: vi.fn(),
      bigCat: rmBrain,
      atlas: fullAtlas,
      isReducedMotion: () => true,
      now: () => 100,
    });
    rmPlea.requestQuit();
    expect(rmPlea.isVisible).toBe(true);
    expect(rmPlea.actionsEl.hidden).toBe(false);
    expect(rmBrain.update(100)).toBe('idle');
    rmPlea.stayBtn.click();
    expect(rmPlea.textEl.textContent).toBe(QUIT_HAPPY_LINE);
    expect(rmBrain.update(200)).toBe('idle');
    rmPlea.dispose();
  });
});

describe('MemoryPanel DOM interactions', () => {
  it('memory panel shows three tabs and groups diary by date', async () => {
    const items: MemoryItem[] = [
      { id: 'a1', kind: 'about_you', date: '2026-12-01', text: '喜欢喝冰美式' },
      { id: 'd1', kind: 'diary', date: '2026-12-02', text: '那天聊了很久像素画' },
      { id: 'd2', kind: 'diary', date: '2026-12-04', text: '今天一起写了记忆面板' },
      { id: 'd3', kind: 'diary', date: '2026-12-04', text: '顺便修了右键菜单' },
      { id: 'd4', kind: 'diary', date: '2026-12-03', text: '测试了挽留气泡' },
      { id: 's1', kind: 'self', date: '2026-12-01', text: '喜欢窝在右下角晒太阳' },
    ];

    const panel = new MemoryPanel({
      listMemories: vi.fn().mockResolvedValue(items),
      onUpdate: vi.fn(),
      onForget: vi.fn(),
      onClearAll: vi.fn(),
      onLayoutChange: vi.fn(),
    });

    await panel.open();
    expect(panel.isOpen).toBe(true);
    expect(panel.element.hidden).toBe(false);

    const tabs = Array.from(panel.element.querySelectorAll('[role="tab"]')) as HTMLButtonElement[];
    expect(tabs.map((t) => t.textContent)).toEqual(['关于你', '我们的事', '她自己']);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(panel.listEl.textContent).toContain('喜欢喝冰美式');
    expect(panel.listEl.textContent).toContain('2026-12-01');
    expect(panel.listEl.textContent).not.toContain('今天一起写了记忆面板');

    // Switch to 我们的事 tab -> grouped by date, newest first
    tabs[1].click();
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
    const groups = Array.from(panel.listEl.querySelectorAll('.px-memory-group'));
    expect(groups).toHaveLength(3);
    const groupDates = groups.map(
      (g) => g.querySelector('.px-memory-group-date')?.textContent,
    );
    expect(groupDates).toEqual(['2026-12-04', '2026-12-03', '2026-12-02']);
    expect(groups[0].querySelectorAll('.px-memory-item')).toHaveLength(2);
    expect(groups[0].textContent).toContain('今天一起写了记忆面板');
    expect(groups[0].textContent).toContain('顺便修了右键菜单');

    // Switch to 她自己 tab
    tabs[2].click();
    expect(tabs[2].getAttribute('aria-selected')).toBe('true');
    expect(panel.listEl.textContent).toContain('喜欢窝在右下角晒太阳');
    expect(panel.listEl.textContent).not.toContain('喜欢喝冰美式');

    panel.dispose();
  });

  it('editing an item saves on enter and cancels on esc', async () => {
    const items: MemoryItem[] = [
      { id: 'a1', kind: 'about_you', date: '2026-12-04', text: '喜欢喝冰美式' },
    ];
    const onUpdate = vi.fn().mockResolvedValue({
      id: 'a1',
      kind: 'about_you',
      date: '2026-12-04',
      text: '喜欢喝燕麦拿铁',
    });

    const panel = new MemoryPanel({
      listMemories: vi.fn().mockResolvedValue(items),
      onUpdate,
      onForget: vi.fn(),
      onClearAll: vi.fn(),
      onLayoutChange: vi.fn(),
    });
    await panel.open();

    // Click text to enter edit mode, modify, press Esc -> cancels without saving
    const textEl = panel.listEl.querySelector('.px-memory-text') as HTMLElement;
    expect(textEl).not.toBeNull();
    textEl.click();

    const escInput = panel.listEl.querySelector('.px-memory-edit-input') as HTMLInputElement;
    expect(escInput).not.toBeNull();
    expect(escInput.value).toBe('喜欢喝冰美式');
    escInput.value = '不想保存的改动';
    escInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(onUpdate).not.toHaveBeenCalled();
    expect(panel.isOpen).toBe(true);
    expect(panel.listEl.querySelector('.px-memory-edit-input')).toBeNull();
    expect(panel.listEl.querySelector('.px-memory-text')?.textContent).toBe('喜欢喝冰美式');

    // Click text again, change value, press Enter -> calls onUpdate and updates text
    (panel.listEl.querySelector('.px-memory-text') as HTMLElement).click();
    const saveInput = panel.listEl.querySelector('.px-memory-edit-input') as HTMLInputElement;
    expect(saveInput).not.toBeNull();
    saveInput.value = '喜欢喝燕麦拿铁';
    saveInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await Promise.resolve();
    await Promise.resolve();

    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(onUpdate).toHaveBeenCalledWith('a1', '喜欢喝燕麦拿铁');
    expect(panel.listEl.querySelector('.px-memory-edit-input')).toBeNull();
    expect(panel.listEl.querySelector('.px-memory-text')?.textContent).toBe('喜欢喝燕麦拿铁');

    panel.dispose();
  });

  it('delete needs a second click within 3 seconds', async () => {
    const onForget = vi.fn().mockResolvedValue(true);
    const panel = new MemoryPanel({
      listMemories: vi.fn().mockResolvedValue([
        { id: 'a1', kind: 'about_you', date: '2026-12-04', text: '要删掉的记忆' },
      ]),
      onUpdate: vi.fn(),
      onForget,
      onClearAll: vi.fn(),
      onLayoutChange: vi.fn(),
    });
    await panel.open();

    const getDelBtn = () =>
      panel.listEl.querySelector('.px-memory-delete-btn') as HTMLButtonElement;
    expect(getDelBtn().textContent).toBe('删');

    vi.useFakeTimers();
    try {
      // First click arms confirmation without deleting
      getDelBtn().click();
      expect(getDelBtn().textContent).toBe('确定？');
      expect(onForget).not.toHaveBeenCalled();

      // After 3 seconds, resets back to 删
      vi.advanceTimersByTime(3000);
      expect(getDelBtn().textContent).toBe('删');
      expect(onForget).not.toHaveBeenCalled();

      // Click once, then again within 3 seconds -> deletes
      getDelBtn().click();
      expect(getDelBtn().textContent).toBe('确定？');
      vi.advanceTimersByTime(2999);
      getDelBtn().click();
      await Promise.resolve();

      expect(onForget).toHaveBeenCalledTimes(1);
      expect(onForget).toHaveBeenCalledWith('a1');
      expect(panel.listEl.querySelectorAll('.px-memory-item')).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
    panel.dispose();
  });

  it('clear all needs confirmation', async () => {
    const onClearAll = vi.fn().mockResolvedValue(undefined);
    const panel = new MemoryPanel({
      listMemories: vi.fn().mockResolvedValue([
        { id: 'a1', kind: 'about_you', date: '2026-12-04', text: '一条记忆' },
      ]),
      onUpdate: vi.fn(),
      onForget: vi.fn(),
      onClearAll,
      onLayoutChange: vi.fn(),
    });
    await panel.open();

    expect(panel.clearBtn.textContent).toBe('一键清空');

    vi.useFakeTimers();
    try {
      panel.clearBtn.click();
      expect(panel.clearBtn.textContent).toBe('真的清空所有记忆？');
      expect(onClearAll).not.toHaveBeenCalled();

      // Waiting 3 seconds resets without clearing
      vi.advanceTimersByTime(3000);
      expect(panel.clearBtn.textContent).toBe('一键清空');
      expect(onClearAll).not.toHaveBeenCalled();

      // Second click within 3 seconds clears all
      panel.clearBtn.click();
      expect(panel.clearBtn.textContent).toBe('真的清空所有记忆？');
      vi.advanceTimersByTime(2999);
      panel.clearBtn.click();

      expect(onClearAll).toHaveBeenCalledTimes(1);
      expect(panel.clearBtn.textContent).toBe('一键清空');
      expect(panel.listEl.textContent).toContain('她还什么都没记住呢');
    } finally {
      vi.useRealTimers();
    }
    panel.dispose();
  });

  it('refreshes on memory-changed', async () => {
    const listMemories = vi
      .fn<() => Promise<MemoryItem[]>>()
      .mockResolvedValueOnce([
        { id: 'a1', kind: 'about_you', date: '2026-12-04', text: '初始记忆' },
      ])
      .mockResolvedValueOnce([
        { id: 'a1', kind: 'about_you', date: '2026-12-04', text: '初始记忆' },
        { id: 'a2', kind: 'about_you', date: '2026-12-04', text: '聊天中新记住的事' },
      ]);

    const panel = new MemoryPanel({
      listMemories,
      onUpdate: vi.fn(),
      onForget: vi.fn(),
      onClearAll: vi.fn(),
      onLayoutChange: vi.fn(),
    });

    // When closed, memory-changed does not fetch
    await panel.handleMemoryChanged();
    expect(listMemories).not.toHaveBeenCalled();

    // Open panel -> loads initial items
    await panel.open();
    expect(listMemories).toHaveBeenCalledTimes(1);
    expect(panel.listEl.textContent).toContain('初始记忆');
    expect(panel.listEl.textContent).not.toContain('聊天中新记住的事');

    // Receive memory-changed while open -> refreshes and renders new item
    await panel.handleMemoryChanged();
    expect(listMemories).toHaveBeenCalledTimes(2);
    expect(panel.listEl.textContent).toContain('聊天中新记住的事');

    panel.dispose();
  });

  it('empty state text', async () => {
    const panel = new MemoryPanel({
      listMemories: vi.fn().mockResolvedValue([]),
      onUpdate: vi.fn(),
      onForget: vi.fn(),
      onClearAll: vi.fn(),
      onLayoutChange: vi.fn(),
    });

    await panel.open();
    expect(panel.listEl.textContent).toContain('她还什么都没记住呢');

    const tabs = Array.from(panel.element.querySelectorAll('[role="tab"]')) as HTMLButtonElement[];
    tabs[1].click();
    expect(panel.listEl.textContent).toContain('她还什么都没记住呢');
    tabs[2].click();
    expect(panel.listEl.textContent).toContain('她还什么都没记住呢');

    panel.dispose();
  });
});
