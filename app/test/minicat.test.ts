import { describe, expect, it } from 'vitest';
import { MINI_CAT_ANIMS } from '../src/renderer/sprites/atlas.js';
import type { SessionStatus, SessionView } from '../src/shared/types.js';
import { MiniCatActor } from '../src/renderer/stage/minicat.js';

const validMiniAnims = new Set<string>(MINI_CAT_ANIMS);

function makeView(
  status: SessionStatus,
  overrides: Partial<SessionView> = {},
): SessionView {
  return {
    id: 's1',
    source: 'hosted',
    title: 'test session',
    status,
    label: '',
    startedAt: 0,
    updatedAt: 0,
    unread: false,
    commandable: true,
    ...overrides,
  };
}

describe('MiniCatActor', () => {
  it('maps basic active and idle statuses to exact MINI_CAT_ANIMS', () => {
    const mini = new MiniCatActor(makeView('working'));
    expect(mini.update(0)).toEqual({ anim: 'work', dx: 0, reporting: false });

    mini.sync(makeView('thinking'), 100);
    expect(mini.update(100)).toEqual({ anim: 'think', dx: 0, reporting: false });

    mini.sync(makeView('waiting'), 200);
    expect(mini.update(200)).toEqual({ anim: 'wait', dx: 0, reporting: false });

    mini.sync(makeView('maybe-waiting'), 300);
    expect(mini.update(300)).toEqual({ anim: 'wait', dx: 0, reporting: false });

    mini.sync(makeView('idle'), 400);
    expect(mini.update(400)).toEqual({ anim: 'idle', dx: 0, reporting: false });
  });

  it('runs to report when transitioning from working to done, then walks back to idle', () => {
    const mini = new MiniCatActor(makeView('working'));
    expect(mini.update(0)).toEqual({ anim: 'work', dx: 0, reporting: false });

    // Transition working -> done triggers run_report immediately
    mini.sync(makeView('done', { unread: true }), 1000);
    const start = mini.update(1000);
    expect(start).toEqual({ anim: 'run_report', dx: 0, reporting: true });
    expect(validMiniAnims.has(start.anim)).toBe(true);

    // Midway through running toward big cat (dx moves negative)
    const mid = mini.update(1300);
    expect(mid.anim).toBe('run_report');
    expect(mid.dx).toBeLessThan(0);
    expect(mid.reporting).toBe(true);

    // Reached big cat and holds briefly to show card (600ms run + 400ms hold)
    const arrived = mini.update(1600);
    expect(arrived.anim).toBe('run_report');
    expect(arrived.dx).toBe(-40);
    expect(arrived.reporting).toBe(true);

    // After hold finishes (t = 2000), walks back toward own slot (reporting becomes false)
    const walkingBack = mini.update(2250);
    expect(walkingBack.anim).toBe('walk');
    expect(walkingBack.dx).toBeLessThan(0);
    expect(walkingBack.dx).toBeGreaterThan(-40);
    expect(walkingBack.reporting).toBe(false);

    // Once back at slot (t = 2500), rests in idle at dx = 0
    const finished = mini.update(2500);
    expect(finished).toEqual({ anim: 'idle', dx: 0, reporting: false });

    // Re-syncing done without a status change does not re-trigger reporting
    mini.sync(makeView('done', { unread: true }), 2600);
    expect(mini.update(2600)).toEqual({ anim: 'idle', dx: 0, reporting: false });
  });

  it('plays shocked for ~1.5s when transitioning to error, then run_report, then returns to idle', () => {
    const mini = new MiniCatActor(makeView('working'));
    expect(mini.update(0)).toEqual({ anim: 'work', dx: 0, reporting: false });

    // Transition working -> error: freezes in shocked for 1500ms first
    mini.sync(makeView('error'), 1000);
    expect(mini.update(1000)).toEqual({ anim: 'shocked', dx: 0, reporting: false });
    expect(mini.update(2000)).toEqual({ anim: 'shocked', dx: 0, reporting: false });
    expect(mini.update(2499)).toEqual({ anim: 'shocked', dx: 0, reporting: false });

    // After 1500ms (t = 2500), runs to report to big cat
    const reportStart = mini.update(2500);
    expect(reportStart).toEqual({ anim: 'run_report', dx: 0, reporting: true });

    const reportMid = mini.update(2800);
    expect(reportMid.anim).toBe('run_report');
    expect(reportMid.dx).toBeLessThan(0);
    expect(reportMid.reporting).toBe(true);

    // Holds at big cat (2500 + 600 = 3100 .. 3500)
    expect(mini.update(3100)).toEqual({ anim: 'run_report', dx: -40, reporting: true });

    // Walks back (3500 .. 4000)
    const walkBack = mini.update(3750);
    expect(walkBack.anim).toBe('walk');
    expect(walkBack.dx).toBe(-20);
    expect(walkBack.reporting).toBe(false);

    // Returns to idle and does not loop error reporting
    expect(mini.update(4000)).toEqual({ anim: 'idle', dx: 0, reporting: false });
    mini.sync(makeView('error'), 5000);
    expect(mini.update(5000)).toEqual({ anim: 'idle', dx: 0, reporting: false });
  });

  it('cancels shocked/reporting immediately if session resumes active work', () => {
    const mini = new MiniCatActor(makeView('working'));
    mini.sync(makeView('error'), 1000);
    expect(mini.update(1500)).toEqual({ anim: 'shocked', dx: 0, reporting: false });

    mini.sync(makeView('thinking'), 1600);
    expect(mini.update(1600)).toEqual({ anim: 'think', dx: 0, reporting: false });
  });

  it('plays leave animation when retiring and marks left once complete', () => {
    const mini = new MiniCatActor(makeView('idle'));
    expect(mini.left).toBe(false);

    mini.leave(5000);
    const leaving = mini.update(5000);
    expect(leaving).toEqual({ anim: 'leave', dx: 0, reporting: false });
    expect(validMiniAnims.has(leaving.anim)).toBe(true);
    expect(mini.left).toBe(false);

    expect(mini.update(5999)).toEqual({ anim: 'leave', dx: 0, reporting: false });
    expect(mini.left).toBe(false);

    expect(mini.update(6000)).toEqual({ anim: 'leave', dx: 0, reporting: false });
    expect(mini.left).toBe(true);
  });

  it('handles large time jumps across error_shocked -> run_report -> walk -> idle accurately', () => {
    const mini = new MiniCatActor(makeView('working'));
    mini.sync(makeView('error'), 0);

    // Jump straight into mid-run_report (1500ms shocked + 300ms into 600ms run)
    expect(mini.update(1800)).toEqual({ anim: 'run_report', dx: -20, reporting: true });

    // Jump straight past end of walk_back
    expect(mini.update(5000)).toEqual({ anim: 'idle', dx: 0, reporting: false });
  });
});
