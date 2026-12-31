import {afterEach,expect,it,vi} from 'vitest';
import {hookReply,toBridgeEvent} from '../../plugin/scripts/bridge-core.mjs';
import {respond} from '../../plugin/scripts/pet-mcp.mjs';
import {BindTool} from '../src/main/main-session/bind-tool.js';
import type {BridgeEvent} from '../src/shared/types.js';

const root={conversationId:'trusted',artifactDirectoryPath:'C:/p/.gemini/antigravity/brain/trusted'};
const action={action:'bind'};
const request=(args:object)=>({id:1,method:'tools/call',params:{name:'kimine_pet_control',arguments:args}});
const direct=(args:object)=>({name:'mcp_agy-kimine_pet_kimine_pet_control',args});
const payload={...root,toolCall:direct(action)};
const event=(data:object=payload)=>toBridgeEvent('PreToolUse',data) as BridgeEvent;
const running=async()=>({state:'running'});
afterEach(()=>{vi.useRealTimers()});

it('uses the hook ID, accepts wrapped calls, and waits for actual storage',async()=>{
  const save=vi.fn(()=>true);
  const bind=new BindTool(save);
  const nickname='<b>窗口</b>';
  const args={...action,nickname};
  const wrapped={name:'call_mcp_tool',args:{ServerName:'agy-kimine_pet',ToolName:'kimine_pet_control',Arguments:JSON.stringify(args)}};
  const call=vi.fn((path:string,body:Record<string,unknown>)=>bind.call(body));
  const pending=respond(request(args),call,running);
  await Promise.resolve();
  expect(call).toHaveBeenCalledWith('/pet/bind',{nickname});
  expect(save).not.toHaveBeenCalled();
  bind.authorize(event({...root,toolCall:wrapped}));
  expect(await pending).toMatchObject({result:{structuredContent:{state:'running'}}});
  expect(save).toHaveBeenCalledWith('trusted',nickname);
});

it.each([{rootConversationId:'parent'},{artifactDirectoryPath:'C:/p/.gemini/antigravity-cli/brain/c'},{artifactDirectoryPath:''}])('denies non-desktop roots %j',async change=>{
  const p={...payload,...change};
  expect(hookReply('PreToolUse',p)).toMatchObject({decision:'deny',reason:expect.stringContaining('桌面端')});
  expect(event(p).bindCall).toBeUndefined();
  const save=vi.fn();
  const bind=new BindTool(save);
  bind.authorize({...event(p),bindCall:{}});
  expect((await bind.call({})).state).toBe('error');
  expect(save).not.toHaveBeenCalled();
});

it.each([{conversationId:'model'},{nickname:'字'.repeat(25)},{nickname:null},{nickname:'  '},{nickname:'a\nb'}])('rejects invalid arguments %j at every boundary',async extra=>{
  const args={...action,...extra};
  const p={...root,toolCall:direct(args)};
  expect(hookReply('PreToolUse',p).decision).toBe('deny');
  expect(event(p).bindCall).toBeUndefined();
  const save=vi.fn();
  expect(await respond(request(args),save,save)).toMatchObject({error:{code:-32602}});
  expect((await new BindTool(save).call(extra)).state).toBe('error');
  expect(save).not.toHaveBeenCalled();
});

it('times out without matching authorization and never reuses a grant',async()=>{
  vi.useFakeTimers();
  const save=vi.fn(()=>true);
  const bind=new BindTool(save);
  bind.authorize(event());
  expect((await bind.call({})).state).toBe('running');
  for(const mode of ['reuse','expired','stopped','unrelated']){
    if(mode!=='reuse')bind.authorize(event());
    if(mode==='expired')vi.advanceTimersByTime(16000);
    if(mode==='stopped')bind.authorize({...event(),ev:'Stop'});
    const pending=bind.call(mode==='unrelated'?{nickname:'不同'}:{});
    await vi.advanceTimersByTimeAsync(2000);
    expect(await pending).toMatchObject({state:'error',reason:expect.stringContaining('超时')});
  }
  expect(save).toHaveBeenCalledTimes(1);
});

it('summons before binding, propagates disk errors and never installs without consent',async()=>{
  const bind=new BindTool(()=>{throw Error('disk')});
  bind.authorize(event());
  const call=vi.fn(()=>bind.call({}));
  const operate=vi.fn().mockResolvedValueOnce({state:'hidden'}).mockResolvedValueOnce({state:'running'}).mockResolvedValueOnce({state:'consent'});
  const reply=await respond(request(action),call,operate);
  expect(reply).toMatchObject({result:{isError:true,structuredContent:{reason:expect.stringContaining('无法保存')}}});
  expect(await respond(request(action),call,operate)).toMatchObject({result:{structuredContent:{state:'consent'}}});
  expect(operate.mock.calls.map(c=>c[0])).toEqual(['status','summon','status']);
  expect(call).toHaveBeenCalledTimes(1);
});

it('never guesses between two active roots requesting the same name',async()=>{
  const save=vi.fn();
  const bind=new BindTool(save);
  bind.authorize(event());
  bind.authorize({...event(),conversationId:'other'});
  expect(await bind.call({})).toMatchObject({state:'error',reason:expect.stringContaining('多个会话')});
  expect(save).not.toHaveBeenCalled();
});
