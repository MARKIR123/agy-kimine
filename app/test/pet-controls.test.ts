import {expect,it,vi} from 'vitest';
import {PetControls} from '../src/main/pet-controls.js';

it('observes passively, shows, waves, coalesces requests and quits on animation timeout',async()=>{
  vi.useFakeTimers();
  try{
    const port={state:()=>'running' as const,show:vi.fn(),hide:vi.fn(),send:vi.fn(),quit:vi.fn()};
    const controls=new PetControls(port);
    expect(controls.status().state).toBe('running');
    expect(port.show).not.toHaveBeenCalled();
    await expect(controls.control('look')).rejects.toThrow();
    await controls.control('summon');
    await controls.control('ping');
    expect(port.show).toHaveBeenCalledTimes(2);
    expect(port.send).toHaveBeenCalledWith('ping');
    const results=Promise.all([controls.control('dismiss'),controls.control('dismiss')]);
    expect(controls.status().state).toBe('returning');
    expect(port.send).toHaveBeenCalledTimes(2);
    await vi.runAllTimersAsync();
    expect((await results)[0].state).toBe('off');
    expect(port.hide).toHaveBeenCalledOnce();
    expect(port.quit).toHaveBeenCalledOnce();
  }finally{vi.useRealTimers();}
});
