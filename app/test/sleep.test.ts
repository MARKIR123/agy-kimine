import { describe, expect, it } from 'vitest';
import { Sleep, SLEEP } from '../src/renderer/stage/sleep.js';

const idle = { energy: 59, idleMs: 300_000, blocked: false, grumpyMs: 4_000 };
function asleep(random = 0) {
  const sleep = new Sleep(() => random);
  sleep.startAsleep(0);
  sleep.takeEvents();
  return sleep;
}

describe('Sleep', () => {
  it.each([
    [59, 300_000, false, 'drowsy'], [60, 300_000, false, 'awake'],
    [61, 300_000, false, 'awake'], [59, 299_999, false, 'awake'],
    [24, 60_000, false, 'drowsy'], [25, 60_000, false, 'awake'],
    [24, 59_999, false, 'awake'], [24, 300_000, true, 'awake'],
  ] as const)('energy %i, idle %i, blocked %s → %s', (energy, idleMs, blocked, phase) => {
    const s = new Sleep();
    s.update(0, { ...idle, energy, idleMs, blocked });
    expect(s.phase).toBe(phase);
  });

  it('needs an uninterrupted nod and nesting before it falls asleep once', () => {
    const s = new Sleep();
    s.update(0, idle);
    s.interrupt(1);
    expect(s.phase).toBe('awake');
    expect(s.poke(2, 1)).toBeNull();
    s.update(10, idle);
    s.update(90_009, idle);
    expect(s.phase).toBe('drowsy');
    s.update(90_010, idle);
    expect(s.phase).toBe('nesting');
    s.update(90_010+SLEEP.nesting, idle);
    s.update(90_011+SLEEP.nesting, idle);
    expect(s.sleeping).toBe(true);
    expect(s.takeEvents()).toEqual([{ kind: 'fell_asleep' }]);
    expect(s.takeEvents()).toEqual([]);
  });

  it('deepens over five minutes', () => {
    const s = asleep();
    for (const [now, depth] of [[0, 0], [150_000, .5], [300_000, 1], [600_000, 1]]) {
      s.update(now, idle);
      expect(s.depth).toBe(depth);
    }
  });

  it('swats, glares and wakes in shallow sleep', () => {
    const s = asleep();
    expect(s.pokesNeeded).toBe(3);
    expect([s.poke(0, 1), s.poke(1, -1), s.poke(2, 1)]).toEqual(['swat', 'glare', 'wake']);
    expect(s.phase).toBe('grumpy');
    expect(s.poke(3, 1)).toBeNull();
    expect(s.takeEvents()).toEqual([{ kind: 'woke', cause: 'poked', depth: 2 / 300_000 }]);
  });

  it('pushes and rolls between swatting and glaring when deeply asleep', () => {
    const s = asleep();
    s.update(300_000, idle);
    expect(s.pokesNeeded).toBe(6);
    const reactions = Array.from({ length: 6 }, (_, i) => s.poke(300_000 + i, -1));
    expect(reactions[0]).toBe('swat');
    expect(new Set(reactions.slice(1, 4))).toEqual(new Set(['push', 'roll']));
    expect(reactions.slice(4)).toEqual(['glare', 'wake']);
    expect(s.last).toEqual({ kind: 'wake', at: 300_005, side: -1 });
    expect(s.takeEvents()).toEqual([{ kind: 'woke', cause: 'poked', depth: 1 }]);
  });

  it('forgets pokes after 20 seconds even between frames', () => {
    const s = asleep();
    s.poke(0, 1);
    s.notice(19_999);
    expect(s.last?.kind).toBe('ear');
    s.update(20_000, idle);
    expect(s.pokes).toBe(0);
    s.poke(20_000, 1);
    expect(s.poke(40_000, 1)).toBe('swat');
  });

  it('nuzzles without waking or counting strokes', () => {
    const s = asleep();
    for (let i = 0; i < 100; i++) s.stroke(i, -1);
    expect(s.last).toEqual({ kind: 'nuzzle', at: 99, side: -1 });
    expect(s.pokes).toBe(0);
    expect(s.sleeping).toBe(true);
  });

  it('stays asleep if gently put down before three seconds', () => {
    const s = asleep();
    s.lift(0);
    s.putDown(2_900, false);
    s.update(3_000, idle);
    expect(s.held).toBe(false);
    expect(s.sleeping).toBe(true);
    expect(s.takeEvents()).toEqual([]);
  });

  it.each(['held', 'released', 'shaken', 'dropped'])('wakes only once when %s', action => {
    const s = asleep();
    s.lift(0);
    if (action === 'held') s.update(3_000, { ...idle, blocked: true });
    if (action === 'shaken') s.shake(100);
    s.putDown(action === 'released' ? 3_000 : 3_100, action === 'dropped');
    expect(s.phase).toBe('grumpy');
    expect(s.takeEvents()).toEqual([{
      kind: 'woke', cause: action === 'held' || action === 'released' ? 'lifted' : action,
      depth: (action === 'shaken' ? 100 : action === 'dropped' ? 3_100 : 3_000) / 300_000,
    }]);
  });

  it('can be poked while listening and rests a minute after the reply', () => {
    const s = asleep();
    s.talk(0, true);
    s.update(80_000, { ...idle, blocked: true, energy: 90 });
    expect(s.inNest && s.roused).toBe(true);
    expect(s.poke(80_000, -1)).toBe('swat');
    expect(s.pokes).toBe(1);
    s.talk(81_000, false);
    s.update(140_999, idle);
    expect(s.roused).toBe(true);
    s.update(141_000, idle);
    expect(s.roused).toBe(false);
    expect(s.takeEvents()).toEqual([]);
  });

  it('wakes rested, then packs up and leaves', () => {
    const s = asleep();
    s.update(150_000, { ...idle, energy: 90 });
    expect(s.phase).toBe('waking');
    expect(s.takeEvents()).toEqual([{ kind: 'woke', cause: 'rested', depth: .5 }]);
    s.update(150_000+SLEEP.waking, idle);
    expect(s.phase).toBe('packing');
    s.update(150_000+SLEEP.waking+SLEEP.packing, idle);
    expect(s.phase).toBe('awake');
    expect(s.inNest).toBe(false);
  });

  it('stays grumpy for the supplied duration before packing', () => {
    const s = asleep();
    s.lift(0);
    s.shake(0);
    s.putDown(0, false);
    const input = { ...idle, grumpyMs: 30_000 };
    s.update(29_999, input);
    expect(s.phase).toBe('grumpy');
    s.update(30_000, input);
    expect(s.phase).toBe('packing');
    s.update(32_500, input);
    expect(s.phase).toBe('awake');
  });

  it.each(['nesting', 'packing'])('clears the nest when lifted while %s', phase => {
    const s = new Sleep();
    s.update(0, idle);
    s.update(90_000, idle);
    if (phase === 'packing') {
      s.startAsleep(94_000);
      s.update(95_000, { ...idle, energy: 90 });
      s.update(95_000+SLEEP.waking, idle);
    }
    expect(s.phase).toBe(phase);
    s.lift(101_001);
    s.putDown(101_002, false);
    expect(s.phase).toBe('awake');
    expect(s.inNest).toBe(false);
  });

  it.each([[0, 120_000], [1, 300_000]])('rolls at the chosen interval (random %f)', (random, ms) => {
    const s = asleep(random);
    s.update(ms - 1, idle);
    expect(s.pose).toBe('curl');
    s.update(ms, idle);
    expect(s.pose).toBe('prone');
    s.update(ms * 2, idle);
    expect(s.pose).toBe('side');
    s.update(ms * 3, idle);
    expect(s.pose).toBe('curl');
  });

  it('does not roll when held or listening', () => {
    const s = asleep();
    s.lift(119_999);
    s.update(120_000, idle);
    expect(s.pose).toBe('curl');
    s.putDown(120_001, false);
    s.talk(120_001, true);
    s.update(240_000, idle);
    expect(s.pose).toBe('curl');
  });
});
