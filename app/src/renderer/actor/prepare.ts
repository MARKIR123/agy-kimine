import type { ActorData, ActorMesh } from './types.js';

export interface PreparedActor {
  actor: ActorData | null;
  mesh?: ActorMesh;
  missingAsset?: string;
}

// Each enable owns its own worker. No late message may revive a cancelled load.
export async function prepareActor(signal: AbortSignal): Promise<PreparedActor> {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./prepare.worker.js', import.meta.url), { type: 'module' });
  const listener = new AbortController();
  try {
    return await new Promise<PreparedActor>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { signal: listener.signal });
      worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data);
      worker.onerror = event => reject(new Error(event.message || 'Actor worker failed'));
      worker.onmessageerror = () => reject(new Error('Cannot decode prepared actor'));
    });
  } finally {
    listener.abort();
    worker.terminate();
  }
}
