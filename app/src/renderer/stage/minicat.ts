import type { MiniCatAnimName } from '../sprites/atlas.js';
import type { SessionStatus, SessionView } from '../../shared/types.js';

export interface MiniCatOptions {
  /** Duration in ms to freeze in shocked before running to report an error (default 1500). */
  errorShockedMs?: number;
  /** Duration in ms to run toward big cat when reporting (default 600). */
  runReportMs?: number;
  /** Duration in ms to hold at big cat while presenting the report card (default 400). */
  reportHoldMs?: number;
  /** Duration in ms to walk back to own slot after reporting (default 500). */
  walkBackMs?: number;
  /** Horizontal distance in pixels to move left toward big cat (default 40). */
  reportDistance?: number;
  /** Duration in ms of the wave-goodbye leave animation (default 1000). */
  leaveMs?: number;
}

export interface MiniCatFrame {
  anim: MiniCatAnimName;
  dx: number;
  reporting: boolean;
}

type MiniPhase =
  | 'normal'
  | 'error_shocked'
  | 'run_report'
  | 'report_hold'
  | 'walk_back'
  | 'leaving';

export class MiniCatActor {
  private readonly errorShockedMs: number;
  private readonly runReportMs: number;
  private readonly reportHoldMs: number;
  private readonly walkBackMs: number;
  private readonly reportDistance: number;
  private readonly leaveMs: number;

  private view: SessionView;
  private phase: MiniPhase = 'normal';
  private phaseStartedAt = 0;
  private reportedCurrentStatus = false;
  private _left = false;

  constructor(view: SessionView, opts: MiniCatOptions = {}) {
    this.view = view;
    this.errorShockedMs = Math.max(0, opts.errorShockedMs ?? 1500);
    this.runReportMs = Math.max(1, opts.runReportMs ?? 600);
    this.reportHoldMs = Math.max(0, opts.reportHoldMs ?? 400);
    this.walkBackMs = Math.max(0, opts.walkBackMs ?? 500);
    this.reportDistance = Math.max(0, opts.reportDistance ?? 40);
    this.leaveMs = Math.max(1, opts.leaveMs ?? 1000);
  }

  get id(): string {
    return this.view.id;
  }

  get status(): SessionStatus {
    return this.view.status;
  }

  get left(): boolean {
    return this._left;
  }

  sync(view: SessionView, now: number): void {
    const prevStatus = this.view.status;
    this.view = view;

    if (view.status === prevStatus) {
      return;
    }

    this._left = false;

    if (view.status === 'done') {
      this.phase = 'run_report';
      this.phaseStartedAt = now;
      this.reportedCurrentStatus = false;
    } else if (view.status === 'error') {
      this.phase = 'error_shocked';
      this.phaseStartedAt = now;
      this.reportedCurrentStatus = false;
    } else {
      this.phase = 'normal';
      this.phaseStartedAt = now;
      this.reportedCurrentStatus = false;
    }
  }

  leave(now: number): void {
    this.phase = 'leaving';
    this.phaseStartedAt = now;
    this._left = false;
  }

  update(now: number): MiniCatFrame {
    while (true) {
      if (this.phase === 'error_shocked') {
        const elapsed = Math.max(0, now - this.phaseStartedAt);
        if (elapsed >= this.errorShockedMs) {
          this.phaseStartedAt += this.errorShockedMs;
          this.phase = 'run_report';
          continue;
        }
        return { anim: 'shocked', dx: 0, reporting: false };
      }

      if (this.phase === 'run_report') {
        const elapsed = Math.max(0, now - this.phaseStartedAt);
        if (elapsed >= this.runReportMs) {
          this.phaseStartedAt += this.runReportMs;
          this.phase = 'report_hold';
          continue;
        }
        const progress = elapsed / this.runReportMs;
        const rawDx = -this.reportDistance * progress;
        return {
          anim: 'run_report',
          dx: rawDx === 0 ? 0 : rawDx,
          reporting: true,
        };
      }

      if (this.phase === 'report_hold') {
        const elapsed = Math.max(0, now - this.phaseStartedAt);
        if (elapsed >= this.reportHoldMs) {
          this.phaseStartedAt += this.reportHoldMs;
          this.reportedCurrentStatus = true;
          this.phase = this.walkBackMs > 0 ? 'walk_back' : 'normal';
          continue;
        }
        return {
          anim: 'run_report',
          dx: this.reportDistance === 0 ? 0 : -this.reportDistance,
          reporting: true,
        };
      }

      if (this.phase === 'walk_back') {
        const elapsed = Math.max(0, now - this.phaseStartedAt);
        if (elapsed >= this.walkBackMs) {
          this.phase = 'normal';
          continue;
        }
        const progress = elapsed / this.walkBackMs;
        const rawDx = -this.reportDistance * (1 - progress);
        return {
          anim: 'walk',
          dx: rawDx === 0 ? 0 : rawDx,
          reporting: false,
        };
      }

      if (this.phase === 'leaving') {
        const elapsed = Math.max(0, now - this.phaseStartedAt);
        if (elapsed >= this.leaveMs) {
          this._left = true;
        }
        return { anim: 'leave', dx: 0, reporting: false };
      }

      return { anim: this.restingAnim(), dx: 0, reporting: false };
    }
  }

  private restingAnim(): MiniCatAnimName {
    switch (this.view.status) {
      case 'working':
        return 'work';
      case 'thinking':
        return 'think';
      case 'waiting':
      case 'maybe-waiting':
        return 'wait';
      case 'error':
        return this.reportedCurrentStatus ? 'idle' : 'shocked';
      case 'done':
      case 'idle':
        return 'idle';
    }
  }
}

const lines = [
  '哼，我也在这儿呢。',
  '偏心。轻点拎它。',
  '抱完它，轮到我了吧？',
  '我排第二？行，记住了。',
  '手酸了就放我旁边。',
  '还挺会撒娇的嘛。',
  '那只手还空着吧？',
  '它怕高。换我来。',
];

export class MiniJealousy {
  private next = 0;
  private last = -1;

  // An empty string is a deliberate silent look and consumes the cooldown.
  react(now:number, random = Math.random):string | undefined {
    if (now < this.next || random() >= .25) return;
    this.next = now + 90_000;
    const roll = random();
    if (roll >= .75) return '';
    const choices = lines.length - Number(this.last >= 0);
    let index = Math.floor(roll / .75 * choices);
    if (this.last >= 0 && index >= this.last) index++;
    this.last = index;
    return lines[index];
  }
}
