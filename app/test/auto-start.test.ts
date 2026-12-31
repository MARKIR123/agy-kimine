import {expect,it,afterEach,vi} from 'vitest';
import {join} from 'node:path';
import {mkdtempSync,writeFileSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {AutoStart} from '../src/main/auto-start.js';
import {allowed,arrive,meet,newInput,submit} from '../../plugin/scripts/auto-start.mjs';

const roots:string[]=[];
function temp(){
  const dir=mkdtempSync(join(tmpdir(),'chat-wake-'));
  roots.push(dir);
  return dir;
}
afterEach(()=>{for(const dir of roots.splice(0))rmSync(dir,{recursive:true,force:true});});
const row=(step_index:number,content:string,type='USER_INPUT',source='USER_EXPLICIT')=>
  JSON.stringify({step_index,type,source,content})+'\n';

it('reads only the most recent complete input, excluding continuations, injections and knocks',()=>{
  const file=join(temp(),'chat.jsonl');
  expect(newInput(file)).toBe(false);
  const input=row(2,'新消息');
  for(const [chunk,ok] of [
    [input,true],['x'.repeat(70000)+'\n'+input,true],
    [input+' '.repeat(66000),false],[input+'{"step_index":',false],
    [input+row(3,'','PLANNER_RESPONSE'),false],
    [row(1,'旧回复','PLANNER_RESPONSE')+input,true],
    [input+row(3,'[pet] knock. no new content'),false],
    [input+row(3,'<USER_REQUEST>\r\n[pet] knock.\r\n</USER_REQUEST>\n<ADDITIONAL_METADATA>'),false],
    [row(2,'注入','USER_INPUT','SYSTEM_SDK'),false],
    [row(3,' '),false],
  ] as const){
    writeFileSync(file,chunk);
    expect(newInput(file)).toBe(ok);
  }
});

it('remembers the switch and cooldown after restart, rebasing once if the clock moves back',()=>{
  const dir=temp(),settings=new AutoStart(dir);
  expect(settings.enabled).toBe(true);
  expect(allowed(dir)).toBe(true);
  settings.toggle();
  expect(new AutoStart(dir).enabled).toBe(false);
  expect(allowed(dir)).toBe(false);
  settings.toggle();
  settings.quit(1000000);
  expect(allowed(dir,1599999)).toBe(false);
  expect(allowed(dir,1600000)).toBe(true);
  settings.quit(2000000);
  expect(allowed(dir,1000)).toBe(false);
  expect(allowed(dir,600999)).toBe(false);
  expect(allowed(dir,601000)).toBe(true);
  expect(readFileSync(join(dir,'auto-start.json'),'utf8')).toEqual('{"enabled":true}');
});

it('hands off a detached request with no message text, file path or host secrets',()=>{
  const dir=temp(),file=join(dir,'transcript.jsonl');
  writeFileSync(file,row(0,'private words'));
  const event={conversationId:'main',transcriptPath:file};
  const child={on:vi.fn(),unref:vi.fn()};
  const start=vi.fn().mockReturnValue(child);
  submit(event,dir,start);
  expect(start).toHaveBeenCalledOnce();
  expect(child.unref).toHaveBeenCalledOnce();
  expect(start.mock.calls[0][2]).toMatchObject({shell:false,stdio:'ignore',windowsHide:true,detached:true});
  expect(JSON.stringify(start.mock.calls[0])).not.toMatch(/private words|transcript.jsonl|NODE_OPTIONS|ANTIGRAVITY_/);
  new AutoStart(dir).quit();
  submit(event,dir,start);
  expect(start).toHaveBeenCalledOnce();
});

it('comes out with Antigravity unless switched off or just sent home',()=>{
  const dir=temp(),child={on:vi.fn(),unref:vi.fn()};
  const start=vi.fn().mockReturnValue(child);
  arrive(dir,start);
  expect(start).toHaveBeenCalledOnce();
  const [exe,args,options]=start.mock.calls[0];
  // The sidecar's own execPath may be Antigravity itself.
  expect(exe).toBe('node');
  expect(args[1]).toBe('--with-host');
  expect(options).toMatchObject({shell:false,stdio:'ignore',windowsHide:true,detached:true});
  expect(options.env.PATH).toBe(process.env.PATH);
  expect(Object.keys(options.env).join()).not.toMatch(/NODE_OPTIONS|ANTIGRAVITY_|ELECTRON_/);
  const settings=new AutoStart(dir);
  settings.quit();
  arrive(dir,start);
  rmSync(join(dir,'last-quit.json'));
  settings.toggle();
  arrive(dir,start);
  expect(start).toHaveBeenCalledOnce();
});

it('waits for her to finish walking home before calling her again',async()=>{
  const wait=vi.fn().mockResolvedValue(undefined);
  const summon=vi.fn().mockResolvedValueOnce({state:'returning'}).mockResolvedValueOnce({state:'returning'})
    .mockResolvedValue({state:'running'});
  expect(await meet(summon,wait)).toEqual({state:'running'});
  expect(wait).toHaveBeenCalledTimes(2);
  summon.mockReset().mockResolvedValue({state:'off'});
  await meet(summon,wait);
  expect(summon).toHaveBeenCalledOnce();
});
