import type { ListedAtlasAnim } from '../sprites/variants.js';
import { createPixelIcon } from './icons.js';

export interface DevPreviewCallbacks {
  onSelectAnim(anim: string | null): void;
  onToggle(open: boolean): void;
  onLayoutChange(): void;
}

/**
 * Dev-only pixel animation preview panel (toggled via Ctrl+Alt+P in `npm run dev`).
 * Lists every available frame-by-frame and puppet animation; clicking an item loops
 * it continuously on Big Cat until another item is chosen or the panel closes.
 */
export class DevPreviewPanel {
  readonly element: HTMLDivElement;

  private readonly callbacks: DevPreviewCallbacks;
  private readonly anims: readonly ListedAtlasAnim[];
  private readonly listEl: HTMLDivElement;
  private readonly countEl: HTMLSpanElement;
  private _open = false;
  private _selected: string | null = null;

  constructor(anims: readonly ListedAtlasAnim[], callbacks: DevPreviewCallbacks) {
    this.anims = anims;
    this.callbacks = callbacks;

    this.element = document.createElement('div');
    this.element.className = 'px-window px-dev-preview px-interactive px-pop';
    this.element.hidden = true;

    const titlebar = document.createElement('div');
    titlebar.className = 'px-titlebar';

    const dots = document.createElement('div');
    dots.className = 'px-dots';
    for (let i = 0; i < 3; i++) {
      const dot = document.createElement('span');
      dot.className = `px-dot px-dot--${i + 1}`;
      dots.appendChild(dot);
    }

    const titleText = document.createElement('span');
    titleText.className = 'px-titlebar-text';
    titleText.textContent = '动作预览 DEV';

    this.countEl = document.createElement('span');
    this.countEl.className = 'px-tray-count';
    this.countEl.textContent = String(anims.length);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'px-titlebar-close';
    closeBtn.title = '关闭 (Ctrl+Alt+P)';
    closeBtn.appendChild(createPixelIcon('close', 'px-icon px-icon--sm'));
    closeBtn.addEventListener('click', () => this.close());

    titlebar.append(dots, titleText, this.countEl, closeBtn);

    const toolbar = document.createElement('div');
    toolbar.className = 'px-dev-preview-bar';

    const hint = document.createElement('span');
    hint.className = 'px-dev-preview-hint';
    hint.textContent = 'Ctrl+Alt+P 开关';

    const autoBtn = document.createElement('button');
    autoBtn.type = 'button';
    autoBtn.className = 'px-btn px-dev-preview-auto';
    autoBtn.textContent = '恢复自动';
    autoBtn.addEventListener('click', () => {
      this._selected = null;
      this.render();
      this.callbacks.onSelectAnim(null);
    });

    toolbar.append(hint, autoBtn);

    this.listEl = document.createElement('div');
    this.listEl.className = 'px-dev-preview-list';

    const tail = document.createElement('div');
    tail.className = 'px-bubble-tail';

    this.element.append(titlebar, toolbar, this.listEl, tail);
    this.render();
  }

  get isOpen(): boolean {
    return this._open;
  }

  get selectedAnim(): string | null {
    return this._selected;
  }

  open(): void {
    if (this._open) return;
    this._open = true;
    this.element.hidden = false;
    this.render();
    this.callbacks.onToggle(true);
    this.callbacks.onLayoutChange();
  }

  close(): void {
    if (!this._open) return;
    this._open = false;
    this._selected = null;
    this.element.hidden = true;
    this.callbacks.onSelectAnim(null);
    this.callbacks.onToggle(false);
    this.callbacks.onLayoutChange();
  }

  toggle(): void {
    if (this._open) {
      this.close();
    } else {
      this.open();
    }
  }

  select(anim: string | null): void {
    this._selected = anim;
    this.render();
    this.callbacks.onSelectAnim(anim);
  }

  private render(): void {
    this.listEl.replaceChildren();
    for (const entry of this.anims) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'px-dev-preview-item';
      if (this._selected === entry.name) {
        btn.classList.add('px-dev-preview-item--active');
      }
      btn.dataset.anim = entry.name;
      btn.dataset.mode = entry.mode;

      const nameSpan = document.createElement('span');
      nameSpan.className = 'px-dev-preview-name';
      nameSpan.textContent = entry.name;

      const badge = document.createElement('span');
      badge.className = `px-dev-preview-badge px-dev-preview-badge--${entry.mode}`;
      badge.textContent = entry.mode === 'puppet' ? '木偶' : '逐帧';

      btn.append(nameSpan, badge);
      btn.addEventListener('click', () => {
        const next = this._selected === entry.name ? null : entry.name;
        this.select(next);
      });
      this.listEl.appendChild(btn);
    }
  }
}
