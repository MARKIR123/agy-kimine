import type { Voice } from '../../shared/voice.js';
import { filter, gain, Sound } from './graph.js';

const presets = {
  kimine: { baseHz: 495, stepMs: 76, durMs: 72, saw: .42, breath: .07, vibrato: 5.5, depth: 6, shift: 1.06, peak: .34 },
  kitten: { baseHz: 575, stepMs: 64, durMs: 58, saw: .36, breath: .05, vibrato: 6.8, depth: 9, shift: 1.15, peak: .30 },
};
const vowels = [
  [980,1620,5.5,7], [420,2750,6,8.5], [460,1120,5.5,6.5],
  [660,2350,5.5,7.5], [620,1180,5.5,6.5],
];
type Speaker = keyof typeof presets;
const silent = /[\p{P}\s~～]/u;

export function phrase(text: string, style: Voice, speaker: Speaker = 'kimine') {
  const chars = Array.from(text.trim());
  const count = chars.reduce((n,c) => n + Number(!silent.test(c)), 0);
  const speed = Math.min(1.42, 1 + Math.max(0, count - 18) * .022);
  const step = (style === 'beep' ? 56 : presets[speaker].stepMs) / speed;
  const notes = [];
  let ms = 0;
  for (const [i,ch] of chars.entries()) {
    if (!silent.test(ch)) {
      const tail: number = count > 26 ? [1,.84,.58,.31][Math.max(0,notes.length - 22)] : 1;
      notes.push({ch, index: i, next: chars[i+1] ?? '', at: ms / 1000, tail});
      if (notes.length === 26) break;
    }
    ms += step * (/[，、,]/.test(ch) ? 1.9 : /[。！？…!?]/.test(ch) ? 2.6 :
      /\s/.test(ch) ? .7 : silent.test(ch) ? .45 : 1);
  }
  return notes;
}

type Note = ReturnType<typeof phrase>[number];

function envelope(ctx: BaseAudioContext, at: number, peak: number, attack: number, end: number) {
  const env = gain(ctx, .0001);
  env.gain.setValueAtTime(.0001, at);
  env.gain.linearRampToValueAtTime(peak, at + attack);
  env.gain.exponentialRampToValueAtTime(.0001, at + end);
  return env;
}

function chime(sound: Sound, start: number, thought: boolean) {
  const ctx = sound.ctx;
  (thought ? [587.3,698.5] : [659.3,880]).forEach((hz,i) => {
    const at = start + i * .065;
    const tone = ctx.createOscillator();
    tone.frequency.value = hz;
    const env = envelope(ctx, at, (thought ? .11 : .18) * (i ? .78 : 1), .012, .17);
    tone.connect(env).connect(sound.output);
    sound.add(tone);
    tone.start(at);
    tone.stop(at + .18);
  });
}

function beep(sound: Sound, at: number, {ch,next,tail}: Note, thought: boolean) {
  const ctx = sound.ctx;
  const osc = ctx.createOscillator();
  osc.type = thought ? 'triangle' : 'square';
  const step = [0,0,2,-1,3,1,-2,0][(ch.codePointAt(0)! * 2654435761 >>> 24) % 8];
  const pitch = 420 * 2 ** (step / 24) * (thought ? .92 : 1) *
    (ch === '喵' ? 1.16 : /[？?]/.test(next) ? 1.10 : 1);
  osc.frequency.setValueAtTime(pitch, at);
  if (ch === '喵') osc.frequency.exponentialRampToValueAtTime(pitch * 1.14, at + .042);
  const peak = .19 * (thought ? .52 : 1) * tail;
  const env = envelope(ctx, at, peak, .004, .052);
  env.gain.setValueAtTime(peak, at + .042 * .65 - .002);
  env.gain.linearRampToValueAtTime(peak * .85, at + .042 * .65);
  osc.connect(filter(ctx,'lowpass',thought ? 1250 : 1950,1.1)).connect(env).connect(sound.output);
  sound.add(osc);
  osc.start(at);
  osc.stop(at + .057);
}

const air = new WeakMap<BaseAudioContext, AudioBuffer>();
function breath(ctx: BaseAudioContext) {
  let buffer = air.get(ctx);
  if (!buffer) {
    buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * .4), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    air.set(ctx, buffer);
  }
  return buffer;
}

function vowel(sound: Sound, at: number, {ch,next,tail}: Note, thought: boolean, speaker: Speaker) {
  const ctx = sound.ctx, p = presets[speaker];
  const code = ch.codePointAt(0)!;
  const [f1,f2,q1,q2] = vowels[ch === '喵' ? 0 : (code * 2654435761 >>> 24) % vowels.length];
  const jitter = (((code * 1103515245 + 12345 >>> 16) % 100) / 100 - .5) * .14;
  let hz = p.baseHz * (1 + jitter) * (thought ? .95 : 1);
  let end = 1.02;
  if (ch === '喵') { hz *= 1.12; end = 1.16; }
  else if (/[？?]/.test(next) || /[吗呢呀]/.test(ch)) end = 1.18;
  else if (/[！!]/.test(next)) { hz *= 1.07; end = 1.08; }
  else if (!next || /[。…]/.test(next)) end = .90;
  const dur = p.durMs / 1000 * (ch === '喵' ? 1.35 : 1) * (thought ? .92 : 1);
  const mix = gain(ctx,1);
  const vibrato = ctx.createOscillator();
  vibrato.frequency.value = p.vibrato;
  const depth = gain(ctx,p.depth);
  vibrato.connect(depth);
  const noise = ctx.createBufferSource();
  noise.buffer = breath(ctx);
  noise.connect(filter(ctx,'bandpass',2200 * p.shift,1.2)).connect(gain(ctx,p.breath)).connect(mix);
  const tri = ctx.createOscillator(), saw = ctx.createOscillator();
  tri.type = 'triangle';
  saw.type = 'sawtooth';
  for (const osc of [tri,saw]) {
    osc.frequency.setValueAtTime(hz * .96, at);
    osc.frequency.exponentialRampToValueAtTime(hz, at + dur * .25);
    osc.frequency.exponentialRampToValueAtTime(hz * end, at + dur);
    depth.connect(osc.frequency);
    osc.connect(gain(ctx,osc === tri ? 1 - p.saw : p.saw)).connect(mix);
  }
  const peak = p.peak * (thought ? .52 : 1) * tail;
  const env = envelope(ctx, at, peak, Math.min(.014, dur * .22), dur + .018);
  env.gain.setValueAtTime(peak, at + dur * .62 - .002);
  env.gain.linearRampToValueAtTime(peak * .92, at + dur * .62);
  mix.connect(filter(ctx,'bandpass',f1*p.shift,q1)).connect(gain(ctx,1.1)).connect(env);
  mix.connect(filter(ctx,'bandpass',f2*p.shift,q2)).connect(gain(ctx,.65)).connect(env);
  env.connect(filter(ctx,'lowpass',thought ? 2100 : 3400)).connect(sound.output);
  for (const source of [tri,saw,vibrato,noise]) {
    sound.add(source);
    source.start(at);
    source.stop(at + dur + .025);
  }
}

export function speak(sound: Sound, text: string, style: Voice, thought = false,
                      speaker: Speaker = 'kimine', start = sound.ctx.currentTime) {
  if (style === 'off' || !text.trim()) return;
  if (style === 'chime') { chime(sound,start,thought); return []; }
  const notes = phrase(text,style,speaker);
  for (const note of notes) {
    if (style === 'beep') beep(sound,start + note.at,note,thought);
    else vowel(sound,start + note.at,note,thought,speaker);
  }
  return notes.length ? notes : undefined;
}
