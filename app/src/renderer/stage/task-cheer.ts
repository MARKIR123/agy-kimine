import type { SessionStatus } from '../../shared/types.js';

// Only count uninterrupted work observed on the bound conversation.
// A new status supersedes a completion still waiting for the phone to close.
export class TaskCheer {
  private since?:number;
  private pending?:'small'|'big';

  change(status:SessionStatus | undefined, now:number) {
    this.pending=undefined;
    if (status==='working' || status==='thinking') {
      this.since??=now;
      return;
    }
    if (status==='done') {
      this.pending=this.since!==undefined && now-this.since>=5*60_000 ? 'big' : 'small';
    }
    this.since=undefined;
  }

  take(phoneActive:boolean) {
    if (phoneActive) return;
    const size=this.pending;
    this.pending=undefined;
    return size;
  }
}
