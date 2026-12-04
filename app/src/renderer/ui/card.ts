import type { ProgressView, SessionStatus, SessionView } from '../../shared/types.js';
import { createPixelIcon, iconForSessionStatus } from './icons.js';

export type CardActionKind = 'approve' | 'reject' | 'reply' | 'expand' | 'goLook';

export interface CardActionSpec {
  kind: CardActionKind;
  label: string;
  emphasis?: 'approve' | 'danger' | 'primary' | 'default';
  copiesId?: boolean;
}

export function pickAllowOnceOptionId(
  options: readonly { optionId: string; kind: string; name: string }[],
): string | null {
  const allowOnce = options.find((opt) => opt.kind === 'allow_once');
  if (allowOnce) return allowOnce.optionId;
  const anyAllow = options.find((opt) => opt.kind.includes('allow'));
  if (anyAllow) return anyAllow.optionId;
  return options[0]?.optionId ?? null;
}

/**
 * Determine which action buttons appear on a session's status card based on
 * its source and pending permission state (Design Doc 6.3 & 7.3).
 */
export function getCardActions(session: SessionView): CardActionSpec[] {
  if (session.permission) {
    return [
      { kind: 'approve', label: '批准', emphasis: 'approve' },
      { kind: 'reject', label: '拒绝', emphasis: 'danger' },
      {
        kind: 'goLook',
        label: '去看看',
        emphasis: 'default',
        copiesId: session.source !== 'desktop',
      },
      { kind: 'expand', label: '展开', emphasis: 'default' },
    ];
  }

  if (session.source === 'hosted') {
    return [
      { kind: 'reply', label: '回复', emphasis: 'primary' },
      { kind: 'expand', label: '展开', emphasis: 'default' },
    ];
  }

  const copiesId = session.source === 'external-cli';
  return [
    { kind: 'expand', label: '展开', emphasis: 'default' },
    { kind: 'goLook', label: '去看看', emphasis: 'default', copiesId },
  ];
}

export function statusDisplayLabel(status: SessionStatus): string {
  switch (status) {
    case 'waiting':
      return '等你批准';
    case 'maybe-waiting':
      return '可能在等你';
    case 'error':
      return '出错了';
    case 'done':
      return '任务完成';
    case 'working':
      return '干活中';
    case 'thinking':
      return '思考中';
    case 'idle':
      return '待机中';
  }
}

export function sourceBadgeText(source: SessionView['source']): string {
  switch (source) {
    case 'hosted':
      return '托管';
    case 'desktop':
      return '桌面';
    case 'external-cli':
      return '终端';
    case 'brain':
      return '大脑';
  }
}

export interface StatusCardCallbacks {
  onReply(session: SessionView, slotIndex: number): void;
  onApprove(session: SessionView, optionId: string | null): void;
  onReject(session: SessionView): void;
  onGoLook(session: SessionView, copiesId: boolean): void;
  onReadProgress(sessionId: string): Promise<ProgressView | null>;
  onMarkRead(sessionId: string): void;
  onClose(sessionId: string): void;
  onHoverChange(sessionId: string, hovered: boolean): void;
  onLayoutChange(): void;
}

export interface StatusCardRenderOptions {
  session: SessionView;
  slotIndex: number;
  expanded: boolean;
  progress: ProgressView | null;
  loadingProgress: boolean;
  pinnableClose: boolean;
}

/**
 * BV1241-inspired pixel window status card for a Mini Cat session.
 */
export class StatusCardView {
  readonly element: HTMLDivElement;

  private readonly callbacks: StatusCardCallbacks;
  private session: SessionView;
  private slotIndex: number;

  constructor(
    initial: StatusCardRenderOptions,
    callbacks: StatusCardCallbacks,
  ) {
    this.callbacks = callbacks;
    this.session = initial.session;
    this.slotIndex = initial.slotIndex;

    this.element = document.createElement('div');
    this.element.className = 'px-window px-card px-interactive px-pop';

    this.element.addEventListener('pointerenter', () => {
      this.callbacks.onHoverChange(this.session.id, true);
    });
    this.element.addEventListener('pointerleave', () => {
      this.callbacks.onHoverChange(this.session.id, false);
    });

    this.update(initial);
  }

  update(opts: StatusCardRenderOptions): void {
    this.session = opts.session;
    this.slotIndex = opts.slotIndex;
    const { session, slotIndex, expanded, progress, loadingProgress, pinnableClose } = opts;

    this.element.dataset.status = session.status;
    this.element.dataset.sessionId = session.id;
    this.element.replaceChildren();

    // 1. BV1241 pixel titlebar with 3 pixel dots + slot & source tag
    const titlebar = document.createElement('div');
    titlebar.className = 'px-titlebar';

    const dots = document.createElement('div');
    dots.className = 'px-dots';
    for (let i = 0; i < 3; i++) {
      const dot = document.createElement('span');
      dot.className = `px-dot px-dot--${i + 1}`;
      dots.appendChild(dot);
    }

    const slotTag = document.createElement('span');
    slotTag.className = 'px-titlebar-text';
    slotTag.textContent = `${slotIndex}号 · ${sourceBadgeText(session.source)}`;

    titlebar.append(dots, slotTag);

    if (session.permission) {
      const permBadge = document.createElement('span');
      permBadge.className = 'px-card-permission-badge';
      permBadge.textContent = statusDisplayLabel('waiting');
      titlebar.appendChild(permBadge);
    }

    if (pinnableClose) {
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'px-titlebar-close';
      closeBtn.title = '收起';
      closeBtn.appendChild(createPixelIcon('close', 'px-icon px-icon--sm'));
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.callbacks.onClose(session.id);
      });
      titlebar.appendChild(closeBtn);
    }

    // 2. Main card body: left circular pixel icon + two lines of text
    const body = document.createElement('div');
    body.className = 'px-card-body';

    const iconWrap = document.createElement('div');
    iconWrap.className = 'px-card-icon-wrap';
    iconWrap.appendChild(
      createPixelIcon(
        iconForSessionStatus(session.status, session.label),
        'px-icon px-icon--badge',
      ),
    );

    const textCol = document.createElement('div');
    textCol.className = 'px-card-text';

    const titleLine = document.createElement('div');
    titleLine.className = 'px-card-title';
    const rawTitle = session.title.trim() || `小氖猫 ${slotIndex}号`;
    titleLine.textContent = `${rawTitle}：`;

    const labelLine = document.createElement('div');
    labelLine.className = 'px-card-label';
    if (session.permission) {
      const summary = session.permission.summary || session.label;
      labelLine.textContent =
        summary && summary !== session.permission.toolName
          ? `${session.permission.toolName} · ${summary}`
          : session.permission.toolName;
    } else {
      labelLine.textContent = session.label.trim() || statusDisplayLabel(session.status);
    }

    textCol.append(titleLine, labelLine);
    body.append(iconWrap, textCol);

    // 3. Optional expanded recent messages drawer
    let progressEl: HTMLDivElement | null = null;
    if (expanded) {
      progressEl = document.createElement('div');
      progressEl.className = 'px-card-progress';

      if (loadingProgress) {
        const loading = document.createElement('div');
        loading.className = 'px-progress-empty';
        loading.textContent = '读取最近记录…';
        progressEl.appendChild(loading);
      } else if (!progress || progress.recent.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'px-progress-empty';
        empty.textContent = '暂无最近消息';
        progressEl.appendChild(empty);
      } else {
        for (const item of progress.recent) {
          const row = document.createElement('div');
          row.className = `px-progress-row px-progress-row--${item.role}`;

          const role = document.createElement('span');
          role.className = 'px-progress-role';
          role.textContent =
            item.role === 'user' ? '你' : item.role === 'tool' ? '工具' : '猫';

          const msg = document.createElement('span');
          msg.className = 'px-progress-text';
          msg.textContent = item.text;

          row.append(role, msg);
          progressEl.appendChild(row);
        }
      }
    }

    // 4. Action buttons row (source-aware)
    const actionsRow = document.createElement('div');
    actionsRow.className = 'px-card-actions';

    for (const action of getCardActions(session)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'px-btn';
      if (action.emphasis && action.emphasis !== 'default') {
        btn.classList.add(`px-btn--${action.emphasis}`);
      }
      if (action.kind === 'expand') {
        btn.textContent = expanded ? '收起' : action.label;
      } else {
        btn.textContent = action.label;
      }

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.callbacks.onMarkRead(session.id);

        switch (action.kind) {
          case 'reply':
            this.callbacks.onReply(session, slotIndex);
            break;
          case 'approve': {
            const optId = session.permission
              ? pickAllowOnceOptionId(session.permission.options)
              : null;
            this.callbacks.onApprove(session, optId);
            break;
          }
          case 'reject':
            this.callbacks.onReject(session);
            break;
          case 'goLook':
            this.callbacks.onGoLook(session, Boolean(action.copiesId));
            break;
          case 'expand':
            void this.callbacks.onReadProgress(session.id);
            break;
        }
      });

      actionsRow.appendChild(btn);
    }

    // Tail notch pointing down toward Mini Cat
    const tail = document.createElement('div');
    tail.className = 'px-bubble-tail';

    this.element.append(titlebar, body);
    if (progressEl) {
      this.element.appendChild(progressEl);
    }
    this.element.append(actionsRow, tail);
  }
}
