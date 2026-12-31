import type { VoiceSettings } from '../../shared/voice.js';
import { gain, Sound } from './graph.js';
import { decodePurr, startBrush, startPurr } from './purr.js';
import { speak } from './voice.js';

export type PreviewKind = 'say' | 'thought' | 'purr' | 'sleep' | 'fur';
type Levels = VoiceSettings & { soundVolume: number; soundMuted: boolean };

/** Call from a user gesture. A new preview replaces any previous one. */
let cancel: (() => void) | undefined;
export function preview(kind: PreviewKind, settings: Levels, text = '本喵已经在桌面了，主人有什么吩咐吗喵') {
  cancel?.();
  const voice = kind === 'say' || kind === 'thought';
  const volume = settings.soundVolume * (voice ? settings.voiceVolume : settings.purrVolume);
  if (settings.soundMuted || !volume || (voice ? settings.voice === 'off' || !text.trim() : !settings.purrEnabled)) {
    return () => {};
  }
  const ctx = new AudioContext();
  const master = gain(ctx,volume);
  master.connect(ctx.destination);
  let pending = false, stopped = false;
  function close() {
    if (cancel === stop) cancel = undefined;
    if (ctx.state !== 'closed') void ctx.close();
  }
  const sound = new Sound(ctx,master,close);
  function stop() {
    if (stopped || ctx.state === 'closed') return;
    stopped = true;
    if (pending) close();
    else sound.stop();
  }
  cancel = stop;
  if (voice) {
    if (!speak(sound,text,settings.voice,kind === 'thought')) close();
  } else if (kind === 'fur') {
    const brush = startBrush(sound);
    for (let i = 0; i < 50; i++) brush.move(.8 * Math.sin(i*Math.PI/50), 'awake', ctx.currentTime+i*.016);
  } else {
    const mode = kind === 'sleep' ? 'asleep' : 'awake';
    pending = true;
    void decodePurr(ctx,mode).then(buffer => {
      pending = false;
      if (stopped) return;
      if (!buffer) return close();
      const at = ctx.currentTime + (mode === 'awake' ? .18 : .22);
      const purr = startPurr(sound,buffer,mode,at);
      purr.level(.92,at);
      purr.release(at + 3);
    });
  }
  return stop;
}
