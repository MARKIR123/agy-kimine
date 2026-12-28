import { PET, Petting } from './petting.js';
import type { AtlasJson, BigCatAnimName, PetZone } from '../sprites/atlas.js';
import {
  getAnimDurationMs as computeAnimDurationMs,
  hasAnyAnim,
  pickRandomVariant,
} from '../sprites/variants.js';
import type { GazeAnim } from './gaze.js';
import { DIZZY_LANDING_SPEED, isDizzyLanding } from './body-physics.js';
import type { Mood } from './mood.js';

export { DIZZY_LANDING_SPEED };
import {
  resolveRubAnim,
  rubAnimCandidates,
  type DragPoseAnim,
  type RubPose,
  type RubPoseAnim,
  type RubSide,
} from './rub-anims.js';

export type ReportKind = 'done' | 'error' | 'waiting';
export type IdleVariant = 'none' | 'blink' | 'tail_flick' | 'ear_twitch';
export type PuppetIdleVariantAnim = 'idle_blink' | 'idle_tail_flick' | 'idle_ear_twitch';
export type IdleActionAnim = `idle_act_${string}`;
export type WalkAnim = 'walk_l' | 'walk_r';
export type BigCatAnimId =
  | BigCatAnimName
  | 'clap'
  | `${BigCatAnimName}@${string}`
  | PuppetIdleVariantAnim
  | IdleActionAnim
  | WalkAnim
  | GazeAnim
  | RubPoseAnim
  | DragPoseAnim;

export type RubStage =
  | 'enjoy'
  | 'ear_twitch'
  | 'ear_shy'
  | 'belly_shy'
  | 'belly_guard'
  | 'belly_angry'
  | 'annoyed';

export type DragPhase = 'none' | 'float' | 'fall' | 'land' | 'dizzy' | 'dizzy_annoyed';

type PerformanceCue = { waitForSpeech: boolean } & (
  | { anim: BigCatAnimId; ms: number }
  | { move: (now: number) => void }
);

const DRAG_FLOAT_CANDIDATES: readonly string[] = ['float_0', 'dragged'];
const DRAG_FALL_CANDIDATES: readonly string[] = ['fall_0', ''];
const DRAG_LAND_CANDIDATES: readonly string[] = ['land_0', ''];
const DEFAULT_HARD_LAND_MS = 120;
const DEFAULT_DIZZY_MS = 2200;
const DEFAULT_DIZZY_ANNOYED_MS = 1200;
const IDLE_ACTION_PREFIX = 'idle_act_';
const DEFAULT_IDLE_ACTION_DURATION_MS = 3000;

const LOW_ENERGY_IDLE_ACTIONS: ReadonlySet<string> = new Set([
  'idle_act_yawn',
  'idle_act_rub_eyes',
  // Tired: sit down for a rest before falling asleep.
  'idle_act_sit',
]);
const BORED_IDLE_ACTIONS: ReadonlySet<string> = new Set([
  'idle_act_pace',
  'idle_act_stretch',
]);
const CURIOUS_IDLE_ACTIONS: ReadonlySet<string> = new Set([
  'idle_act_look_up',
  'idle_act_look_back',
  'idle_act_think',
]);
const EARLY_DOZE_ENERGY_THRESHOLD = 10;
const LOW_ENERGY_ACTION_THRESHOLD = 25;
const HIGH_BOREDOM_ACTION_THRESHOLD = 60;
const HIGH_CURIOSITY_ACTION_THRESHOLD = 60;
const MOOD_ACTION_WEIGHT = 3;
const HIGH_BOREDOM_ROAM_THRESHOLD = 75;
const DEFAULT_ROAM_BOREDOM_MS = 20_000;

function collectIdleActions(atlas: AtlasJson | null): IdleActionAnim[] {
  if (!atlas) {
    return [];
  }
  const names = new Set<IdleActionAnim>();
  if (atlas.puppet?.anims) {
    for (const name of Object.keys(atlas.puppet.anims)) {
      if (name.startsWith(IDLE_ACTION_PREFIX)) {
        names.add(name as IdleActionAnim);
      }
    }
  }
  for (const name of Object.keys(atlas.anims)) {
    if (name.startsWith(IDLE_ACTION_PREFIX)) {
      names.add(name as IdleActionAnim);
    }
  }
  return [...names].sort();
}

export interface BigCatOptions {
  /** Initial timestamp in milliseconds (default 0). */
  now?: number;
  /** Random number generator returning values in [0, 1) (default Math.random). */
  random?: () => number;
  /** Minimum ms to hold each rub pose (A/B) before flipping (default 150). */
  poseMinHoldMs?: number;
  /** Delay in ms without a new stroke before relaxing back to pose 0 (default 800). */
  poseRelaxMs?: number;
  /** Duration in ms of the fall pose after releasing a drag (default 530). */
  fallMs?: number;
  /** Duration in ms of the land pose after falling (default 870). */
  landMs?: number;
  /** Landing speed (px/s) at or above which a fall triggers dizzy (default DIZZY_LANDING_SPEED). */
  dizzyLandingSpeed?: number;
  /** Duration in ms of the brief land impact before collapsing into dizzy (default 120). */
  hardLandMs?: number;
  /** Duration in ms of the dizzy loop after a hard landing (default 2200). */
  dizzyMs?: number;
  /** Duration in ms of pet_annoyed after dizzy before returning to idle (default 1200). */
  dizzyAnnoyedMs?: number;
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
  /** Idle duration in ms before occasional idle actions may trigger (default 15_000). */
  idleActionAfterMs?: number;
  /** Interval in ms between idle action rolls (default 8_000). */
  idleActionCheckIntervalMs?: number;
  /** Probability [0, 1] of triggering an idle action on each check (default 0.3). */
  idleActionChance?: number;
  /** Cooldown in ms after an idle action ends before another may trigger (default 20_000). */
  idleActionCooldownMs?: number;
  /** Idle duration in ms before falling into doze (default 600_000). */
  dozeAfterMs?: number;
  /** Sustained high-boredom duration in ms before wanting to roam (default 20_000). */
  roamBoredomMs?: number;
  /** Optional sprite atlas used to query hiss variants and animation durations. */
  atlas?: AtlasJson;
  /** Optional custom callback to query animation playthrough duration in ms (overrides atlas duration lookup). */
  getAnimDurationMs?: (anim: string) => number | null;
}



interface ActiveReport {
  kind: ReportKind;
  startedAt: number;
}

export class BigCatBrain {
  private readonly random: () => number;
  readonly petting: Petting;
  private readonly poseMinHoldMs: number;
  private readonly poseRelaxMs: number;
  private readonly fallMs: number;
  private readonly landMs: number;
  private readonly dizzyLandingSpeed: number;
  private readonly hardLandMs: number;
  private readonly dizzyMs: number;
  private readonly dizzyAnnoyedMs: number;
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
  private readonly idleActionAfterMs: number;
  private readonly idleActionCheckIntervalMs: number;
  private readonly idleActionChance: number;
  private readonly idleActionCooldownMs: number;
  private readonly idleActionCandidates: readonly IdleActionAnim[];
  private readonly dozeAfterMs: number;
  private readonly roamBoredomMs: number;
  private readonly atlas: AtlasJson | null;
  private readonly animDurationLookup: ((anim: string) => number | null) | null;

  private rubPose: RubPose = 0;
  private rubSide: RubSide = 'l';
  private lastPoseSwitchAt: number;
  private lastStrokeAt: number | null = null;
  private selectedRubPose: string | null = null;

  /** Preferred pose for this frame, before the 2D atlas substitutes a fallback. */
  get preferredRubPose(): string | null {
    return this.selectedRubPose;
  }
  private sulkUntil = 0;
  private activeHissAnim: BigCatAnimId = 'hiss';
  private lastHissVariant: string | null = null;

  private readonly reportQueue: ReportKind[] = [];
  private activeReport: ActiveReport | null = null;

  private listening = false;
  private menuListening = false;
  private thinking = false;
  private _dragPhase: DragPhase = 'none';
  private dragPhaseStartedAt: number | null = null;
  private physicalFall = false;
  private pendingDizzy = false;

  private lastActivityAt: number;
  private pendingActivityReset = false;
  private readonly performanceQueue: PerformanceCue[] = [];
  private activePerformance: { anim: BigCatAnimId; until: number } | null = null;
  private _performanceSequence = 0;

  private _idleVariant: IdleVariant = 'none';
  private idleVariantStartedAt = 0;
  private activeIdleVariantDurationMs: number;
  private nextIdleVariantCheckAt: number | null = null;

  private _idleAction: IdleActionAnim | null = null;
  private idleActionStartedAt = 0;
  private activeIdleActionDurationMs = DEFAULT_IDLE_ACTION_DURATION_MS;
  private nextIdleActionCheckAt: number | null = null;
  private lastIdleAction: IdleActionAnim | null = null;

  private mood: Mood | null = null;
  private highBoredomSince: number | null = null;
  private roaming = false;
  private walkingDir: 'l' | 'r' | null = null;
  private gazeAnim: GazeAnim | null = null;
  private lastNow: number;

  constructor(opts: BigCatOptions = {}) {
    const initialNow = opts.now ?? 0;
    this.random = opts.random ?? Math.random;
    this.petting = new Petting(this.random, () => {
      const chosen = this.atlas
        ? pickRandomVariant(this.atlas, 'hiss', this.lastHissVariant, this.random) : 'hiss';
      this.lastHissVariant = chosen;
      this.activeHissAnim = chosen as BigCatAnimId;
      return this.resolveHissDurationMs(chosen);
    });
    this.poseMinHoldMs = Math.max(0, opts.poseMinHoldMs ?? 150);
    this.poseRelaxMs = Math.max(0, opts.poseRelaxMs ?? 800);
    this.fallMs = Math.max(1, opts.fallMs ?? 530);
    this.landMs = Math.max(1, opts.landMs ?? 870);
    this.dizzyLandingSpeed = Math.max(1, opts.dizzyLandingSpeed ?? DIZZY_LANDING_SPEED);
    this.hardLandMs = Math.max(1, opts.hardLandMs ?? Math.min(this.landMs, DEFAULT_HARD_LAND_MS));
    this.dizzyMs = Math.max(1, opts.dizzyMs ?? DEFAULT_DIZZY_MS);
    this.dizzyAnnoyedMs = Math.max(1, opts.dizzyAnnoyedMs ?? DEFAULT_DIZZY_ANNOYED_MS);
    this.hissMs = Math.max(1, opts.hissMs ?? PET.hiss);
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
    this.idleActionAfterMs = Math.max(0, opts.idleActionAfterMs ?? 15_000);
    this.idleActionCheckIntervalMs = Math.max(
      1,
      opts.idleActionCheckIntervalMs ?? 8_000,
    );
    this.idleActionChance = Math.min(
      1,
      Math.max(0, opts.idleActionChance ?? 0.3),
    );
    this.idleActionCooldownMs = Math.max(0, opts.idleActionCooldownMs ?? 20_000);
    this.dozeAfterMs = Math.max(0, opts.dozeAfterMs ?? 600_000);
    this.roamBoredomMs = Math.max(0, opts.roamBoredomMs ?? DEFAULT_ROAM_BOREDOM_MS);
    this.atlas = opts.atlas ?? null;
    this.idleActionCandidates = collectIdleActions(this.atlas);
    this.animDurationLookup = opts.getAnimDurationMs ?? null;

    this.lastPoseSwitchAt = initialNow;
    this.activeIdleVariantDurationMs = this.idleVariantDurationMs;
    this.lastActivityAt = initialNow;
    this.lastNow = initialNow;
  }

  /** Remaining seconds of continuous motion at the current contact point. */
  get patience(): number { return this.petting.remainingMs / 1000; }
  get impatience(): number { return this.petting.warning; }

  get idleVariant(): IdleVariant {
    return this._idleVariant;
  }

  get idleAction(): string | null {
    return this._idleAction;
  }

  get rubZone(): PetZone | null { return this.isRubbing ? this.petting.zone : null; }
  get isRubbing(): boolean { return this.petting.rubbing; }

  get zoneStage(): RubStage {
    const p = this.petting;
    if (p.zone==='belly') {
      if (p.warning) return 'belly_angry';
      return p.activeMs>=PET.relax ? 'belly_guard' : 'belly_shy';
    }
    if (p.warning || p.zone==='tail') return 'annoyed';
    if (p.zone==='ear') return p.activeMs>=PET.relax ? 'ear_shy' : 'ear_twitch';
    return 'enjoy';
  }

  get dragPhase(): DragPhase {
    return this._dragPhase;
  }

  get busyWithOtherAnim(): boolean {
    return this.isInteractingOrBusy() || this.activePerformance !== null || this.isDozing(this.lastNow);
  }

  setGaze(anim: GazeAnim | null): void {
    this.gazeAnim = anim;
  }

  get wantsRoam(): boolean {
    if (
      this.roaming || this.activePerformance || this.performanceQueue.length > 0 ||
      this.isInteractingOrBusy() || this.isDozing(this.lastNow)
    ) {
      return false;
    }
    if (this.mood === null || this.mood.boredom < HIGH_BOREDOM_ROAM_THRESHOLD) {
      return false;
    }
    if (this.highBoredomSince === null) {
      return false;
    }
    return this.lastNow - this.highBoredomSince >= this.roamBoredomMs;
  }

  setMood(mood: Mood, now?: number): void {
    if (now !== undefined) {
      this.lastNow = Math.max(this.lastNow, now);
    }
    this.mood = { ...mood };
    this.syncHighBoredom(this.lastNow);
  }

  forceRoamSoon(now?: number): void {
    if (now !== undefined) {
      this.lastNow = Math.max(this.lastNow, now);
    }
    this.markWakeEvent(now);
    if (this.mood === null) {
      this.mood = { boredom: 90, curiosity: 30, energy: 80, affection: 50 };
    } else {
      this.mood = { ...this.mood, boredom: 90 };
    }
    this.highBoredomSince = this.lastNow - this.roamBoredomMs;
  }

  roamStarted(now?: number): void {
    if (now !== undefined) {
      this.lastNow = Math.max(this.lastNow, now);
    }
    this.roaming = true;
    this.highBoredomSince = null;
    this.clearIdleState();
  }

  roamEnded(now?: number): void {
    if (now !== undefined) {
      this.lastNow = Math.max(this.lastNow, now);
    }
    this.roaming = false;
    this.walkingDir = null;
    this.highBoredomSince = null;
    this.markWakeEvent(now);
  }

  setWalking(dir: 'l' | 'r' | null, now?: number): void {
    if (now !== undefined) {
      this.lastNow = Math.max(this.lastNow, now);
    }
    this.walkingDir = dir;
    if (dir !== null) this.activePerformance = null;
    this.markWakeEvent(now);
  }

  get performanceSequence(): number {
    return this._performanceSequence;
  }

  playPerformance(anim: string, ms: number, now: number, waitForSpeech = false): void {
    if (!this.atlas || !hasAnyAnim(this.atlas, anim) || !Number.isFinite(ms) || ms <= 0) return;
    if (
      this.isPerformanceInterrupted() ||
      (this.listening && !this.thinking && !this.activePerformance)
    ) return;

    this.performanceQueue.push({ anim: anim as BigCatAnimId, ms, waitForSpeech });
    this.startNextPerformance(now);
  }

  queuePerformanceMove(move: (now: number) => void, now: number, waitForSpeech = false): void {
    if (!waitForSpeech && !this.activePerformance && this.performanceQueue.length === 0) {
      move(now);
      return;
    }
    this.performanceQueue.push({ move, waitForSpeech });
    this.startNextPerformance(now);
  }

  releasePerformances(now: number): void {
    for (const cue of this.performanceQueue) cue.waitForSpeech = false;
    this.startNextPerformance(now);
  }

  cancelPerformances(): void {
    this.performanceQueue.length = 0;
    this.activePerformance = null;
  }

  private startNextPerformance(now: number): void {
    if (
      this.activePerformance || this.performanceQueue[0]?.waitForSpeech ||
      this.isPerformanceBlocked()
    ) return;
    const next = this.performanceQueue.shift();
    if (!next) return;
    if ('move' in next) {
      next.move(now);
      return;
    }
    this.markWakeEvent(now);
    this.activePerformance = { anim: next.anim, until: now + next.ms };
    this._performanceSequence++;
  }

  triggerIdleAction(
    candidates: readonly IdleActionAnim[],
    now: number,
  ): IdleActionAnim | null {
    this.lastNow = Math.max(this.lastNow, now);
    if (!this.atlas || this.isInteractingOrBusy() || this.isDozing(now)) {
      return null;
    }
    const available = candidates.filter((anim) => hasAnyAnim(this.atlas!, anim));
    if (available.length === 0) {
      return null;
    }
    const raw = this.random();
    const clamped = Number.isFinite(raw)
      ? Math.min(0.999999999999, Math.max(0, raw))
      : 0;
    const chosen = available[Math.floor(clamped * available.length)];
    this.clearIdleVariant();
    this._idleAction = chosen;
    this.lastIdleAction = chosen;
    this.activeIdleActionDurationMs = this.resolveIdleActionDurationMs(chosen);
    this.idleActionStartedAt = now;
    return chosen;
  }

  rubStart(now: number, zone: PetZone, side?: RubSide, point?: {x:number;y:number}): void {
    this.lastNow = Math.max(this.lastNow, now);
    this.advanceActiveReport(now);
    if (this.interruptDragOnRub(now) || this.activeReport || this.reportQueue.length) return;
    this.petting.start(now, zone, point);
    if (!this.isRubbing) return;
    this.sulkUntil = 0;
    this.markWakeEvent(now);
    this.cancelPerformances();
    this.rubPose = 0;
    this.rubSide = side ?? 'l';
    this.lastPoseSwitchAt = now;
    this.lastStrokeAt = null;
  }

  rubStroke(now: number, zone: PetZone, side?: RubSide, point?: {x:number;y:number}): void {
    this.lastNow = Math.max(this.lastNow, now);
    if (!this.isRubbing) return;
    this.petting.move(now, zone, point);
    if (side) this.rubSide = side;
    if (now - this.lastPoseSwitchAt >= this.poseMinHoldMs) {
      this.rubPose = this.rubPose === 0 ? 1 : 0;
      this.lastPoseSwitchAt = now;
    }
    this.lastStrokeAt = now;
  }

  rubEnd(now: number): void {
    this.lastNow = Math.max(this.lastNow, now);
    this.petting.end(now);
  }

  report(kind: ReportKind, now: number): void {
    this.lastNow = Math.max(this.lastNow, now);
    this.petting.cancel(now);
    this.sulkUntil = 0;
    this.advanceActiveReport(now);
    this.markWakeEvent(now);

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
    if (now !== undefined) {
      this.lastNow = Math.max(this.lastNow, now);
    }
    this.listening = on;
    if (on) this.cancelPerformances();
    this.markWakeEvent(now);
  }

  /**
   * Lower-priority listen state used when the context menu is open:
   * plays `listen` when idle/dozing, without interrupting petting, hissing,
   * sulking, active reports, thinking, or dragging.
   */
  setMenuOpen(on: boolean, now?: number): void {
    if (now !== undefined) {
      this.lastNow = Math.max(this.lastNow, now);
    }
    this.menuListening = on;
    if (on) this.cancelPerformances();
    this.markWakeEvent(now);
  }

  setThinking(on: boolean, now?: number): void {
    if (now !== undefined) {
      this.lastNow = Math.max(this.lastNow, now);
    }
    this.thinking = on;
    if (on) this.cancelPerformances();
    this.markWakeEvent(now);
  }

  setDragged(on: boolean, now?: number, useBodyPhysics = false): void {
    if (now !== undefined) {
      this.lastNow = Math.max(this.lastNow, now);
    }
    if (on) {
      this.physicalFall = false;
      this.pendingDizzy = false;
      this.cancelPerformances();
      this.petting.cancel(this.lastNow);
      this.sulkUntil = 0;
      this._dragPhase = 'float';
      this.dragPhaseStartedAt = now ?? null;
      this.markWakeEvent(now);
      return;
    }

    if (this._dragPhase === 'float') {
      this.pendingDizzy = false;
      if (!useBodyPhysics && this.resolveDragAnim('fall') !== null) {
        this._dragPhase = 'fall';
        this.dragPhaseStartedAt = now ?? null;
      } else {
        this._dragPhase = 'none';
        this.dragPhaseStartedAt = null;
      }
    }
    this.markWakeEvent(now);
  }

  setBodyMotion(airborne: boolean, landed: boolean, now: number, landedSpeed?: number,
    grab?: { shaken: boolean; tail: boolean }): void {
    this.lastNow = Math.max(this.lastNow, now);
    if (airborne) {
      if (this.physicalFall) return;
      this.physicalFall = true;
      this.pendingDizzy = false;
      if (this.resolveDragAnim('fall') !== null) {
        this._dragPhase = 'fall';
        this.dragPhaseStartedAt = now;
      }
      this.markWakeEvent(now);
      return;
    }

    if (landed) {
      if (grab?.tail) {
        this.sulkUntil = now + this.sulkMs;
      }
      const hard = grab?.shaken || isDizzyLanding(landedSpeed, this.dizzyLandingSpeed);
      const postLandPhase = hard ? this.nextDizzyPhase('land') : 'none';
      this.pendingDizzy = postLandPhase !== 'none';
      if (this.resolveDragAnim('land') !== null) {
        this._dragPhase = 'land';
        this.dragPhaseStartedAt = now;
        this.markWakeEvent(now);
      } else if (postLandPhase !== 'none') {
        this.pendingDizzy = false;
        this._dragPhase = postLandPhase;
        this.dragPhaseStartedAt = now;
        this.markWakeEvent(now);
      } else if (this.physicalFall && this._dragPhase === 'fall') {
        this._dragPhase = 'none';
        this.dragPhaseStartedAt = null;
      }
    } else if (this.physicalFall && this._dragPhase === 'fall') {
      this._dragPhase = 'none';
      this.dragPhaseStartedAt = null;
      this.pendingDizzy = false;
    }
    this.physicalFall = false;
  }

  update(now: number): BigCatAnimId {
    this.selectedRubPose = null;
    this.lastNow = Math.max(this.lastNow, now);
    this.syncHighBoredom(now);
    if (this.pendingActivityReset) {
      this.lastActivityAt = Math.max(this.lastActivityAt, now);
      this.pendingActivityReset = false;
    }

    this.petting.update(now);
    this.advanceDragPhase(now);
    this.advanceActiveReport(now);


    if (this._dragPhase !== 'none') {
      const dragAnim = this.resolveDragAnim(this._dragPhase);
      if (dragAnim !== null) {
        this.lastActivityAt = Math.max(this.lastActivityAt, now);
        this.clearIdleState();
        return dragAnim;
      }
    }

    if (this.activeReport === null && this.reportQueue.length > 0) {
      const nextKind = this.reportQueue.shift()!;
      this.activeReport = { kind: nextKind, startedAt: now };
      this.sulkUntil = 0;
      this.clearIdleState();
    }

    if (this.activeReport !== null) {
      this.lastActivityAt = Math.max(this.lastActivityAt, now);
      this.clearIdleState();
      return this.activeReportAnim(this.activeReport, now);
    }

    if (this.activePerformance && now >= this.activePerformance.until) {
      this.activePerformance = null;
    }
    if (!this.isPerformanceBlocked()) {
      this.startNextPerformance(now);
      if (this.activePerformance) return this.activePerformance.anim;
    }

    if (this.thinking) {
      this.lastActivityAt = Math.max(this.lastActivityAt, now);
      this.clearIdleState();
      return 'think';
    }

    if (this.listening) {
      this.lastActivityAt = Math.max(this.lastActivityAt, now);
      this.clearIdleState();
      return 'listen';
    }

    const pet = this.petting;
    if (pet.phase!=='idle' || now<this.sulkUntil) {
      this.markWakeEvent(now);
      if (pet.phase==='hiss') return this.activeHissAnim;
      if (pet.phase==='shake') return 'pet_annoyed';
      if (pet.phase==='leave' || now<this.sulkUntil) return 'sulk';
      this.syncRubPoseRelax(now);
      const choices = rubAnimCandidates(pet.zone, this.zoneStage, this.rubPose, this.rubSide);
      this.selectedRubPose = choices[0];
      return resolveRubAnim(this.atlas, choices) as BigCatAnimId;
    }

    if (this.menuListening) {
      this.lastActivityAt = Math.max(this.lastActivityAt, now);
      this.clearIdleState();
      return 'listen';
    }

    if (this.walkingDir !== null) {
      this.lastActivityAt = Math.max(this.lastActivityAt, now);
      this.clearIdleState();
      const walkAnim: WalkAnim = this.walkingDir === 'l' ? 'walk_l' : 'walk_r';
      if (this.atlas && hasAnyAnim(this.atlas, walkAnim)) {
        return walkAnim;
      }
      return 'idle';
    }

    const idleElapsed = Math.max(0, now - this.lastActivityAt);
    const lowEnergyDoze =
      this.mood !== null && this.mood.energy < EARLY_DOZE_ENERGY_THRESHOLD;
    const shouldDoze = lowEnergyDoze || idleElapsed >= this.dozeAfterMs;
    if (this.gazeAnim !== null && !shouldDoze) {
      this.clearIdleState();
      return this.gazeAnim;
    }
    if (shouldDoze) {
      this.clearIdleState();
      return 'doze';
    }

    this.expireIdleAction(now, idleElapsed);
    this.expireIdleVariant(now, idleElapsed);
    this.maybeStartIdleAction(now, idleElapsed);
    this.maybeStartIdleVariant(now, idleElapsed);

    if (this._idleAction !== null) {
      return this._idleAction;
    }
    if (this._idleVariant !== 'none') {
      const puppetIdleName = `idle_${this._idleVariant}` as PuppetIdleVariantAnim;
      if (this.atlas?.puppet?.anims && puppetIdleName in this.atlas.puppet.anims) {
        return puppetIdleName;
      }
    }
    return 'idle';
  }

  private resolveHissDurationMs(animName: string): number {
    const custom = this.animDurationLookup?.(animName);
    if (typeof custom === 'number' && Number.isFinite(custom) && custom > 0) {
      return custom;
    }
    if (this.atlas) {
      const fromAtlas = computeAnimDurationMs(this.atlas, animName);
      if (fromAtlas !== null && fromAtlas > 0) {
        return fromAtlas;
      }
    }
    return this.hissMs;
  }

  private resolveIdleActionDurationMs(animName: string): number {
    const custom = this.animDurationLookup?.(animName);
    if (typeof custom === 'number' && Number.isFinite(custom) && custom > 0) {
      return custom;
    }
    if (this.atlas) {
      const fromAtlas = computeAnimDurationMs(this.atlas, animName);
      if (fromAtlas !== null && Number.isFinite(fromAtlas) && fromAtlas > 0) {
        return fromAtlas;
      }
    }
    return DEFAULT_IDLE_ACTION_DURATION_MS;
  }

  private markWakeEvent(now?: number): void {
    this.clearIdleState();
    if (now !== undefined) {
      this.lastActivityAt = Math.max(this.lastActivityAt, now);
      this.pendingActivityReset = false;
    } else {
      this.pendingActivityReset = true;
    }
  }

  private syncRubPoseRelax(now: number): void {
    if (
      this.isRubbing &&
      this.rubPose !== 0 &&
      this.lastStrokeAt !== null &&
      now - this.lastStrokeAt >= this.poseRelaxMs
    ) {
      this.rubPose = 0;
      this.lastPoseSwitchAt = Math.max(
        this.lastPoseSwitchAt,
        this.lastStrokeAt + this.poseRelaxMs,
      );
    }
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

  private resolveDragAnim(phase: Exclude<DragPhase, 'none'>): BigCatAnimId | null {
    if (phase === 'float') {
      return resolveRubAnim(this.atlas, DRAG_FLOAT_CANDIDATES) as BigCatAnimId;
    }
    if (phase === 'dizzy') {
      return this.atlas && hasAnyAnim(this.atlas, 'dizzy') ? 'dizzy' : null;
    }
    if (phase === 'dizzy_annoyed') {
      return this.atlas && hasAnyAnim(this.atlas, 'pet_annoyed') ? 'pet_annoyed' : null;
    }
    const candidates = phase === 'fall' ? DRAG_FALL_CANDIDATES : DRAG_LAND_CANDIDATES;
    const resolved = resolveRubAnim(this.atlas, candidates);
    return resolved === '' ? null : (resolved as BigCatAnimId);
  }

  private nextDizzyPhase(from: 'land' | 'dizzy'): DragPhase {
    if (from === 'land' && this.resolveDragAnim('dizzy') !== null) {
      return 'dizzy';
    }
    if (this.resolveDragAnim('dizzy_annoyed') !== null) {
      return 'dizzy_annoyed';
    }
    return 'none';
  }

  private interruptDragOnRub(now: number): boolean {
    this.advanceDragPhase(now);
    if (
      this._dragPhase === 'float' ||
      this._dragPhase === 'fall' ||
      this._dragPhase === 'dizzy_annoyed'
    ) {
      return true;
    }
    if (this._dragPhase === 'dizzy' || (this._dragPhase === 'land' && this.pendingDizzy)) {
      this.pendingDizzy = false;
      const annoyed = this.nextDizzyPhase('dizzy');
      if (annoyed !== 'none') {
        this._dragPhase = annoyed;
        this.dragPhaseStartedAt = now;
        this.markWakeEvent(now);
        return true;
      }
      this._dragPhase = 'none';
      this.dragPhaseStartedAt = null;
      return false;
    }
    if (this._dragPhase === 'land') {
      this._dragPhase = 'none';
      this.dragPhaseStartedAt = null;
    }
    return false;
  }

  private advanceDragPhase(now: number): void {
    while (
      this._dragPhase === 'fall' ||
      this._dragPhase === 'land' ||
      this._dragPhase === 'dizzy' ||
      this._dragPhase === 'dizzy_annoyed'
    ) {
      if (this.dragPhaseStartedAt === null) {
        this.dragPhaseStartedAt = now;
      }

      if (this._dragPhase === 'fall') {
        if (this.physicalFall) return;
        const endAt = this.dragPhaseStartedAt + this.fallMs;
        if (now >= endAt) {
          if (this.resolveDragAnim('land') !== null) {
            this._dragPhase = 'land';
            this.dragPhaseStartedAt = endAt;
            continue;
          }
          this.lastActivityAt = Math.max(this.lastActivityAt, endAt);
          this._dragPhase = 'none';
          this.dragPhaseStartedAt = null;
          break;
        }
        break;
      }

      if (this._dragPhase === 'land') {
        const dur = this.pendingDizzy ? this.hardLandMs : this.landMs;
        const endAt = this.dragPhaseStartedAt + dur;
        if (now >= endAt) {
          const next = this.pendingDizzy ? this.nextDizzyPhase('land') : 'none';
          this.pendingDizzy = false;
          if (next !== 'none') {
            this._dragPhase = next;
            this.dragPhaseStartedAt = endAt;
            continue;
          }
          this.lastActivityAt = Math.max(this.lastActivityAt, endAt);
          this._dragPhase = 'none';
          this.dragPhaseStartedAt = null;
          break;
        }
        break;
      }

      if (this._dragPhase === 'dizzy') {
        const endAt = this.dragPhaseStartedAt + this.dizzyMs;
        if (now >= endAt) {
          const next = this.nextDizzyPhase('dizzy');
          if (next !== 'none') {
            this._dragPhase = next;
            this.dragPhaseStartedAt = endAt;
            continue;
          }
          this.lastActivityAt = Math.max(this.lastActivityAt, endAt);
          this._dragPhase = 'none';
          this.dragPhaseStartedAt = null;
          break;
        }
        break;
      }

      const endAt = this.dragPhaseStartedAt + this.dizzyAnnoyedMs;
      if (now >= endAt) {
        this.lastActivityAt = Math.max(this.lastActivityAt, endAt);
        this._dragPhase = 'none';
        this.dragPhaseStartedAt = null;
        break;
      }
      break;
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

  private clearIdleVariant(): void {
    this._idleVariant = 'none';
    this.nextIdleVariantCheckAt = null;
  }

  private clearIdleAction(): void {
    this._idleAction = null;
    this.nextIdleActionCheckAt = null;
  }

  private clearIdleState(): void {
    this.clearIdleVariant();
    this.clearIdleAction();
  }

  private expireIdleAction(now: number, idleElapsed: number): void {
    if (this._idleAction !== null) {
      const endAt = this.idleActionStartedAt + this.activeIdleActionDurationMs;
      if (now >= endAt) {
        this._idleAction = null;
        this.nextIdleActionCheckAt =
          endAt + Math.max(this.idleActionCooldownMs, this.idleActionCheckIntervalMs);
      }
      return;
    }
    if (this.idleActionCandidates.length === 0 || idleElapsed < this.idleActionAfterMs) {
      this.nextIdleActionCheckAt = null;
    }
  }

  private maybeStartIdleAction(now: number, idleElapsed: number): void {
    if (
      this.idleActionCandidates.length === 0 ||
      idleElapsed < this.idleActionAfterMs ||
      this._idleAction !== null ||
      this._idleVariant !== 'none'
    ) {
      return;
    }

    if (this.nextIdleActionCheckAt === null) {
      this.nextIdleActionCheckAt = this.lastActivityAt + this.idleActionAfterMs;
    }

    if (now >= this.nextIdleActionCheckAt) {
      const r = this.random();
      if (r < this.idleActionChance) {
        const pool =
          this.idleActionCandidates.length > 1 && this.lastIdleAction !== null
            ? this.idleActionCandidates.filter((a) => a !== this.lastIdleAction)
            : this.idleActionCandidates;
        const chosen = this.pickIdleAction(pool);
        this._idleAction = chosen;
        this.lastIdleAction = chosen;
        this.activeIdleActionDurationMs = this.resolveIdleActionDurationMs(chosen);
        this.idleActionStartedAt = now;
      } else {
        this.nextIdleActionCheckAt = now + this.idleActionCheckIntervalMs;
      }
    }
  }

  private expireIdleVariant(now: number, idleElapsed: number): void {
    if (idleElapsed < this.idleVariantAfterMs) {
      this.clearIdleVariant();
      return;
    }
    if (this._idleVariant !== 'none') {
      const endAt = this.idleVariantStartedAt + this.activeIdleVariantDurationMs;
      if (now >= endAt) {
        this._idleVariant = 'none';
        this.nextIdleVariantCheckAt = endAt + this.idleVariantCheckIntervalMs;
      }
    }
  }

  private maybeStartIdleVariant(now: number, idleElapsed: number): void {
    if (
      idleElapsed < this.idleVariantAfterMs ||
      this._idleVariant !== 'none' ||
      this._idleAction !== null
    ) {
      return;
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
        const puppetIdleName = `idle_${this._idleVariant}`;
        const puppetDur = this.atlas?.puppet?.anims?.[puppetIdleName]?.durationMs;
        this.activeIdleVariantDurationMs =
          typeof puppetDur === 'number' && Number.isFinite(puppetDur) && puppetDur > 0
            ? puppetDur
            : this.idleVariantDurationMs;
        this.idleVariantStartedAt = now;
      } else {
        this.nextIdleVariantCheckAt = now + this.idleVariantCheckIntervalMs;
      }
    }
  }

  private syncHighBoredom(now: number): void {
    if (this.mood === null) {
      return;
    }
    if (this.mood.boredom >= HIGH_BOREDOM_ROAM_THRESHOLD) {
      if (!this.roaming && this.highBoredomSince === null) {
        this.highBoredomSince = now;
      }
    } else {
      this.highBoredomSince = null;
    }
  }

  private isInteractingOrBusy(): boolean {
    return this.isPerformanceBlocked() || this.thinking || this.listening;
  }

  private isPerformanceBlocked(): boolean {
    return (
      this.isPerformanceInterrupted() ||
      this.activeReport !== null ||
      this.reportQueue.length > 0 ||
      this.walkingDir !== null
    );
  }

  private isPerformanceInterrupted(): boolean {
    return (
      this._dragPhase !== 'none' ||
      this.petting.phase !== 'idle' || this.sulkUntil > this.lastNow ||
      this.menuListening
    );
  }

  private isDozing(now: number): boolean {
    if (this.isInteractingOrBusy()) {
      return false;
    }
    if (this.mood !== null && this.mood.energy < EARLY_DOZE_ENERGY_THRESHOLD) {
      return true;
    }
    const idleElapsed = Math.max(0, now - this.lastActivityAt);
    return idleElapsed >= this.dozeAfterMs;
  }

  private idleActionWeight(anim: IdleActionAnim): number {
    const m = this.mood;
    if (!m) {
      return 1;
    }
    if (
      m.energy < LOW_ENERGY_ACTION_THRESHOLD &&
      LOW_ENERGY_IDLE_ACTIONS.has(anim)
    ) {
      return MOOD_ACTION_WEIGHT;
    }
    if (
      m.boredom > HIGH_BOREDOM_ACTION_THRESHOLD &&
      BORED_IDLE_ACTIONS.has(anim)
    ) {
      return MOOD_ACTION_WEIGHT;
    }
    if (
      m.curiosity > HIGH_CURIOSITY_ACTION_THRESHOLD &&
      CURIOUS_IDLE_ACTIONS.has(anim)
    ) {
      return MOOD_ACTION_WEIGHT;
    }
    return 1;
  }

  private pickIdleAction(pool: readonly IdleActionAnim[]): IdleActionAnim {
    let totalWeight = 0;
    const weights = new Array<number>(pool.length);
    for (let i = 0; i < pool.length; i++) {
      const w = this.idleActionWeight(pool[i]);
      weights[i] = w;
      totalWeight += w;
    }
    const raw = this.random();
    const clamped = Number.isFinite(raw)
      ? Math.min(0.999999999999, Math.max(0, raw))
      : 0;
    let threshold = clamped * totalWeight;
    for (let i = 0; i < pool.length; i++) {
      threshold -= weights[i];
      if (threshold < 0) {
        return pool[i];
      }
    }
    return pool[pool.length - 1];
  }
}
