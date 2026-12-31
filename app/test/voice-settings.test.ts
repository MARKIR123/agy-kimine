import { expect, it } from 'vitest';
import { DEFAULT_VOICE, voiceSettings } from '../src/shared/voice.js';

it('keeps valid voice fields and drops the rest', () => {
  expect(voiceSettings({ ...DEFAULT_VOICE, scale: 3 })).toEqual(DEFAULT_VOICE);
  expect(voiceSettings({ voice: 'loud', voiceVolume: 1.2, purrEnabled: 1, purrVolume: NaN })).toEqual({});
  expect(voiceSettings({ voice: 'off', purrVolume: 0 })).toEqual({ voice: 'off', purrVolume: 0 });
});
