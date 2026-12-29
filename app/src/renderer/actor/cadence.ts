export const FPS = { active:60, quiet:30 } as const;
export type ActorRate = typeof FPS[keyof typeof FPS];

// Advance the deadline, not the last actual draw time. Fractional RAF intervals
// (e.g. 16.6/16.7 ms) and 144 Hz monitors must not drop every other frame.
export class Cadence {
  private next = -Infinity;
  private last = -Infinity;
  private interval = 0;
  reset() { this.last=this.next=-Infinity; }
  due(now:number,rate:number) {
    const interval=1000/rate;
    const deadline=this.interval===interval ? this.next : this.last+interval;
    return now<this.last || now+.5>=deadline;
  }
  mark(now:number,rate:number) {
    const interval=1000/rate;
    const deadline=this.interval===interval ? this.next : this.last+interval;
    this.next=(now<this.last || Math.abs(now-deadline)>=interval ? now : deadline)+interval;
    this.last=now;
    this.interval=interval;
  }
}
