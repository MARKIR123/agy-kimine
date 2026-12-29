import type { MainState, SessionView } from '../../shared/types.js';
import { createPixelIcon, iconForSessionStatus } from './icons.js';

export type ParseMentionResult =
  | { targetId: string; body: string }
  | { error: string }
  | null;

export interface MentionCandidate {
  session: SessionView;
  slotIndex: number;
  slotLabel: string;
  displayTitle: string;
  commandable: boolean;
  hint?: string;
}

export interface MentionCandidateList {
  query: string;
  items: MentionCandidate[];
}

function displayTitleFor(session: SessionView, slotIndex: number): string {
  const trimmed = session.title.trim();
  return trimmed.length > 0 ? trimmed : `对话 ${slotIndex}号`;
}

/**
 * Parse a leading `@target message` command.
 * Returns:
 * - `null` when text does not begin with `@` (caller sends it to Big Cat's brain).
 * - `{ targetId, body }` when it targets a commandable (`hosted`) session with non-empty body.
 * - `{ error }` when the target doesn't exist, is read-only (`desktop`/`external-cli`), or body is empty.
 */
export function parseMention(
  text: string,
  sessions: readonly SessionView[],
): ParseMentionResult {
  const trimmedStart = text.trimStart();
  if (!trimmedStart.startsWith('@') && !trimmedStart.startsWith('＠')) {
    return null;
  }

  const afterAt = trimmedStart.slice(1);
  if (afterAt.length === 0 || /^\s/.test(afterAt)) {
    return { error: '请指定要联系的小氖猫，例如 @1号 消息' };
  }

  const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(afterAt);
  if (!match) {
    return { error: '请指定要联系的小氖猫' };
  }

  const token = match[1];
  const body = (match[2] ?? '').trim();

  let target: SessionView | undefined;

  // 1. Slot index match: "2号" or "2"
  const slotMatch = /^(\d+)号?$/.exec(token);
  if (slotMatch) {
    const slotNum = Number.parseInt(slotMatch[1], 10);
    if (slotNum >= 1 && slotNum <= sessions.length) {
      target = sessions[slotNum - 1];
    }
  }

  // 2. Exact id or exact title match (case-insensitive)
  const lowerToken = token.toLowerCase();
  if (!target) {
    target = sessions.find(
      (s) =>
        s.id === token ||
        (s.title.trim().length > 0 && s.title.trim().toLowerCase() === lowerToken),
    );
  }

  // 3. Title prefix match (case-insensitive)
  if (!target) {
    const prefixMatches = sessions.filter(
      (s) =>
        s.title.trim().length > 0 &&
        s.title.trim().toLowerCase().startsWith(lowerToken),
    );
    if (prefixMatches.length > 0) {
      target = prefixMatches.find((s) => s.commandable) ?? prefixMatches[0];
    }
  }

  if (!target) {
    return { error: `找不到「@${token}」对应的对话` };
  }

  if (!target.commandable || target.source !== 'hosted') {
    return { error: '这个对话只能去看看' };
  }

  if (!body) {
    return { error: '请输入要发给小氖猫的消息' };
  }

  return { targetId: target.id, body };
}

/**
 * Compute `@` autocomplete candidates while the user is typing the mention token.
 * Returns null once there is whitespace after the token or if input does not start with `@`.
 */
export function getMentionCandidates(
  text: string,
  sessions: readonly SessionView[],
): MentionCandidateList | null {
  const trimmedStart = text.trimStart();
  if (!trimmedStart.startsWith('@') && !trimmedStart.startsWith('＠')) {
    return null;
  }

  const afterAt = trimmedStart.slice(1);
  if (/\s/.test(afterAt)) {
    return null;
  }

  const query = afterAt.toLowerCase();
  const items: MentionCandidate[] = [];

  for (let i = 0; i < sessions.length; i++) {
    const session = sessions[i];
    const slotIndex = i + 1;
    const slotLabel = `${slotIndex}号`;
    const displayTitle = displayTitleFor(session, slotIndex);
    const commandable = session.commandable && session.source === 'hosted';

    const matches =
      query.length === 0 ||
      slotLabel.toLowerCase().startsWith(query) ||
      String(slotIndex).startsWith(query) ||
      displayTitle.toLowerCase().includes(query);

    if (matches) {
      items.push({
        session,
        slotIndex,
        slotLabel,
        displayTitle,
        commandable,
        ...(commandable ? {} : { hint: '只能去看看' }),
      });
    }
  }

  return { query: afterAt, items };
}

export interface InputBubbleCallbacks {
  onMain?(id: string, text: string): Promise<void> | void;
  onRetry?(itemId: string): void;
  onGoMain?(id: string): void;
  onSendDirect(targetId: string, body: string, slotLabel: string): Promise<void> | void;
  onAskBrain(text: string): void;
  onViewBrainStatus?(): void;
  onOpenChange(open: boolean): void;
  onThinkingChange(thinking: boolean): void;
  onLayoutChange(): void;
}

export class InputBubble {
  readonly element: HTMLDivElement;

  private readonly callbacks: InputBubbleCallbacks;
  private readonly replyBox: HTMLDivElement;
  private readonly replyTextEl: HTMLDivElement;
  private readonly statusLine: HTMLDivElement;
  private readonly mentionListEl: HTMLDivElement;
  private readonly inputEl: HTMLInputElement;
  private readonly sendBtn: HTMLButtonElement;
  private readonly closeBtn: HTMLButtonElement;

  private sessions: SessionView[] = [];
  private main?: MainState;
  private _open = false;
  private _thinking = false;
  private replyBuffer = '';
  private selectedCandidateIdx = 0;
  private currentCandidates: MentionCandidate[] = [];
  private noticeTimer: number | null = null;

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
    titleText.textContent = '和大氖猫说话';

    this.closeBtn = document.createElement('button');
    this.closeBtn.type = 'button';
    this.closeBtn.className = 'px-titlebar-close';
    this.closeBtn.title = '关闭 (Esc)';
    this.closeBtn.appendChild(createPixelIcon('close', 'px-icon px-icon--sm'));
    this.closeBtn.addEventListener('click', () => this.close());

    titlebar.append(dots, titleText, this.closeBtn);

    // Brain reply area (scrollable for long replies)
    this.replyBox = document.createElement('div');
    this.replyBox.className = 'px-brain-reply';
    this.replyBox.hidden = true;

    this.replyTextEl = document.createElement('div');
    this.replyTextEl.className = 'px-brain-reply-text';
    this.replyBox.appendChild(this.replyTextEl);

    // Inline error / confirmation notice
    this.statusLine = document.createElement('div');
    this.statusLine.className = 'px-input-notice';
    this.statusLine.hidden = true;

    // @ mention candidate dropdown
    this.mentionListEl = document.createElement('div');
    this.mentionListEl.className = 'px-mention-list';
    this.mentionListEl.hidden = true;

    // Input row
    const inputRow = document.createElement('div');
    inputRow.className = 'px-input-row';

    this.inputEl = document.createElement('input');
    this.inputEl.type = 'text';
    this.inputEl.className = 'px-text-input';
    this.inputEl.placeholder = '说点什么，或 @1号 …';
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
      this.mentionListEl,
      inputRow,
      tail,
    );

    this.inputEl.addEventListener('input', () => {
      if (!this.main?.bound) this.clearNotice();
      this.refreshMentionCandidates();
    });

    this.inputEl.addEventListener('keydown', (e) => this.handleKeyDown(e));
    this.sendBtn.addEventListener('click', () => {
      void this.submit();
    });
  }

  get isOpen(): boolean {
    return this._open;
  }

  get isThinking(): boolean {
    return this._thinking;
  }

  setMain(state?: MainState) {
    const previous = this.main;
    this.main = state;
    if (previous?.bound?.conversationId === state?.bound?.conversationId && previous?.online === state?.online &&
      previous?.delivery === state?.delivery && previous?.failedId === state?.failedId) return;
    if (previous?.bound?.conversationId !== state?.bound?.conversationId) {
      this.setThinking(false);
      this.setPreviewReply('');
      this.inputEl.placeholder = state?.bound ? '发给主会话…' : '说点什么，或 @1号 …';
      this.clearNotice();
      this.refreshMentionCandidates();
    }
    if (this._open && state?.bound) this.showDelivery();
  }

  private showDelivery() {
    const state = this.main;
    if (!state?.bound) return;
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

  setSessions(sessions: SessionView[]): void {
    this.sessions = sessions;
    if (this._open) {
      this.refreshMentionCandidates();
    }
  }

  open(prefill?: string): void {
    const wasOpen = this._open;
    this._open = true;
    this.element.hidden = false;

    if (prefill !== undefined) {
      if (!this.main?.bound) this.inputEl.value = prefill;
    }
    this.clearNotice();
    this.showDelivery();
    this.refreshMentionCandidates();

    if (!wasOpen) {
      this.callbacks.onOpenChange(true);
    }
    this.callbacks.onLayoutChange();

    requestAnimationFrame(() => {
      this.inputEl.focus();
      const len = this.inputEl.value.length;
      this.inputEl.setSelectionRange(len, len);
    });
  }

  close(): void {
    if (!this._open) return;
    this._open = false;
    this.element.hidden = true;
    this.mentionListEl.hidden = true;
    this.clearNotice();
    this.callbacks.onOpenChange(false);
    this.callbacks.onLayoutChange();
  }

  appendBrainChunk(chunk: string, done: boolean): void {
    if (!this._open && chunk.length > 0) {
      this.open();
    }
    if (chunk.length > 0) {
      if (this.replyBuffer === '' && this._thinking) {
        this.replyTextEl.classList.remove('px-brain-reply-text--thinking');
      }
      this.replyBuffer += chunk;
      this.replyBox.hidden = false;
      this.replyTextEl.textContent = this.replyBuffer;
      this.replyBox.scrollTop = this.replyBox.scrollHeight;
    }

    if (done) {
      this.setThinking(false);
      if (this.replyBuffer.length === 0) {
        this.replyBox.hidden = true;
      } else {
        this.replyTextEl.classList.remove('px-brain-reply-text--thinking');
      }
    }

    this.callbacks.onLayoutChange();
  }

  showBrainIssue(message: string, endReply = true): void {
    if (!this._open) this.open();
    if (endReply) {
      this.replyBuffer = '';
      this.appendBrainChunk('', true);
    }
    this.showNotice(message, 'error', this.callbacks.onViewBrainStatus);
  }

  /** Helper for preview / testing to display a reply without calling askBrain. */
  setPreviewReply(text: string): void {
    this.replyBuffer = text;
    this.replyBox.hidden = text.length === 0;
    this.replyTextEl.classList.remove('px-brain-reply-text--thinking');
    this.replyTextEl.textContent = text;
    this.callbacks.onLayoutChange();
  }

  private setThinking(on: boolean): void {
    if (this._thinking === on) return;
    this._thinking = on;
    this.callbacks.onThinkingChange(on);
  }

  private showNotice(text: string, kind: 'error' | 'ok', viewStatus?: () => void, action = '查看大脑状态'): void {
    if (this.noticeTimer !== null) {
      window.clearTimeout(this.noticeTimer);
      this.noticeTimer = null;
    }
    this.statusLine.textContent = text;
    if (viewStatus) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'px-btn px-brain-issue-action';
      button.textContent = action;
      button.addEventListener('click', viewStatus);
      this.statusLine.append(button);
    }
    this.statusLine.className = `px-input-notice px-input-notice--${kind}`;
    this.statusLine.hidden = false;
    this.callbacks.onLayoutChange();

    if (kind === 'ok' && !this.main?.bound) {
      this.noticeTimer = window.setTimeout(() => {
        this.clearNotice();
      }, 2000);
    }
  }

  private clearNotice(): void {
    if (this.noticeTimer !== null) {
      window.clearTimeout(this.noticeTimer);
      this.noticeTimer = null;
    }
    if (!this.statusLine.hidden) {
      this.statusLine.hidden = true;
      this.statusLine.textContent = '';
      this.callbacks.onLayoutChange();
    }
  }

  private refreshMentionCandidates(): void {
    const result = this.main?.bound ? null : getMentionCandidates(this.inputEl.value, this.sessions);
    if (!result || result.items.length === 0) {
      this.currentCandidates = [];
      if (!this.mentionListEl.hidden) {
        this.mentionListEl.hidden = true;
        this.mentionListEl.replaceChildren();
        this.callbacks.onLayoutChange();
      }
      return;
    }

    this.currentCandidates = result.items;
    const firstCommandable = result.items.findIndex((c) => c.commandable);
    if (
      this.selectedCandidateIdx < 0 ||
      this.selectedCandidateIdx >= result.items.length ||
      !result.items[this.selectedCandidateIdx]?.commandable
    ) {
      this.selectedCandidateIdx = firstCommandable >= 0 ? firstCommandable : 0;
    }

    this.renderMentionCandidates();
    this.mentionListEl.hidden = false;
    this.callbacks.onLayoutChange();
  }

  private renderMentionCandidates(): void {
    this.mentionListEl.replaceChildren();

    this.currentCandidates.forEach((cand, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'px-mention-item';
      if (!cand.commandable) {
        btn.classList.add('px-mention-item--disabled');
        btn.disabled = true;
      } else if (idx === this.selectedCandidateIdx) {
        btn.classList.add('px-mention-item--active');
      }

      const icon = createPixelIcon(
        iconForSessionStatus(cand.session.status, cand.session.label),
        'px-icon px-icon--xs',
      );
      const slot = document.createElement('span');
      slot.className = 'px-mention-slot';
      slot.textContent = `@${cand.slotLabel}`;

      const title = document.createElement('span');
      title.className = 'px-mention-title';
      title.textContent = cand.displayTitle;

      btn.append(icon, slot, title);

      if (cand.hint) {
        const hint = document.createElement('span');
        hint.className = 'px-mention-hint';
        hint.textContent = cand.hint;
        btn.appendChild(hint);
      }

      if (cand.commandable) {
        btn.addEventListener('mousedown', (e) => {
          e.preventDefault();
          this.pickCandidate(cand);
        });
      }

      this.mentionListEl.appendChild(btn);
    });
  }

  private pickCandidate(cand: MentionCandidate): void {
    if (!cand.commandable) return;
    this.inputEl.value = `@${cand.slotLabel} `;
    this.currentCandidates = [];
    this.mentionListEl.hidden = true;
    this.mentionListEl.replaceChildren();
    this.inputEl.focus();
    const len = this.inputEl.value.length;
    this.inputEl.setSelectionRange(len, len);
    this.callbacks.onLayoutChange();
  }

  private moveCandidateSelection(delta: number): void {
    const commandableIndices = this.currentCandidates
      .map((c, idx) => (c.commandable ? idx : -1))
      .filter((idx) => idx >= 0);
    if (commandableIndices.length === 0) return;

    const currentPos = commandableIndices.indexOf(this.selectedCandidateIdx);
    const nextPos =
      currentPos === -1
        ? 0
        : (currentPos + delta + commandableIndices.length) %
          commandableIndices.length;
    this.selectedCandidateIdx = commandableIndices[nextPos];
    this.renderMentionCandidates();
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (!this.mentionListEl.hidden) {
        this.mentionListEl.hidden = true;
        this.callbacks.onLayoutChange();
      } else {
        this.close();
      }
      return;
    }

    if (!this.mentionListEl.hidden && this.currentCandidates.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.moveCandidateSelection(1);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        this.moveCandidateSelection(-1);
        return;
      }
      if (e.key === 'Tab') {
        const chosen = this.currentCandidates[this.selectedCandidateIdx];
        if (chosen?.commandable) {
          e.preventDefault();
          this.pickCandidate(chosen);
          return;
        }
      }
    }

    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      // If user is mid-mention without a space and a single commandable candidate is highlighted, pick it.
      if (!this.mentionListEl.hidden && this.currentCandidates.length > 0) {
        const chosen = this.currentCandidates[this.selectedCandidateIdx];
        if (chosen?.commandable && /^[@＠]\S*$/.test(this.inputEl.value.trim())) {
          this.pickCandidate(chosen);
          return;
        }
      }
      void this.submit();
    }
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

    const mention = parseMention(trimmed, this.sessions);
    if (mention !== null) {
      if ('error' in mention) {
        this.showNotice(mention.error, 'error');
        return;
      }

      const idx = this.sessions.findIndex((s) => s.id === mention.targetId);
      const slotLabel = idx >= 0 ? `${idx + 1}号` : '小氖猫';
      this.inputEl.value = '';
      this.refreshMentionCandidates();
      try {
        await this.callbacks.onSendDirect(mention.targetId, mention.body, slotLabel);
        this.showNotice(`已转给 ${slotLabel}`, 'ok');
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.showNotice(`发送失败：${msg}`, 'error');
      }
      return;
    }

    // No @ -> send to Big Cat's brain
    this.inputEl.value = '';
    this.refreshMentionCandidates();
    this.clearNotice();
    this.replyBuffer = '';
    this.replyBox.hidden = false;
    this.replyTextEl.classList.add('px-brain-reply-text--thinking');
    this.replyTextEl.textContent = '思考中…';
    this.setThinking(true);
    this.callbacks.onLayoutChange();
    this.callbacks.onAskBrain(trimmed);
  }
}
