export const FPS = { active:60, quiet:30 } as const;
export type ActorRate = typeof FPS[keyof typeof FPS];

// Advance the deadline, not the last actual draw time. Fractional RAF intervals
// (e.g. 16.6/16.7 ms) and 144 Hz monitors must not drop every other frame.
export class Cadence {
  ceiling:number=FPS.active;
  private next = -Infinity;
  private last = -Infinity;
  private interval = 0;
  reset() { this.last=this.next=-Infinity; }
  due(now:number,rate:number) {
    const interval=1000/Math.min(rate,this.ceiling);
    const deadline=this.interval===interval ? this.next : this.last+interval;
    return now<this.last || now+.5>=deadline;
  }
  mark(now:number,rate:number) {
    const interval=1000/Math.min(rate,this.ceiling);
    const deadline=this.interval===interval ? this.next : this.last+interval;
    this.next=(now<this.last || Math.abs(now-deadline)>=interval ? now : deadline)+interval;
    this.last=now;
    this.interval=interval;
  }
}

// Only measure actual draws. Cached blits must not hide expensive animated
// frames or cause a premature recovery. Discard partial windows after a pause.
export class FrameBudget {
  rate:ActorRate=FPS.active;
  private costs:number[]=[];
  private recovered=0;
  private start=0;
  private last=-Infinity;
  record(now:number,ms:number) {
    if (now<this.last || now-this.last>250) {
      this.start=now;
      this.recovered=0;
      this.costs.length=0;
    }
    this.last=now;
    this.costs.push(ms);
    if (now-this.start<1000-1e-6) return;
    const sorted=this.costs.sort((a,b)=>a-b);
    const p95=sorted[Math.ceil(sorted.length*.95)-1];
    if (this.rate===FPS.active) {
      if (p95>13) this.rate=FPS.quiet;
    } else {
      this.recovered=p95<=10 ? this.recovered+1 : 0;
      if (this.recovered===2) {
        this.rate=FPS.active;
        this.recovered=0;
      }
    }
    this.start=now;
    this.costs.length=0;
  }
}
