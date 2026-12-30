import { promises as fsPromises } from 'node:fs';
import path from 'node:path';
import type { ChatEntry } from '../shared/types.js';

export type { ChatEntry };

export interface ChatHistoryFs {
  mkdir(dir: string, options: { recursive: true }): Promise<string | undefined>;
  readFile(file: string, encoding: 'utf8'): Promise<string>;
  appendFile(file: string, data: string, encoding: 'utf8'): Promise<void>;
  writeFile(file: string, data: string, encoding: 'utf8'): Promise<void>;
}

export interface ChatHistoryOptions {
  file: string;
  max?: number;
  fs?: ChatHistoryFs;
}

const DEFAULT_MAX_ENTRIES = 1000;

function isEnoent(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === 'object' &&
      'code' in err &&
      (err as { code?: unknown }).code === 'ENOENT',
  );
}

function isValidChatEntry(value: unknown): value is ChatEntry {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.ts === 'number' &&
    Number.isFinite(obj.ts) &&
    (obj.role === 'user' || obj.role === 'cat') &&
    (obj.kind === 'chat' || obj.kind === 'os' || obj.kind === 'say' || obj.kind === 'heartbeat' || obj.kind === 'summon') &&
    typeof obj.text === 'string'
  );
}

function parseJsonl(raw: string): ChatEntry[] {
  const entries: ChatEntry[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (isValidChatEntry(parsed)) {
      entries.push({
        ts: parsed.ts,
        role: parsed.role,
        kind: parsed.kind,
        text: parsed.text,
      });
    }
  }
  return entries;
}

function serializeJsonl(entries: readonly ChatEntry[]): string {
  if (entries.length === 0) return '';
  return `${entries.map((e) => JSON.stringify(e)).join('\n')}\n`;
}

export class ChatHistory {
  private readonly file: string;
  private readonly max: number;
  private readonly fs: ChatHistoryFs;
  private queue: Promise<void> = Promise.resolve();
  private lineCount: number | null = null;

  constructor(opts: ChatHistoryOptions) {
    this.file = opts.file;
    this.max = opts.max ?? DEFAULT_MAX_ENTRIES;
    this.fs = opts.fs ?? fsPromises;
  }

  append(e: ChatEntry): Promise<void> {
    return this.enqueue(async () => {
      await this.fs.mkdir(path.dirname(this.file), { recursive: true });
      const entry: ChatEntry = {
        ts: e.ts,
        role: e.role,
        kind: e.kind,
        text: e.text,
      };

      if (this.max <= 0) {
        await this.fs.writeFile(this.file, '', 'utf8');
        this.lineCount = 0;
        return;
      }

      if (this.lineCount === null) {
        const existing = await this.readEntriesUnsafe();
        this.lineCount = existing.length;
        if (this.lineCount >= this.max) {
          const trimmed = [...existing, entry].slice(-this.max);
          await this.fs.writeFile(this.file, serializeJsonl(trimmed), 'utf8');
          this.lineCount = trimmed.length;
          return;
        }
      }

      if (this.lineCount >= this.max) {
        const existing = await this.readEntriesUnsafe();
        const trimmed = [...existing, entry].slice(-this.max);
        await this.fs.writeFile(this.file, serializeJsonl(trimmed), 'utf8');
        this.lineCount = trimmed.length;
        return;
      }

      await this.fs.appendFile(this.file, `${JSON.stringify(entry)}\n`, 'utf8');
      this.lineCount += 1;
    });
  }

  list(): Promise<ChatEntry[]> {
    return this.enqueue(async () => {
      const entries = await this.readEntriesUnsafe();
      this.lineCount = entries.length;
      return entries;
    });
  }

  clear(): Promise<void> {
    return this.enqueue(async () => {
      await this.fs.mkdir(path.dirname(this.file), { recursive: true });
      await this.fs.writeFile(this.file, '', 'utf8');
      this.lineCount = 0;
    });
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async readEntriesUnsafe(): Promise<ChatEntry[]> {
    try {
      const raw = await this.fs.readFile(this.file, 'utf8');
      return parseJsonl(raw);
    } catch (err) {
      if (isEnoent(err)) {
        return [];
      }
      throw err;
    }
  }
}
