import type {
  MemoryItem,
  MemoryKind,
  MemoryUpdateResult,
} from '../../shared/types.js';
import { createPixelIcon } from './icons.js';

export interface MemoryPanelCallbacks {
  listMemories(): Promise<MemoryItem[]>;
  onUpdate(
    id: string,
    text: string,
  ): Promise<MemoryUpdateResult | void> | MemoryUpdateResult | void;
  onForget(id: string): Promise<boolean | void> | boolean | void;
  onClearAll(): Promise<void> | void;
  onOpenChange?(open: boolean): void;
  onLayoutChange(): void;
}

const CONFIRM_TIMEOUT_MS = 3_000;
const EMPTY_STATE_TEXT = '她还什么都没记住呢';
const CLEAR_DEFAULT_LABEL = '一键清空';
const CLEAR_CONFIRM_LABEL = '真的清空所有记忆？';
const DELETE_DEFAULT_LABEL = '删';
const DELETE_CONFIRM_LABEL = '确定？';

const MEMORY_TABS: ReadonlyArray<{ kind: MemoryKind; label: string }> = [
  { kind: 'about_you', label: '关于你' },
  { kind: 'diary', label: '我们的事' },
  { kind: 'self', label: '她自己' },
];

export interface DiaryDateGroup {
  date: string;
  label: string;
  items: MemoryItem[];
}

/**
 * Group diary entries by date (YYYY-MM-DD), newest date first.
 * Undated entries (if any) are placed at the bottom under "未标日期".
 */
export function groupDiaryByDate(items: readonly MemoryItem[]): DiaryDateGroup[] {
  const byDate = new Map<string, MemoryItem[]>();
  for (const item of items) {
    const key = item.date || '';
    const bucket = byDate.get(key);
    if (bucket) {
      bucket.push(item);
    } else {
      byDate.set(key, [item]);
    }
  }
  const sortedDates = Array.from(byDate.keys()).sort((a, b) => {
    if (!a && !b) return 0;
    if (!a) return 1;
    if (!b) return -1;
    return b.localeCompare(a);
  });
  return sortedDates.map((date) => ({
    date,
    label: date || '未标日期',
    items: byDate.get(date) ?? [],
  }));
}

/**
 * Pixel-art "猫猫记事本" panel positioned beside Big Cat's right edge.
 * Shows three tabs (关于你 / 我们的事 / 她自己), supports inline editing
 * (Enter to save, Esc to cancel), 3-second two-click confirmation for
 * per-item delete and top "一键清空", and live refresh on memory-changed.
 */
export class MemoryPanel {
  readonly element: HTMLDivElement;
  readonly listEl: HTMLDivElement;
  readonly clearBtn: HTMLButtonElement;

  private readonly callbacks: MemoryPanelCallbacks;
  private readonly noticeEl: HTMLSpanElement;
  private readonly tabButtons = new Map<MemoryKind, HTMLButtonElement>();

  private items: MemoryItem[] = [];
  private activeTab: MemoryKind = 'about_you';
  private _open = false;
  private loadSeq = 0;

  private editingId: string | null = null;
  private savingEdit = false;

  private deleteArmedId: string | null = null;
  private deleteArmedBtn: HTMLButtonElement | null = null;
  private deleteTimer: number | null = null;

  private clearArmed = false;
  private clearTimer: number | null = null;

  constructor(callbacks: MemoryPanelCallbacks) {
    this.callbacks = callbacks;

    this.element = document.createElement('div');
    this.element.className = 'px-window px-memory-panel px-interactive px-pop';
    this.element.hidden = true;
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-label', '猫猫记事本');

    // Titlebar (3 dots + title + close)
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
    titleText.textContent = '猫猫记事本';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'px-titlebar-close';
    closeBtn.title = '关闭';
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.appendChild(createPixelIcon('close', 'px-icon px-icon--sm'));
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.close();
    });

    titlebar.append(dots, titleText, closeBtn);

    // Top toolbar with status notice + "一键清空"
    const toolbar = document.createElement('div');
    toolbar.className = 'px-memory-toolbar';

    this.noticeEl = document.createElement('span');
    this.noticeEl.className = 'px-memory-notice';
    this.noticeEl.setAttribute('role', 'status');

    this.clearBtn = document.createElement('button');
    this.clearBtn.type = 'button';
    this.clearBtn.className = 'px-btn px-memory-clear-btn';
    this.clearBtn.textContent = CLEAR_DEFAULT_LABEL;
    this.clearBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.handleClearClick();
    });

    toolbar.append(this.noticeEl, this.clearBtn);

    // Three tabs: 关于你 / 我们的事 / 她自己
    const tablist = document.createElement('div');
    tablist.className = 'px-memory-tabs';
    tablist.setAttribute('role', 'tablist');

    for (const tab of MEMORY_TABS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'px-memory-tab';
      btn.setAttribute('role', 'tab');
      btn.dataset.memoryTab = tab.kind;
      btn.textContent = tab.label;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.selectTab(tab.kind);
      });
      this.tabButtons.set(tab.kind, btn);
      tablist.appendChild(btn);
    }

    // Scrollable list area
    this.listEl = document.createElement('div');
    this.listEl.className = 'px-memory-list';
    this.listEl.setAttribute('role', 'tabpanel');

    this.element.append(titlebar, toolbar, tablist, this.listEl);

    this.element.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (this.editingId !== null) return;
      event.stopPropagation();
      this.close();
    });

    this.syncTabs();
  }

  get isOpen(): boolean {
    return this._open;
  }

  get currentTab(): MemoryKind {
    return this.activeTab;
  }

  async open(): Promise<void> {
    const wasOpen = this._open;
    this._open = true;
    this.element.hidden = false;
    this.editingId = null;
    this.resetClearConfirm();
    this.resetDeleteConfirm();
    this.showNotice('');
    this.syncTabs();
    this.renderList();
    if (!wasOpen) {
      this.callbacks.onOpenChange?.(true);
    }
    this.callbacks.onLayoutChange();
    await this.refresh();
  }

  close(): void {
    if (!this._open) return;
    this._open = false;
    this.loadSeq++;
    this.element.hidden = true;
    this.editingId = null;
    this.resetClearConfirm();
    this.resetDeleteConfirm();
    this.showNotice('');
    this.callbacks.onOpenChange?.(false);
    this.callbacks.onLayoutChange();
  }

  selectTab(kind: MemoryKind): void {
    if (this.activeTab === kind) return;
    this.activeTab = kind;
    this.editingId = null;
    this.resetDeleteConfirm();
    this.showNotice('');
    this.syncTabs();
    this.renderList();
    this.callbacks.onLayoutChange();
  }

  async handleMemoryChanged(): Promise<void> {
    if (!this._open) return;
    await this.refresh();
  }

  async refresh(): Promise<void> {
    if (!this._open) return;
    const seq = ++this.loadSeq;
    try {
      const nextItems = await this.callbacks.listMemories();
      if (!this._open || seq !== this.loadSeq) return;
      this.items = [...nextItems];
      if (this.editingId !== null && !this.items.some((i) => i.id === this.editingId)) {
        this.editingId = null;
      }
      if (
        this.deleteArmedId !== null &&
        !this.items.some((i) => i.id === this.deleteArmedId)
      ) {
        this.resetDeleteConfirm();
      }
      if (this.editingId === null) {
        this.renderList();
        this.callbacks.onLayoutChange();
      }
    } catch {
      if (this._open && seq === this.loadSeq) {
        this.showNotice('读取记忆失败');
      }
    }
  }

  dispose(): void {
    this.resetClearConfirm();
    this.resetDeleteConfirm();
  }

  private syncTabs(): void {
    for (const [kind, btn] of this.tabButtons.entries()) {
      const active = kind === this.activeTab;
      btn.setAttribute('aria-selected', String(active));
      btn.classList.toggle('px-memory-tab--active', active);
    }
  }

  private renderList(): void {
    this.listEl.replaceChildren();
    this.deleteArmedBtn = null;

    const filtered = this.items.filter((item) => item.kind === this.activeTab);
    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'px-memory-empty';
      empty.textContent = EMPTY_STATE_TEXT;
      this.listEl.appendChild(empty);
      return;
    }

    if (this.activeTab === 'diary') {
      const groups = groupDiaryByDate(filtered);
      for (const group of groups) {
        const groupEl = document.createElement('div');
        groupEl.className = 'px-memory-group';
        groupEl.dataset.memoryDate = group.date;

        const headerEl = document.createElement('div');
        headerEl.className = 'px-memory-group-date';
        headerEl.textContent = group.label;
        groupEl.appendChild(headerEl);

        for (const item of group.items) {
          groupEl.appendChild(this.buildRow(item));
        }
        this.listEl.appendChild(groupEl);
      }
      return;
    }

    for (const item of filtered) {
      this.listEl.appendChild(this.buildRow(item));
    }
  }

  private buildRow(item: MemoryItem): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'px-memory-item';
    row.dataset.memoryId = item.id;

    const main = document.createElement('div');
    main.className = 'px-memory-item-main';

    if (this.editingId === item.id) {
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'px-memory-edit-input';
      input.value = item.text;
      input.setAttribute('aria-label', '编辑记忆');
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          void this.commitEdit(item, input.value);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          this.cancelEdit();
        }
      });
      main.appendChild(input);
      queueMicrotask(() => {
        if (this.editingId === item.id && input.isConnected) {
          try {
            input.focus();
            input.select();
          } catch {
            // Ignore focus failures in headless/jsdom environments
          }
        }
      });
    } else {
      const textEl = document.createElement('div');
      textEl.className = 'px-memory-text';
      textEl.textContent = item.text;
      textEl.title = '点击编辑';
      textEl.addEventListener('click', (e) => {
        e.stopPropagation();
        this.startEdit(item.id);
      });
      main.appendChild(textEl);
    }

    if (item.date) {
      const dateEl = document.createElement('span');
      dateEl.className = 'px-memory-date';
      dateEl.textContent = item.date;
      main.appendChild(dateEl);
    }

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'px-btn px-memory-delete-btn';
    if (this.deleteArmedId === item.id) {
      delBtn.textContent = DELETE_CONFIRM_LABEL;
      delBtn.classList.add('px-btn--danger');
      delBtn.dataset.confirming = 'true';
      this.deleteArmedBtn = delBtn;
    } else {
      delBtn.textContent = DELETE_DEFAULT_LABEL;
    }
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      void this.handleDeleteClick(item.id, delBtn);
    });

    row.append(main, delBtn);
    return row;
  }

  private startEdit(id: string): void {
    if (this.editingId === id) return;
    this.editingId = id;
    this.resetDeleteConfirm();
    this.showNotice('');
    this.renderList();
    this.callbacks.onLayoutChange();
  }

  private cancelEdit(): void {
    if (this.editingId === null) return;
    this.editingId = null;
    this.showNotice('');
    this.renderList();
    this.callbacks.onLayoutChange();
  }

  private async commitEdit(item: MemoryItem, rawValue: string): Promise<void> {
    if (this.savingEdit) return;
    const trimmed = rawValue.replace(/\r?\n+/g, ' ').trim();
    if (trimmed.length === 0) {
      this.showNotice('内容不能为空');
      return;
    }
    if (trimmed === item.text) {
      this.cancelEdit();
      return;
    }

    this.savingEdit = true;
    this.showNotice('');
    try {
      const result = await this.callbacks.onUpdate(item.id, trimmed);
      if (result && typeof result === 'object' && 'rejected' in result) {
        if (result.rejected === 'sensitive') {
          this.showNotice('包含敏感信息，未保存');
          return;
        }
        if (result.rejected === 'empty') {
          this.showNotice('内容不能为空');
          return;
        }
        this.editingId = null;
        await this.refresh();
        return;
      }

      const nextText =
        result && typeof result === 'object' && 'text' in result
          ? result.text
          : trimmed;
      const nextDate =
        result && typeof result === 'object' && 'date' in result
          ? result.date
          : item.date;

      this.items = this.items.map((entry) =>
        entry.id === item.id
          ? { ...entry, text: nextText, date: nextDate }
          : entry,
      );
      this.editingId = null;
      this.renderList();
      this.callbacks.onLayoutChange();
    } catch {
      this.showNotice('保存失败');
    } finally {
      this.savingEdit = false;
    }
  }

  private async handleDeleteClick(
    id: string,
    btn: HTMLButtonElement,
  ): Promise<void> {
    if (this.deleteArmedId !== id) {
      this.resetDeleteConfirm();
      this.deleteArmedId = id;
      this.deleteArmedBtn = btn;
      btn.textContent = DELETE_CONFIRM_LABEL;
      btn.classList.add('px-btn--danger');
      btn.dataset.confirming = 'true';
      this.deleteTimer = window.setTimeout(() => {
        this.resetDeleteConfirm();
      }, CONFIRM_TIMEOUT_MS);
      return;
    }

    this.resetDeleteConfirm();
    this.showNotice('');
    try {
      const removed = await this.callbacks.onForget(id);
      if (removed !== false) {
        this.items = this.items.filter((entry) => entry.id !== id);
        if (this.editingId === id) {
          this.editingId = null;
        }
        this.renderList();
        this.callbacks.onLayoutChange();
      }
    } catch {
      this.showNotice('删除失败');
    }
  }

  private resetDeleteConfirm(): void {
    if (this.deleteTimer !== null) {
      window.clearTimeout(this.deleteTimer);
      this.deleteTimer = null;
    }
    if (this.deleteArmedBtn) {
      this.deleteArmedBtn.textContent = DELETE_DEFAULT_LABEL;
      this.deleteArmedBtn.classList.remove('px-btn--danger');
      delete this.deleteArmedBtn.dataset.confirming;
      this.deleteArmedBtn = null;
    }
    this.deleteArmedId = null;
  }

  private handleClearClick(): void {
    if (!this.clearArmed) {
      this.clearArmed = true;
      this.clearBtn.textContent = CLEAR_CONFIRM_LABEL;
      this.clearBtn.classList.add('px-btn--danger');
      this.clearBtn.dataset.confirming = 'true';
      this.clearTimer = window.setTimeout(() => {
        this.resetClearConfirm();
      }, CONFIRM_TIMEOUT_MS);
      return;
    }

    this.resetClearConfirm();
    this.resetDeleteConfirm();
    this.editingId = null;
    this.items = [];
    this.showNotice('');
    this.renderList();
    void this.callbacks.onClearAll();
    this.callbacks.onLayoutChange();
  }

  private resetClearConfirm(): void {
    if (this.clearTimer !== null) {
      window.clearTimeout(this.clearTimer);
      this.clearTimer = null;
    }
    this.clearArmed = false;
    this.clearBtn.textContent = CLEAR_DEFAULT_LABEL;
    this.clearBtn.classList.remove('px-btn--danger');
    delete this.clearBtn.dataset.confirming;
  }

  private showNotice(message: string): void {
    this.noticeEl.textContent = message;
  }
}
