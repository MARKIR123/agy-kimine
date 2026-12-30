import { MemoryStore } from './memory-store.js';

let instance: MemoryStore | null = null;

/**
 * Process-wide singleton MemoryStore using the default data directory.
 * Shared across IPC handlers and plugin MCP modules.
 */
export function getMemoryStore(): MemoryStore {
  if (!instance) {
    instance = new MemoryStore();
  }
  return instance;
}

/** Test helper to override or reset the singleton store instance. */
export function setMemoryStoreForTest(store: MemoryStore | null): void {
  instance = store;
}
