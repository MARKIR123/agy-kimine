import { describe, expect, it, vi } from 'vitest';
import {
  APPROVAL_TOOLS,
  MAX_MINIS,
  MAYBE_WAITING_MS,
  MINI_RETIRE_MS,
  STALE_MS,
} from '../src/shared/config.js';
import type { BridgeEvent, SessionView } from '../src/shared/types.js';
import { SessionRegistry } from '../src/main/registry.js';

function makeEvent(
  overrides: Partial<BridgeEvent> & Pick<BridgeEvent, 'ev' | 'conversationId' | 't'>,
): BridgeEvent {
  return {
    store: 'desktop',
    ...overrides,
  };
}

describe('SessionRegistry', () => {
  it('assigns source and commandable based on store and registerHosted', () => {
    const reg = new SessionRegistry();

    reg.applyHook(
      makeEvent({ ev: 'SessionStart', conversationId: 'd1', t: 1000, store: 'desktop' }),
    );
    expect(reg.get('d1')?.source).toBe('desktop');
    expect(reg.get('d1')?.commandable).toBe(false);

    reg.applyHook(
      makeEvent({ ev: 'SessionStart', conversationId: 'c1', t: 1001, store: 'cli' }),
    );
    expect(reg.get('c1')?.source).toBe('external-cli');
    expect(reg.get('c1')?.commandable).toBe(false);

    reg.registerHosted('h1', 'hosted', 'Hosted Task');
    reg.applyHook(
      makeEvent({ ev: 'PreInvocation', conversationId: 'h1', t: 1002, store: 'cli' }),
    );
    expect(reg.get('h1')?.source).toBe('hosted');
    expect(reg.get('h1')?.commandable).toBe(true);
    expect(reg.get('h1')?.title).toBe('Hosted Task');
  });

  it('tracks thinking, working, maybe-waiting on approval tools, and return to working on PostToolUse', () => {
    const reg = new SessionRegistry();
    const approvalTool = APPROVAL_TOOLS[0];

    reg.applyHook(
      makeEvent({ ev: 'PreInvocation', conversationId: 'c1', t: 1000, store: 'desktop' }),
    );
    expect(reg.get('c1')?.status).toBe('thinking');

    reg.applyHook(
      makeEvent({
        ev: 'PreToolUse',
        conversationId: 'c1',
        t: 2000,
        store: 'desktop',
        tool: { id: 't1', name: approvalTool, label: '运行 npm test' },
      }),
    );
    expect(reg.get('c1')?.status).toBe('working');
    expect(reg.get('c1')?.label).toBe('运行 npm test');

    reg.tick(2000 + MAYBE_WAITING_MS - 1);
    expect(reg.get('c1')?.status).toBe('working');

    reg.tick(2000 + MAYBE_WAITING_MS);
    expect(reg.get('c1')?.status).toBe('maybe-waiting');

    reg.applyHook(
      makeEvent({
        ev: 'PostToolUse',
        conversationId: 'c1',
        t: 2000 + MAYBE_WAITING_MS + 500,
        store: 'desktop',
        tool: { id: 't1', name: approvalTool, label: '运行 npm test' },
      }),
    );
    expect(reg.get('c1')?.status).toBe('working');
  });

  it('does not enter maybe-waiting for tools outside APPROVAL_TOOLS', () => {
    const reg = new SessionRegistry();

    reg.applyHook(
      makeEvent({
        ev: 'PreToolUse',
        conversationId: 'c1',
        t: 1000,
        store: 'desktop',
        tool: { id: 't1', name: 'read_file', label: '读 server.mjs' },
      }),
    );
    expect(reg.get('c1')?.status).toBe('working');

    reg.tick(1000 + MAYBE_WAITING_MS + 5000);
    expect(reg.get('c1')?.status).toBe('working');
  });

  it('never enters maybe-waiting when maybeWaiting option is false', () => {
    const reg = new SessionRegistry({ maybeWaiting: false });
    const approvalTool = APPROVAL_TOOLS[0];

    reg.applyHook(
      makeEvent({
        ev: 'PreToolUse',
        conversationId: 'c1',
        t: 1000,
        store: 'desktop',
        tool: { id: 't1', name: approvalTool, label: '运行 npm test' },
      }),
    );
    expect(reg.get('c1')?.status).toBe('working');

    reg.tick(1000 + MAYBE_WAITING_MS);
    expect(reg.get('c1')?.status).toBe('working');

    reg.tick(1000 + MAYBE_WAITING_MS * 3);
    expect(reg.get('c1')?.status).toBe('working');
  });

  it('handles Stop (done vs error) and markRead transitions to idle', () => {
    const reg = new SessionRegistry();

    reg.applyHook(
      makeEvent({
        ev: 'Stop',
        conversationId: 'c-ok',
        t: 1000,
        store: 'desktop',
        terminationReason: 'NO_TOOL_CALL',
        fullyIdle: true,
      }),
    );
    expect(reg.get('c-ok')?.status).toBe('done');
    expect(reg.get('c-ok')?.unread).toBe(true);

    reg.markRead('c-ok');
    expect(reg.get('c-ok')?.status).toBe('idle');
    expect(reg.get('c-ok')?.unread).toBe(false);

    reg.applyHook(
      makeEvent({
        ev: 'Stop',
        conversationId: 'c-err',
        t: 2000,
        store: 'desktop',
        error: 'rate limit exceeded',
        terminationReason: 'ERROR',
        fullyIdle: true,
      }),
    );
    expect(reg.get('c-err')?.status).toBe('error');
    expect(reg.get('c-err')?.unread).toBe(true);

    reg.markRead('c-err');
    expect(reg.get('c-err')?.status).toBe('idle');
    expect(reg.get('c-err')?.unread).toBe(false);
  });

  it('clears dangling tools on Stop and PreInvocation, and transitions stale sessions to idle after STALE_MS', () => {
    const reg = new SessionRegistry();
    const approvalTool = APPROVAL_TOOLS[0];

    // Dangling tool cleared by Stop
    reg.applyHook(
      makeEvent({
        ev: 'PreToolUse',
        conversationId: 'c-stop',
        t: 1000,
        store: 'desktop',
        tool: { id: 't1', name: approvalTool, label: '运行 build' },
      }),
    );
    reg.applyHook(
      makeEvent({
        ev: 'Stop',
        conversationId: 'c-stop',
        t: 2000,
        store: 'desktop',
        fullyIdle: true,
      }),
    );
    expect(reg.get('c-stop')?.status).toBe('done');
    reg.tick(2000 + MAYBE_WAITING_MS + 1000);
    expect(reg.get('c-stop')?.status).toBe('done');

    // Dangling tool cleared by new PreInvocation
    reg.applyHook(
      makeEvent({
        ev: 'PreToolUse',
        conversationId: 'c-pre',
        t: 3000,
        store: 'desktop',
        tool: { id: 't2', name: approvalTool, label: '运行 lint' },
      }),
    );
    reg.applyHook(
      makeEvent({
        ev: 'PreInvocation',
        conversationId: 'c-pre',
        t: 4000,
        store: 'desktop',
      }),
    );
    expect(reg.get('c-pre')?.status).toBe('thinking');
    reg.tick(4000 + MAYBE_WAITING_MS + 1000);
    expect(reg.get('c-pre')?.status).toBe('thinking');

    // Any active in-progress state goes idle after STALE_MS without events
    reg.applyHook(
      makeEvent({
        ev: 'PreToolUse',
        conversationId: 'c-work',
        t: 4000,
        store: 'desktop',
        tool: { id: 'tw1', name: 'read_file', label: '读 a.ts' },
      }),
    );
    reg.tick(4000 + STALE_MS - 1);
    expect(reg.get('c-pre')?.status).toBe('thinking');
    expect(reg.get('c-work')?.status).toBe('working');
    reg.tick(4000 + STALE_MS);
    expect(reg.get('c-pre')?.status).toBe('idle');
    expect(reg.get('c-work')?.status).toBe('idle');
  });

  it('keeps unread done, error, and waiting sessions out of the STALE_MS fallback', () => {
    const reg = new SessionRegistry();

    reg.applyHook(
      makeEvent({
        ev: 'Stop',
        conversationId: 'c-done',
        t: 1000,
        store: 'desktop',
        fullyIdle: true,
      }),
    );
    reg.applyHook(
      makeEvent({
        ev: 'Stop',
        conversationId: 'c-err',
        t: 1000,
        store: 'desktop',
        error: 'boom',
        terminationReason: 'ERROR',
        fullyIdle: true,
      }),
    );
    reg.registerHosted('h-wait', 'hosted');
    reg.setPermission('h-wait', {
      requestId: 42,
      toolName: 'run_command',
      summary: '运行 deploy',
      options: [{ optionId: 'allow-once', kind: 'allow_once', name: '允许一次' }],
    });

    reg.tick(1000 + STALE_MS + 60000);

    expect(reg.get('c-done')?.status).toBe('done');
    expect(reg.get('c-done')?.unread).toBe(true);
    expect(reg.get('c-err')?.status).toBe('error');
    expect(reg.get('c-err')?.unread).toBe(true);
    expect(reg.get('h-wait')?.status).toBe('waiting');
    expect(reg.get('h-wait')?.permission?.requestId).toBe(42);
    expect(reg.visible().shown.map((s) => s.id)).toEqual([
      'c-done',
      'c-err',
      'h-wait',
    ]);
  });

  it('retires read done/idle sessions after MINI_RETIRE_MS while keeping unread sessions visible', () => {
    const reg = new SessionRegistry();

    reg.applyHook(
      makeEvent({
        ev: 'Stop',
        conversationId: 'c-read',
        t: 1000,
        store: 'desktop',
        fullyIdle: true,
      }),
    );
    reg.applyHook(
      makeEvent({
        ev: 'Stop',
        conversationId: 'c-unread',
        t: 1000,
        store: 'desktop',
        fullyIdle: true,
      }),
    );

    reg.markRead('c-read');

    reg.tick(1000 + MINI_RETIRE_MS - 1);
    expect(reg.visible().shown.map((s) => s.id)).toEqual(['c-read', 'c-unread']);

    reg.tick(1000 + MINI_RETIRE_MS);
    expect(reg.visible().shown.map((s) => s.id)).toEqual(['c-unread']);

    // Even much later, unread session is not retired
    reg.tick(1000 + MINI_RETIRE_MS * 5);
    expect(reg.visible().shown.map((s) => s.id)).toEqual(['c-unread']);
  });

  it('limits visible().shown to MAX_MINIS in arrival order, reports overflow, and excludes brain', () => {
    const reg = new SessionRegistry();

    reg.registerHosted('brain-1', 'brain', 'Neon Brain');

    for (let i = 1; i <= MAX_MINIS + 2; i++) {
      reg.applyHook(
        makeEvent({
          ev: 'PreInvocation',
          conversationId: `s${i}`,
          t: 1000 + i,
          store: 'desktop',
        }),
      );
    }

    const vis = reg.visible();
    expect(vis.shown).toHaveLength(MAX_MINIS);
    expect(vis.overflow).toBe(2);
    expect(vis.shown.map((s) => s.id)).toEqual(['s1', 's2', 's3', 's4', 's5', 's6']);
    expect(vis.shown.some((s) => s.source === 'brain')).toBe(false);
    expect(reg.get('brain-1')?.source).toBe('brain');
  });

  it('computes aggregate() by priority: waiting > error > unread done > working/thinking > idle', () => {
    const reg = new SessionRegistry();

    expect(reg.aggregate()).toBe('idle');

    // Brain activity does not affect aggregate
    reg.registerHosted('brain-1', 'brain');
    reg.applyHook(
      makeEvent({ ev: 'PreInvocation', conversationId: 'brain-1', t: 1000, store: 'cli' }),
    );
    expect(reg.aggregate()).toBe('idle');

    // Add unread done + error -> error wins
    reg.applyHook(
      makeEvent({ ev: 'Stop', conversationId: 'c-done', t: 1001, store: 'desktop', fullyIdle: true }),
    );
    expect(reg.aggregate()).toBe('done');

    reg.registerHosted('h-err', 'hosted');
    reg.markError('h-err', 'ACP crashed');
    expect(reg.aggregate()).toBe('error');

    // Add waiting -> waiting beats error
    reg.registerHosted('h-wait', 'hosted');
    const perm: NonNullable<SessionView['permission']> = {
      requestId: 1,
      toolName: 'run_command',
      summary: '运行 rm -rf',
      options: [{ optionId: 'allow-once', kind: 'allow_once', name: '允许一次' }],
    };
    reg.setPermission('h-wait', perm);
    expect(reg.get('h-wait')?.status).toBe('waiting');
    expect(reg.aggregate()).toBe('waiting');

    // Clearing permission returns hosted session to working; error now wins
    reg.setPermission('h-wait', undefined);
    expect(reg.get('h-wait')?.status).toBe('working');
    expect(reg.get('h-wait')?.permission).toBeUndefined();
    expect(reg.aggregate()).toBe('error');

    // maybe-waiting also outranks error
    reg.applyHook(
      makeEvent({
        ev: 'PreToolUse',
        conversationId: 'c-maybe',
        t: 2000,
        store: 'desktop',
        tool: { id: 'tm1', name: APPROVAL_TOOLS[0], label: '运行 deploy' },
      }),
    );
    reg.tick(2000 + MAYBE_WAITING_MS);
    expect(reg.get('c-maybe')?.status).toBe('maybe-waiting');
    expect(reg.aggregate()).toBe('maybe-waiting');
  });

  it('supports desktopStopFallbackMs opt-in and keeps it disabled by default', () => {
    // Default: disabled
    const defaultReg = new SessionRegistry();
    defaultReg.applyHook(
      makeEvent({ ev: 'PreInvocation', conversationId: 'd1', t: 1000, store: 'desktop' }),
    );
    defaultReg.applyHook(
      makeEvent({ ev: 'PostInvocation', conversationId: 'd1', t: 2000, store: 'desktop' }),
    );
    defaultReg.tick(2000 + 15000);
    expect(defaultReg.get('d1')?.status).toBe('thinking');

    // Opt-in enabled
    const fallbackReg = new SessionRegistry({ desktopStopFallbackMs: 15000 });
    fallbackReg.applyHook(
      makeEvent({ ev: 'PreInvocation', conversationId: 'd2', t: 1000, store: 'desktop' }),
    );
    fallbackReg.applyHook(
      makeEvent({ ev: 'PostInvocation', conversationId: 'd2', t: 2000, store: 'desktop' }),
    );
    fallbackReg.applyHook(
      makeEvent({ ev: 'PreInvocation', conversationId: 'd3', t: 1000, store: 'desktop' }),
    );
    fallbackReg.applyHook(
      makeEvent({ ev: 'PostInvocation', conversationId: 'd3', t: 2000, store: 'desktop' }),
    );
    // New event cancels fallback timer for d3
    fallbackReg.applyHook(
      makeEvent({ ev: 'PreInvocation', conversationId: 'd3', t: 10000, store: 'desktop' }),
    );
    fallbackReg.applyHook(
      makeEvent({ ev: 'PreInvocation', conversationId: 'cli1', t: 1000, store: 'cli' }),
    );
    fallbackReg.applyHook(
      makeEvent({ ev: 'PostInvocation', conversationId: 'cli1', t: 2000, store: 'cli' }),
    );

    fallbackReg.tick(2000 + 14999);
    expect(fallbackReg.get('d2')?.status).toBe('thinking');

    fallbackReg.tick(2000 + 15000);
    expect(fallbackReg.get('d2')?.status).toBe('done');
    expect(fallbackReg.get('d2')?.unread).toBe(true);
    expect(fallbackReg.get('d3')?.status).toBe('thinking');
    // Only desktop uses desktopStopFallbackMs
    expect(fallbackReg.get('cli1')?.status).toBe('thinking');
  });

  it('supports setTitle and emits change events on state mutations', () => {
    const reg = new SessionRegistry();
    const onChange = vi.fn();
    reg.on('change', onChange);

    reg.applyHook(
      makeEvent({ ev: 'PreInvocation', conversationId: 'c1', t: 1000, store: 'desktop' }),
    );
    expect(onChange).toHaveBeenCalledTimes(1);

    reg.setTitle('c1', '修登录 bug');
    expect(reg.get('c1')?.title).toBe('修登录 bug');
    expect(onChange).toHaveBeenCalledTimes(2);
    const lastViews = onChange.mock.calls.at(-1)?.[0] as SessionView[];
    expect(lastViews.find((v) => v.id === 'c1')?.title).toBe('修登录 bug');
  });
});

it('shows only bound children and uses the main status, leaving other roots in the tray', () => {
  const r = new SessionRegistry({ maxMinis: 1 });
  r.applyHook(makeEvent({ ev: 'PreInvocation', conversationId: 'other', t: 1 }));
  r.applyHook(makeEvent({ ev: 'PreInvocation', conversationId: 'm', t: 2 }));
  r.applyHook(makeEvent({ ev: 'PreToolUse', conversationId: 'child', rootConversationId: 'm', t: 3 }));
  r.setMain('m');
  expect(r.visible().shown[0]).toMatchObject({ id: 'child', parentId: 'm' });
  expect(r.listActive()).toHaveLength(3);
  r.applyHook(makeEvent({ ev: 'Stop', conversationId: 'm', fullyIdle: false, t: 4 }));
  expect(r.aggregate()).toBe('thinking');
  r.applyHook(makeEvent({ ev: 'Stop', conversationId: 'child', fullyIdle: false, t: 5 }));
  expect(r.get('child')?.status).toBe('done');
  r.applyHook(makeEvent({ ev: 'Stop', conversationId: 'm', fullyIdle: false, t: 6 }));
  expect(r.aggregate()).toBe('done');
  r.tick(5006);
  expect(r.visible().shown).toEqual([]);
  r.setMain(null);
  expect(r.visible().shown[0].id).toBe('other');
});
