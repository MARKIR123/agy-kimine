import { promises as fsPromises } from 'node:fs';
import path from 'node:path';
import type { BrainLogLine } from '../../shared/types.js';

export const ACP_LOG_MAX_BYTES = 2 * 1024 * 1024;
export const ACP_LOG_RETENTION_DAYS = 7;

const LOG_FILE_PATTERN = /^agy-(\d{4}-\d{2}-\d{2})(?:-(\d+))?\.log$/;
const MS_PER_DAY = 86_400_000;

export function formatLocalDate(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function sanitizeSingleLine(text: string): string {
  return text.replace(/\r?\n/g, ' ');
}

export function formatDiskLogLine(line: BrainLogLine): string {
  const ts = new Date(line.ts).toISOString();
  if (line.source !== 'rpc') {
    return `[${ts}] [${line.source}] ${sanitizeSingleLine(line.text)}`;
  }
  const { direction, method, id, sessionId, error, errorMessage } = line.rpc;
  const target = method ?? 'response';
  const idPart = id === null ? '' : ` #${id}`;
  const sidPart = sessionId ? ` sid=${sessionId}` : '';
  const errPart = error
    ? ` error=${sanitizeSingleLine(errorMessage ?? 'true')}`
    : '';
  return `[${ts}] [rpc:${direction}] ${target}${idPart}${sidPart}${errPart}`;
}

function fileNameFor(dateStr: string, suffix: number): string {
  return suffix === 0 ? `agy-${dateStr}.log` : `agy-${dateStr}-${suffix}.log`;
}

export interface AcpFileLoggerOptions {
  dir: string;
  maxBytes?: number;
  retentionDays?: number;
  onFileNameChange?: (fileName: string) => void;
}

export class AcpFileLogger {
  readonly dir: string;
  private readonly maxBytes: number;
  private readonly retentionDays: number;
  private readonly onFileNameChange?: (fileName: string) => void;

  private currentDateStr: string;
  private currentSuffix = 0;
  private currentBytes = 0;
  private initializedDateStr: string | null = null;
  private lastNotifiedFileName: string;

  private pendingLines: Array<{ ts: number; text: string }> = [];
  private flushScheduled = false;
  private disposed = false;
  private queue: Promise<void>;

  constructor(opts: AcpFileLoggerOptions) {
    this.dir = opts.dir;
    this.maxBytes = opts.maxBytes ?? ACP_LOG_MAX_BYTES;
    this.retentionDays = opts.retentionDays ?? ACP_LOG_RETENTION_DAYS;
    this.onFileNameChange = opts.onFileNameChange;
    this.currentDateStr = formatLocalDate(Date.now());
    this.lastNotifiedFileName = this.getCurrentFileName();
    this.queue = this.pruneOldLogs()
      .then(() => this.selectExistingForDate(this.currentDateStr))
      .catch(() => {
        // Never let startup cleanup errors affect main flow
      });
  }

  getCurrentFileName(): string {
    return fileNameFor(this.currentDateStr, this.currentSuffix);
  }

  append(line: BrainLogLine): void {
    if (this.disposed) return;
    this.pendingLines.push({
      ts: line.ts,
      text: `${formatDiskLogLine(line)}\n`,
    });
    if (!this.flushScheduled) {
      this.flushScheduled = true;
      this.queue = this.queue
        .then(() => this.drainPending())
        .catch(() => {
          // Never let file I/O errors affect main flow
        });
    }
  }

  dispose(): void {
    this.disposed = true;
    this.pendingLines = [];
  }

  private notifyIfFileNameChanged(): void {
    const name = this.getCurrentFileName();
    if (name !== this.lastNotifiedFileName) {
      this.lastNotifiedFileName = name;
      this.onFileNameChange?.(name);
    }
  }

  private async pruneOldLogs(): Promise<void> {
    let entries: string[];
    try {
      entries = await fsPromises.readdir(this.dir);
    } catch {
      return;
    }

    const now = new Date();
    const todayUtcMs = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());

    for (const name of entries) {
      if (this.disposed) return;
      const match = LOG_FILE_PATTERN.exec(name);
      if (!match) continue;
      const [yearStr, monthStr, dayStr] = match[1].split('-');
      const year = Number(yearStr);
      const month = Number(monthStr);
      const day = Number(dayStr);
      if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
        continue;
      }
      const fileUtcMs = Date.UTC(year, month - 1, day);
      const ageDays = Math.floor((todayUtcMs - fileUtcMs) / MS_PER_DAY);
      if (ageDays >= this.retentionDays) {
        await fsPromises.unlink(path.join(this.dir, name)).catch(() => {
          // Ignore individual unlink failures
        });
      }
    }
  }

  private async selectExistingForDate(dateStr: string): Promise<void> {
    if (this.disposed) return;
    let bestSuffix = 0;
    let foundAny = false;
    try {
      const entries = await fsPromises.readdir(this.dir);
      for (const name of entries) {
        const match = LOG_FILE_PATTERN.exec(name);
        if (!match || match[1] !== dateStr) continue;
        const suffix = match[2] ? Number(match[2]) : 0;
        if (!Number.isFinite(suffix) || suffix < 0) continue;
        if (!foundAny || suffix > bestSuffix) {
          bestSuffix = suffix;
          foundAny = true;
        }
      }
    } catch {
      // Directory may not exist yet
    }

    let bytes = 0;
    if (foundAny) {
      try {
        const stat = await fsPromises.stat(path.join(this.dir, fileNameFor(dateStr, bestSuffix)));
        bytes = stat.size;
      } catch {
        bytes = 0;
      }
    }

    this.currentDateStr = dateStr;
    this.currentSuffix = bestSuffix;
    this.currentBytes = bytes;
    this.initializedDateStr = dateStr;
    this.notifyIfFileNameChanged();
  }

  private async rotateForDate(dateStr: string, nextLineBytes: number): Promise<void> {
    let nextSuffix = this.currentSuffix + 1;
    let bytes = 0;

    while (true) {
      const candidate = path.join(this.dir, fileNameFor(dateStr, nextSuffix));
      try {
        const stat = await fsPromises.stat(candidate);
        if (stat.size === 0 || stat.size + nextLineBytes <= this.maxBytes) {
          bytes = stat.size;
          break;
        }
        nextSuffix += 1;
      } catch {
        bytes = 0;
        break;
      }
    }

    this.currentDateStr = dateStr;
    this.currentSuffix = nextSuffix;
    this.currentBytes = bytes;
    this.initializedDateStr = dateStr;
    this.notifyIfFileNameChanged();
  }

  private async drainPending(): Promise<void> {
    this.flushScheduled = false;
    if (this.disposed || this.pendingLines.length === 0) return;

    const batch = this.pendingLines.splice(0, this.pendingLines.length);
    try {
      await fsPromises.mkdir(this.dir, { recursive: true });

      let activeChunk = '';
      let activeChunkBytes = 0;

      const flushActiveChunk = async (): Promise<void> => {
        if (!activeChunk || this.disposed) return;
        const target = path.join(this.dir, this.getCurrentFileName());
        await fsPromises.appendFile(target, activeChunk, 'utf8');
        this.currentBytes += activeChunkBytes;
        activeChunk = '';
        activeChunkBytes = 0;
      };

      for (const item of batch) {
        if (this.disposed) return;
        const dateStr = formatLocalDate(item.ts);
        const lineBytes = Buffer.byteLength(item.text, 'utf8');

        if (this.initializedDateStr !== dateStr) {
          await flushActiveChunk();
          await this.selectExistingForDate(dateStr);
        }

        if (
          this.currentBytes + activeChunkBytes > 0 &&
          this.currentBytes + activeChunkBytes + lineBytes > this.maxBytes
        ) {
          await flushActiveChunk();
          await this.rotateForDate(dateStr, lineBytes);
        }

        activeChunk += item.text;
        activeChunkBytes += lineBytes;
      }

      await flushActiveChunk();
    } catch {
      // Swallow all I/O failures so logging never affects main process flow
    }

    if (!this.disposed && this.pendingLines.length > 0 && !this.flushScheduled) {
      this.flushScheduled = true;
      this.queue = this.queue
        .then(() => this.drainPending())
        .catch(() => {});
    }
  }
}
