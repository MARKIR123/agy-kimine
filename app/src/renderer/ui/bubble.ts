import { createPixelIcon } from './icons.js';
export interface ToastShowOptions {
  durationMs?: number;
  anchorSessionId?: string | null;
}

export const DEFAULT_TOAST_DURATION_MS = 1500;

/**
 * Compact pixel toast bubble anchored above the clicked Mini Cat
 * (e.g. "已复制对话 ID" after clicking 去看看 on external-cli, auto-hides after 1.5s).
 */
export class PixelToast {
  readonly element: HTMLDivElement;

  private readonly textEl: HTMLSpanElement;
  private timer: number | null = null;
  private _anchorSessionId: string | null = null;
  private readonly onLayoutChange: () => void;

  constructor(onLayoutChange: () => void) {
    this.onLayoutChange = onLayoutChange;

    this.element = document.createElement('div');
    this.element.className = 'px-toast px-interactive px-pop';
    this.element.hidden = true;

    const icon = createPixelIcon('copy', 'px-icon px-icon--xs');
    this.textEl = document.createElement('span');
    this.textEl.className = 'px-toast-text';

    const tail = document.createElement('div');
    tail.className = 'px-toast-tail';

    this.element.append(icon, this.textEl, tail);
  }

  get isVisible(): boolean {
    return !this.element.hidden;
  }

  get anchorSessionId(): string | null {
    return this._anchorSessionId;
  }

  show(message: string, durationOrOpts?: number | ToastShowOptions): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }

    const opts: ToastShowOptions =
      typeof durationOrOpts === 'number'
        ? { durationMs: durationOrOpts }
        : (durationOrOpts ?? {});
    const durationMs = opts.durationMs ?? DEFAULT_TOAST_DURATION_MS;
    this._anchorSessionId = opts.anchorSessionId ?? null;

    this.textEl.textContent = message;
    this.element.hidden = false;
    this.onLayoutChange();

    this.timer = window.setTimeout(() => {
      this.hide();
    }, durationMs);
  }

  hide(): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    this._anchorSessionId = null;
    if (!this.element.hidden) {
      this.element.hidden = true;
      this.onLayoutChange();
    }
  }
}
