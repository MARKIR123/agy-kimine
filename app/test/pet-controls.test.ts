import {expect,it,vi} from 'vitest';
import {respond,alreadyHere} from '../../plugin/scripts/pet-mcp.mjs';
import {PetControls,ALREADY_HERE} from '../src/main/pet-controls.js';

it('observes passively, shows, waves, coalesces requests and quits on animation timeout',async()=>{
  vi.useFakeTimers();
  try{
    const port={state:()=>'running' as const,show:vi.fn(),hide:vi.fn(),send:vi.fn(),say:vi.fn(),quit:vi.fn()};
    const controls=new PetControls(port);
    expect(controls.status().state).toBe('running');
    expect(port.show).not.toHaveBeenCalled();
    await expect(controls.control('look')).rejects.toThrow();
    expect(await controls.control('summon')).toMatchObject({state:'running',already:true});
    expect(port.say).toHaveBeenCalledWith(ALREADY_HERE);
    expect(await controls.control('ping')).not.toHaveProperty('already');
    expect(port.show).toHaveBeenCalledTimes(2);
    expect(port.send).toHaveBeenCalledWith('ping');
    const results=Promise.all([controls.control('dismiss'),controls.control('dismiss')]);
    expect(controls.status().state).toBe('returning');
    expect(port.send).toHaveBeenCalledTimes(3);
    await vi.runAllTimersAsync();
    expect((await results)[0].state).toBe('off');
    expect(port.hide).toHaveBeenCalledOnce();
    expect(port.quit).toHaveBeenCalledOnce();
  }finally{vi.useRealTimers();}
});

it('stays when the user keeps her, can be asked again, and leaves silently while hidden',async()=>{
  let state:'running'|'hidden'='running';
  const port={state:()=>state,show:vi.fn(),hide:vi.fn(),send:vi.fn(),say:vi.fn(),quit:vi.fn()};
  const controls=new PetControls(port);
  expect(controls.gone()).toBe(false);
  controls.keep();
  expect(port.send).not.toHaveBeenCalled();
  const kept=controls.control('dismiss');
  controls.keep();
  expect(port.send.mock.calls).toEqual([['dismiss'],['keep']]);
  controls.stayed();
  expect(await kept).toMatchObject({state:'running',stayed:true});
  expect(port.quit).not.toHaveBeenCalled();
  const asked=controls.leave('host-closed');
  expect(port.send).toHaveBeenLastCalledWith('host-closed');
  expect(controls.gone()).toBe(true);
  expect(await asked).toBe(true);
  state='hidden';
  const quiet=new PetControls(port);
  expect(await quiet.leave('host-closed')).toBe(true);
  expect(port.send).toHaveBeenCalledTimes(3);
});

it('only greets when she was already visible, with the same line as the chat',async()=>{
  expect(alreadyHere).toBe(ALREADY_HERE);
  for(const state of ['hidden','starting'] as const){
    const port={state:()=>state,show:vi.fn(),hide:vi.fn(),send:vi.fn(),say:vi.fn(),quit:vi.fn()};
    expect(await new PetControls(port).control('summon')).not.toHaveProperty('already');
    expect(port.say).not.toHaveBeenCalled();
  }
  const reply=await respond({id:1,method:'tools/call',params:{name:'kimine_pet_control',arguments:{action:'summon'}}},undefined,
    async()=>({state:'running',already:true}));
  expect(JSON.stringify(reply)).toContain(ALREADY_HERE);
});
