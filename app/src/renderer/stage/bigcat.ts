import type { BigCatAnimName } from '../sprites/atlas.js';

export type ReportKind = 'done' | 'error' | 'waiting';
export type IdleVariant = 'none' | 'blink' | 'tail_flick' | 'ear_twitch';

export interface BigCatOptions {
  /** Initial timestamp in milliseconds (default 0). */
  now?: number;
  /** Random number generator returning values in [0, 1) (default Math.random). */
  random?: () => number;
  /** Maximum patience points before hissing (default 7). */
  patienceMax?: number;
  /** Patience recovered per second after recoverDelayMs (default 1). */
  recoverPerSec?: number;
  /** Patience deducted per pet click (default 1). */
  petCost?: number;
  /** Cooldown in ms after the last pet before patience starts recovering (default 2000). */
  recoverDelayMs?: number;
  /** Remaining patience at or below which petting becomes annoyed (default Math.floor(patienceMax / 2)). */
  annoyedThreshold?: number;
  /** Duration in ms to hold pet_enjoy / pet_annoyed after the last pet (default 1200). */
  petReactionMs?: number;
  /** Duration in ms of hiss before turning away to sulk (default 800). */
  hissMs?: number;
  /** Duration in ms of sulk before turning back to idle (default 3000). */
  sulkMs?: number;
  /** Duration in ms of wave_oh for a waiting report (default 2000). */
  waveOhMs?: number;
  /** Duration in ms of cheer for a done report (default 2500). */
  cheerMs?: number;
  /** Duration in ms of shocked phase for an error report (default 1200). */
  errorShockedMs?: number;
  /** Duration in ms of cry phase following shocked on an error report (default 1800). */
  errorCryMs?: number;
  /** Idle duration in ms before occasional idle variants may trigger (default 60_000). */
  idleVariantAfterMs?: number;
  /** Interval in ms between idle variant rolls (default 5000). */
  idleVariantCheckIntervalMs?: number;
  /** Duration in ms an idle variant lasts (default 800). */
  idleVariantDurationMs?: number;
  /** Probability [0, 1] of triggering an idle variant on each check (default 0.3). */
  idleVariantChance?: number;
  /** Idle duration in ms before falling into doze (default 600_000). */
  dozeAfterMs?: number;
}

type PetPhase = 'none' | 'pet_enjoy' | 'pet_annoyed' | 'hiss' | 'sulk';

interface ActiveReport {
  kind: ReportKind;
  startedAt: number;
}

export class BigCatBrain {
  private readonly random: () => number;
  private readonly patienceMax: number;
  private readonly recoverPerSec: number;
  private readonly petCost: number;
  private readonly recoverDelayMs: number;
  private readonly annoyedThreshold: number;
  private readonly petReactionMs: number;
  private readonly hissMs: number;
  private readonly sulkMs: number;
  private readonly waveOhMs: number;
  private readonly cheerMs: number;
  private readonly errorShockedMs: number;
  private readonly errorCryMs: number;
  private readonly idleVariantAfterMs: number;
  private readonly idleVariantCheckIntervalMs: number;
  private readonly idleVariantDurationMs: number;
  private readonly idleVariantChance: number;
  private readonly dozeAfterMs: number;

  private _patience: number;
  private lastPetAt: number | null = null;
  private patienceSyncAt: number;
  private petPhase: PetPhase = 'none';
  private petPhaseStartedAt: number;

  private readonly reportQueue: ReportKind[] = [];
  private activeReport: ActiveReport | null = null;

  private listening = false;
  private thinking = false;
  private dragged = false;

  private lastActivityAt: number;
  private pendingActivityReset = false;

  private _idleVariant: IdleVariant = 'none';
  private idleVariantStartedAt = 0;
  private nextIdleVariantCheckAt: number | null = null;

  constructor(opts: BigCatOptions = {}) {
    const initialNow = opts.now ?? 0;
    this.random = opts.random ?? Math.random;
    this.patienceMax = Math.max(1, opts.patienceMax ?? 7);
    this.recoverPerSec = Math.max(0, opts.recoverPerSec ?? 1);
    this.petCost = Math.max(0, opts.petCost ?? 1);
    this.recoverDelayMs = Math.max(0, opts.recoverDelayMs ?? 2000);
    this.annoyedThreshold =
      opts.annoyedThreshold ?? Math.floor(this.patienceMax / 2);
    this.petReactionMs = Math.max(1, opts.petReactionMs ?? 1200);
    this.hissMs = Math.max(1, opts.hissMs ?? 800);
    this.sulkMs = Math.max(1, opts.sulkMs ?? 3000);
    this.waveOhMs = Math.max(1, opts.waveOhMs ?? 2000);
    this.cheerMs = Math.max(1, opts.cheerMs ?? 2500);
    this.errorShockedMs = Math.max(1, opts.errorShockedMs ?? 1200);
    this.errorCryMs = Math.max(1, opts.errorCryMs ?? 1800);
    this.idleVariantAfterMs = Math.max(0, opts.idleVariantAfterMs ?? 60_000);
    this.idleVariantCheckIntervalMs = Math.max(
      1,
      opts.idleVariantCheckIntervalMs ?? 5000,
    );
    this.idleVariantDurationMs = Math.max(1, opts.idleVariantDurationMs ?? 800);
    this.idleVariantChance = Math.min(
      1,
      Math.max(0, opts.idleVariantChance ?? 0.3),
    );
    this.dozeAfterMs = Math.max(0, opts.dozeAfterMs ?? 600_000);

    this._patience = this.patienceMax;
    this.patienceSyncAt = initialNow;
    this.petPhaseStartedAt = initialNow;
    this.lastActivityAt = initialNow;
  }

  get patience(): number {
    return this._patience;
  }

  get idleVariant(): IdleVariant {
    return this._idleVariant;
  }

  pet(now: number): void {
    this.syncPatience(now);
    this.advanceActiveReport(now);
    this.lastActivityAt = Math.max(this.lastActivityAt, now);
    this.pendingActivityReset = false;
    this.clearIdleVariant();

    this._patience = Math.max(0, this._patience - this.petCost);
    this.lastPetAt = now;
    this.patienceSyncAt = now;

    if (this.activeReport !== null || this.reportQueue.length > 0) {
      return;
    }

    if (this._patience <= 0) {
      this.petPhase = 'hiss';
    } else if (this._patience <= this.annoyedThreshold) {
      this.petPhase = 'pet_annoyed';
    } else {
      this.petPhase = 'pet_enjoy';
    }
    this.petPhaseStartedAt = now;
  }

  report(kind: ReportKind, now: number): void {
    this.syncPatience(now);
    this.advanceActiveReport(now);
    this.lastActivityAt = Math.max(this.lastActivityAt, now);
    this.pendingActivityReset = false;
    this.clearIdleVariant();

    if (kind === 'waiting') {
      let insertAt = 0;
      while (
        insertAt < this.reportQueue.length &&
        this.reportQueue[insertAt] === 'waiting'
      ) {
        insertAt += 1;
      }
      this.reportQueue.splice(insertAt, 0, kind);
    } else {
      this.reportQueue.push(kind);
    }
  }

  setListening(on: boolean, now?: number): void {
    this.listening = on;
    this.markWakeEvent(now);
  }

  setThinking(on: boolean, now?: number): void {
    this.thinking = on;
    this.markWakeEvent(now);
  }

  setDragged(on: boolean, now?: number): void {
    this.dragged = on;
    this.markWakeEvent(now);
  }

  update(now: number): BigCatAnimName {
    if (this.pendingActivityReset) {
      this.lastActivityAt = Math.max(this.lastActivityAt, now);
      this.pendingActivityReset = false;
    }

    this.syncPatience(now);
    this.advanceActiveReport(now);
    this.advancePetPhase(now);

    if (this.dragged) {
      this.lastActivityAt = Math.max(this.lastActivityAt, now);
      this.clearIdleVariant();
      return 'dragged';
    }

    if (this.activeReport === null && this.reportQueue.length > 0) {
      const nextKind = this.reportQueue.shift()!;
      this.activeReport = { kind: nextKind, startedAt: now };
      this.petPhase = 'none';
      this.clearIdleVariant();
    }

    if (this.activeReport !== null) {
      this.lastActivityAt = Math.max(this.lastActivityAt, now);
      this.clearIdleVariant();
      return this.activeReportAnim(this.activeReport, now);
    }

    if (this.thinking) {
      this.lastActivityAt = Math.max(this.lastActivityAt, now);
      this.clearIdleVariant();
      return 'think';
    }

    if (this.listening) {
      this.lastActivityAt = Math.max(this.lastActivityAt, now);
      this.clearIdleVariant();
      return 'listen';
    }

    if (this.petPhase !== 'none') {
      this.lastActivityAt = Math.max(this.lastActivityAt, now);
      this.clearIdleVariant();
      return this.petPhase;
    }

    const idleElapsed = Math.max(0, now - this.lastActivityAt);
    if (idleElapsed >= this.dozeAfterMs) {
      this.clearIdleVariant();
      return 'doze';
    }

    this.updateIdleVariant(now, idleElapsed);
    return 'idle';
  }

  private markWakeEvent(now?: number): void {
    this.clearIdleVariant();
    if (now !== undefined) {
      this.lastActivityAt = Math.max(this.lastActivityAt, now);
      this.pendingActivityReset = false;
    } else {
      this.pendingActivityReset = true;
    }
  }

  private syncPatience(now: number): void {
    if (this.lastPetAt === null) {
      this._patience = this.patienceMax;
      this.patienceSyncAt = Math.max(this.patienceSyncAt, now);
      return;
    }

    const recoverStart = Math.max(
      this.patienceSyncAt,
      this.lastPetAt + this.recoverDelayMs,
    );
    if (now > recoverStart && this._patience < this.patienceMax) {
      const dtSec = (now - recoverStart) / 1000;
      this._patience = Math.min(
        this.patienceMax,
        this._patience + dtSec * this.recoverPerSec,
      );
    }
    this.patienceSyncAt = Math.max(this.patienceSyncAt, now);
  }

  private reportDuration(kind: ReportKind): number {
    switch (kind) {
      case 'waiting':
        return this.waveOhMs;
      case 'done':
        return this.cheerMs;
      case 'error':
        return this.errorShockedMs + this.errorCryMs;
    }
  }

  private activeReportAnim(report: ActiveReport, now: number): BigCatAnimName {
    switch (report.kind) {
      case 'waiting':
        return 'wave_oh';
      case 'done':
        return 'cheer';
      case 'error': {
        const elapsed = Math.max(0, now - report.startedAt);
        return elapsed < this.errorShockedMs ? 'shocked' : 'cry';
      }
    }
  }

  private advanceActiveReport(now: number): void {
    if (this.activeReport === null) {
      return;
    }
    const dur = this.reportDuration(this.activeReport.kind);
    const endAt = this.activeReport.startedAt + dur;
    if (now >= endAt) {
      this.lastActivityAt = Math.max(this.lastActivityAt, endAt);
      this.activeReport = null;
    }
  }

  private advancePetPhase(now: number): void {
    while (this.petPhase !== 'none') {
      if (this.petPhase === 'pet_enjoy' || this.petPhase === 'pet_annoyed') {
        const endAt = this.petPhaseStartedAt + this.petReactionMs;
        if (now >= endAt) {
          this.lastActivityAt = Math.max(this.lastActivityAt, endAt);
          this.petPhase = 'none';
          continue;
        }
        break;
      }

      if (this.petPhase === 'hiss') {
        const endAt = this.petPhaseStartedAt + this.hissMs;
        if (now >= endAt) {
          this.petPhaseStartedAt = endAt;
          this.petPhase = 'sulk';
          continue;
        }
        break;
      }

      if (this.petPhase === 'sulk') {
        const endAt = this.petPhaseStartedAt + this.sulkMs;
        if (now >= endAt) {
          this.lastActivityAt = Math.max(this.lastActivityAt, endAt);
          this.petPhase = 'none';
          continue;
        }
        break;
      }
    }
  }

  private clearIdleVariant(): void {
    this._idleVariant = 'none';
    this.nextIdleVariantCheckAt = null;
  }

  private updateIdleVariant(now: number, idleElapsed: number): void {
    if (idleElapsed < this.idleVariantAfterMs) {
      this.clearIdleVariant();
      return;
    }

    if (this._idleVariant !== 'none') {
      const endAt = this.idleVariantStartedAt + this.idleVariantDurationMs;
      if (now >= endAt) {
        this._idleVariant = 'none';
        this.nextIdleVariantCheckAt = endAt + this.idleVariantCheckIntervalMs;
      } else {
        return;
      }
    }

    if (this.nextIdleVariantCheckAt === null) {
      this.nextIdleVariantCheckAt =
        this.lastActivityAt + this.idleVariantAfterMs;
    }

    if (now >= this.nextIdleVariantCheckAt) {
      const r = this.random();
      if (r < this.idleVariantChance) {
        const slice = this.idleVariantChance / 3;
        if (r < slice) {
          this._idleVariant = 'blink';
        } else if (r < slice * 2) {
          this._idleVariant = 'tail_flick';
        } else {
          this._idleVariant = 'ear_twitch';
        }
        this.idleVariantStartedAt = now;
      } else {
        this.nextIdleVariantCheckAt = now + this.idleVariantCheckIntervalMs;
      }
    }
  }
}
