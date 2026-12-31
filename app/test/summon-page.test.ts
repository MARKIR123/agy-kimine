import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect,it} from 'vitest';
import {prepareCard} from '../scripts/plugin-local.mjs';
import {page,respond} from '../../plugin/scripts/pet-mcp.mjs';

it('packages one self-contained resource before local install',async()=>{
  const root=mkdtempSync(join(tmpdir(),'summon-art-'));
  const ui=join(root,'ui');
  mkdirSync(ui);
  try{
    writeFileSync(join(root,'sleep.png'),'sleep');
    expect(()=>prepareCard(root,ui)).toThrow('缺少召唤卡图片 rise.png');
    writeFileSync(join(root,'rise.png'),'rise');
    prepareCard(root,ui);
    for(const pose of ['sleep','rise'])expect(readFileSync(join(ui,pose+'.png'),'utf8')).toBe(pose);
  }finally{rmSync(root,{recursive:true,force:true});}
  const list=await respond({id:1,method:'tools/list'});
  if(!list || !('result' in list))throw Error('missing tools');
  const panel=list.result.tools?.find((t:{name:string})=>t.name==='neon_summon_panel');
  expect(panel).toMatchObject({_meta:{'com.google.antigravity/ui':{entrypoints:[{type:'aux_pane',title:'氖猫'}]}}});
  const uri='ui://agy-mascot/summon.html';
  const res=await respond({id:2,method:'resources/read',params:{uri}},undefined,undefined,()=>page((name:string)=>Buffer.from(name).toString('base64')));
  expect(res).toMatchObject({result:{contents:[{uri,mimeType:'text/html;profile=mcp-app',text:expect.stringContaining('ui/initialize')}]}});
  const html=JSON.stringify(res);
  expect(html).not.toMatch(/_PNG|setInterval|localStorage|sessionStorage|https?:/);
  expect(html.match(/data:image\/png/g)).toHaveLength(2);
});
