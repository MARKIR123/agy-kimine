import {readdirSync} from 'node:fs';
import {it,expect} from 'vitest';
import {inspect,metadata} from '../scripts/pack-release.mjs';
const pkg={name:'agy-mascot-app',main:'./out/main/index.js',version:'0.4.0'};
const plugin={name:'agy-kimine',version:'0.4.0'};
it('blocks release drafts and unlicensed assets even when the manifest is complete',()=>{
  expect(()=>metadata(plugin,pkg,'LICENSE','README',false)).toThrow('授权依据');
  expect(()=>metadata(plugin,pkg,'LICENSE','TBD',false)).toThrow('占位');
  expect(()=>metadata(plugin,pkg,'LICENSE','TBD',true)).not.toThrow();
  expect(()=>metadata(plugin,{...pkg,version:'1.0.0'},'LICENSE','README',true)).toThrow('版本');
});
it.each([['app/out/test.js',''],['app/out/foo.test.js',''],['app/out/actor.json',''],['ui/photo.png',''],['scripts/work.bak',''],
  ['scripts/launch.mjs','C:/Users/local/file'],['scripts/launch.mjs','{"token":"abcdefgh1234567890"}']])('rejects release contamination %s',(path,content)=>{
    expect(()=>inspect(path,Buffer.from(content))).toThrow();
});
it('ships every page and preload script the app opens',()=>{
  const names=(dir:string,ext:string)=>readdirSync(new URL('../src/'+dir,import.meta.url)).filter(f=>f.endsWith(ext)).map(f=>f.slice(0,-ext.length));
  const files=[...names('renderer','.html').map(f=>`app/out/renderer/${f}.html`),...names('preload','.ts').filter(f=>!f.endsWith('.d')).map(f=>`app/out/preload/${f}.cjs`)];
  expect(files).toContain('app/out/renderer/settings.html');
  for(const file of files)expect(()=>inspect(file,Buffer.from(''))).not.toThrow();
});
