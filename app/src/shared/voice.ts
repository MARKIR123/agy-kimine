export const VOICES = ['off', 'chime', 'meow', 'beep'] as const;
export type Voice = (typeof VOICES)[number];

/** Volumes are 0..1 and multiply Settings.soundVolume. */
export interface VoiceSettings {
  voice: Voice;
  voiceVolume: number;
  purrEnabled: boolean;
  purrVolume: number;
}

export const DEFAULT_VOICE: Readonly<VoiceSettings> = {
  voice: 'meow',
  voiceVolume: 0.8,
  purrEnabled: true,
  purrVolume: 0.7,
};

const level = (value: unknown): value is number =>
  typeof value === 'number' && value >= 0 && value <= 1;

/** Keep only valid fields, for the stored file and for updates from a window. */
export function voiceSettings(raw: object): Partial<VoiceSettings> {
  const from = raw as Record<string, unknown>;
  const out: Partial<VoiceSettings> = {};
  if (VOICES.includes(from.voice as Voice)) out.voice = from.voice as Voice;
  if (level(from.voiceVolume)) out.voiceVolume = from.voiceVolume;
  if (typeof from.purrEnabled === 'boolean') out.purrEnabled = from.purrEnabled;
  if (level(from.purrVolume)) out.purrVolume = from.purrVolume;
  return out;
}
