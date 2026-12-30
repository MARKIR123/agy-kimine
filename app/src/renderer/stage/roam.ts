import { PET, type Petting } from './petting.js';
import { WALK_SPEED } from '../../shared/walk.js';
import type { PerformAction, Rect, WalkResult } from '../../shared/types.js';
import { clampRoamTarget } from '../../main/window-geometry.js';

export type { WalkResult };
export type RoamPhase = 'home' | 'walking_out' | 'lingering' | 'walking_home';
export type WalkDirection = 'l' | 'r';

export interface RoamGeometry {
  homeX: number;
  currentX: number;
  workArea: Rect;
  winWidth: number;
  scale: number;
}

export interface RoamDeps {
  getGeometry(): RoamGeometry;
  walkTo(targetX: number, speedPxPerSec: number): Promise<WalkResult>;
  cancelWalk(): void;
  setHome(): void;
  setWalking(dir: WalkDirection | null): void;
  onRoamStarted?(now: number): void;
  onRoamEnded?(now: number, completed: boolean): void;
  onLinger?(now: number): void;
  random?: () => number;
  baseSpeedPxPerSec?: number;
  lingerMinMs?: number;
  lingerMaxMs?: number;
}

export interface RoamUpdateState {
  wantsRoam: boolean;
  dnd: boolean;
  busy?: boolean;
  interacting: boolean;
  dragging?: boolean;
}

const DEFAULT_LINGER_MIN_MS = 4_000;
const DEFAULT_LINGER_MAX_MS = 10_000;
const MIN_ROAM_SPAN_PX = 20;
const MIN_ROAM_STEP_PX = 80;

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export class RoamController {
  private readonly deps: RoamDeps;
  private readonly random: () => number;
  private readonly baseSpeedPxPerSec: number;
  private readonly lingerMinMs: number;
  private readonly lingerMaxMs: number;

  private _phase: RoamPhase = 'home';
  private walkSeq = 0;
  private lastNow = 0;
  private lastOutDir: WalkDirection = 'l';
  private lingerStartedAt = 0;
  private lingerDurationMs = DEFAULT_LINGER_MIN_MS;
  private dragSuspended = false;
  private retreat = false;
  private strolling = false;

  stopStroll() {
    if (!this.strolling) return;
    ++this.walkSeq;
    if (this._phase === 'walking_out') this.deps.cancelWalk();
    this.finish(false);
  }
  private inPlace = false;

  /** Side facing away from the hand, only while resting after petting. */
  get restSide() {
    return this.retreat && this._phase==='lingering' ? (this.lastOutDir==='l' ? -1 : 1) : 0;
  }

  leaveAfterPet(now:number, side:number, blocked=false) {
    if (this.dragSuspended) return;
    this.lastNow = now;
    const geo = this.deps.getGeometry();
    const {homeX,currentX,workArea,winWidth,scale} = geo;
    this.retreat = true;
    this.inPlace = true;
    this.lastOutDir = side<0 ? 'l' : 'r';
    if (!blocked && workArea.width>winWidth) {
      const step = MIN_ROAM_STEP_PX*scale;
      for (const sign of [side,-side]) {
        const target = clampRoamTarget(homeX,currentX+step*sign,workArea,winWidth);
        if ((target-currentX)*sign < step*.75) continue;
        this.inPlace = false;
        this.startWalkingOut(now,geo,target);
        return;
      }
    }
    if (!this.isRoaming) this.deps.onRoamStarted?.(now);
    this.enterLingering(now);
  }

  // A new press can catch her. Stop the old walk before sampling hand motion,
  // and preserve her home so the normal return trip can still finish.
  catchUp(now:number) {
    if (!this.retreat || this.dragSuspended) return;
    if (this._phase!=='lingering') {
      ++this.walkSeq;
      this.deps.cancelWalk();
      this.enterLingering(now);
    }
    this.lingerStartedAt = now;
  }

  interruptRetreat() {
    if (!this.retreat) return;
    this.retreat = false;
    if (this.inPlace) this.finish(false);
    else this.startWalkingHome();
  }

  private finish(completed:boolean) {
    this.strolling = false;
    this.retreat = false;
    this._phase = 'home';
    this.deps.setWalking(null);
    this.deps.onRoamEnded?.(this.lastNow,completed);
  }

  updatePet(now:number, pet:Petting, blocked:boolean) {
    pet.update(now);
    if (pet.phase==='leave') {
      this.leaveAfterPet(now,pet.away,blocked);
      pet.cancel(now);
    } else if (pet.rubbing || pet.rejecting) this.catchUp(now);
  }

  constructor(deps: RoamDeps) {
    this.deps = deps;
    this.random = deps.random ?? Math.random;
    this.baseSpeedPxPerSec = Math.max(
      1,
      deps.baseSpeedPxPerSec ?? WALK_SPEED,
    );
    const minMs = Math.max(0, deps.lingerMinMs ?? DEFAULT_LINGER_MIN_MS);
    const maxMs = Math.max(minMs, deps.lingerMaxMs ?? DEFAULT_LINGER_MAX_MS);
    this.lingerMinMs = minMs;
    this.lingerMaxMs = maxMs;
  }

  get phase(): RoamPhase {
    return this._phase;
  }

  get isRoaming(): boolean {
    return this._phase !== 'home';
  }

  move(to: Extract<PerformAction, { kind: 'move' }>['to'], now: number, cursorX: number): void {
    if (this.dragSuspended) return;
    this.lastNow = Math.max(this.lastNow, now);
    const geo = this.deps.getGeometry();
    if (geo.workArea.width <= 0 || geo.winWidth >= geo.workArea.width) return;
    if (to === 'home') {
      if (geo.currentX !== geo.homeX || this.isRoaming) this.startWalkingHome();
      return;
    }

    const step = MIN_ROAM_STEP_PX * geo.scale;
    const requestedX = to === 'toward_cursor'
      ? cursorX - geo.winWidth / 2
      : geo.currentX + (to === 'left' ? -step : step);
    const targetX = clampRoamTarget(geo.homeX, requestedX, geo.workArea, geo.winWidth);
    if (Number.isFinite(targetX) && targetX !== geo.currentX) {
      this.startWalkingOut(now, geo, targetX);
    }
  }

  update(now: number, s: RoamUpdateState): void {
    this.lastNow = Math.max(this.lastNow, now);

    if (s.dragging) {
      this.onDragStarted();
      return;
    }

    if (this.dragSuspended) {
      return;
    }

    if (this.retreat) {
      if (this._phase==='lingering' && now-this.lingerStartedAt>=PET.rest) {
        if (this.inPlace) this.finish(false);
        else this.startWalkingHome();
      } else if (s.dnd && !this.inPlace) this.interruptRetreat();
      return;
    }

    if (this.strolling && (s.dnd || s.interacting)) {
      this.stopStroll();
      return;
    }

    if (this._phase === 'home') {
      if (s.wantsRoam && !s.dnd && !s.interacting) {
        const geo = this.deps.getGeometry();
        const target = this.pickOutboundTarget(geo);
        if (target !== null) {
          this.strolling = true;
          this.startWalkingOut(now, geo, target);
        }
      }
      return;
    }

    if (this._phase === 'walking_out') {
      if (s.dnd || s.interacting) {
        this.startWalkingHome();
      }
      return;
    }

    if (this._phase === 'lingering') {
      if (s.dnd || s.interacting) {
        this.startWalkingHome();
        return;
      }
      if (now - this.lingerStartedAt >= this.lingerDurationMs) {
        if (this.strolling) this.finish(true);
        else this.startWalkingHome();
      }
    }
  }

  onDragStarted(): void {
    if (this.dragSuspended) {
      return;
    }
    this.dragSuspended = true;
    this.strolling = false;
    this.retreat = false;
    if (this._phase === 'walking_out' || this._phase === 'walking_home') {
      this.walkSeq += 1;
      this.deps.cancelWalk();
      this.deps.setWalking(null);
    }
  }

  onDragDropped(): void {
    this.retreat = false;
    const wasRoaming = this._phase !== 'home';
    const wasWalking =
      this._phase === 'walking_out' || this._phase === 'walking_home';
    const alreadyCancelledByDragStart = this.dragSuspended;
    this.dragSuspended = false;

    if (wasWalking && !alreadyCancelledByDragStart) {
      this.walkSeq += 1;
      this.deps.cancelWalk();
    }

    this.deps.setWalking(null);
    this.deps.setHome();
    this._phase = 'home';

    if (wasRoaming) {
      this.deps.onRoamEnded?.(this.lastNow, false);
    }
  }

  private pickOutboundTarget(geo: RoamGeometry): number | null {
    const { homeX, currentX, workArea, winWidth } = geo;
    if (workArea.width <= 0 || winWidth >= workArea.width) {
      return null;
    }
    const maxDist = Math.floor(workArea.width / 2);
    const minWorkX = workArea.x;
    const maxWorkX = workArea.x + workArea.width - winWidth;
    const minReach = Math.max(minWorkX, homeX - maxDist);
    const maxReach = Math.min(maxWorkX, homeX + maxDist);
    const span = maxReach - minReach;
    if (span < MIN_ROAM_SPAN_PX) {
      return null;
    }

    const r = clampUnit(this.random());
    const distance = Math.round((70 + 50 * Math.abs(2 * r - 1)) * geo.scale);
    const side = r < .5 ? -1 : 1;
    for (const sign of [side, -side]) {
      const target = clampRoamTarget(homeX, currentX + sign * distance, workArea, winWidth);
      if ((target - currentX) * sign >= Math.min(distance * .6, span / 2)) return target;
    }
    return null;
  }

  private walkSpeed(scale: number): number {
    const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
    return this.baseSpeedPxPerSec * safeScale;
  }

  private startWalkingOut(
    now: number,
    geo = this.deps.getGeometry(),
    targetX = this.pickOutboundTarget(geo),
  ): void {
    if (targetX === null) {
      return;
    }

    const dir: WalkDirection = targetX < geo.currentX ? 'l' : 'r';
    const speed = this.walkSpeed(geo.scale);
    const token = ++this.walkSeq;
    const wasRoaming = this.isRoaming;

    this._phase = 'walking_out';
    this.lastOutDir = dir;
    if (!wasRoaming) this.deps.onRoamStarted?.(now);
    this.deps.setWalking(dir);

    void this.deps.walkTo(targetX, speed).then((result) => {
      if (token !== this.walkSeq) return;
      if (this._phase !== 'walking_out') return;
      if (result === 'arrived') {
        this.enterLingering(this.lastNow);
      } else {
        if (this.retreat) {
          this.inPlace = geo.currentX===geo.homeX;
          this.enterLingering(this.lastNow);
        } else this.finish(false);
      }
    });
  }

  private enterLingering(now: number): void {
    this._phase = 'lingering';
    this.lingerStartedAt = now;
    const span = this.lingerMaxMs - this.lingerMinMs;
    this.lingerDurationMs = this.lingerMinMs + clampUnit(this.random()) * span;
    this.deps.setWalking(null);
    if (!this.retreat) this.deps.onLinger?.(now);
  }

  private startWalkingHome(): void {
    if (this._phase === 'walking_home') return;
    const wasWalkingOut = this._phase === 'walking_out';
    const token = ++this.walkSeq;
    if (wasWalkingOut) {
      this.deps.cancelWalk();
    }

    const geo = this.deps.getGeometry();
    const homeTargetX = clampRoamTarget(
      geo.homeX,
      geo.homeX,
      geo.workArea,
      geo.winWidth,
    );
    const dir: WalkDirection =
      homeTargetX < geo.currentX
        ? 'l'
        : homeTargetX > geo.currentX
          ? 'r'
          : this.lastOutDir === 'l'
            ? 'r'
            : 'l';
    const speed = this.walkSpeed(geo.scale);

    this._phase = 'walking_home';
    this.deps.setWalking(dir);

    void this.deps.walkTo(homeTargetX, speed).then((result) => {
      if (token !== this.walkSeq) return;
      if (this._phase !== 'walking_home') return;
      this.finish(result === 'arrived');
    });
  }
}
