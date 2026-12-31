import {expect,it,vi} from 'vitest';
import {checkNode,nodeHelp,supported} from '../../plugin/scripts/node-check.mjs';

it('checks system Node once, including a missing command',async()=>{
  expect(supported('20.0.0')).toBe(true);
  expect(supported('v18.20.0')).toBe(false);
  for(const version of ['v24.21.0','v19.1.0','']){
    const probe=vi.fn(async()=>{if(!version)throw Error();return version;});
    const warn=vi.fn();
    await checkNode(probe,warn);
    expect(probe).toHaveBeenCalledOnce();
    expect(warn.mock.calls).toEqual(version.startsWith('v24')?[]:[[nodeHelp]]);
  }
});
