import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMemoryStore, setMemoryStoreForTest } from '../src/main/memory-instance.js';
import { MEMORY_IPC_CHANNELS, registerMemoryIpc } from '../src/main/memory-ipc.js';
import { MemoryStore, type MemoryItem } from '../src/main/memory-store.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-mascot-memory-ipc-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  setMemoryStoreForTest(null);
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('memory IPC', () => {
  it('memory IPC lists, updates, forgets and clears through the store', async () => {
    const dir = await makeTempDir();
    const store = new MemoryStore({
      dir,
      now: () => new Date(2026, 11, 4, 12, 0, 0),
      git: null,
    });
    setMemoryStoreForTest(store);
    expect(getMemoryStore()).toBe(store);

    const about = await store.remember('about_you', '喜欢喝冰美式');
    const diary = await store.remember('diary', '今天一起写了记忆面板');
    const self = await store.remember('self', '喜欢蹲在屏幕右下角');
    if ('rejected' in about || 'rejected' in diary || 'rejected' in self) {
      throw new Error('Unexpected rejection while seeding test store');
    }

    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    const notifyChanged = vi.fn();

    registerMemoryIpc({
      ipc: {
        handle(channel, listener) {
          handlers.set(channel, listener);
        },
      },
      store,
      notifyChanged,
    });

    const invoke = async <T>(channel: string, ...args: unknown[]): Promise<T> => {
      const fn = handlers.get(channel);
      if (!fn) throw new Error(`Missing IPC handler: ${channel}`);
      return (await fn({}, ...args)) as T;
    };

    // 1. list returns all three kinds
    const listed = await invoke<MemoryItem[]>(MEMORY_IPC_CHANNELS.list);
    expect(listed).toHaveLength(3);
    expect(listed.map((i) => i.kind).sort()).toEqual(['about_you', 'diary', 'self']);
    expect(notifyChanged).not.toHaveBeenCalled();

    // 2. update modifies text and emits pet:memory-changed
    const updated = await invoke<MemoryItem | { rejected: string }>(
      MEMORY_IPC_CHANNELS.update,
      about.id,
      '其实更喜欢喝燕麦拿铁',
    );
    expect('rejected' in updated).toBe(false);
    expect(updated).toMatchObject({ id: about.id, text: '其实更喜欢喝燕麦拿铁' });
    expect(notifyChanged).toHaveBeenCalledTimes(1);

    // Rejected update does not emit changed
    const rejected = await invoke<MemoryItem | { rejected: string }>(
      MEMORY_IPC_CHANNELS.update,
      about.id,
      '   ',
    );
    expect(rejected).toEqual({ rejected: 'empty' });
    expect(notifyChanged).toHaveBeenCalledTimes(1);

    // 3. forget deletes entry and emits pet:memory-changed
    const forgot = await invoke<boolean>(MEMORY_IPC_CHANNELS.forget, diary.id);
    expect(forgot).toBe(true);
    expect(notifyChanged).toHaveBeenCalledTimes(2);
    expect((await invoke<MemoryItem[]>(MEMORY_IPC_CHANNELS.list)).map((i) => i.id)).not.toContain(
      diary.id,
    );

    // Missing id forget returns false and does not emit changed
    const forgotMissing = await invoke<boolean>(MEMORY_IPC_CHANNELS.forget, 'nonexistent');
    expect(forgotMissing).toBe(false);
    expect(notifyChanged).toHaveBeenCalledTimes(2);

    // 4. clear empties all memories and emits pet:memory-changed
    await invoke<void>(MEMORY_IPC_CHANNELS.clear);
    expect(notifyChanged).toHaveBeenCalledTimes(3);
    expect(await invoke<MemoryItem[]>(MEMORY_IPC_CHANNELS.list)).toEqual([]);
  });
});
