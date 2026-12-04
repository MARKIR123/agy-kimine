import { BRAIN_DEBUG_LOG_LIMIT } from '../../shared/config.js';
import type { BrainDebugInfo, BrainLogLine } from '../../shared/types.js';
import { createPixelIcon } from './icons.js';

interface BrainDebugCallbacks {
  getInfo(): Promise<BrainDebugInfo>;
  onRestart(): void | Promise<void>;
  copy(text: string): void | Promise<void>;
  onOpenLogDir?(): void | Promise<void>;
  onOpenChange?(open: boolean): void;
  onLayoutChange(): void;
}

const STATUS_LABEL = {
  'not-started': '未启动',
  running: '运行中',
  exited: '已退出',
};

function formatLogLine(line: BrainLogLine): string {
  const time = new Date(line.ts).toISOString().slice(11, 23);
  if (line.source !== 'rpc') return `[${time}] [${line.source}] ${line.text}`;
  const { direction, method, id, sessionId, error, errorMessage } = line.rpc;
  const target = method ?? '响应';
  const idLabel = id === null ? '' : ` #${id}`;
  const sidLabel = sessionId ? ` [${sessionId}]` : '';
  const result = error ? ` · 错误${errorMessage ? `：${errorMessage}` : ''}` : '';
  return `[${time}] [RPC ${direction === 'send' ? '发' : '收'}] ${target}${idLabel}${sidLabel}${result}`;
}

export class BrainDebugPanel {
  readonly element = document.createElement('div');
  readonly logEl = document.createElement('pre');
  readonly restartBtn = document.createElement('button');
  readonly copyBtn = document.createElement('button');
  readonly openLogDirBtn = document.createElement('button');

  private readonly titleEl = document.createElement('span');
  private readonly statusEl = document.createElement('div');
  private readonly messageEl = document.createElement('div');
  private info: BrainDebugInfo | null = null;
  private logs: BrainLogLine[] = [];
  private model = '';
  private openGeneration = 0;
  private confirming = false;
  private restarting = false;

  constructor(private readonly callbacks: BrainDebugCallbacks) {
    this.element.className = 'px-window px-brain-debug-panel px-interactive px-pop';
    this.element.hidden = true;
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-label', '大脑状态');

    const titlebar = document.createElement('div');
    titlebar.className = 'px-titlebar';
    this.titleEl.className = 'px-titlebar-text';
    this.titleEl.textContent = '大脑状态';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'px-titlebar-close';
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.append(createPixelIcon('close', 'px-icon px-icon--sm'));
    closeBtn.addEventListener('click', () => this.close());
    titlebar.append(this.titleEl, closeBtn);

    this.statusEl.className = 'px-brain-debug-status';
    this.logEl.className = 'px-brain-debug-log';
    this.logEl.tabIndex = 0;
    this.logEl.setAttribute('aria-label', '大脑日志（UTC）');

    const footer = document.createElement('div');
    footer.className = 'px-brain-debug-footer';
    this.restartBtn.type = this.copyBtn.type = this.openLogDirBtn.type = 'button';
    this.restartBtn.className = this.copyBtn.className = this.openLogDirBtn.className = 'px-btn';
    this.resetConfirmation();
    this.copyBtn.textContent = '复制日志';
    this.copyBtn.disabled = true;
    this.openLogDirBtn.textContent = '打开日志文件夹';
    this.restartBtn.addEventListener('click', () => void this.handleRestart());
    this.copyBtn.addEventListener('click', () => void this.copyLogs());
    this.openLogDirBtn.addEventListener('click', () => void this.openLogDir());
    this.messageEl.className = 'px-brain-debug-message';
    this.messageEl.setAttribute('role', 'status');
    this.messageEl.hidden = true;
    footer.append(this.restartBtn, this.copyBtn, this.openLogDirBtn, this.messageEl);
    this.element.append(titlebar, this.statusEl, this.logEl, footer);
    this.element.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      this.close();
    });
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  async open(model: string, confirmRestart = false): Promise<void> {
    const wasOpen = this.isOpen;
    this.model = model;
    this.element.hidden = false;
    this.showMessage('');
    this.renderStatus();
    this.renderLogs();
    if (!wasOpen) this.callbacks.onOpenChange?.(true);
    if (confirmRestart && !this.restarting) this.armConfirmation();
    this.callbacks.onLayoutChange();
    await this.refresh();
  }

  close(): void {
    if (!this.isOpen) return;
    this.element.hidden = true;
    this.openGeneration++;
    this.info = null;
    this.logs = [];
    this.resetConfirmation();
    this.callbacks.onOpenChange?.(false);
    this.callbacks.onLayoutChange();
  }

  setModel(model: string): void {
    this.model = model;
    if (this.isOpen) this.renderStatus();
  }

  update(info: BrainDebugInfo): void {
    if (!this.isOpen) return;
    if (!this.info || info.revision >= this.info.revision) {
      this.info = info;
      this.renderStatus();
    }
    if (info.logs.length) {
      // A live batch can arrive while the initial snapshot is still in flight.
      const bySequence = new Map(this.logs.map((line) => [line.seq, line]));
      for (const line of info.logs) bySequence.set(line.seq, line);
      this.logs = [...bySequence.values()]
        .sort((a, b) => a.seq - b.seq)
        .slice(-BRAIN_DEBUG_LOG_LIMIT);
      this.renderLogs();
    }
    this.callbacks.onLayoutChange();
  }

  private async refresh(): Promise<void> {
    const generation = this.openGeneration;
    try {
      const info = await this.callbacks.getInfo();
      if (generation === this.openGeneration) this.update(info);
    } catch {
      if (generation === this.openGeneration) this.showMessage('读取大脑状态失败');
    }
  }

  private renderStatus(): void {
    const info = this.info;
    const logFile = info?.logFile;
    this.titleEl.textContent = logFile ? `大脑状态 · ${logFile}` : '大脑状态';
    this.titleEl.title = logFile ?? '大脑状态';
    const status = info ? STATUS_LABEL[info.status] : '正在读取…';
    const exitCode = info?.exitCode == null ? '' : ` · 退出码 ${info.exitCode}`;
    const startedAt = info?.startedAt == null ? '—' : new Date(info.startedAt).toLocaleString('zh-CN');
    const lastError = info?.lastError ?? '—';
    const fields = [
      `状态：${status}${exitCode} · PID ${info?.pid ?? '—'}`,
      `启动时间：${startedAt}`,
      `账号：${info?.accountHint ?? '—'}`,
      `模型：${this.model}`,
      `最近错误：${lastError}`,
    ];
    this.statusEl.replaceChildren(...fields.map((text) => {
      const row = document.createElement('div');
      row.textContent = row.title = text;
      return row;
    }));
  }

  private renderLogs(): void {
    this.logEl.textContent = this.logs.length ? this.logs.map(formatLogLine).join('\n') : '暂无日志';
    this.logEl.scrollTop = this.logEl.scrollHeight;
    this.copyBtn.disabled = this.logs.length === 0;
  }

  private async copyLogs(): Promise<void> {
    try {
      await this.callbacks.copy(this.logs.map(formatLogLine).join('\n'));
      this.showMessage('日志已复制');
    } catch {
      this.showMessage('复制日志失败');
    }
  }

  private async openLogDir(): Promise<void> {
    try {
      await this.callbacks.onOpenLogDir?.();
    } catch {
      this.showMessage('打开日志文件夹失败');
    }
  }

  private async handleRestart(): Promise<void> {
    if (this.restarting) return;
    if (!this.confirming) {
      this.armConfirmation();
      return;
    }
    this.resetConfirmation();
    this.restarting = this.restartBtn.disabled = true;
    this.showMessage('正在关闭大脑进程…');
    try {
      await this.callbacks.onRestart();
      this.showMessage('下次使用时会重新启动');
      if (this.isOpen) await this.refresh();
    } catch {
      this.showMessage('重新连接失败');
    } finally {
      this.restarting = this.restartBtn.disabled = false;
    }
  }

  private armConfirmation(): void {
    this.confirming = true;
    this.restartBtn.textContent = '确定重新连接？';
    this.restartBtn.classList.add('px-btn--danger');
  }

  private resetConfirmation(): void {
    this.confirming = false;
    this.restartBtn.textContent = '重新连接大脑';
    this.restartBtn.classList.remove('px-btn--danger');
  }

  private showMessage(message: string): void {
    this.messageEl.hidden = !message;
    this.messageEl.textContent = message;
    if (this.isOpen) this.callbacks.onLayoutChange();
  }
}
