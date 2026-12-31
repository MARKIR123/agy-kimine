import { createPixelIcon } from './icons.js';

export interface HoverBarCallbacks {
  onChatClick(): void;
  onTrayClick(): void;
  onHideClick(): void;
  onHoverChange(hovered: boolean): void;
}

/**
 * Pixel control bar appearing below Big Cat's feet on hover:
 * [✏️ Talk] [🔔 Tray (+unread dot)] [👁 Hide]
 */
export class HoverBar {
  readonly element: HTMLDivElement;

  private readonly trayBtn: HTMLButtonElement;
  private readonly unreadDot: HTMLSpanElement;
  private readonly hideBtn=document.createElement('button');
  private readonly chatBtn: HTMLButtonElement;
  private _visible = false;

  constructor(callbacks: HoverBarCallbacks) {
    this.element = document.createElement('div');
    this.element.className = 'px-hoverbar px-interactive px-pop';
    this.element.hidden = true;

    this.element.addEventListener('pointerenter', () => {
      callbacks.onHoverChange(true);
    });
    this.element.addEventListener('pointerleave', () => {
      callbacks.onHoverChange(false);
    });

    this.chatBtn = document.createElement('button');
    this.chatBtn.type = 'button';
    this.chatBtn.className = 'px-hoverbar-btn';
    this.chatBtn.title = '和基米奈说话';
    this.chatBtn.setAttribute('aria-label', '和基米奈说话');
    this.chatBtn.appendChild(createPixelIcon('pencil', 'px-icon px-icon--bar'));
    this.chatBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onChatClick();
    });

    this.trayBtn = document.createElement('button');
    this.trayBtn.type = 'button';
    this.trayBtn.className = 'px-hoverbar-btn';
    this.trayBtn.title = '对话托盘';
    this.trayBtn.setAttribute('aria-label', '对话托盘');
    this.trayBtn.appendChild(createPixelIcon('bell', 'px-icon px-icon--bar'));

    this.unreadDot = document.createElement('span');
    this.unreadDot.className = 'px-unread-dot';
    this.unreadDot.hidden = true;
    this.trayBtn.appendChild(this.unreadDot);

    this.trayBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onTrayClick();
    });

    const hideBtn = this.hideBtn;
    hideBtn.type = 'button';
    hideBtn.className = 'px-hoverbar-btn';
    hideBtn.title = '隐藏基米奈';
    hideBtn.setAttribute('aria-label', '隐藏基米奈');
    hideBtn.appendChild(createPixelIcon('eye', 'px-icon px-icon--bar'));
    hideBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onHideClick();
    });

    this.element.append(this.chatBtn, this.trayBtn, hideBtn);
  }

  setHideLabel(label:string){
    this.hideBtn.title=label;
    this.hideBtn.setAttribute('aria-label',label);
  }

  get visible(): boolean {
    return this._visible;
  }

  setVisible(on: boolean): void {
    if (this._visible === on) return;
    this._visible = on;
    this.element.hidden = !on;
  }

  setActiveState(opts: { chatOpen: boolean; trayOpen: boolean; hasUnread: boolean }): void {
    this.chatBtn.classList.toggle('px-hoverbar-btn--active', opts.chatOpen);
    this.trayBtn.classList.toggle('px-hoverbar-btn--active', opts.trayOpen);
    this.unreadDot.hidden = !opts.hasUnread;
  }
}

/**
 * "+N" overflow pixel badge displayed next to the last Mini Cat when overflow > 0.
 */
export class OverflowBadge {
  readonly element: HTMLButtonElement;

  private count = 0;

  constructor(onClick: () => void) {
    this.element = document.createElement('button');
    this.element.type = 'button';
    this.element.className = 'px-overflow-badge px-interactive px-pop';
    this.element.title = '查看全部对话';
    this.element.hidden = true;
    this.element.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick();
    });
  }

  get overflowCount(): number {
    return this.count;
  }

  setCount(overflow: number): void {
    this.count = Math.max(0, Math.floor(overflow));
    this.element.hidden = this.count <= 0;
    if (this.count > 0) {
      this.element.textContent = `+${this.count}`;
    }
  }
}
