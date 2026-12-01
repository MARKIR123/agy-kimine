import { describe, expect, it } from 'vitest';
import type { Proposal, SessionView } from '../src/shared/types.js';
import { getCardActions, pickAllowOnceOptionId } from '../src/renderer/ui/card.js';
import { formatProposalPrompt } from '../src/renderer/ui/bubble.js';
import { sortSessionsForTray } from '../src/renderer/ui/tray.js';

function makeSession(overrides: Partial<SessionView> & { id: string }): SessionView {
  return {
    source: 'desktop',
    title: '会话',
    status: 'working',
    label: '干活中',
    startedAt: 1000,
    updatedAt: 2000,
    unread: false,
    commandable: (overrides.source ?? 'desktop') === 'hosted',
    ...overrides,
  };
}

describe('sortSessionsForTray', () => {
  it('orders sessions by aggregate priority: waiting > maybe-waiting > error > unread done > working > thinking > idle/read done', () => {
    const sessions: SessionView[] = [
      makeSession({ id: 'idle', status: 'idle', updatedAt: 9000 }),
      makeSession({ id: 'thinking', status: 'thinking', updatedAt: 8000 }),
      makeSession({ id: 'working', status: 'working', updatedAt: 7000 }),
      makeSession({ id: 'done-read', status: 'done', unread: false, updatedAt: 6000 }),
      makeSession({ id: 'done-unread', status: 'done', unread: true, updatedAt: 5000 }),
      makeSession({ id: 'err', status: 'error', unread: true, updatedAt: 4000 }),
      makeSession({ id: 'maybe', status: 'maybe-waiting', updatedAt: 3000 }),
      makeSession({ id: 'wait', status: 'waiting', updatedAt: 2000 }),
    ];

    const sorted = sortSessionsForTray(sessions);
    expect(sorted.map((item) => item.session.id)).toEqual([
      'wait',
      'maybe',
      'err',
      'done-unread',
      'working',
      'thinking',
      'idle',
      'done-read',
    ]);
    // Slot numbers preserve arrival order (1-based)
    expect(sorted[0].slotIndex).toBe(8);
    expect(sorted[0].slotLabel).toBe('8号');
  });
});

describe('getCardActions & pickAllowOnceOptionId', () => {
  it('returns approve/reject/goLook/expand when permission is pending', () => {
    const session = makeSession({
      id: 'h1',
      source: 'hosted',
      status: 'waiting',
      commandable: true,
      permission: {
        requestId: 'req-1',
        toolName: 'run_command',
        summary: 'npm test',
        options: [
          { optionId: 'always', kind: 'allow_always', name: 'Always' },
          { optionId: 'once', kind: 'allow_once', name: 'Allow Once' },
          { optionId: 'deny', kind: 'reject_once', name: 'Reject' },
        ],
      },
    });

    expect(getCardActions(session).map((a) => a.kind)).toEqual([
      'approve',
      'reject',
      'goLook',
      'expand',
    ]);
    expect(pickAllowOnceOptionId(session.permission!.options)).toBe('once');
  });

  it('returns reply and expand for hosted session without permission', () => {
    const session = makeSession({
      id: 'h2',
      source: 'hosted',
      status: 'working',
      commandable: true,
    });
    expect(getCardActions(session).map((a) => a.kind)).toEqual(['reply', 'expand']);
  });

  it('returns expand and goLook for desktop and external-cli sessions', () => {
    const desktop = makeSession({ id: 'd1', source: 'desktop' });
    const cli = makeSession({ id: 'c1', source: 'external-cli' });

    const dActions = getCardActions(desktop);
    const cActions = getCardActions(cli);

    expect(dActions.map((a) => a.kind)).toEqual(['expand', 'goLook']);
    expect(dActions.find((a) => a.kind === 'goLook')?.copiesId).toBe(false);

    expect(cActions.map((a) => a.kind)).toEqual(['expand', 'goLook']);
    expect(cActions.find((a) => a.kind === 'goLook')?.copiesId).toBe(true);
  });
});

describe('formatProposalPrompt', () => {
  const sessions: SessionView[] = [
    makeSession({ id: 's1', source: 'desktop', title: '任务一' }),
    makeSession({ id: 's2', source: 'hosted', title: '修复测试' }),
  ];

  it('formats send proposal with 1-based slot number', () => {
    const proposal: Proposal = {
      id: 'p1',
      kind: 'send',
      targetId: 's2',
      text: '跑一遍全量测试',
      state: 'pending',
    };
    expect(formatProposalPrompt(proposal, sessions)).toBe(
      '要转给 2 号：跑一遍全量测试？',
    );
  });

  it('formats new session proposal with short cwd', () => {
    const proposal: Proposal = {
      id: 'p2',
      kind: 'new',
      cwd: 'C:\\work\\agy-mascot',
      text: '修一下样式',
      state: 'pending',
    };
    expect(formatProposalPrompt(proposal, sessions)).toBe(
      '要新开对话（agy-mascot）：修一下样式？',
    );
  });
});
