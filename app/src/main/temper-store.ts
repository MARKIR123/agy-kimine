import { randomUUID } from 'node:crypto';
import { parseTemper } from '../renderer/stage/temper.js';
import fs from 'node:fs';
import path from 'node:path';
import type { TemperSave } from '../shared/types.js';

const SAVE_DELAY_MS = 2_000;

export class TemperStore {
  private readonly file: string;
  private pending?: TemperSave;
  private timer?: NodeJS.Timeout;

  constructor(private readonly dir: string) {
    this.file = path.join(dir, 'temper.json');
  }

  load(): unknown {
    if (this.pending) return this.pending;
    let text: string;
    try {
      text = fs.readFileSync(this.file, 'utf8');
    } catch {
      return null;
    }
    try {
      const raw: unknown = JSON.parse(text);
      if (parseTemper(raw,Date.now())) return raw;
    } catch { /* Preserve the original bytes, including a truncated JSON document. */ }
    try {
      fs.renameSync(this.file,this.file+'.corrupt-'+randomUUID());
    } catch (error) {
      console.warn('[temper] Could not back up unreadable save:', error);
    }
    return null;
  }

  save(value: TemperSave): void {
    this.pending = value;
    this.timer ??= setTimeout(() => this.flush(), SAVE_DELAY_MS);
  }

  flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.pending) return;
    const value = this.pending;
    this.pending = undefined;
    const temp = this.file + '.' + randomUUID() + '.tmp';
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.writeFileSync(temp, JSON.stringify(value), 'utf8');
      fs.renameSync(temp, this.file);
    } catch (error) {
      try { fs.unlinkSync(temp); } catch { /* No file if creation failed. */ }
      console.warn('[temper] Could not save temper:', error);
    }
  }
}
