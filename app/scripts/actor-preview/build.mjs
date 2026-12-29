// Builds one self-contained preview page (double-click to open, no server needed).
// node scripts/actor-preview/build.mjs <out.html> "<label>=<app dir>" ["<label>=<app dir>" ...]
// The page embeds actor.json (derived from private character art): keep the output under art/source/ and never publish it.
import { readdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { take2 } from './take2.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const [out = resolve(here, '../../../art/source/actor-live/preview.html'), ...sources] = process.argv.slice(2);
if (!sources.length) sources.push('氖猫 · 睡觉与抚摸=' + resolve(here, '../..'));
if (!out || !sources.length) throw new Error('usage: build.mjs <out.html> "<label>=<app dir>" ...');
const safe = (s) => s.replace(/<\/(script)/gi, '<\\/$1');

const versions = [];
for (const [i, source] of sources.entries()) {
  const cut = source.indexOf('=');
  const actor = resolve(source.slice(cut + 1), 'src/renderer/actor');
  const extra = [];
  const dir = process.env.ACTOR_CLIPS;
  if (dir) for (const file of readdirSync(dir)) {
    if (file.endsWith('.json') && !existsSync(resolve(actor,'clips',file))) {
      extra.push(JSON.parse(readFileSync(resolve(dir,file),'utf8')));
    }
  }
  if(process.env.ACTOR_TAKE2 && !existsSync(resolve(actor,'clips/nest.json')) && !extra.some(c=>c.name==='nest')) {
    extra.push(take2(process.env.ACTOR_TAKE2));
  }
  const result = await build({
    // Only the offline preview may use the private trial while waiting for nest.json.
    plugins: extra.length ? [{
      name:'preview-nest',
      transform(source,id) {
        if (!id.endsWith('/actor/library.ts')) return;
        return source.replace('Object.values(assets)',()=>`[...Object.values(assets),...${JSON.stringify(extra)}]`);
      },
    }] : [],
    configFile: false, logLevel: 'warn', root: here,
    resolve: { alias: { '@actor': actor,
      '@fx': resolve(here, existsSync(resolve(actor,'fx-art.ts')) ? 'fx-api.js' : 'no-fx.js'),
      '@hands': resolve(here, existsSync(resolve(actor,'hands.ts')) ? 'hand-api.js' : 'no-hands.js'),
      '@grab': resolve(here, existsSync(resolve(actor,'grab.ts')) ? 'grab-api.js' : 'legacy.js') } },
    build: { write: false, minify: false, lib: { entry: resolve(here, 'entry.js'), formats: ['iife'], name: `ActorBuild${i}` } },
  });
  const output = (Array.isArray(result) ? result[0] : result).output;
  versions.push({ label: source.slice(0, cut), code: output.find((o) => o.type === 'chunk').code });
}

const data = readFileSync(resolve(sources[0].slice(sources[0].indexOf('=') + 1), 'src/renderer/actor/actor.json'), 'utf8');
const blocks = [
  `<script id="actor" type="application/json">${safe(data)}</script>`,
  ...versions.map((v) => `<script>${safe(v.code)}</script>`),
  `<script>window.VERSIONS=[${versions.map((v, i) => `{label:${JSON.stringify(v.label)},api:ActorBuild${i}}`).join(',')}]</script>`,
].join('\n');
const page = readFileSync(resolve(here, 'page.html'), 'utf8').replace('<!-- BUNDLES -->', () => blocks);
writeFileSync(resolve(out), page);
console.log(`${resolve(out)}  ${(page.length / 1e6).toFixed(1)} MB  ${versions.map((v) => v.label).join(' | ')}`);
