import { describe, expect, it } from 'vitest';
import type {SessionView} from '../src/shared/types.js';
import {getCardActions} from '../src/renderer/ui/card.js';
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

describe('getCardActions',()=>{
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
