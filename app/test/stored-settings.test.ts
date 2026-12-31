import {toggleEyes} from '../src/main/menu-actions.js';
import { expect, it, vi } from 'vitest';
import { applyWatch, parseStoredSettings } from '../src/main/window.js';

it('keeps existing preferences when reading legacy settings and drops extra keys', () => {
  const kept = {scale: 3, screenWatch: 'peek', screenBlacklist: ['secret.exe'], soundMuted: true};
  expect(parseStoredSettings(JSON.stringify({...kept, brainModel: 'legacy', actor3d: false, lighting: 'time', chatter: 'invalid'}))).toEqual(kept);
  expect(parseStoredSettings('{"chatter":"high"}')).toEqual({chatter: 'high'});
  expect(parseStoredSettings('{')).toEqual({});
});

it('keeps the previous screen mode through restart and defaults to title only',()=>{
  for(const previousWatch of ['peek','watch','summon'] as const){
    const screenWatch=toggleEyes(previousWatch);
    expect(screenWatch).toBe('off');
    const stored=parseStoredSettings(JSON.stringify({screenWatch:previousWatch}));
    applyWatch(stored,screenWatch,()=>false);
    applyWatch(stored,screenWatch,()=>false);
    const disk=parseStoredSettings(JSON.stringify(stored));
    expect(toggleEyes(disk.screenWatch!,disk.previousWatch)).toBe(previousWatch);
  }
  expect(toggleEyes('off')).toBe('peek');
  expect(parseStoredSettings('{"previousWatch":"off"}')).toEqual({});
});

it('asks once when restoring active screen watching and leaves eyes closed on cancellation',()=>{
  const stored=parseStoredSettings('{"screenWatch":"off","previousWatch":"watch"}');
  const ask=vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  const toggle=()=>applyWatch(stored,toggleEyes(stored.screenWatch!,stored.previousWatch),ask);
  expect(toggle()).toBe(false);
  expect(stored.screenWatch).toBe('off');
  expect(toggle()).toBe(true);
  expect(stored).toMatchObject({screenWatch:'watch',watchConfirmed:true});
  toggle();
  toggle();
  expect(stored.screenWatch).toBe('watch');
  expect(ask).toHaveBeenCalledTimes(2);
});
