import {it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {respond} from '../../plugin/scripts/pet-mcp.mjs';
it('maps /kimine to one explicit summon',async()=>{
  const skill=readFileSync(new URL('../../plugin/skills/kimine/SKILL.md',import.meta.url),'utf8');
  expect(skill).toContain('name: kimine');
  const [,name,args]=skill.match(/`(kimine_\w+)`.*`(\{.*\})`/)??[];
  const actions:string[]=[];
  await respond({id:1,method:'tools/call',params:{name,arguments:JSON.parse(args)}},undefined,
    async action=>{actions.push(action);return {state:'running'}});
  expect(actions).toEqual(['summon']);
});
