import { describe, expect, it } from 'vitest';
import { MoodEngine } from '../src/renderer/stage/mood.js';

const MIN = 60_000;
const HOUR = 60 * MIN;

describe('MoodEngine', () => {
  it('starts with default initial mood values and returns a copy', () => {
    const engine = new MoodEngine({ now: 0 });
    expect(engine.mood).toEqual({
      boredom: 30,
      curiosity: 30,
      energy: 80,
      affection: 50,
    });

    const snapshot = engine.mood;
    snapshot.boredom = 99;
    expect(engine.mood.boredom).toBe(30);
  });

  it('boredom rises 12 per minute when alone', () => {
    const engine = new MoodEngine({ now: 0 });
    engine.tick(MIN, { hour: 14, interacting: false });
    expect(engine.mood.boredom).toBeCloseTo(42, 6);

    engine.tick(3 * MIN, { hour: 14, interacting: false });
    expect(engine.mood.boredom).toBeCloseTo(66, 6);
  });

  it('boredom reaches roam threshold within about 4 minutes', () => {
    const engine = new MoodEngine({ now: 0 });
    // From initial 30 at +12/min, reaches 75 at 3.75 min (225s)
    engine.tick(3.5 * MIN, { hour: 14, interacting: false });
    expect(engine.mood.boredom).toBeLessThan(75);

    engine.tick(4 * MIN, { hour: 14, interacting: false });
    expect(engine.mood.boredom).toBeGreaterThanOrEqual(75);
  });

  it('interacting pauses boredom growth', () => {
    const engine = new MoodEngine({ now: 0 });
    engine.tick(5 * MIN, { hour: 14, interacting: true });
    expect(engine.mood.boredom).toBe(30);
    expect(engine.mood.affection).toBe(50);
  });

  it('energy drains twice as fast at night', () => {
    const dayEngine = new MoodEngine({ now: 0 });
    dayEngine.tick(HOUR, { hour: 14, interacting: false });
    expect(dayEngine.mood.energy).toBeCloseTo(60, 6);

    const lateNightEngine = new MoodEngine({ now: 0 });
    lateNightEngine.tick(HOUR, { hour: 22, interacting: false });
    expect(lateNightEngine.mood.energy).toBeCloseTo(40, 6);

    const earlyMorningEngine = new MoodEngine({ now: 0 });
    earlyMorningEngine.tick(HOUR, { hour: 5, interacting: false });
    expect(earlyMorningEngine.mood.energy).toBeCloseTo(40, 6);

    const morningBoundaryEngine = new MoodEngine({ now: 0 });
    morningBoundaryEngine.tick(HOUR, { hour: 6, interacting: false });
    expect(morningBoundaryEngine.mood.energy).toBeCloseTo(60, 6);
  });

  it('curiosity decays 6 per minute and affection decays 5 per hour when alone', () => {
    const engine = new MoodEngine({ now: 0 });
    engine.tick(2 * MIN, { hour: 12, interacting: false });
    expect(engine.mood.curiosity).toBeCloseTo(18, 6);

    engine.tick(HOUR, { hour: 12, interacting: false });
    expect(engine.mood.curiosity).toBe(0);
    expect(engine.mood.affection).toBeCloseTo(45, 6);
  });

  it('pet_enjoy lowers boredom and raises affection', () => {
    const engine = new MoodEngine({ now: 0 });
    engine.apply({ kind: 'pet_enjoy' }, 1000);
    expect(engine.mood.boredom).toBe(15);
    expect(engine.mood.affection).toBe(55);
  });

  it('applies all mood events with expected magnitudes', () => {
    const engine = new MoodEngine({ now: 0 });

    engine.apply({ kind: 'pet_annoyed' }, 1000);
    expect(engine.mood.affection).toBe(45);

    engine.apply({ kind: 'app_switched' }, 2000);
    expect(engine.mood.curiosity).toBe(45);

    engine.apply({ kind: 'screen_changed' }, 3000);
    expect(engine.mood.curiosity).toBe(55);

    engine.apply({ kind: 'agent_event' }, 4000);
    expect(engine.mood.curiosity).toBe(65);

    engine.apply({ kind: 'delta', delta: { boredom: 30 } }, 5000);
    expect(engine.mood.boredom).toBe(60);

    engine.apply({ kind: 'talked' }, 6000);
    expect(engine.mood.boredom).toBe(30);
    expect(engine.mood.affection).toBe(50);

    engine.apply({ kind: 'delta', delta: { boredom: 30 } }, 7000);
    engine.apply({ kind: 'roamed' }, 8000);
    expect(engine.mood.boredom).toBe(20);
    expect(engine.mood.energy).toBe(75);

  });

  it.each([[14, 30], [22, 10], [5, 10], [6, 30]])('rests at hour %i for ten minutes', (hour, gain) => {
    const engine = new MoodEngine({ now: 0 });
    const saved = { ...engine.mood, energy: 20 };
    engine.restore(saved);
    engine.tick(10 * MIN, { hour, interacting: false, asleep: true });
    expect(engine.mood).toEqual({ ...saved, energy: 20 + gain, curiosity: 0 });
    expect(saved.energy).toBe(20);
  });

  it('delta is clamped to ±30 and values to 0..100', () => {
    const engine = new MoodEngine({ now: 0 });

    engine.apply({ kind: 'delta', delta: { boredom: 80, curiosity: -90 } }, 1000);
    expect(engine.mood.boredom).toBe(60);
    expect(engine.mood.curiosity).toBe(0);

    engine.apply({ kind: 'delta', delta: { energy: 50, affection: -50 } }, 2000);
    expect(engine.mood.energy).toBe(100);
    expect(engine.mood.affection).toBe(20);

    engine.apply({ kind: 'delta', delta: { affection: -30 } }, 3000);
    expect(engine.mood.affection).toBe(0);
  });

  it('respects custom MoodOptions and handles first tick without initial now', () => {
    const engine = new MoodEngine({
      boredomPerMin: 10,
      energyPerHour: 12,
      nightEnergyFactor: 3,
      curiosityDecayPerMin: 2,
      affectionDecayPerHour: 10,
    });

    // First tick establishes baseline timestamp without jumping mood
    engine.tick(100_000, { hour: 23, interacting: false });
    expect(engine.mood).toEqual({
      boredom: 30,
      curiosity: 30,
      energy: 80,
      affection: 50,
    });

    // Non-increasing timestamp is ignored
    engine.tick(99_000, { hour: 23, interacting: false });
    expect(engine.mood.boredom).toBe(30);

    engine.tick(100_000 + HOUR, { hour: 23, interacting: false });
    expect(engine.mood.boredom).toBe(100);
    expect(engine.mood.energy).toBeCloseTo(80 - 12 * 3, 6);
    expect(engine.mood.curiosity).toBe(0);
    expect(engine.mood.affection).toBeCloseTo(40, 6);
  });

  it('summary mentions the most extreme value', () => {
    const bored = new MoodEngine({ now: 0 });
    bored.apply({ kind: 'delta', delta: { boredom: 30 } }, 1);
    bored.apply({ kind: 'delta', delta: { boredom: 30 } }, 2);
    expect(bored.mood.boredom).toBe(90);
    expect(bored.summary()).toContain('无聊');

    const sleepy = new MoodEngine({ now: 0 });
    sleepy.apply({ kind: 'delta', delta: { energy: -30 } }, 1);
    sleepy.apply({ kind: 'delta', delta: { energy: -30 } }, 2);
    sleepy.apply({ kind: 'delta', delta: { energy: -15 } }, 3);
    expect(sleepy.mood.energy).toBe(5);
    expect(sleepy.summary()).toContain('困');

    const curious = new MoodEngine({ now: 0 });
    curious.apply({ kind: 'delta', delta: { curiosity: 30 } }, 1);
    curious.apply({ kind: 'delta', delta: { curiosity: 30 } }, 2);
    expect(curious.mood.curiosity).toBe(90);
    expect(curious.summary()).toContain('好奇');

    const affectionate = new MoodEngine({ now: 0 });
    affectionate.apply({ kind: 'delta', delta: { affection: 30 } }, 1);
    affectionate.apply({ kind: 'delta', delta: { affection: 15 } }, 2);
    expect(affectionate.mood.affection).toBe(95);
    expect(affectionate.summary()).toContain('亲近');

    const cold = new MoodEngine({ now: 0 });
    cold.apply({ kind: 'delta', delta: { affection: -30 } }, 1);
    cold.apply({ kind: 'delta', delta: { affection: -15 } }, 2);
    expect(cold.mood.affection).toBe(5);
    expect(cold.summary()).toContain('冷淡');
  });

  it('dizzy lowers affection and boredom', () => {
    const engine = new MoodEngine({ now: 0 });
    engine.apply({ kind: 'dizzy' }, 1000);
    expect(engine.mood.affection).toBe(42);
    expect(engine.mood.boredom).toBe(10);
    expect(engine.mood.curiosity).toBe(30);
    expect(engine.mood.energy).toBe(80);

    // Clamps cleanly at 0 on repeated dizzy falls
    engine.apply({ kind: 'dizzy' }, 2000);
    expect(engine.mood.affection).toBe(34);
    expect(engine.mood.boredom).toBe(0);
  });
});
