import { describe, expect, it } from 'vitest';
import { MoodEngine } from '../src/renderer/stage/mood.js';
import { parseTemper, Temper } from '../src/renderer/stage/temper.js';
import type { TemperSave } from '../src/shared/types.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const noon = new Date(2026, 11, 29, 12).getTime();
const save: TemperSave = {
  version: 1, savedAt: noon, grudge: 80,
  mood: { energy: 10, curiosity: 33, boredom: 45, affection: 67 },
  woken: { date: '2026-12-29', count: 2 }, lastWokeAt: noon - HOUR,
};

describe('Temper', () => {
  it('loads old saves silently and repairs bond separately from mood and grudge', () => {
    expect(new Temper(new MoodEngine(), save, noon).bond.tier).toBe(0);
    const parsed = parseTemper({ ...save, bond: { points: 82, dayGain: NaN } }, noon)!;
    expect(parsed).toMatchObject({ ...save, bond: { points: 82, dayGain: 0 } });
    const t = new Temper(new MoodEngine(), parsed, noon);
    t.apply({ kind: 'petted', ms: MIN }, noon);
    t.apply({ kind: 'talked' }, noon);
    expect(t.grudge).toBeCloseTo(80 - 14 - 7);
    expect(t.toSave(noon).bond?.points).toBe(84);
  });

  it('skips the already settled startup wake, then rewards real sleep', () => {
    const now = noon + 2 * HOUR;
    const mood = new MoodEngine();
    const t = new Temper(mood, save, now);
    const grudge = t.grudge;
    t.apply({ kind: 'fell_asleep' }, now);
    t.apply({ kind: 'woke', cause: 'rested', depth: 0 }, now);
    expect(t.grudge).toBe(grudge);
    expect(mood.mood.affection).toBe(save.mood.affection);
    expect(t.bond.toSave().points).toBe(0);
    t.apply({ kind: 'woke', cause: 'rested', depth: 1 }, now);
    expect(t.grudge).toBeCloseTo(grudge - 20);
    expect(mood.mood.affection).toBe(save.mood.affection + 10);
    expect(t.bond.toSave().points).toBe(1);
  });

  it('counts a disturbed startup wake and cancels the reunion even for a shallow poke', () => {
    const now = noon + 24 * HOUR;
    const t = new Temper(new MoodEngine(), parseTemper({
      ...save, grudge: 0, bond: { lastSeenDay: '2026-12-29' },
    }, now), now);
    t.apply({ kind: 'woke', cause: 'poked', depth: 0 }, now);
    expect(t.grudge).toBe(15);
    expect(t.wokenToday).toBe(1);
    t.tick(now + 5 * MIN, false);
    expect(t.bond.toSave().points).toBe(0);
    t.apply({ kind: 'woke', cause: 'rested', depth: 1 }, now + 5 * MIN);
    expect(t.bond.toSave().points).toBe(1);
  });

  it('only rewards active reconciliation, not passive decay or sleep', () => {
    const t = new Temper(new MoodEngine(), null, noon);
    t.apply({ kind: 'woke', cause: 'shaken', depth: 0 }, noon);
    t.tick(noon + 4 * HOUR, false);
    expect(t.bond.toSave().points).toBe(0);
    t.apply({ kind: 'woke', cause: 'lifted', depth: 1 }, noon + 4 * HOUR);
    t.apply({ kind: 'petted', ms: 3 * MIN }, noon + 4 * HOUR + 10 * MIN);
    expect(t.bond.toSave().points).toBe(2);
  });

  it('halves every three hours online and offline', () => {
    const t = new Temper(new MoodEngine(), save, noon);
    t.tick(noon + 3 * HOUR, false);
    expect(t.grudge).toBeCloseTo(40);
    t.tick(noon + 6 * HOUR, false);
    expect(t.grudge).toBeCloseTo(20);
    expect(new Temper(new MoodEngine(), save, noon + 3 * HOUR).grudge).toBeCloseTo(40);
  });

  it.each([
    ['poked', 0, 15], ['poked', .5, 20], ['poked', 1, 25],
    ['lifted', 0, 15], ['lifted', .5, 20], ['lifted', 1, 25],
    ['shaken', 0, 35], ['dropped', 1, 35],
  ] as const)('counts %s at depth %f', (cause, depth, amount) => {
    const t = new Temper(new MoodEngine(), null, noon);
    t.apply({ kind: 'woke', cause, depth }, noon);
    expect(t.grudge).toBe(amount);
    expect(t.wokenToday).toBe(1);
    expect(t.toSave(noon).lastWokeAt).toBe(noon);
  });

  it('rewards natural waking without counting it and clamps both ends', () => {
    const mood = new MoodEngine();
    const t = new Temper(mood, save, noon);
    t.apply({ kind: 'woke', cause: 'rested', depth: 1 }, noon);
    expect(t.grudge).toBe(60);
    expect(mood.mood.affection).toBe(77);
    expect(t.wokenToday).toBe(2);
    expect(t.toSave(noon).lastWokeAt).toBe(noon);
    t.apply({ kind: 'petted', ms: 10 * MIN }, noon);
    expect(t.grudge).toBe(0);
    for (let i = 0; i < 3; i++) t.apply({ kind: 'woke', cause: 'dropped', depth: 0 }, noon);
    expect(t.grudge).toBe(100);
  });

  it.each([[24, 0, 4_000], [25, 1, 30_000], [60, 1, 30_000], [61, 2, 120_000]])(
    'maps %i to level %i and %i ms', (grudge, level, ms) => {
      const t = new Temper(new MoodEngine(), { ...save, grudge }, noon);
      expect(t.level).toBe(level);
      expect(t.grumpyMs).toBe(ms);
    });

  it('calms down with petting and conversation and resets the count at local midnight', () => {
    const t = new Temper(new MoodEngine(), save, noon);
    t.apply({ kind: 'petted', ms: MIN }, noon);
    expect(t.grudge).toBe(70);
    t.apply({ kind: 'talked' }, noon);
    expect(t.grudge).toBe(65);
    t.tick(noon + 12 * HOUR - 1, false);
    expect(t.wokenToday).toBe(2);
    const midnight = noon + 12 * HOUR;
    t.tick(midnight, false);
    expect(t.wokenToday).toBe(0);
    expect(t.toSave(midnight).woken.date).toBe('2026-12-30');
    expect(new Temper(new MoodEngine(), save, midnight).wokenToday).toBe(0);
  });

  it('treats suspension exactly like being closed, once, and resumes normal ticks', () => {
    const mood = new MoodEngine({ now: 0 });
    const t = new Temper(mood, save, noon);
    t.tick(noon, false);
    const later = noon + 4 * HOUR;
    t.tick(later, false);
    expect(mood.mood.energy).toBe(100);
    expect(mood.mood.affection).toBe(67);
    expect(t.toSave(later)).toEqual(new Temper(new MoodEngine(), save, later).toSave(later));
    t.tick(later + MIN, false);
    expect(mood.mood.energy).toBeCloseTo(100 - 20 / 60);
    expect(mood.mood.affection).toBeCloseTo(67 - 5 / 60);
  });

  it('splits rest at dawn and dusk even on short restarts', () => {
    for (const boundary of [6, 22]) {
      const time = new Date(2026, 11, 29, boundary).getTime();
      const mood = new MoodEngine();
      new Temper(mood, { ...save, savedAt: time - 2 * MIN }, time + 2 * MIN);
      expect(mood.mood.energy).toBe(18);
    }
  });

  it('starts in the nest only when away for at least an hour', () => {
    expect(new Temper(new MoodEngine(), null, noon).startsAsleep).toBe(false);
    expect(new Temper(new MoodEngine(), save, noon + 59 * MIN).startsAsleep).toBe(false);
    expect(new Temper(new MoodEngine(), save, noon + HOUR).startsAsleep).toBe(true);
  });

  it('rebases time after clock rollback without gaining a negative interval', () => {
    const mood = new MoodEngine();
    const t = new Temper(mood, save, noon);
    t.tick(noon - HOUR, false);
    expect(t.grudge).toBe(80);
    expect(mood.mood).toEqual(save.mood);
    t.tick(noon - HOUR + MIN, true);
    expect(mood.mood.energy).toBe(13);
    expect(t.grudge).toBeLessThan(80);
  });

  it('decays old grudges before applying a new event even between ticks', () => {
    const t = new Temper(new MoodEngine(), save, noon);
    t.apply({ kind: 'woke', cause: 'poked', depth: 0 }, noon + 3 * HOUR);
    t.tick(noon + 3 * HOUR, false);
    expect(t.grudge).toBeCloseTo(55);
  });
});

describe('parseTemper', () => {
  it('rejects unreadable or incompatible saves', () => {
    for (const raw of [null, 'text', { version: 1 }, { ...save, version: 2 }, { ...save, mood: [] }]) {
      expect(parseTemper(raw, noon)).toBeNull();
    }
  });

  it('round trips valid data and repairs individual invalid fields', () => {
    expect(parseTemper(save, noon)).toEqual(save);
    expect(parseTemper({ version: 1, mood: { energy: -5, affection: NaN }, grudge: 999 }, noon))
      .toEqual({
        version: 1, savedAt: noon, grudge: 100, lastWokeAt: null,
        woken: { date: '2026-12-29', count: 0 },
        mood: { ...new MoodEngine().mood, energy: 0 },
      });
    expect(parseTemper({
      ...save, grudge: NaN, savedAt: noon + HOUR, woken: { ...save.woken, count: -3 },
    }, noon)).toMatchObject({ grudge: 0, savedAt: noon, woken: { count: 0 } });
  });
});
