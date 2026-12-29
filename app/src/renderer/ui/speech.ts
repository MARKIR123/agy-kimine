interface SpeechBubbleCallbacks {
  onClick(): void;
  onViewBrainStatus?(): void;
  onIgnored(): void;
  onLayoutChange(): void;
}

export class SpeechBubble {
  readonly element = document.createElement('button');
  private readonly textEl = document.createElement('span');
  private readonly actionEl = document.createElement('span');
  private timer: number | null = null;
  private streaming = false;
  private dismissed = false;
  private mainAction?: () => void;

  constructor(private readonly callbacks: SpeechBubbleCallbacks) {
    this.element.type = 'button';
    this.element.className = 'px-window px-speech-bubble px-interactive px-pop';
    this.element.hidden = true;
    Object.assign(this.element.style, {
      border: 'none',
      cursor: 'pointer',
      font: 'inherit',
      maxWidth: 'calc(128 * var(--px))',
      overflowWrap: 'anywhere',
      padding: 'calc(4 * var(--px)) calc(5 * var(--px))',
      textAlign: 'left',
      whiteSpace: 'pre-wrap',
    });

    const tail = document.createElement('span');
    tail.className = 'px-bubble-tail';
    this.actionEl.className = 'px-btn px-brain-issue-action';
    this.actionEl.hidden = true;
    this.element.append(this.textEl, this.actionEl, tail);
    this.element.addEventListener('click', () => {
      if (!this.isVisible) return;
      const showStatus = !this.actionEl.hidden;
      const action = this.mainAction;
      this.hide();
      if (action) action();
      else if (showStatus) this.callbacks.onViewBrainStatus?.();
      else this.callbacks.onClick();
    });
  }

  get isVisible(): boolean {
    return !this.element.hidden;
  }

  show(text: string): void {
    this.hide();
    this.streaming = false;
    if (!text.trim()) return;
    this.render(text);
    this.startTimer();
  }

  showMain(kind: 'say' | 'os' | 'reply' | 'notice', text: string, action?: () => void) {
    this.hide();
    this.streaming = false;
    this.mainAction = action;
    if (kind === 'os') {
      this.element.style.fontStyle = 'italic';
      this.element.style.border = '2px dashed currentColor';
      text = '（心声）' + text;
    }
    if (kind === 'reply' && Array.from(text).length > 60) text = Array.from(text).slice(0, 60).join('') + '…';
    if (action) {
      this.actionEl.textContent = kind === 'reply' ? '查看全文' : '重试';
      this.actionEl.hidden = false;
    }
    this.render(text);
    this.startTimer(false);
  }

  showBrainIssue(message: string): void {
    this.hide();
    this.streaming = false;
    this.actionEl.textContent = '查看大脑状态';
    this.actionEl.hidden = false;
    this.render(message);
    this.startTimer(false);
  }

  appendChunk(chunk: string, done: boolean): void {
    if (!this.streaming) {
      if (!chunk) return;
      this.hide();
      this.textEl.textContent = '';
      this.streaming = true;
      this.dismissed = false;
    }
    if (chunk && !this.dismissed) {
      this.render((this.textEl.textContent ?? '') + chunk);
    }
    if (done) {
      this.streaming = false;
      if (this.isVisible) this.startTimer();
    }
  }

  hide(): void {
    this.mainAction = undefined;
    this.element.style.fontStyle = '';
    this.element.style.border = 'none';
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    this.dismissed = this.streaming;
    this.actionEl.textContent = '';
    this.actionEl.hidden = true;
    if (!this.isVisible) return;
    this.element.hidden = true;
    this.callbacks.onLayoutChange();
  }

  private render(text: string): void {
    this.textEl.textContent = text;
    if (!text.trim()) return;
    this.element.hidden = false;
    this.callbacks.onLayoutChange();
  }

  private startTimer(countIgnored = true): void {
    const charCount = Array.from((this.textEl.textContent ?? '').trim()).length;
    const durationMs = Math.min(8_000, 4_000 + 250 * charCount);
    this.timer = window.setTimeout(() => {
      this.hide();
      if (countIgnored) this.callbacks.onIgnored();
    }, durationMs);
  }
}
