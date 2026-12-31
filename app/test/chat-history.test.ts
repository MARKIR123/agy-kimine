import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ChatHistory,
  type ChatEntry,
  type ChatHistoryFs,
} from '../src/main/chat-history.js';

const tempDirs: string[] = [];

async function makeTempFile(name = 'chat-history.jsonl'): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-mascot-history-'));
  tempDirs.push(dir);
  return path.join(dir, name);
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('ChatHistory', () => {
  it('appends and lists entries in order', async () => {
    const file = await makeTempFile();
    const history = new ChatHistory({ file });

    expect(await history.list()).toEqual([]);

    const e1: ChatEntry = { ts: 1000, role: 'user', kind: 'chat', text: '早安基米奈' };
    const e2: ChatEntry = { ts: 2000, role: 'cat', kind: 'chat', text: '早安喵~' };
    const e3: ChatEntry = { ts: 3000, role: 'cat', kind: 'heartbeat', text: '今天写什么代码呀' };

    await history.append(e1);
    await history.append(e2);
    await history.append(e3);

    expect(await history.list()).toEqual([e1, e2, e3]);

    // A fresh instance reading from disk sees the exact same entries in order
    const reloaded = new ChatHistory({ file });
    expect(await reloaded.list()).toEqual([e1, e2, e3]);
  });

  it('trims to the newest max entries', async () => {
    const file = await makeTempFile();
    const history = new ChatHistory({ file, max: 3 });

    for (let i = 1; i <= 5; i++) {
      await history.append({
        ts: i * 1000,
        role: i % 2 === 0 ? 'cat' : 'user',
        kind: 'chat',
        text: `msg-${i}`,
      });
    }

    const entries = await history.list();
    expect(entries.map((e) => e.text)).toEqual(['msg-3', 'msg-4', 'msg-5']);

    const rawLines = (await fs.readFile(file, 'utf8')).trim().split(/\r?\n/);
    expect(rawLines).toHaveLength(3);
  });

  it('skips corrupt lines', async () => {
    const file = await makeTempFile();
    const valid1: ChatEntry = { ts: 100, role: 'user', kind: 'chat', text: '你好' };
    const valid2: ChatEntry = { ts: 200, role: 'cat', kind: 'summon', text: '看到啦' };

    const raw = [
      JSON.stringify(valid1),
      '{not valid json',
      '',
      '   ',
      JSON.stringify({ ts: 'bad', role: 'user', kind: 'chat', text: 'wrong ts' }),
      JSON.stringify({ ts: 150, role: 'alien', kind: 'chat', text: 'wrong role' }),
      JSON.stringify({ ts: 160, role: 'cat', kind: 'unknown', text: 'wrong kind' }),
      JSON.stringify({ ts: 170, role: 'cat', kind: 'chat' }),
      JSON.stringify(valid2),
    ].join('\n') + '\n';

    await fs.writeFile(file, raw, 'utf8');

    const history = new ChatHistory({ file });
    expect(await history.list()).toEqual([valid1, valid2]);
  });

  it('clear empties the file', async () => {
    const file = await makeTempFile();
    const history = new ChatHistory({ file });

    await history.append({ ts: 1000, role: 'user', kind: 'chat', text: '第一条' });
    await history.append({ ts: 2000, role: 'cat', kind: 'chat', text: '第二条' });
    expect(await history.list()).toHaveLength(2);

    await history.clear();
    expect(await history.list()).toEqual([]);
    expect(await fs.readFile(file, 'utf8')).toBe('');

    // Appending after clear still works cleanly
    const after: ChatEntry = { ts: 3000, role: 'cat', kind: 'heartbeat', text: '重新开始' };
    await history.append(after);
    expect(await history.list()).toEqual([after]);
  });

  it('concurrent appends are serialized', async () => {
    let activeWrites = 0;
    let maxConcurrentWrites = 0;
    let content = '';
    const writeOrder: string[] = [];

    const fakeFs: ChatHistoryFs = {
      mkdir: async () => undefined,
      readFile: async () => content,
      appendFile: async (_file, data) => {
        activeWrites++;
        maxConcurrentWrites = Math.max(maxConcurrentWrites, activeWrites);
        const parsed = JSON.parse(data.trim()) as ChatEntry;
        // Deliberately delay earlier writes longer than later writes to expose races
        const delayMs = parsed.text === 'first' ? 30 : parsed.text === 'second' ? 15 : 5;
        await new Promise((r) => setTimeout(r, delayMs));
        content += data;
        writeOrder.push(parsed.text);
        activeWrites--;
      },
      writeFile: async (_file, data) => {
        activeWrites++;
        maxConcurrentWrites = Math.max(maxConcurrentWrites, activeWrites);
        await new Promise((r) => setTimeout(r, 10));
        content = data;
        activeWrites--;
      },
    };

    const history = new ChatHistory({ file: 'virtual/chat-history.jsonl', fs: fakeFs });

    await Promise.all([
      history.append({ ts: 1, role: 'user', kind: 'chat', text: 'first' }),
      history.append({ ts: 2, role: 'cat', kind: 'chat', text: 'second' }),
      history.append({ ts: 3, role: 'cat', kind: 'heartbeat', text: 'third' }),
    ]);

    expect(maxConcurrentWrites).toBe(1);
    expect(writeOrder).toEqual(['first', 'second', 'third']);
    const listed = await history.list();
    expect(listed.map((e) => e.text)).toEqual(['first', 'second', 'third']);
  });
});
