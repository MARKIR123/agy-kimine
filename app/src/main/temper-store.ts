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
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      return null;
    }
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
    const temp = this.file + '.tmp';
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.writeFileSync(temp, JSON.stringify(value), 'utf8');
      fs.renameSync(temp, this.file);
    } catch (error) {
      console.warn('[temper] Could not save temper:', error);
    }
  }
}
