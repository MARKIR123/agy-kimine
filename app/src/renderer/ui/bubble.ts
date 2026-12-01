import type { Proposal, SessionView } from '../../shared/types.js';
import { createPixelIcon } from './icons.js';

function shortBasename(cwd: string): string {
  const cleaned = cwd.replace(/[\\/]+$/, '');
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] || cwd;
}

function truncatePreview(text: string, maxLen = 72): string {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  if (singleLine.length <= maxLen) return singleLine;
  return `${singleLine.slice(0, maxLen - 1)}…`;
}

/**
 * Format a Brain proposal into the concise Chinese confirmation line:
 * - send: "要转给 2 号：……？"
 * - new:  "要新开对话（repo）：……？"
 */
export function formatProposalPrompt(
  proposal: Proposal,
  sessions: readonly SessionView[],
): string {
  const preview = truncatePreview(proposal.text);
  if (proposal.kind === 'send') {
    const idx = proposal.targetId
      ? sessions.findIndex((s) => s.id === proposal.targetId)
      : -1;
    let targetName = '小氖猫';
    if (idx >= 0) {
      targetName = `${idx + 1} 号`;
    } else if (proposal.targetId) {
      targetName = proposal.targetId.slice(0, 8);
    }
    return `要转给 ${targetName}：${preview}？`;
  }

  const folder = proposal.cwd ? shortBasename(proposal.cwd) : '当前目录';
  return `要新开对话（${folder}）：${preview}？`;
}

export interface ProposalBubbleCallbacks {
  onAccept(proposalId: string): void;
  onReject(proposalId: string): void;
  onLayoutChange(): void;
}

/**
 * Confirmation bubble above Big Cat for Brain proposals (`propose_send` / `propose_new_session`).
 */
export class ProposalBubble {
  readonly element: HTMLDivElement;

  private readonly callbacks: ProposalBubbleCallbacks;
  private readonly listEl: HTMLDivElement;
  private proposals: Proposal[] = [];
  private sessions: SessionView[] = [];
  private displayAllowed = true;

  constructor(callbacks: ProposalBubbleCallbacks) {
    this.callbacks = callbacks;

    this.element = document.createElement('div');
    this.element.className = 'px-window px-proposal-bubble px-interactive px-pop';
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

    const star = createPixelIcon('star', 'px-icon px-icon--xs');
    const title = document.createElement('span');
    title.className = 'px-titlebar-text';
    title.textContent = '氖猫提议';

    titlebar.append(dots, star, title);

    this.listEl = document.createElement('div');
    this.listEl.className = 'px-proposal-list';

    const tail = document.createElement('div');
    tail.className = 'px-bubble-tail';

    this.element.append(titlebar, this.listEl, tail);
  }

  get hasProposals(): boolean {
    return this.proposals.length > 0;
  }

  get isVisible(): boolean {
    return this.displayAllowed && this.proposals.length > 0;
  }

  setDisplayAllowed(allowed: boolean): void {
    if (this.displayAllowed === allowed) return;
    this.displayAllowed = allowed;
    this.element.hidden = !this.isVisible;
  }

  setSessions(sessions: SessionView[]): void {
    this.sessions = sessions;
    if (this.proposals.length > 0) {
      this.render();
    }
  }

  setProposals(proposals: Proposal[]): void {
    this.proposals = proposals.filter((p) => p.state === 'pending');
    this.element.hidden = !this.isVisible;
    this.render();
    this.callbacks.onLayoutChange();
  }

  private render(): void {
    this.listEl.replaceChildren();
    for (const proposal of this.proposals) {
      const item = document.createElement('div');
      item.className = 'px-proposal-item';

      const prompt = document.createElement('div');
      prompt.className = 'px-proposal-text';
      prompt.textContent = formatProposalPrompt(proposal, this.sessions);

      const actions = document.createElement('div');
      actions.className = 'px-proposal-actions';

      const acceptBtn = document.createElement('button');
      acceptBtn.type = 'button';
      acceptBtn.className = 'px-btn px-btn--gemini';
      acceptBtn.textContent = '好';
      acceptBtn.addEventListener('click', () => {
        this.callbacks.onAccept(proposal.id);
      });

      const rejectBtn = document.createElement('button');
      rejectBtn.type = 'button';
      rejectBtn.className = 'px-btn';
      rejectBtn.textContent = '不要';
      rejectBtn.addEventListener('click', () => {
        this.callbacks.onReject(proposal.id);
      });

      actions.append(acceptBtn, rejectBtn);
      item.append(prompt, actions);
      this.listEl.appendChild(item);
    }
  }
}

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
