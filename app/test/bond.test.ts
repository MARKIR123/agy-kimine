import { describe, expect, it } from 'vitest';
import { Bond } from '../src/renderer/stage/bond.js';

const MIN = 60_000;
const DAY = 1440 * MIN;
const now = new Date(2026, 11, 29, 12).getTime();
const yesterday = '2026-12-28';

describe('Bond', () => {
  it('limits repeated chats and comfortable pets, including across reloads', () => {
    const b = new Bond(null, now);
    for (let i = 0; i < 20; i++) {
      b.chatted(now + i * MIN);
      b.petted(now + i * MIN);
    }
    expect(b.toSave().points).toBe(3);
    const restored = new Bond(b.toSave(), now + 20 * MIN);
    restored.petted(now + 30 * MIN - 1);
    expect(restored.toSave().points).toBe(3);
    restored.petted(now + 30 * MIN);
    restored.petted(now + 60 * MIN);
    expect(restored.toSave().points).toBe(4);
  });

  it('cannot farm instant reconciliation and rewards a patient one only once', () => {
    const b = new Bond(undefined, now);
    for (let i = 0; i < 5; i++) {
      b.grudgeChanged(25, now + i * MIN);
      b.grudgeChanged(0, now + i * MIN + 1);
    }
    expect(b.toSave().points).toBe(0);
    b.grudgeChanged(25, now + 5 * MIN);
    const restored = new Bond(b.toSave(), now + 6 * MIN);
    restored.grudgeChanged(15, now + 15 * MIN);
    expect(restored.toSave().points).toBe(0);
    restored.grudgeChanged(14, now + 15 * MIN);
    restored.grudgeChanged(50, now + 20 * MIN);
    restored.grudgeChanged(0, now + 30 * MIN);
    expect(restored.toSave().points).toBe(2);
  });

  it('starts a new ten-minute interval when anger crosses the threshold again', () => {
    const b = new Bond(null, now);
    b.grudgeChanged(35, now);
    b.grudgeChanged(20, now + 9 * MIN);
    b.grudgeChanged(35, now + 10 * MIN);
    b.grudgeChanged(10, now + 11 * MIN);
    expect(b.toSave().points).toBe(0);
  });

  it('never subtracts points after two weeks away or repeated disturbances', () => {
    const b = new Bond({ points: 59, lastSeenDay: '2026-12-15' }, now);
    b.opened(now);
    for (const grudge of [25, 60, 95, 100]) b.grudgeChanged(grudge, now + MIN);
    b.tick(now + 5 * MIN);
    expect(b.toSave().points).toBe(59);
  });

  it('counts a quiet reunion once, only after five minutes and only on a later day', () => {
    const b = new Bond({ lastSeenDay: yesterday }, now);
    b.opened(now);
    b.tick(now + 5 * MIN - 1);
    expect(b.toSave().points).toBe(0);
    b.tick(now + 5 * MIN);
    expect(b.toSave().points).toBe(1);
    b.opened(now + 6 * MIN);
    b.tick(now + 11 * MIN);
    expect(b.toSave().points).toBe(1);
    const fresh = new Bond(null, now);
    fresh.opened(now);
    fresh.tick(now + 5 * MIN);
    expect(fresh.toSave().points).toBe(0);
  });

  it('does not reset gains on clock rollback, and resets only daily counters tomorrow', () => {
    const b = new Bond(null, now);
    b.chatted(now);
    b.rested(now);
    b.rested(now - DAY);
    b.chatted(now - DAY);
    expect(b.toSave()).toMatchObject({ points: 3, dayGain: 3, day: '2026-12-29' });
    b.tick(now + DAY);
    expect(b.toSave()).toMatchObject({
      points: 3, dayGain: 0, day: '2026-12-30',
      sources: { chat: 0, pet: 0, makeup: 0, visit: 0, sleep: 0 },
    });
    b.rested(now + DAY);
    expect(b.toSave().points).toBe(4);
  });

  it('caps the combined daily gain at six, and lifetime points at 100', () => {
    for (const initial of [0, 95]) {
      const b = new Bond({ points: initial }, now);
      b.chatted(now);
      b.rested(now);
      b.petted(now);
      b.petted(now + 30 * MIN);
      b.grudgeChanged(30, now + 31 * MIN);
      b.grudgeChanged(10, now + 41 * MIN);
      expect(b.toSave().points).toBe(Math.min(100, initial + 6));
      expect(b.toSave().dayGain).toBe(Math.min(6, 100 - initial));
    }
  });

  it.each([
    [19, 0, 1, 1, .16], [20, 1, 1.1, .9, .2], [49, 1, 1.1, .9, .2],
    [50, 2, 1.25, .8, .25], [79, 2, 1.25, .8, .25], [80, 3, 1.4, .7, .3],
  ])('derives effects at %i points', (points, tier, calm, resist, peek) => {
    const b = new Bond({ points }, now);
    expect(b.tier).toBe(tier);
    expect(b.effects).toEqual({ calm, resist, peek });
  });

  it('repairs corrupt fields individually, and returns detached snapshots', () => {
    const b = new Bond({ points: 125, day: '2026-02-31', dayGain: 9, lastSeenDay: yesterday,
      lastPetAt: NaN, grudgeSince: now - MIN, sources: { chat: 1, pet: 'bad' } }, now);
    const copy = b.toSave();
    expect(copy).toMatchObject({ points: 100, day: '2026-12-29', dayGain: 6,
      sources: { pet: 0, chat: 1 }, lastSeenDay: yesterday, lastPetAt: null, grudgeSince: now - MIN });
    copy.sources.chat = 0;
    expect(b.toSave().sources.chat).toBe(1);
  });
});
