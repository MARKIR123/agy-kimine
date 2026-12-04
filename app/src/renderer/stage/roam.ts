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

// Matches the walk cycle: 3 native px per 180 ms frame, so feet don't slide.
const DEFAULT_BASE_SPEED_PX_PER_SEC = 17;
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

  constructor(deps: RoamDeps) {
    this.deps = deps;
    this.random = deps.random ?? Math.random;
    this.baseSpeedPxPerSec = Math.max(
      1,
      deps.baseSpeedPxPerSec ?? DEFAULT_BASE_SPEED_PX_PER_SEC,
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

    if (this._phase === 'home') {
      if (s.wantsRoam && !s.dnd && !s.interacting) {
        this.startWalkingOut(now);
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
        this.startWalkingHome();
      }
    }
  }

  onDragStarted(): void {
    if (this.dragSuspended) {
      return;
    }
    this.dragSuspended = true;
    if (this._phase === 'walking_out' || this._phase === 'walking_home') {
      this.walkSeq += 1;
      this.deps.cancelWalk();
      this.deps.setWalking(null);
    }
  }

  onDragDropped(): void {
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
    let candidate = Math.round(minReach + r * span);
    const minStep = Math.min(MIN_ROAM_STEP_PX, Math.floor(span / 2));
    if (Math.abs(candidate - homeX) < minStep) {
      const leftRoom = Math.max(0, homeX - minReach);
      const rightRoom = Math.max(0, maxReach - homeX);
      candidate = leftRoom >= rightRoom ? homeX - minStep : homeX + minStep;
    }

    const clamped = clampRoamTarget(homeX, candidate, workArea, winWidth);
    if (Math.abs(clamped - currentX) < 1) {
      return null;
    }
    return clamped;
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
        this._phase = 'home';
        this.deps.setWalking(null);
        this.deps.onRoamEnded?.(this.lastNow, false);
      }
    });
  }

  private enterLingering(now: number): void {
    this._phase = 'lingering';
    this.lingerStartedAt = now;
    const span = this.lingerMaxMs - this.lingerMinMs;
    this.lingerDurationMs = this.lingerMinMs + clampUnit(this.random()) * span;
    this.deps.setWalking(null);
    this.deps.onLinger?.(now);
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
      this._phase = 'home';
      this.deps.setWalking(null);
      this.deps.onRoamEnded?.(this.lastNow, result === 'arrived');
    });
  }
}
