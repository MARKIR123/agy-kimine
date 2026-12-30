import { it, expect } from 'vitest';
import { respond } from '../../plugin/scripts/pet-mcp.mjs';

it('lists all pet tools, responds with text offline, and passes through PNG and refusal', async () => {
  const send = async (name: string, result: unknown) => respond({ id: 1, method: 'tools/call', params: { name, arguments: {} } },
    async () => { if (result === null) throw Error(); return result; });
  expect(await respond({ id: 0, method: 'tools/list' })).toMatchObject({
    result: { tools: [{ name: 'neon_say' }, { name: 'neon_look' },...['neon_recall','neon_remember','neon_update_memory','neon_forget'].map(name=>({name}))] },
  });
  expect(await send('neon_say', null)).toMatchObject({ result: { content: [{ text: '氖猫不在桌面上' }] } });
  expect(await send('neon_look', { ok: false, reason: '这个窗口不能看' }))
    .toMatchObject({ result: { content: [{ text: '这个窗口不能看' }] } });
  expect(await send('neon_look', { ok: true, png: 'YWJj', app: 'a', title: 'b' }))
    .toMatchObject({ result: { content: [{ type: 'text', text: expect.stringMatching(/a.*b/s) },
      { type: 'image', mimeType: 'image/png', data: 'YWJj' }] } });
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
