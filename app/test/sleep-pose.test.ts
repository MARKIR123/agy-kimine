import { describe, expect, it } from 'vitest';
import { sleepFrame, type SleepFrame } from '../src/renderer/actor/sleep-pose.js';
import { cuesFor } from '../src/renderer/actor/manga-fx.js';
import type { ActorData } from '../src/renderer/actor/types.js';
import { Sleep, SLEEP } from '../src/renderer/stage/sleep.js';

// Synthetic bind chain keeps this test independent of private actor art.
const data = {
  px: .01, names: Array.from({ length: 7 }, (_, i) => 'tail' + (i + 1)),
  heads: [[0,0,0],[-6,1,-6],[-11,5,-14],[-16,11,-18],[-21,18,-19],[-26,26,-19],[-32,32,-14]],
} as ActorData;
const input = { idleMs: SLEEP.drowsyIdle, energy: 35, blocked: false, grumpyMs: 30_000 };

function continuous(before: SleepFrame, after: SleepFrame) {
  const prev = before.pose.turns!;
  const next = after.pose.turns!;
  if (prev.length !== next.length) throw Error('changed rig');
  next.forEach(([bone, axis, angle], i) => {
    const [key, k, old] = prev[i];
    const max = bone === 'head' && axis === 0 ? 5 : 8;
    if (key !== bone || k !== axis || !(Math.abs(old - angle) <= max + 1e-6)) {
      throw Error(bone + ' axis ' + axis + ' jumped ' + old + ' → ' + angle);
    }
  });
  expect(Math.abs(before.x - after.x)).toBeLessThanOrEqual(8);
  expect(Math.abs(before.y - after.y)).toBeLessThanOrEqual(8);
  if (before.mood !== after.mood) {
    expect([before.mood, after.mood].some(m => m === 'shut' || m === 'sleepy')).toBe(true);
  }
}

describe('sleep animation', () => {
  it('keeps every joint continuous at 16 fps from the last two nods through packing', () => {
    const s = new Sleep(() => .5);
    s.update(0, input);
    let last: SleepFrame | undefined;
    const faces = new Set<string>();
    for (let t = 88_000; t <= 105_000; t += 62.5) {
      s.update(t, { ...input, energy: t >= 96_000 ? 90 : 35 });
      const f = sleepFrame(data, s, t, false);
      if (last) continuous(last, f);
      if (f.nest) expect(Math.abs(f.nest.x) + 64 * f.nest.open).toBeLessThanOrEqual(112);
      faces.add(f.mood);
      last = f;
    }
    expect(s.phase).toBe('awake');
    expect(last?.nest).toBeNull();
    for (const mood of ['sleepy', 'shut', 'yawn', 'calm']) expect(faces.has(mood)).toBe(true);
  });

  it('can interrupt a swat, a roll and a lift with no pose reset', () => {
    const s = new Sleep();
    s.startAsleep(0);
    let last = sleepFrame(data, s, 300_000, false);
    for (let i = 1; i <= 192; i++) {
      const t = 300_000 + i * 62.5;
      if ([1, 22, 30, 78, 79, 80].includes(i)) s.poke(t, i % 2 ? -1 : 1);
      if (i === 61) s.lift(t);
      if (i === 71) s.putDown(t, false);
      s.update(t, input);
      const next = sleepFrame(data, s, t, false);
      continuous(last, next);
      last = next;
    }
    expect(s.phase).toBe('grumpy');
  });

  it('freezes every reduced-motion phase', () => {
    const s = new Sleep();
    for (const phase of ['drowsy','nesting','asleep','waking','grumpy','packing'] as const) {
      s.phase = phase;
      expect(sleepFrame(data, s, 10, true)).toEqual(sleepFrame(data, s, 2500, true));
    }
  });

  it('mirrors the pushing sleeve and cuts off zzz immediately on contact', () => {
    const sample = (side: -1 | 1) => {
      const s = new Sleep();
      s.startAsleep(0);
      const fx = { anim: 'doze', started: 0, seed: 0, now: 1200, sleep: s };
      expect(cuesFor(fx).map(c => c.name)).toEqual(['zzz']);
      s.poke(1200, side);
      expect(cuesFor(fx)).toEqual([]);
      return sleepFrame(data, s, 2800, false).pose;
    };
    const left = sample(-1), right = sample(1);
    for (const bone of ['foreL','foreR','tail4']) {
      expect(left.turns!.filter(t => t[0] === bone)).not.toEqual(right.turns!.filter(t => t[0] === bone));
    }
  });
});
