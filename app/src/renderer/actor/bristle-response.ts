import { isHissMove } from './moves-ext.js';

const smooth = (x: number) => {
  const t = Math.max(0, Math.min(1, x));
  return t*t*(3-2*t);
};
const snap = (x: number) => Math.round(100*x)/100;

export function hissBristle(ms: number) {
  if (ms < 80) return 1.1*smooth(ms/80);
  if (ms < 230) return 1.1-.1*smooth((ms-80)/150);
  return Math.floor(ms/125)%2 ? .95 : 1.05;
}

// Keep the release independent of the move clock. A hiss can be followed
// by several different poses (including a full turn) before the fur settles.
export class BristleResponse {
  private held = 0;
  private released?: number;
  private startle = -Infinity;

  step(now: number, anim: string, age: number, reduced: boolean, impatience = 0) {
    const hiss = isHissMove(anim);
    const shocked = anim === 'shocked' || anim === 'dragged' || anim === 'float_0';
    let hold = hiss ? (reduced ? 1 : hissBristle(age)) : anim === 'grabTail' ? 1
      : .5*Math.min(1, Math.max(0, impatience));
    // Do not drop back to flat on the first frame of a hiss after a stroke.
    if (hiss && age < 80 && !reduced && this.released === undefined) hold = Math.max(this.held, hold);
    if (shocked) this.startle = now-age;
    if (reduced) this.startle = -Infinity;
    const t = now-this.startle;
    const burst = reduced ? (shocked ? .6 : 0)
      : .6*smooth(t/80)*(1-smooth((t-110)/950));
    if (hold || reduced || hiss) {
      this.held = hold;
      this.released = undefined;
    } else if (this.held) {
      this.released ??= now;
    }
    const elapsed = now-(this.released ?? now);
    const bristle = snap(Math.max(burst, this.held*(1-smooth(elapsed/1300))));
    const tailBristle = snap(Math.max(burst, this.held*(1-smooth(elapsed/1750))));
    return { bristle, tailBristle };
  }
}
