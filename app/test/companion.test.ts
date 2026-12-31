import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {Companion} from '../src/main/companion.js';

const port={leave:vi.fn(),back:vi.fn()};
beforeEach(()=>{vi.useFakeTimers();vi.clearAllMocks();});
afterEach(()=>{vi.useRealTimers();});

it('leaves once after Antigravity stays away for the whole grace period',()=>{
  const companion=new Companion(port);
  companion.connection(true);
  companion.connection(false);
  vi.advanceTimersByTime(2000);
  companion.connection(false);
  vi.advanceTimersByTime(999);
  expect(port.leave).not.toHaveBeenCalled();
  expect(companion.left).toBe(false);
  vi.advanceTimersByTime(1);
  expect(port.leave).toHaveBeenCalledOnce();
  expect(companion.left).toBe(true);
  companion.connection(false);
  vi.advanceTimersByTime(60000);
  expect(port.leave).toHaveBeenCalledOnce();
});

it('stays when the sidecar reconnects, and when it was never there',()=>{
  const companion=new Companion(port);
  vi.advanceTimersByTime(600000);
  companion.connection(false);
  vi.advanceTimersByTime(2999);
  companion.connection(true);
  vi.advanceTimersByTime(600000);
  expect(port.leave).not.toHaveBeenCalled();
  expect(port.back).not.toHaveBeenCalled();
});

it('is told when Antigravity returns while she is asking, and asks again next time',()=>{
  const companion=new Companion(port);
  companion.connection(false);
  vi.advanceTimersByTime(3000);
  companion.connection(true);
  expect(port.back).toHaveBeenCalledOnce();
  companion.stay();
  expect(companion.left).toBe(false);
  vi.advanceTimersByTime(600000);
  expect(port.leave).toHaveBeenCalledOnce();
  companion.connection(false);
  vi.advanceTimersByTime(3000);
  expect(port.leave).toHaveBeenCalledTimes(2);
});
