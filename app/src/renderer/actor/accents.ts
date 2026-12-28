import type { ActorScale, ActorTurn } from './types.js';

/** Stretch one local axis while preserving volume (sx * sy * sz = 1). */
export function stretch(s: number, axis: 0 | 1 | 2 = 2): [number, number, number] {
  if (!(s > 0 && Number.isFinite(s))) throw new RangeError('Expected positive stretch');
  const r = 1 / Math.sqrt(s);
  const factors: [number, number, number] = [r, r, r];
  factors[axis] = s;
  return factors;
}

export const isHiss = (anim: string) => /^hiss(?:@\d+)?$/.test(anim);

// Keep the authored turns intact. Apply these layers before pose quantization
// so the shadow, planted feet and squash use the same hop phase.
export function moveAccents(
  anim: string, elapsed: number, px: number, crouch: number, air: number, height = 0,
) {
  const scales: ActorScale[] = [];
  const turns: ActorTurn[] = [];
  let tailWidth = 1;
  let vertical = 1;
  if (anim === 'dragged' || anim === 'float_0') {
    const pickedUp = Math.min(1, elapsed / 120);
    vertical += .1 * pickedUp;
    // Leave a pixel above the cowlick and below the longest kick.
    scales.push(['ahoge', [1, 1, .85], pickedUp]);
    turns.push(['hips', 0, 0, 3 * pickedUp * px]);
  } else if (anim === 'wave_oh' || anim === 'cheer' || anim === 'shocked') {
    const shock = anim === 'shocked';
    const wave = anim === 'wave_oh';
    const t = shock ? elapsed : elapsed % (wave ? 1600 : 820);
    const land = shock ? 200 : wave ? 470 : 490;
    // Shock has its own 200ms startle translation, no built-in crouch.
    const pressure = shock
      ? t < 65 ? Math.sin(t / 65 * Math.PI / 2) : t >= land ? Math.max(0, 1 - (t-land)/120) : 0
      : Math.min(1, crouch / (wave ? .65 : .7));
    if (pressure > 0) {
      vertical -= .1 * pressure;
      // Scaling about hips shortens the legs. Lower the pivot by the change
      // in sole height (about 40 dots standing, 36 with bent knees).
      turns.push(['hips', 0, 0, (vertical - 1) * (40 - 6 * crouch) * px]);
    } else if (air || (shock && t >= 65 && t < land)) {
      vertical = 1.08;
      // Long legs add ~3 dots below the hip. Keep at least 5 dots of
      // clearance at takeoff and touchdown, without raising the apex.
      if (height < 5) turns.push(['hips', 0, 0, (5 - height) * px]);
    }
    const bounce = t - land - (shock ? 120 : 220);
    if (bounce > 0 && bounce < 140) {
      vertical += .02 * Math.sin(Math.PI * bounce / 140);
    }
    if (shock && t < 300) {
      const perk = Math.min(1, t / 75, (300 - t) / 160);
      for (const ear of ['earL', 'earR']) scales.push([ear, [1, 1, 1.2], perk]);
    }
  } else if (isHiss(anim)) {
    tailWidth += .4 * Math.min(1, elapsed / 95);
  }
  if (vertical !== 1) scales.push(['hips', stretch(vertical)]);
  return { scales, turns, tailWidth };
}
