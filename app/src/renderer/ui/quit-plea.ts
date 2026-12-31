import type { AtlasJson } from '../sprites/atlas.js';
import { hasAnyAnim } from '../sprites/variants.js';
import type { BigCatBrain } from '../stage/bigcat.js';
import type { MoodEngine } from '../stage/mood.js';

export const QUIT_PLEA_LINES: readonly string[] = [
  '真的要走吗……？',
  '再陪我一会儿嘛……',
  '呜……你要丢下我吗？',
  '走之前……再摸摸我好不好？',
];

export const QUIT_HOST_LINES: readonly string[] = [
  'Antigravity 关掉了……我也得走了吗？',
  '要下班了吗……不再陪我一会儿？',
];

export const QUIT_HAPPY_LINE = '嘿嘿，就知道你舍不得我~';
export const QUIT_FAREWELL_LINE = '那……下次见哦。别让我等太久……';

export const QUIT_PLEA_TIMEOUT_MS = 10_000;
export const QUIT_HAPPY_ANIM_MS = 1_500;
export const QUIT_HAPPY_BUBBLE_MS = 2_000;
/** Raise the hand and wave, then fade away. */
export const QUIT_FAREWELL_MS = 2_800;
export const QUIT_FADE_MS = 700;
export const QUIT_STAY_AFFECTION_DELTA = 5;

export type QuitPleaPhase = 'idle' | 'pleading' | 'happy' | 'farewell';

export function pickNonRepeatingLine(
  lines: readonly string[],
  last: string | null,
  random: () => number = Math.random,
): string {
  if (lines.length === 0) return '';
  if (lines.length === 1) return lines[0];
  const pool = last !== null ? lines.filter((line) => line !== last) : lines;
  const candidates = pool.length > 0 ? pool : lines;
  const raw = random();
  const clamped = Number.isFinite(raw) ? Math.min(0.999999999999, Math.max(0, raw)) : 0;
  return candidates[Math.floor(clamped * candidates.length)];
}

export function resolveQuitAnim(
  atlas: AtlasJson | null | undefined,
  candidates: readonly string[],
): string {
  if (atlas) {
    for (const anim of candidates) {
      if (hasAnyAnim(atlas, anim)) {
        return anim;
      }
    }
  }
  return 'idle';
}

export interface QuitPleaCallbacks {
  onQuit(): void;
  /** She was asked to leave, by the chat or by Antigravity closing, and stays. */
  onStay?(): void;
  onFade?(): void;
  onPleaChange?(pleading: boolean): void;
  onLayoutChange(): void;
  bigCat?: BigCatBrain;
  atlas?: AtlasJson | null;
  mood?: MoodEngine;
  isReducedMotion?: () => boolean;
  canHandleEscape?: () => boolean;
  random?: () => number;
  now?: () => number;
}

export class QuitPleaBubble {
  readonly element = document.createElement('div');
  readonly textEl = document.createElement('div');
  readonly actionsEl = document.createElement('div');
  readonly confirmBtn = document.createElement('button');
  readonly stayBtn = document.createElement('button');

  private readonly random: () => number;
  private readonly now: () => number;
  private _phase: QuitPleaPhase = 'idle';
  private lastLine: string | null = null;
  private timer: number | null = null;
  private playedAnim = false;
  /** Without an answer she goes, instead of dropping the question. */
  private _leaving = false;

  constructor(private readonly callbacks: QuitPleaCallbacks) {
    this.random = callbacks.random ?? Math.random;
    this.now = callbacks.now ?? (() => performance.now());

    this.element.className = 'px-window px-quit-plea px-interactive px-pop';
    this.element.hidden = true;
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-label', '挽留确认');

    this.textEl.className = 'px-quit-plea-text';

    this.actionsEl.className = 'px-quit-plea-actions';

    this.confirmBtn.type = 'button';
    this.confirmBtn.className = 'px-btn px-btn--danger';
    this.confirmBtn.dataset.quitAction = 'confirm';
    this.confirmBtn.textContent = '真的要走';
    this.confirmBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.confirm();
    });

    this.stayBtn.type = 'button';
    this.stayBtn.className = 'px-btn px-btn--primary';
    this.stayBtn.dataset.quitAction = 'stay';
    this.stayBtn.textContent = '再陪陪你';
    this.stayBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.stay();
    });

    this.actionsEl.append(this.confirmBtn, this.stayBtn);

    const tail = document.createElement('span');
    tail.className = 'px-bubble-tail';

    this.element.append(this.textEl, this.actionsEl, tail);
    window.addEventListener('keydown', this.handleWindowKeyDown);
  }

  get phase(): QuitPleaPhase {
    return this._phase;
  }

  get isVisible(): boolean {
    return !this.element.hidden;
  }

  get isPleading(): boolean {
    return this._phase === 'pleading';
  }

  get isFarewell(): boolean {
    return this._phase === 'farewell';
  }

  get isLeaving(): boolean {
    return this._leaving;
  }

  /** Chat dismissal or Antigravity closing: ask, then leave unless kept. */
  requestLeave(lines: readonly string[] = QUIT_PLEA_LINES): void {
    if (this._phase === 'farewell') return;
    this._leaving = true;
    if (this._phase !== 'pleading') this.plead(lines);
  }

  requestQuit(): void {
    if (this._phase === 'pleading') {
      this.confirm();
      return;
    }
    if (this._phase === 'farewell') {
      // Asked once more during the goodbye: skip the rest of it.
      this.clearTimer();
      this.stopOwnedAnim();
      this.finish();
      return;
    }

    this._leaving = false;
    this.plead(QUIT_PLEA_LINES);
  }

  private plead(lines: readonly string[]): void {
    this.clearTimer();
    const line = pickNonRepeatingLine(lines, this.lastLine, this.random);
    this.lastLine = line;
    this._phase = 'pleading';
    this.textEl.textContent = line;
    this.actionsEl.hidden = false;
    this.element.hidden = false;
    this.restartPop();

    this.callbacks.onPleaChange?.(true);
    this.playAnim(['cry', 'sulk', 'idle'], QUIT_PLEA_TIMEOUT_MS);
    this.callbacks.onLayoutChange();

    this.timer = window.setTimeout(() => {
      this.timer = null;
      if (this._phase !== 'pleading') return;
      if (this._leaving) this.confirm();
      else this.cancel();
    }, QUIT_PLEA_TIMEOUT_MS);
  }

  confirm(): void {
    if (this._phase !== 'pleading') return;
    this.clearTimer();
    this._phase = 'farewell';
    this.textEl.textContent = QUIT_FAREWELL_LINE;
    this.actionsEl.hidden = true;
    this.callbacks.onPleaChange?.(false);
    this.playAnim(['wave_oh', 'idle'], QUIT_FAREWELL_MS + QUIT_FADE_MS);
    this.callbacks.onLayoutChange();

    this.timer = window.setTimeout(() => {
      this.callbacks.onFade?.();
      this.timer = window.setTimeout(() => this.finish(), QUIT_FADE_MS);
    }, QUIT_FAREWELL_MS);
  }

  private finish(): void {
    this.timer = null;
    if (this._phase !== 'farewell') return;
    this._phase = 'idle';
    this.playedAnim = false;
    this.element.hidden = true;
    this.callbacks.onLayoutChange();
    this.callbacks.onQuit();
  }

  stay(): void {
    if (this._phase !== 'pleading') return;
    this.clearTimer();
    this._phase = 'happy';
    this.textEl.textContent = QUIT_HAPPY_LINE;
    this.actionsEl.hidden = true;
    this.callbacks.onPleaChange?.(false);
    this.stayed();

    if (this.callbacks.mood) {
      const now = this.now();
      this.callbacks.mood.apply(
        { kind: 'delta', delta: { affection: QUIT_STAY_AFFECTION_DELTA } },
        now,
      );
      this.callbacks.bigCat?.setMood(this.callbacks.mood.mood, now);
    }

    this.playAnim(['pet_enjoy', 'idle'], QUIT_HAPPY_ANIM_MS);
    this.callbacks.onLayoutChange();

    this.timer = window.setTimeout(() => {
      this.timer = null;
      if (this._phase !== 'happy') return;
      this._phase = 'idle';
      this.playedAnim = false;
      this.element.hidden = true;
      this.callbacks.onLayoutChange();
    }, QUIT_HAPPY_BUBBLE_MS);
  }

  cancel(): void {
    if (this._phase === 'idle' || this._phase === 'farewell') return;
    this.clearTimer();
    const wasPleading = this._phase === 'pleading';
    this._phase = 'idle';
    this.actionsEl.hidden = true;
    this.element.hidden = true;
    this.stopOwnedAnim();
    if (wasPleading) {
      this.callbacks.onPleaChange?.(false);
      this.stayed();
    }
    this.callbacks.onLayoutChange();
  }

  private stayed(): void {
    if (!this._leaving) return;
    this._leaving = false;
    this.callbacks.onStay?.();
  }

  dispose(): void {
    this.clearTimer();
    window.removeEventListener('keydown', this.handleWindowKeyDown);
  }

  private reducedMotion(): boolean {
    if (this.callbacks.isReducedMotion) {
      return this.callbacks.isReducedMotion();
    }
    return (
      typeof document !== 'undefined' &&
      document.documentElement.dataset.reducedMotion === 'true'
    );
  }

  private playAnim(candidates: readonly string[], ms: number): void {
    const bigCat = this.callbacks.bigCat;
    if (!bigCat) return;
    this.stopOwnedAnim();
    if (this.reducedMotion()) return;
    const anim = resolveQuitAnim(this.callbacks.atlas, candidates);
    if (anim !== 'idle') {
      bigCat.cancelPerformances();
      bigCat.playPerformance(anim, ms, this.now());
      this.playedAnim = true;
    }
  }

  private stopOwnedAnim(): void {
    if (!this.playedAnim) return;
    this.callbacks.bigCat?.cancelPerformances();
    this.playedAnim = false;
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private restartPop(): void {
    this.element.classList.remove('px-pop');
    if (!this.reducedMotion()) {
      void this.element.offsetWidth;
      this.element.classList.add('px-pop');
    }
  }

  private readonly handleWindowKeyDown = (e: KeyboardEvent): void => {
    if (this._phase !== 'pleading') return;
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (this.callbacks.canHandleEscape && !this.callbacks.canHandleEscape()) return;
    e.preventDefault();
    this.cancel();
  };
}
