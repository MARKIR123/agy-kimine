import { bristleTarget } from './bristle.js';

// Vite packages the optional private asset inside this local worker only.
const files = import.meta.glob('./actor.json', { eager: true, query: '?raw', import: 'default' });

async function prepare() {
  const json = files['./actor.json'];
  if (!json) {
    self.postMessage({ missingAsset: 'app/src/renderer/actor/actor.json' });
    return;
  }
  const { blob, ...actor } = JSON.parse(json);

  // Starting the GPU process on cold launch can itself take hundreds of
  // milliseconds. Pay that cost off the UI thread, before either real canvas.
  const bootstrap = new OffscreenCanvas(1, 1).getContext('webgl2');
  if (!bootstrap) throw Error('ActorFrame needs WebGL 2');
  bootstrap.getExtension('WEBGL_lose_context')?.loseContext();

  const bytes = Uint8Array.fromBase64(blob);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  const raw = await new Response(stream).arrayBuffer();
  const morph = bristleTarget(actor, raw);
  self.postMessage({ actor, mesh: { raw, morph } }, morph ? [raw, morph.buffer] : [raw]);
}

prepare().catch(error => self.postMessage({ error: String(error) }));
