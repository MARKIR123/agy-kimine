import { it, expect } from 'vitest';
import { respond } from '../../plugin/scripts/pet-mcp.mjs';

it('lists all pet tools, responds with text offline, and passes through PNG and refusal', async () => {
  const send = async (name: string, result: unknown) => respond({ id: 1, method: 'tools/call', params: { name, arguments: {} } },
    async () => { if (result === null) throw Error(); return result; });
  expect(await respond({ id: 0, method: 'tools/list' })).toMatchObject({
    result: { tools: [{ name: 'neon_say' }, { name: 'neon_look' },...['neon_recall','neon_remember','neon_update_memory','neon_forget','neon_summon_panel','neon_pet_control'].map(name=>({name}))] },
  });
  expect(await send('neon_say', null)).toMatchObject({ result: { content: [{ text: '氖猫不在桌面上' }] } });
  expect(await send('neon_look', { ok: false, reason: '这个窗口不能看' }))
    .toMatchObject({ result: { content: [{ text: '这个窗口不能看' }] } });
  expect(await send('neon_look', { ok: true, png: 'YWJj', app: 'a', title: 'b' }))
    .toMatchObject({ result: { content: [{ type: 'text', text: expect.stringMatching(/a.*b/s) },
      { type: 'image', mimeType: 'image/png', data: 'YWJj' }] } });
});

it('exposes one aux pane and restricts the RPC operations even without hooks',async()=>{
  const rpc=(method:string,params={})=>respond({id:1,method,params},async()=>{throw Error()},async action=>({state:action}));
  const uri='ui://agy-mascot/summon.html';
  expect(await rpc('resources/list')).toMatchObject({result:{resources:[{uri}]}});
  expect(await rpc('resources/read',{uri:'file:///server.json'})).toHaveProperty('error');
  expect(await rpc('tools/call',{name:'neon_summon_panel'})).toMatchObject({result:{structuredContent:{state:'status'}}});
  for(const args of [{action:'look'},{action:'summon',exe:'evil'},{action:'neon_say'},{}]){
    expect(await rpc('tools/call',{name:'neon_pet_control',arguments:args})).toHaveProperty('error');
  }
  expect(await rpc('tools/call',{name:'neon_summon_panel',arguments:{action:'summon'}})).toHaveProperty('error');
});

it('sends memory operations to the dedicated route',async()=>{
  const answer=await respond({id:2,method:'tools/call',params:{name:'neon_recall',arguments:{query:'点心'}}},
    async (path:string,data:unknown)=>{
      expect(path).toBe('/pet/memory');
      expect(data).toEqual({name:'neon_recall',args:{query:'点心'}});
      return [{text:'布丁'}];
    });
  expect(answer).toMatchObject({result:{content:[{text:expect.stringContaining('布丁')}]}});
});
