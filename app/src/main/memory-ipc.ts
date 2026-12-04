import type { MemoryStore } from './memory-store.js';

export const MEMORY_IPC_CHANNELS = {
  list: 'pet:memory-list',
  update: 'pet:memory-update',
  forget: 'pet:memory-forget',
  clear: 'pet:memory-clear',
  changed: 'pet:memory-changed',
} as const;

export interface MemoryIpcRegistrar {
  handle(
    channel: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    listener: (event: any, ...args: any[]) => unknown,
  ): void;
}

export interface RegisterMemoryIpcOptions {
  ipc: MemoryIpcRegistrar;
  store: MemoryStore;
  notifyChanged: () => void;
}

export function registerMemoryIpc(opts: RegisterMemoryIpcOptions): void {
  const { ipc, store, notifyChanged } = opts;

  ipc.handle(MEMORY_IPC_CHANNELS.list, () => store.list());

  ipc.handle(
    MEMORY_IPC_CHANNELS.update,
    async (_event, id: unknown, text: unknown) => {
      if (typeof id !== 'string' || typeof text !== 'string') {
        return { rejected: 'empty' as const };
      }
      const result = await store.update(id, text);
      if (!('rejected' in result)) {
        notifyChanged();
      }
      return result;
    },
  );

  ipc.handle(MEMORY_IPC_CHANNELS.forget, async (_event, id: unknown) => {
    if (typeof id !== 'string') {
      return false;
    }
    const removed = await store.forget(id);
    if (removed) {
      notifyChanged();
    }
    return removed;
  });

  ipc.handle(MEMORY_IPC_CHANNELS.clear, async () => {
    await store.clearAll();
    notifyChanged();
  });
}
