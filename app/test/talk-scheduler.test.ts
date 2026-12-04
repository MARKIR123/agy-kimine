import { describe, expect, it } from 'vitest';
import { TalkScheduler } from '../src/renderer/stage/talk-scheduler.js';

const MINUTE = 60_000;
const ready = {
  mood: { boredom: 50, curiosity: 30, energy: 80, affection: 50 },
  dnd: false,
  interacting: false,
};

function makeScheduler(random = () => 0): TalkScheduler {
  return new TalkScheduler({
    random,
    minMs: 3 * MINUTE,
    maxMs: 5 * MINUTE,
    maxPerHour: 12,
    ignoreLimit: 3,
  });
}

describe('TalkScheduler', () => {
  it('first talk within 3 to 5 minutes', () => {
    for (const [random, delay] of [[0, 3], [0.5, 4], [1, 5]]) {
      const scheduler = makeScheduler(() => random);
      const start = 23_000;
      expect(scheduler.due(start, ready)).toBe(false);
      expect(scheduler.due(start + delay * MINUTE - 1, ready)).toBe(false);
      expect(scheduler.due(start + delay * MINUTE, ready)).toBe(true);
    }
  });

  it('not due under dnd or interaction', () => {
    const scheduler = makeScheduler();
    scheduler.due(0, ready);
    expect(scheduler.due(3 * MINUTE, { ...ready, dnd: true })).toBe(false);
    expect(scheduler.due(3 * MINUTE + 1, ready)).toBe(false);
    expect(scheduler.due(6 * MINUTE, { ...ready, interacting: true })).toBe(false);
    expect(scheduler.due(9 * MINUTE - 1, ready)).toBe(false);
    expect(scheduler.due(9 * MINUTE, ready)).toBe(true);
  });

  it('max 12 per hour', () => {
    const scheduler = makeScheduler();
    scheduler.due(0, ready);
    for (let i = 1; i <= 12; i++) {
      const now = i * 3 * MINUTE;
      expect(scheduler.due(now, ready)).toBe(true);
      scheduler.onSpoke(now);
    }
    scheduler.onUserInteraction(37 * MINUTE);
    for (let minute = 40; minute < 63; minute += 1) {
      expect(scheduler.due(minute * MINUTE, ready)).toBe(false);
    }
    expect(scheduler.due(63 * MINUTE, ready)).toBe(true);
  });

  it('interval doubles after 3 ignored bubbles and resets on click', () => {
    const scheduler = makeScheduler(() => 0.5);
    scheduler.due(0, ready);
    for (let i = 1; i <= 3; i++) {
      const now = i * 4 * MINUTE;
      expect(scheduler.due(now, ready)).toBe(true);
      scheduler.onSpoke(now);
      scheduler.onBubbleIgnored();
    }
    expect(scheduler.due(16 * MINUTE, ready)).toBe(false);
    expect(scheduler.due(20 * MINUTE - 1, ready)).toBe(false);
    expect(scheduler.due(20 * MINUTE, ready)).toBe(true);
    scheduler.onSpoke(20 * MINUTE);
    scheduler.onBubbleClicked(21 * MINUTE);
    expect(scheduler.due(25 * MINUTE - 1, ready)).toBe(false);
    expect(scheduler.due(25 * MINUTE, ready)).toBe(true);
  });

  it('low boredom and curiosity defers', () => {
    const scheduler = makeScheduler();
    const calm = { ...ready, mood: { ...ready.mood, boredom: 49, curiosity: 49 } };
    scheduler.due(0, calm);
    expect(scheduler.due(3 * MINUTE, calm)).toBe(false);
    const curious = { ...calm, mood: { ...calm.mood, curiosity: 50 } };
    expect(scheduler.due(6 * MINUTE - 1, curious)).toBe(false);
    expect(scheduler.due(6 * MINUTE, curious)).toBe(true);
  });

  it('busy user stretches the interval by 1.5x', () => {
    const scheduler = makeScheduler(() => 0);
    // Base interval is 3 minutes; when busy, stretched to 4.5 minutes.
    expect(scheduler.due(0, { ...ready, busy: true })).toBe(false);
    expect(scheduler.due(3 * MINUTE, { ...ready, busy: true })).toBe(false);
    expect(scheduler.due(4.5 * MINUTE - 1, { ...ready, busy: true })).toBe(false);
    expect(scheduler.due(4.5 * MINUTE, { ...ready, busy: true })).toBe(true);

    // Also stretches when user becomes busy mid-interval
    const scheduler2 = makeScheduler(() => 0.5); // base 4 min -> 6 min when busy
    expect(scheduler2.due(0, { ...ready, busy: false })).toBe(false);
    expect(scheduler2.due(4 * MINUTE, { ...ready, busy: true })).toBe(false);
    expect(scheduler2.due(6 * MINUTE - 1, { ...ready, busy: true })).toBe(false);
    expect(scheduler2.due(6 * MINUTE, { ...ready, busy: true })).toBe(true);
  });

  it('talks while busy but not under dnd', () => {
    const scheduler = makeScheduler(() => 0);
    scheduler.due(0, { ...ready, busy: true, dnd: false });

    // Under dnd (even if busy), blocked and rescheduled
    expect(scheduler.due(4.5 * MINUTE, { ...ready, busy: true, dnd: true })).toBe(false);
    // Immediately after dnd clears, still deferred by the reschedule
    expect(scheduler.due(4.5 * MINUTE + 1, { ...ready, busy: true, dnd: false })).toBe(false);
    // Next stretched interval (4.5 + 4.5 = 9 min) allows talking while busy
    expect(scheduler.due(9 * MINUTE - 1, { ...ready, busy: true, dnd: false })).toBe(false);
    expect(scheduler.due(9 * MINUTE, { ...ready, busy: true, dnd: false })).toBe(true);
  });
});
