import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MainSessionBinding } from '../src/main/main-session/binding.js';
import { Outbox } from '../src/main/main-session/outbox.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'queue-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const open = () => new Outbox({ file: join(dir, 'q.json'), now: () => 42 });

it('persists the binding and clears it', () => {
  const file = join(dir, 'main.json');
  const b = new MainSessionBinding(file);
  expect(b.get()).toBeNull();
  b.set({ conversationId: 'a', title: '主' });
  expect(new MainSessionBinding(file).get()).toMatchObject({ conversationId: 'a', title: '主', boundAt: expect.any(Number) });
  b.set(null);
  expect(new MainSessionBinding(file).get()).toBeNull();
});

it('takes once in stable order, preserving user text and isolating conversations', () => {
  const q = open();
  const texts = ['一\n"&%<>', '二', '三'];
  const ids = texts.map(t => q.enqueue('a', 'user', t).id);
  const system = q.enqueue('a', 'system', '提示');
  q.enqueue('b', 'user', 'b');
  expect(q.take('a')).toEqual({ ids: [system.id, ...ids], steps: [
    { systemMessage: { systemMessage: '提示' } }, ...texts.map(userMessage => ({ userMessage })),
  ] });
  expect(q.take('a').steps).toEqual([]);
  q.confirm([system.id, ...ids]);
  expect(q.pending('a')).toEqual([]);
  expect(q.pending('b')[0].state).toBe('queued');
});

it('recovers queued and requires manual retry after a crash or failure', () => {
  const a = open();
  const { id } = a.enqueue('a', 'user', 'hello');
  expect(open().take('a').ids).toEqual([id]);
  const q = open();
  expect(q.pending('a')[0].state).toBe('failed');
  expect(q.take('a').ids).toEqual([]);
  q.retry(id);
  expect(q.take('a').ids).toEqual([id]);
  q.fail([id]);
  expect(open().take('a').ids).toEqual([]);
});

it('tolerates broken files', () => {
  for (const data of ['{', 'false', '[null]']) {
    writeFileSync(join(dir, 'q.json'), data);
    expect(open().pending('a')).toEqual([]);
    expect(new MainSessionBinding(join(dir, 'q.json')).get()).toBeNull();
  }
});
