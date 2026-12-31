import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {Companion} from '../src/main/companion.js';

beforeEach(()=>{vi.useFakeTimers();});
afterEach(()=>{vi.useRealTimers();});

it('goes home once after Antigravity stays away for the whole grace period',()=>{
  const leave=vi.fn(),companion=new Companion(leave);
  companion.connection(true);
  companion.connection(false);
  vi.advanceTimersByTime(6000);
  companion.connection(false);
  vi.advanceTimersByTime(3999);
  expect(leave).not.toHaveBeenCalled();
  expect(companion.left).toBe(false);
  vi.advanceTimersByTime(1);
  expect(leave).toHaveBeenCalledOnce();
  expect(companion.left).toBe(true);
  companion.connection(false);
  vi.advanceTimersByTime(60000);
  expect(leave).toHaveBeenCalledOnce();
});

it('stays when the sidecar reconnects, and when it was never there',()=>{
  const leave=vi.fn(),companion=new Companion(leave);
  vi.advanceTimersByTime(600000);
  companion.connection(false);
  vi.advanceTimersByTime(9999);
  companion.connection(true);
  vi.advanceTimersByTime(600000);
  expect(leave).not.toHaveBeenCalled();
});
