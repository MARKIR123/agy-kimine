import type { MainState } from '../../shared/types.js';
import { createPixelIcon } from './icons.js';

export interface InputBubbleCallbacks {
  onMain?(id: string, text: string): Promise<void> | void;
  onRetry?(itemId: string): void;
  onGoMain?(id: string): void;
  onChoose(): void;
  onOpenChange(open: boolean): void;
  onVoice?(text?: string): void;
  onLayoutChange(): void;
}

export class InputBubble {
  readonly element: HTMLDivElement;

  private readonly callbacks: InputBubbleCallbacks;
  private readonly replyBox: HTMLDivElement;
  private readonly replyTextEl: HTMLDivElement;
  private readonly statusLine: HTMLDivElement;
  private readonly inputEl: HTMLInputElement;
  private readonly sendBtn: HTMLButtonElement;
  private readonly closeBtn: HTMLButtonElement;

  private main?: MainState;
  private _open = false;

  constructor(callbacks: InputBubbleCallbacks) {
    this.callbacks = callbacks;

    this.element = document.createElement('div');
    this.element.className = 'px-window px-input-bubble px-interactive px-pop';
    this.element.hidden = true;

    // Titlebar (BV1241 window chrome)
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
    titleText.textContent = '和基米奈说话';

    this.closeBtn = document.createElement('button');
    this.closeBtn.type = 'button';
    this.closeBtn.className = 'px-titlebar-close';
    this.closeBtn.title = '关闭 (Esc)';
    this.closeBtn.appendChild(createPixelIcon('close', 'px-icon px-icon--sm'));
    this.closeBtn.addEventListener('click', () => this.close());

    titlebar.append(dots, titleText, this.closeBtn);

    this.replyBox = document.createElement('div');
    this.replyBox.className = 'px-main-reply';
    this.replyBox.hidden = true;

    this.replyTextEl = document.createElement('div');
    this.replyTextEl.className = 'px-main-reply-text';
    this.replyBox.appendChild(this.replyTextEl);

    // Inline error / confirmation notice
    this.statusLine = document.createElement('div');
    this.statusLine.className = 'px-input-notice';
    this.statusLine.hidden = true;

    // Input row
    const inputRow = document.createElement('div');
    inputRow.className = 'px-input-row';

    this.inputEl = document.createElement('input');
    this.inputEl.type = 'text';
    this.inputEl.className = 'px-text-input';
    this.inputEl.placeholder = '先用 /kimine 绑定…';
    this.inputEl.autocomplete = 'off';
    this.inputEl.spellcheck = false;

    this.sendBtn = document.createElement('button');
    this.sendBtn.type = 'button';
    this.sendBtn.className = 'px-btn px-btn--gemini px-send-btn';
    this.sendBtn.title = '发送 (Enter)';
    this.sendBtn.appendChild(createPixelIcon('send', 'px-icon px-icon--sm'));

    inputRow.append(this.inputEl, this.sendBtn);

    // Tail notch pointing toward Big Cat's head
    const tail = document.createElement('div');
    tail.className = 'px-bubble-tail';

    this.element.append(
      titlebar,
      this.replyBox,
      this.statusLine,
      inputRow,
      tail,
    );

    this.inputEl.addEventListener('keydown', (e) => this.handleKeyDown(e));
    this.sendBtn.addEventListener('click', () => {
      void this.submit();
    });
  }

  get isOpen(): boolean {
    return this._open;
  }

  setMain(state?: MainState) {
    const previous = this.main;
    this.main = state;
    if (previous?.bound?.conversationId === state?.bound?.conversationId && previous?.bound?.title === state?.bound?.title && previous?.online === state?.online &&
      previous?.delivery === state?.delivery && previous?.failedId === state?.failedId) return;
    if (previous?.bound?.conversationId !== state?.bound?.conversationId) {
      this.setPreviewReply('');
      this.inputEl.placeholder = state?.bound ? '发给主会话…' : '先用 /kimine 绑定…';
      this.clearNotice();
    }
    if (this._open) this.showDelivery();
  }

  private showDelivery() {
    const state = this.main;
    if (!state?.bound) {
      this.showNotice('还没绑定', 'ok', this.callbacks.onChoose);
      return;
    }
    const { conversationId, title } = state.bound;
    const id = state.failedId;
    if (id) {
      this.showNotice(state.online ? '没送到' : 'Antigravity 没开，或者插件没装好',
        'error', () => this.callbacks.onRetry?.(id), '重试');
    } else {
      const label = state.delivery === 'waiting-busy' ? '等她忙完手上这步'
        : state.delivery === 'sending' ? '发送中…' : title || '主会话';
      this.showNotice(label, 'ok', () => this.callbacks.onGoMain?.(conversationId), '去看看');
    }
  }

  open(): void {
    const wasOpen = this._open;
    this._open = true;
    this.element.hidden = false;

    this.clearNotice();
    this.showDelivery();

    if (!wasOpen) {
      this.callbacks.onOpenChange(true);
    }
    this.callbacks.onLayoutChange();

    requestAnimationFrame(() => {
      if(!this._open || document.hidden)return;
      this.inputEl.focus();
      const len = this.inputEl.value.length;
      this.inputEl.setSelectionRange(len, len);
    });
  }

  close(): void {
    if (!this._open) return;
    this._open = false;
    this.element.hidden = true;
    this.clearNotice();
    this.callbacks.onVoice?.();
    this.callbacks.onOpenChange(false);
    this.callbacks.onLayoutChange();
  }

  setPreviewReply(text: string, speak = false): void {
    if (this._open) this.callbacks.onVoice?.(speak ? text : undefined);
    this.replyBox.hidden = text.length === 0;
    this.replyTextEl.textContent = text;
    this.callbacks.onLayoutChange();
  }

  private showNotice(text: string, kind: 'error' | 'ok', viewStatus?: () => void, action = '绑定会话'): void {
    this.statusLine.textContent = text;
    if (viewStatus) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'px-btn px-notice-action';
      button.textContent = action;
      button.addEventListener('click', viewStatus);
      this.statusLine.append(button);
    }
    this.statusLine.className = `px-input-notice px-input-notice--${kind}`;
    this.statusLine.hidden = false;
    this.callbacks.onLayoutChange();

  }

  private clearNotice(): void {
    if (!this.statusLine.hidden) {
      this.statusLine.hidden = true;
      this.statusLine.textContent = '';
      this.callbacks.onLayoutChange();
    }
  }

  private handleKeyDown(e:KeyboardEvent) {
    if (e.isComposing)return;
    if (e.key==='Escape')this.close();
    if (e.key==='Enter'){e.preventDefault();void this.submit()}
  }

  private async submit(): Promise<void> {
    const raw = this.inputEl.value;
    const trimmed = raw.trim();
    if (!trimmed) return;

    if (this.main?.bound) {
      const id = this.main.bound.conversationId;
      if (!this.callbacks.onMain) return;
      this.inputEl.value = '';
      try {
        await this.callbacks.onMain(id, raw);
        if (!this.inputEl.value && this.main?.bound?.conversationId === id) this.close();
      } catch {
        this.inputEl.value = raw + this.inputEl.value;
        this.showNotice('发送失败，请确认主会话后再试', 'error');
      }
      return;
    }

    this.callbacks.onChoose();
  }
}
