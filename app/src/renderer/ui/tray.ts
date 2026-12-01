import type { SessionView } from '../../shared/types.js';
import { statusDisplayLabel, sourceBadgeText } from './card.js';
import { createPixelIcon, iconForSessionStatus } from './icons.js';

export interface RankedTrayItem {
  session: SessionView;
  slotIndex: number;
  slotLabel: string;
  priority: number;
}

/**
 * Priority matching SessionRegistry.aggregate():
 * waiting(6) > maybe-waiting(5) > error(4) > unread done(3) > working(2) > thinking(1) > idle/read done(0).
 */
export function trayPriority(session: SessionView): number {
  switch (session.status) {
    case 'waiting':
      return 6;
    case 'maybe-waiting':
      return 5;
    case 'error':
      return 4;
    case 'done':
      return session.unread ? 3 : 0;
    case 'working':
      return 2;
    case 'thinking':
      return 1;
    case 'idle':
      return 0;
  }
}

/**
 * Sort sessions for the 🔔 tray by aggregate priority (highest first),
 * breaking ties by most recently updated, while preserving each session's
 * 1-based arrival slot number.
 */
export function sortSessionsForTray(
  sessions: readonly SessionView[],
): RankedTrayItem[] {
  const ranked: RankedTrayItem[] = sessions.map((session, idx) => ({
    session,
    slotIndex: idx + 1,
    slotLabel: `${idx + 1}号`,
    priority: trayPriority(session),
  }));

  ranked.sort((a, b) => {
    if (b.priority !== a.priority) {
      return b.priority - a.priority;
    }
    if (b.session.updatedAt !== a.session.updatedAt) {
      return b.session.updatedAt - a.session.updatedAt;
    }
    return a.slotIndex - b.slotIndex;
  });

  return ranked;
}

export interface SessionTrayCallbacks {
  onSelectSession(session: SessionView, slotIndex: number): void;
  onClose(): void;
  onLayoutChange(): void;
}

/**
 * Pixel window tray listing all active sessions sorted by urgency priority.
 */
export class SessionTray {
  readonly element: HTMLDivElement;

  private readonly callbacks: SessionTrayCallbacks;
  private readonly listEl: HTMLDivElement;
  private readonly countEl: HTMLSpanElement;
  private _open = false;
  private sessions: SessionView[] = [];

  constructor(callbacks: SessionTrayCallbacks) {
    this.callbacks = callbacks;

    this.element = document.createElement('div');
    this.element.className = 'px-window px-tray px-interactive px-pop';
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
    titleText.textContent = '对话托盘';

    this.countEl = document.createElement('span');
    this.countEl.className = 'px-tray-count';
    this.countEl.textContent = '0';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'px-titlebar-close';
    closeBtn.title = '关闭';
    closeBtn.appendChild(createPixelIcon('close', 'px-icon px-icon--sm'));
    closeBtn.addEventListener('click', () => this.close());

    titlebar.append(dots, titleText, this.countEl, closeBtn);

    this.listEl = document.createElement('div');
    this.listEl.className = 'px-tray-list';

    const tail = document.createElement('div');
    tail.className = 'px-bubble-tail';

    this.element.append(titlebar, this.listEl, tail);
  }

  get isOpen(): boolean {
    return this._open;
  }

  setSessions(sessions: SessionView[]): void {
    this.sessions = sessions;
    this.countEl.textContent = String(sessions.length);
    if (this._open) {
      this.render();
      this.callbacks.onLayoutChange();
    }
  }

  open(): void {
    if (this._open) return;
    this._open = true;
    this.element.hidden = false;
    this.render();
    this.callbacks.onLayoutChange();
  }

  close(): void {
    if (!this._open) return;
    this._open = false;
    this.element.hidden = true;
    this.callbacks.onClose();
    this.callbacks.onLayoutChange();
  }

  toggle(): void {
    if (this._open) {
      this.close();
    } else {
      this.open();
    }
  }

  private render(): void {
    this.listEl.replaceChildren();
    const ranked = sortSessionsForTray(this.sessions);

    if (ranked.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'px-tray-empty';
      empty.textContent = '现在还没有进行中的对话';
      this.listEl.appendChild(empty);
      return;
    }

    for (const item of ranked) {
      const { session, slotIndex, slotLabel } = item;
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'px-tray-item';
      row.dataset.status = session.status;
      if (session.unread) {
        row.classList.add('px-tray-item--unread');
      }

      const icon = createPixelIcon(
        iconForSessionStatus(session.status, session.label),
        'px-icon px-icon--tray',
      );

      const info = document.createElement('div');
      info.className = 'px-tray-item-info';

      const head = document.createElement('div');
      head.className = 'px-tray-item-head';

      const slot = document.createElement('span');
      slot.className = 'px-tray-slot';
      slot.textContent = slotLabel;

      const title = document.createElement('span');
      title.className = 'px-tray-title';
      title.textContent = session.title.trim() || `小氖猫 ${slotLabel}`;

      const badge = document.createElement('span');
      badge.className = 'px-tray-source';
      badge.textContent = sourceBadgeText(session.source);

      head.append(slot, title, badge);

      const sub = document.createElement('div');
      sub.className = 'px-tray-sub';
      sub.textContent = session.label.trim() || statusDisplayLabel(session.status);

      info.append(head, sub);
      row.append(icon, info);

      row.addEventListener('click', (e) => {
        e.stopPropagation();
        this.callbacks.onSelectSession(session, slotIndex);
      });

      this.listEl.appendChild(row);
    }
  }
}
