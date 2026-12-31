import type { ChatEntry } from '../../shared/types.js';
import { createPixelIcon } from './icons.js';

export interface ChatHistoryPanelCallbacks {
  onSwitch?(legacy:boolean):void;
  onClear(): void | Promise<void>;
  onOpenChange?(open: boolean): void;
  onLayoutChange(): void;
  now?: () => Date;
}

const CLEAR_CONFIRM_MS = 3_000;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatChatTimestamp(ts: number, now: Date = new Date()): string {
  const d = new Date(ts);
  const hhmm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (isToday) {
    return hhmm;
  }
  return `${d.getMonth() + 1}/${d.getDate()} ${hhmm}`;
}

export function formatChatSpeaker(
  entry: Pick<ChatEntry, 'role' | 'kind'>,
): { name: string; tag?: string } {
  if (entry.role === 'user') {
    return { name: '你' };
  }
  if (entry.kind === 'os') return {name:'基米奈',tag:'（心声）'};
  if (entry.kind === 'say') return {name:'基米奈',tag:'（说话）'};
  if (entry.kind === 'heartbeat') {
    return { name: '基米奈', tag: '（搭话）' };
  }
  if (entry.kind === 'summon') {
    return { name: '基米奈', tag: '（帮你看）' };
  }
  return { name: '基米奈' };
}

/**
 * Pixel-art chat history panel positioned beside Big Cat.
 * Displays user/cat chat and cat's spontaneous speech oldest-first,
 * scrolls to the newest entry on open/append, and requires a two-click
 * confirmation within 3 seconds to clear.
 */
export class ChatHistoryPanel {
  readonly element: HTMLDivElement;
  readonly listEl: HTMLDivElement;
  readonly clearBtn: HTMLButtonElement;

  private readonly callbacks: ChatHistoryPanelCallbacks;
  private entries: ChatEntry[] = [];
  private _open = false;
  private clearArmed = false;
  private legacy=false;
  private archive=document.createElement('button');
  private clearTimer: number | null = null;

  constructor(callbacks: ChatHistoryPanelCallbacks) {
    this.callbacks = callbacks;

    this.element = document.createElement('div');
    this.element.className = 'px-window px-history-panel px-interactive px-pop';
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
    titleText.textContent = '聊天记录';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'px-titlebar-close';
    closeBtn.title = '关闭';
    closeBtn.appendChild(createPixelIcon('close', 'px-icon px-icon--sm'));
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.close();
    });

    titlebar.append(dots, titleText, closeBtn);

    this.listEl = document.createElement('div');
    this.listEl.className = 'px-history-list';

    const footer = document.createElement('div');
    footer.className = 'px-history-footer';

    this.clearBtn = document.createElement('button');
    this.clearBtn.type = 'button';
    this.clearBtn.className = 'px-btn px-history-clear-btn';
    this.clearBtn.textContent = '清空记录';
    this.clearBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.handleClearClick();
    });

    this.archive.className='px-btn';
    this.archive.textContent='以前的记录';
    this.archive.onclick=()=>this.callbacks.onSwitch?.(!this.legacy);
    if(this.callbacks.onSwitch) footer.append(this.archive);
    footer.appendChild(this.clearBtn);
    this.element.append(titlebar, this.listEl, footer);
  }

  get isOpen(): boolean {
    return this._open;
  }

  open(entries?: readonly ChatEntry[],legacy=false): void {
    this.legacy=legacy;
    this.clearBtn.hidden=legacy;
    this.archive.textContent=legacy?'主会话记录':'以前的记录';
    this.element.querySelector('.px-titlebar-text')!.textContent=legacy?'以前的记录 · 只读':'聊天记录';
    const wasOpen = this._open;
    if (entries !== undefined) {
      this.entries = [...entries].sort((a, b) => a.ts - b.ts);
    }
    this._open = true;
    this.element.hidden = false;
    this.resetClearConfirm();
    this.renderAll();
    this.scrollToNewest();
    if (!wasOpen) {
      this.callbacks.onOpenChange?.(true);
    }
    this.callbacks.onLayoutChange();
  }

  close(): void {
    if (!this._open) return;
    this._open = false;
    this.element.hidden = true;
    this.resetClearConfirm();
    this.callbacks.onOpenChange?.(false);
    this.callbacks.onLayoutChange();
  }

  appendEntry(entry: ChatEntry): void {
    if(this.legacy)return;
    this.entries.push(entry);
    if (!this._open) return;

    const emptyEl = this.listEl.querySelector('.px-history-empty');
    if (emptyEl) {
      emptyEl.remove();
    }
    this.listEl.appendChild(this.buildRow(entry));
    this.scrollToNewest();
    this.callbacks.onLayoutChange();
  }

  dispose(): void {
    this.resetClearConfirm();
  }

  private getNow(): Date {
    return this.callbacks.now ? this.callbacks.now() : new Date();
  }

  private scrollToNewest(): void {
    this.listEl.scrollTop = this.listEl.scrollHeight;
  }

  private renderAll(): void {
    this.listEl.replaceChildren();
    if (this.entries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'px-history-empty';
      empty.textContent = '还没有聊天记录';
      this.listEl.appendChild(empty);
      return;
    }
    for (const entry of this.entries) {
      this.listEl.appendChild(this.buildRow(entry));
    }
  }

  private buildRow(entry: ChatEntry): HTMLDivElement {
    const row = document.createElement('div');
    row.className = `px-history-item px-history-item--${entry.role}`;
    row.dataset.role = entry.role;
    row.dataset.kind = entry.kind;

    const meta = document.createElement('div');
    meta.className = 'px-history-meta';

    const { name, tag } = formatChatSpeaker(entry);

    const speakerEl = document.createElement('span');
    speakerEl.className = 'px-history-speaker';
    speakerEl.textContent = name;
    meta.appendChild(speakerEl);

    if (tag) {
      const tagEl = document.createElement('span');
      tagEl.className = 'px-history-tag';
      tagEl.textContent = tag;
      meta.appendChild(tagEl);
    }

    const timeEl = document.createElement('span');
    timeEl.className = 'px-history-time';
    timeEl.textContent = formatChatTimestamp(entry.ts, this.getNow());
    meta.appendChild(timeEl);

    const textEl = document.createElement('div');
    textEl.className = 'px-history-text';
    textEl.textContent = entry.text;

    row.append(meta, textEl);
    return row;
  }

  private handleClearClick(): void {
    if(this.legacy)return;
    if (!this.clearArmed) {
      this.clearArmed = true;
      this.clearBtn.textContent = '确定清空？';
      this.clearBtn.classList.add('px-btn--danger');
      this.clearBtn.dataset.confirming = 'true';
      this.clearTimer = window.setTimeout(() => {
        this.resetClearConfirm();
      }, CLEAR_CONFIRM_MS);
      return;
    }

    this.resetClearConfirm();
    this.entries = [];
    this.renderAll();
    void this.callbacks.onClear();
    this.callbacks.onLayoutChange();
  }

  private resetClearConfirm(): void {
    if (this.clearTimer !== null) {
      window.clearTimeout(this.clearTimer);
      this.clearTimer = null;
    }
    this.clearArmed = false;
    this.clearBtn.textContent = '清空记录';
    this.clearBtn.classList.remove('px-btn--danger');
    delete this.clearBtn.dataset.confirming;
  }
}
