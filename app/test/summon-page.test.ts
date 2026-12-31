import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect,it} from 'vitest';
import {prepareArt} from '../scripts/plugin-local.mjs';
import {page,respond} from '../../plugin/scripts/pet-mcp.mjs';

it('packages one self-contained resource before local install',async()=>{
  const root=mkdtempSync(join(tmpdir(),'summon-art-'));
  const plugin=join(root,'plugin');
  try{
    writeFileSync(join(root,'sleep.png'),'sleep');
    expect(()=>prepareArt(root,plugin)).toThrow('缺少插件图片 rise.png');
    writeFileSync(join(root,'rise.png'),'rise');
    writeFileSync(join(root,'logo.png'),'logo');
    prepareArt(root,plugin);
    for(const pose of ['sleep','rise'])expect(readFileSync(join(plugin,'ui',pose+'.png'),'utf8')).toBe(pose);
    expect(readFileSync(join(plugin,'assets/logo.png'),'utf8')).toBe('logo');
  }finally{rmSync(root,{recursive:true,force:true});}
  const list=await respond({id:1,method:'tools/list'});
  if(!list || !('result' in list))throw Error('missing tools');
  const panel=list.result.tools?.find((t:{name:string})=>t.name==='kimine_summon_panel');
  expect(panel).toMatchObject({_meta:{'com.google.antigravity/ui':{entrypoints:[{type:'aux_pane',title:'基米奈'}]}}});
  const uri='ui://agy-kimine/summon.html';
  const res=await respond({id:2,method:'resources/read',params:{uri}},undefined,undefined,()=>page((name:string)=>Buffer.from(name).toString('base64')));
  expect(res).toMatchObject({result:{contents:[{uri,mimeType:'text/html;profile=mcp-app',text:expect.stringContaining('ui/initialize')}]}});
  const html=JSON.stringify(res);
  expect(html).not.toMatch(/_PNG|setInterval|localStorage|sessionStorage|https?:/);
  expect(html.match(/data:image\/png/g)).toHaveLength(2);
});
