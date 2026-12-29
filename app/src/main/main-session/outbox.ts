import { randomUUID } from 'node:crypto';
import { readJson, writeJson } from './binding.js';

export type OutItem = {
  id: string; conversationId: string; kind: 'user' | 'system'; text: string;
  state: 'queued' | 'taken' | 'failed'; createdAt: number; takenAt?: number;
};
export type InjectStep = { userMessage: string } | { systemMessage: { systemMessage: string } };

function valid(item: OutItem) {
  return typeof item?.id === 'string' && typeof item.conversationId === 'string'
    && typeof item.text === 'string' && Number.isFinite(item.createdAt)
    && ['user', 'system'].includes(item.kind) && ['queued', 'taken', 'failed'].includes(item.state);
}

export class Outbox {
  private items: OutItem[];
  private now: () => number;

  constructor(private opts: { file: string; now?: () => number }) {
    this.now = opts.now ?? Date.now;
    const data = readJson(opts.file);
    this.items = Array.isArray(data) && data.every(valid) ? data : [];
    this.fail(this.items.filter(i => i.state === 'taken').map(i => i.id));
  }

  private save(items: OutItem[]) {
    writeJson(this.opts.file, items);
    this.items = items;
  }

  enqueue(conversationId: string, kind: OutItem['kind'], text: string): OutItem {
    const item: OutItem = { id: randomUUID(), conversationId, kind, text, state: 'queued', createdAt: this.now() };
    this.save([...this.items, item]);
    return { ...item };
  }

  take(conversationId: string): { ids: string[]; steps: InjectStep[] } {
    const batch = this.pending(conversationId).filter(i => i.state === 'queued')
      .sort((a, b) => a.kind === b.kind ? a.createdAt - b.createdAt : a.kind === 'system' ? -1 : 1);
    const ids = batch.map(i => i.id);
    const takenAt = this.now();
    if (ids.length) this.save(this.items.map(i => ids.includes(i.id) ? { ...i, state: 'taken', takenAt } : i));
    return { ids, steps: batch.map(i => i.kind === 'user'
      ? { userMessage: i.text } : { systemMessage: { systemMessage: i.text } }) };
  }

  confirm(ids: string[]): void {
    if (ids.length) this.save(this.items.filter(i => !ids.includes(i.id)));
  }

  fail(ids: string[]): void {
    if (ids.length) this.save(this.items.map(i => ids.includes(i.id) ? { ...i, state: 'failed' } : i));
  }

  retry(id: string): void {
    this.save(this.items.map(i => i.id === id && i.state === 'failed'
      ? { ...i, state: 'queued', takenAt: undefined } : i));
  }

  pending(conversationId: string): OutItem[] {
    return this.items.filter(i => i.conversationId === conversationId).map(i => ({ ...i }));
  }
}
