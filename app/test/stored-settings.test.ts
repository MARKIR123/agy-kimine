import { expect, it } from 'vitest';
import { parseStoredSettings } from '../src/main/window.js';

it('keeps existing preferences when reading legacy settings and drops extra keys', () => {
  const kept = {scale: 3, screenWatch: 'peek', screenBlacklist: ['secret.exe'], soundMuted: true};
  expect(parseStoredSettings(JSON.stringify({...kept, brainModel: 'legacy', actor3d: false, lighting: 'time', chatter: 'invalid'}))).toEqual(kept);
  expect(parseStoredSettings('{"chatter":"high"}')).toEqual({chatter: 'high'});
  expect(parseStoredSettings('{')).toEqual({});
});
