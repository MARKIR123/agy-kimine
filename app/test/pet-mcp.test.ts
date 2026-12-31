import { it, expect } from 'vitest';
import { respond, privateBridge } from '../../plugin/scripts/pet-mcp.mjs';

it('pins the version check to one token and port and fails closed on old pets',async()=>{
  let info={port:12345,token:'a'};
  const calls:string[]=[];
  const request=privateBridge(()=>info,async (server:typeof info,path:string)=>{
    calls.push(server.token+path);
    if(server.token==='old')return {service:'agy-mascot',version:0};
    return {service:'agy-mascot',version:1};
  });
  await Promise.all([request('/pet/say',{}),request('/pet/look',{})]);
  await request('/pet/say',{});
  expect(calls).toEqual(['a/pet/status','a/pet/say','a/pet/look','a/pet/say']);
  info={...info,token:'b'};
  const first=request('/pet/look',{});
  info={...info,token:'old'};
  await first;
  expect(calls.slice(-2)).toEqual(['b/pet/status','b/pet/look']);
  await expect(request('/pet/look',{})).rejects.toThrow();
  await expect(request('/pet/say',{})).rejects.toThrow();
  expect(calls.slice(-2)).toEqual(['old/pet/status','old/pet/status']);
});

it('lists all pet tools, responds with text offline, and passes through PNG and refusal', async () => {
  const send = async (name: string, result: unknown) => respond({ id: 1, method: 'tools/call', params: { name, arguments: {} } },
    async () => { if (result === null) throw Error(); return result; });
  expect(await respond({ id: 0, method: 'tools/list' })).toMatchObject({
    result: { tools: [{ name: 'kimine_say' }, { name: 'kimine_look' },...['kimine_recall','kimine_remember','kimine_update_memory','kimine_forget','kimine_summon_panel','kimine_pet_control'].map(name=>({name}))] },
  });
  expect(await send('kimine_say', null)).toMatchObject({ result: { content: [{ text: '基米奈不在桌面上' }] } });
  expect(await send('kimine_look', { ok: false, reason: '这个窗口不能看' }))
    .toMatchObject({ result: { content: [{ text: '这个窗口不能看' }] } });
  expect(await send('kimine_look', { ok: true, png: 'YWJj', app: 'a', title: 'b' }))
    .toMatchObject({ result: { content: [{ type: 'text', text: expect.stringMatching(/a.*b/s) },
      { type: 'image', mimeType: 'image/png', data: 'YWJj' }] } });
});

it('exposes one aux pane and restricts the RPC operations even without hooks',async()=>{
  const rpc=(method:string,params={})=>respond({id:1,method,params},async()=>{throw Error()},async action=>({state:action}));
  const uri='ui://agy-kimine/summon.html';
  expect(await rpc('resources/list')).toMatchObject({result:{resources:[{uri}]}});
  expect(await rpc('resources/read',{uri:'file:///server.json'})).toHaveProperty('error');
  expect(await rpc('tools/call',{name:'kimine_summon_panel'})).toMatchObject({result:{structuredContent:{state:'status'}}});
  for(const args of [{action:'look'},{action:'summon',exe:'evil'},{action:'install'},{action:'cleanup'},{action:'install',confirmed:false},{action:'install',confirmed:true,url:'http://invalid'},{action:'kimine_say'},{}]){
    expect(await rpc('tools/call',{name:'kimine_pet_control',arguments:args})).toHaveProperty('error');
  }
  expect(await rpc('tools/call',{name:'kimine_summon_panel',arguments:{action:'summon'}})).toHaveProperty('error');
});

it('sends memory operations to the dedicated route',async()=>{
  const answer=await respond({id:2,method:'tools/call',params:{name:'kimine_recall',arguments:{query:'点心'}}},
    async (path:string,data:unknown)=>{
      expect(path).toBe('/pet/memory');
      expect(data).toEqual({name:'kimine_recall',args:{query:'点心'}});
      return [{text:'布丁'}];
    });
  expect(answer).toMatchObject({result:{content:[{text:expect.stringContaining('布丁')}]}});
});
