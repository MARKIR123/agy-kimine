import { EventEmitter } from 'node:events';
import {
  APPROVAL_TOOLS,
  MAX_MINIS,
  MAYBE_WAITING_MS,
  MINI_RETIRE_MS,
  STALE_MS,
} from '../shared/config.js';
import type {
  BridgeEvent,
  SessionSource,
  SessionStatus,
  SessionView,
} from '../shared/types.js';

export interface SessionRegistryOptions {
  desktopStopFallbackMs?: number;
  maybeWaiting?: boolean;
  maybeWaitingMs?: number;
  miniRetireMs?: number;
  staleMs?: number;
  maxMinis?: number;
  approvalTools?: readonly string[];
  now?: () => number;
}

interface PendingTool {
  id: string;
  name: string;
  label: string;
  startedAt: number;
}

interface SessionRecord {
  parentId?: string;
  id: string;
  source: SessionSource;
  title: string;
  explicitTitle: boolean;
  status: SessionStatus;
  label: string;
  startedAt: number;
  updatedAt: number;
  unread: boolean;
  permission?: SessionView['permission'];
  transcriptPath?: string;
  pendingTools: Map<string, PendingTool>;
  postInvocationAt?: number;
  retireSince?: number;
  retired: boolean;
}

interface SessionRegistryEvents {
  change: [views: SessionView[]];
}

function sourceFromStore(store: BridgeEvent['store']): SessionSource {
  return store === 'desktop' ? 'desktop' : 'external-cli';
}

function isErrorTerminationReason(reason?: string): boolean {
  if (!reason) return false;
  return /error|fail/i.test(reason);
}

function fallbackTitleFromInput(input?: string): string {
  if (!input) return '';
  const firstLine = input
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return '';
  return firstLine.length > 40 ? firstLine.slice(0, 40) : firstLine;
}

function toView(record: SessionRecord): SessionView {
  const view: SessionView = {
    ...(record.parentId && { parentId: record.parentId }),
    id: record.id,
    source: record.source,
    title: record.title,
    status: record.status,
    label: record.label,
    startedAt: record.startedAt,
    updatedAt: record.updatedAt,
    unread: record.unread,
    commandable: record.source === 'hosted',
  };
  if (record.permission) {
    view.permission = {
      ...record.permission,
      options: record.permission.options.map((opt) => ({ ...opt })),
    };
  }
  return view;
}

function aggregateRank(record: SessionRecord): {
  status: SessionStatus;
  priority: number;
} {
  switch (record.status) {
    case 'waiting':
      return { status: 'waiting', priority: 6 };
    case 'maybe-waiting':
      return { status: 'maybe-waiting', priority: 5 };
    case 'error':
      return { status: 'error', priority: 4 };
    case 'done':
      return record.unread
        ? { status: 'done', priority: 3 }
        : { status: 'idle', priority: 0 };
    case 'working':
      return { status: 'working', priority: 2 };
    case 'thinking':
      return { status: 'thinking', priority: 1 };
    case 'idle':
      return { status: 'idle', priority: 0 };
  }
}

export class SessionRegistry extends EventEmitter<SessionRegistryEvents> {
  private mainId: string | null = null;

  setMain(id: string | null): void {
    this.mainId = id;
    this.emitChange();
  }

  desktopRoots(): SessionView[] {
    return [...this.sessions.values()].filter(s => s.source === 'desktop' && !s.parentId)
      .map(toView).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  hasRunningChildren(id: string): boolean {
    return this.listActive().some(s => s.parentId === id && !['done', 'error', 'idle'].includes(s.status));
  }
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly desktopStopFallbackMs?: number;
  private readonly maybeWaiting: boolean;
  private readonly maybeWaitingMs: number;
  private readonly miniRetireMs: number;
  private readonly staleMs: number;
  private readonly maxMinis: number;
  private readonly approvalTools: ReadonlySet<string>;
  private readonly clock?: () => number;
  private lastTime?: number;

  constructor(opts: SessionRegistryOptions = {}) {
    super();
    this.desktopStopFallbackMs = opts.desktopStopFallbackMs;
    this.maybeWaiting = opts.maybeWaiting ?? true;
    this.maybeWaitingMs = opts.maybeWaitingMs ?? MAYBE_WAITING_MS;
    this.miniRetireMs = opts.miniRetireMs ?? MINI_RETIRE_MS;
    this.staleMs = opts.staleMs ?? STALE_MS;
    this.maxMinis = opts.maxMinis ?? MAX_MINIS;
    this.approvalTools = new Set(opts.approvalTools ?? APPROVAL_TOOLS);
    this.clock = opts.now;
  }

  private currentTime(): number {
    if (this.clock) return this.clock();
    if (this.lastTime !== undefined) return this.lastTime;
    return Date.now();
  }

  private activeViews(): SessionView[] {
    const views: SessionView[] = [];
    for (const record of this.sessions.values()) {
      if (!record.retired) {
        views.push(toView(record));
      }
    }
    return views;
  }

  private emitChange(): void {
    this.emit('change', this.activeViews());
  }

  registerHosted(id: string, source: 'hosted' | 'brain', title?: string): void {
    const now = this.currentTime();
    const existing = this.sessions.get(id);
    if (existing) {
      existing.source = source;
      if (title !== undefined) {
        existing.title = title;
        existing.explicitTitle = true;
      }
      existing.retired = false;
      if (
        (existing.status === 'idle' || existing.status === 'done') &&
        !existing.unread &&
        existing.retireSince === undefined
      ) {
        existing.retireSince = now;
      }
      this.emitChange();
      return;
    }

    const record: SessionRecord = {
      id,
      source,
      title: title ?? '',
      explicitTitle: title !== undefined,
      status: 'idle',
      label: '',
      startedAt: now,
      updatedAt: now,
      unread: false,
      pendingTools: new Map(),
      retireSince: now,
      retired: false,
    };
    this.sessions.set(id, record);
    this.emitChange();
  }

  setTitle(id: string, title: string): void {
    const record = this.sessions.get(id);
    if (!record) return;
    if (record.title === title && record.explicitTitle) return;
    record.title = title;
    record.explicitTitle = true;
    this.emitChange();
  }

  setPermission(id: string, p: SessionView['permission'] | undefined): void {
    const record = this.sessions.get(id);
    if (!record) return;
    const now = this.currentTime();
    record.updatedAt = now;
    record.retired = false;
    record.retireSince = undefined;
    record.postInvocationAt = undefined;

    if (p !== undefined) {
      record.permission = {
        ...p,
        options: p.options.map((opt) => ({ ...opt })),
      };
      record.status = 'waiting';
      if (p.summary) {
        record.label = p.summary;
      } else if (p.toolName) {
        record.label = p.toolName;
      }
    } else {
      record.permission = undefined;
      record.pendingTools.clear();
      record.status = 'working';
    }
    this.emitChange();
  }

  markError(id: string, message: string): void {
    const record = this.sessions.get(id);
    if (!record) return;
    const now = this.currentTime();
    record.status = 'error';
    record.label = message;
    record.unread = true;
    record.permission = undefined;
    record.pendingTools.clear();
    record.postInvocationAt = undefined;
    record.retired = false;
    record.retireSince = undefined;
    record.updatedAt = now;
    this.emitChange();
  }

  markRead(id: string): void {
    const record = this.sessions.get(id);
    if (!record) return;
    const now = this.currentTime();
    let changed = false;

    if (record.unread) {
      record.unread = false;
      changed = true;
    }
    if (record.status === 'done' || record.status === 'error') {
      record.status = 'idle';
      record.retireSince = now;
      changed = true;
    } else if (record.status === 'idle' && record.retireSince === undefined) {
      record.retireSince = now;
      changed = true;
    }

    if (changed) {
      this.emitChange();
    }
  }

  applyHook(e: BridgeEvent): void {
    this.lastTime = this.lastTime === undefined ? e.t : Math.max(this.lastTime, e.t);

    let record = this.sessions.get(e.conversationId);
    if (!record) {
      record = {
        id: e.conversationId,
        source: sourceFromStore(e.store),
        title: '',
        explicitTitle: false,
        status: 'idle',
        label: '',
        startedAt: e.t,
        updatedAt: e.t,
        unread: false,
        pendingTools: new Map(),
        retired: false,
      };
      this.sessions.set(e.conversationId, record);
    }

    record.updatedAt = e.t;
    if (e.rootConversationId && e.rootConversationId !== record.id) record.parentId = e.rootConversationId;
    if (e.store === 'desktop' && record.source === 'external-cli') record.source = 'desktop';
    record.retired = false;
    if (e.transcriptPath) {
      record.transcriptPath = e.transcriptPath;
    }
    if (!record.explicitTitle && !record.title && e.lastUserInput) {
      record.title = fallbackTitleFromInput(e.lastUserInput);
    }

    switch (e.ev) {
      case 'SessionStart': {
        record.pendingTools.clear();
        record.postInvocationAt = undefined;
        if (!record.permission) {
          record.status = 'idle';
          record.unread = false;
          record.retireSince = e.t;
        }
        break;
      }

      case 'PreInvocation': {
        record.pendingTools.clear();
        record.permission = undefined;
        record.postInvocationAt = undefined;
        record.retireSince = undefined;
        record.status = 'thinking';
        record.unread = false;
        break;
      }

      case 'PreToolUse': {
        record.postInvocationAt = undefined;
        record.retireSince = undefined;
        record.unread = false;
        if (e.tool) {
          record.pendingTools.set(e.tool.id, {
            id: e.tool.id,
            name: e.tool.name,
            label: e.tool.label,
            startedAt: e.t,
          });
          record.label = e.tool.label || e.tool.name;
        }
        if (!record.permission) {
          record.status = 'working';
        }
        break;
      }

      case 'PostToolUse': {
        record.postInvocationAt = undefined;
        record.retireSince = undefined;
        if (e.tool?.id) {
          record.pendingTools.delete(e.tool.id);
        } else {
          record.pendingTools.clear();
        }
        if (e.tool?.label) {
          record.label = e.tool.label;
        }
        if (!record.permission) {
          record.status = 'working';
        }
        break;
      }

      case 'PostInvocation': {
        record.retireSince = undefined;
        if (!record.permission && record.status === 'idle') {
          record.status = 'thinking';
        }
        if (
          record.source === 'desktop' &&
          this.desktopStopFallbackMs !== undefined
        ) {
          record.postInvocationAt = e.t;
        }
        break;
      }

      case 'Stop': {
        record.pendingTools.clear();
        record.permission = undefined;
        record.postInvocationAt = undefined;
        const hasError =
          Boolean(e.error && e.error.trim()) ||
          isErrorTerminationReason(e.terminationReason);

        if (hasError) {
          record.status = 'error';
          record.unread = true;
          record.retireSince = undefined;
          if (e.error && e.error.trim()) {
            record.label = e.error;
          } else if (e.terminationReason) {
            record.label = e.terminationReason;
          }
        } else if (e.fullyIdle !== false || (this.mainId && record.parentId === this.mainId)
          || (record.id === this.mainId && !this.hasRunningChildren(record.id))) {
          record.status = 'done';
          record.unread = true;
          record.retireSince = undefined;
        } else {
          record.status = 'thinking';
          record.retireSince = undefined;
        }
        break;
      }
    }

    this.emitChange();
  }

  tick(now: number): void {
    this.lastTime = this.lastTime === undefined ? now : Math.max(this.lastTime, now);
    let changed = false;

    for (const record of this.sessions.values()) {
      if (record.retired) continue;
      if (this.mainId && record.parentId === this.mainId &&
        (record.status === 'done' || record.status === 'error') && now - record.updatedAt >= 5000) {
        record.retired = true;
        changed = true;
        continue;
      }

      if (
        this.maybeWaiting &&
        record.status === 'working' &&
        !record.permission
      ) {
        for (const tool of record.pendingTools.values()) {
          if (
            this.approvalTools.has(tool.name) &&
            now - tool.startedAt >= this.maybeWaitingMs
          ) {
            record.status = 'maybe-waiting';
            changed = true;
            break;
          }
        }
      }

      if (
        this.desktopStopFallbackMs !== undefined &&
        record.source === 'desktop' &&
        record.postInvocationAt !== undefined &&
        record.status !== 'done' &&
        record.status !== 'error' &&
        record.status !== 'idle' &&
        now - record.postInvocationAt >= this.desktopStopFallbackMs
      ) {
        record.status = 'done';
        record.unread = true;
        record.pendingTools.clear();
        record.permission = undefined;
        record.postInvocationAt = undefined;
        record.retireSince = undefined;
        record.updatedAt = now;
        changed = true;
      }

      if (
        (record.status === 'thinking' ||
          record.status === 'working' ||
          record.status === 'maybe-waiting') &&
        now - record.updatedAt >= this.staleMs
      ) {
        record.status = 'idle';
        record.pendingTools.clear();
        record.postInvocationAt = undefined;
        if (!record.unread) {
          record.retireSince = now;
        }
        changed = true;
      }

      if (
        record.source !== 'brain' &&
        !record.unread &&
        (record.status === 'done' || record.status === 'idle')
      ) {
        const since = record.retireSince ?? record.updatedAt;
        if (now - since >= this.miniRetireMs) {
          record.retired = true;
          changed = true;
        }
      }
    }

    if (changed) {
      this.emitChange();
    }
  }

  visible(): { shown: SessionView[]; overflow: number } {
    const active = this.listActive().filter(s => !this.mainId || s.parentId === this.mainId);
    const shown = active.slice(0, this.maxMinis);
    const overflow = Math.max(0, active.length - this.maxMinis);
    return { shown, overflow };
  }

  listActive(): SessionView[] {
    const active: SessionView[] = [];
    for (const record of this.sessions.values()) {
      if (record.source === 'brain' || record.retired) continue;
      active.push(toView(record));
    }
    return active;
  }

  aggregate(): SessionStatus {
    if (this.mainId) return this.get(this.mainId)?.status ?? 'idle';
    let bestStatus: SessionStatus = 'idle';
    let bestPriority = 0;

    for (const record of this.sessions.values()) {
      if (record.source === 'brain' || record.retired) continue;
      const { status, priority } = aggregateRank(record);
      if (priority > bestPriority) {
        bestPriority = priority;
        bestStatus = status;
      }
    }

    return bestStatus;
  }

  get(id: string): SessionView | undefined {
    const record = this.sessions.get(id);
    return record ? toView(record) : undefined;
  }

  getTranscriptPath(id: string): string | undefined {
    return this.sessions.get(id)?.transcriptPath;
  }
}
