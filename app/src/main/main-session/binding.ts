import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

export interface MainBinding { conversationId: string; title: string; boundAt: number }

export function readJson(file: string) {
  try { return JSON.parse(readFileSync(file, 'utf8')); }
  catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export function writeJson(file: string, value: unknown) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = file + '.' + randomUUID();
  writeFileSync(tmp, JSON.stringify(value), { mode: 0o600, flush: true });
  renameSync(tmp, file);
}

export class MainSessionBinding {
  constructor(private file: string) {}

  get(): MainBinding | null {
    const b = readJson(this.file);
    return typeof b?.conversationId === 'string' && b.conversationId && typeof b.title === 'string'
      && Number.isFinite(b.boundAt) ? b : null;
  }

  set(b: Pick<MainBinding, 'conversationId' | 'title'> | null): void {
    writeJson(this.file, b && { ...b, boundAt: Date.now() });
  }
}
