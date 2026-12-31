import {expect,it} from 'vitest';
import {prepareCard} from '../scripts/plugin-local.mjs';
import {respond} from '../../plugin/scripts/pet-mcp.mjs';

it('packages one self-contained resource before local install',async()=>{
  prepareCard();
  const list=await respond({id:1,method:'tools/list'});
  if(!list || !('result' in list))throw Error('missing tools');
  const panel=list.result.tools?.find((t:{name:string})=>t.name==='neon_summon_panel');
  expect(panel).toMatchObject({_meta:{'com.google.antigravity/ui':{entrypoints:[{type:'aux_pane',title:'氖猫'}]}}});
  const uri='ui://agy-mascot/summon.html';
  const res=await respond({id:2,method:'resources/read',params:{uri}});
  expect(res).toMatchObject({result:{contents:[{uri,mimeType:'text/html;profile=mcp-app',text:expect.stringContaining('ui/initialize')}]}});
  const html=JSON.stringify(res);
  expect(html).not.toMatch(/_PNG|setInterval|localStorage|sessionStorage|https?:/);
  expect(html.match(/data:image\/png/g)).toHaveLength(2);
});
