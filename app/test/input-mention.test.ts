import { describe, expect, it } from 'vitest';
import type { SessionView } from '../src/shared/types.js';
import { getMentionCandidates, parseMention } from '../src/renderer/ui/input.js';

function makeSession(overrides: Partial<SessionView> & { id: string }): SessionView {
  return {
    source: 'hosted',
    title: '默认任务',
    status: 'working',
    label: '运行中',
    startedAt: 1000,
    updatedAt: 2000,
    unread: false,
    commandable: (overrides.source ?? 'hosted') === 'hosted',
    ...overrides,
  };
}

describe('parseMention', () => {
  const sessions: SessionView[] = [
    makeSession({
      id: 'sess-desktop-1',
      source: 'desktop',
      title: '桌面端重构',
      commandable: false,
    }),
    makeSession({
      id: 'sess-hosted-2',
      source: 'hosted',
      title: '修复登录接口',
      commandable: true,
    }),
    makeSession({
      id: 'sess-cli-3',
      source: 'external-cli',
      title: 'Orca 工人构建',
      commandable: false,
    }),
    makeSession({
      id: 'sess-hosted-4',
      source: 'hosted',
      title: '编写单元测试',
      commandable: true,
    }),
  ];

  it('returns null when text does not start with @', () => {
    expect(parseMention('帮我看看现在有哪些对话', sessions)).toBeNull();
    expect(parseMention('   你好氖猫', sessions)).toBeNull();
    expect(parseMention('email user@example.com', sessions)).toBeNull();
    expect(parseMention('', sessions)).toBeNull();
  });

  it('parses @2号 跑测试 into the second session id and body', () => {
    expect(parseMention('@2号 跑测试', sessions)).toEqual({
      targetId: 'sess-hosted-2',
      body: '跑测试',
    });
  });

  it('also accepts numeric shorthand @4 and preserves multiline body', () => {
    expect(parseMention('@4 补充边界用例\n再跑一次 vitest', sessions)).toEqual({
      targetId: 'sess-hosted-4',
      body: '补充边界用例\n再跑一次 vitest',
    });
  });

  it('matches by title prefix when referencing a hosted session', () => {
    expect(parseMention('@修复登录 再检查一下 token', sessions)).toEqual({
      targetId: 'sess-hosted-2',
      body: '再检查一下 token',
    });
  });

  it('returns read-only error when @ targets a desktop session', () => {
    expect(parseMention('@1号 跑测试', sessions)).toEqual({
      error: '这个对话只能去看看',
    });
    expect(parseMention('@桌面端 停一下', sessions)).toEqual({
      error: '这个对话只能去看看',
    });
  });

  it('returns read-only error when @ targets an external-cli session', () => {
    expect(parseMention('@3号 停一下', sessions)).toEqual({
      error: '这个对话只能去看看',
    });
  });

  it('returns error when @ targets a non-existent session', () => {
    const res = parseMention('@不存在 x', sessions);
    expect(res).not.toBeNull();
    expect(res && 'error' in res).toBe(true);
  });

  it('returns error when slot number is out of range', () => {
    const res = parseMention('@9号 跑测试', sessions);
    expect(res).not.toBeNull();
    expect(res && 'error' in res).toBe(true);
  });

  it('returns error when message body after @target is empty', () => {
    const res = parseMention('@2号   ', sessions);
    expect(res).not.toBeNull();
    expect(res && 'error' in res).toBe(true);
  });
});

describe('getMentionCandidates', () => {
  const sessions: SessionView[] = [
    makeSession({
      id: 's1',
      source: 'desktop',
      title: '桌面研究',
      commandable: false,
    }),
    makeSession({
      id: 's2',
      source: 'hosted',
      title: '前端卡片',
      commandable: true,
    }),
  ];

  it('lists all sessions with slot labels and read-only hint when typing @', () => {
    const res = getMentionCandidates('@', sessions);
    expect(res).not.toBeNull();
    expect(res?.items).toHaveLength(2);
    expect(res?.items[0]).toMatchObject({
      slotLabel: '1号',
      commandable: false,
      hint: '只能去看看',
    });
    expect(res?.items[1]).toMatchObject({
      slotLabel: '2号',
      commandable: true,
    });
  });

  it('filters candidates by slot number or title query', () => {
    const bySlot = getMentionCandidates('@2', sessions);
    expect(bySlot?.items.map((i) => i.session.id)).toEqual(['s2']);

    const byTitle = getMentionCandidates('@桌面', sessions);
    expect(byTitle?.items.map((i) => i.session.id)).toEqual(['s1']);
  });

  it('returns null once a space follows the mention token or without leading @', () => {
    expect(getMentionCandidates('@2号 跑测试', sessions)).toBeNull();
    expect(getMentionCandidates('普通消息', sessions)).toBeNull();
  });
});
