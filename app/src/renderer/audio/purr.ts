import awake from './kimine-awake-purr-loop.ogg?inline';
import asleep from './kimine-sleep-purr-loop.ogg?inline';
import { filter, gain, Sound } from './graph.js';

export const purrModes = {
  awake: { data: awake, rate: .94, low: 620, span: 1400, warm: 2.5, cut: -2, peak: .72,
    breath: .34, depth: .10, attack: .45, release: 1.30, brush: 680, friction: .42 },
  asleep: { data: asleep, rate: .88, low: 420, span: 900, warm: 3.5, cut: -3.5, peak: .60,
    breath: .28, depth: .14, attack: .65, release: 1.55, brush: 520, friction: .26 },
};
export type Mode = keyof typeof purrModes;

/**
 * Decode a base64 `data:` URI into a standalone ArrayBuffer without using `fetch()`,
 * ensuring compatibility with `file://` builds and strict CSP `connect-src`.
 */
export function decodeDataUrlToArrayBuffer(dataUrl: string): ArrayBuffer | null {
  if (typeof dataUrl !== 'string') return null;
  const marker = ';base64,';
  const idx = dataUrl.indexOf(marker);
  if (idx < 0 || !dataUrl.startsWith('data:')) return null;
  const base64 = dataUrl.slice(idx + marker.length);
  if (!base64) return null;
  try {
    if (typeof globalThis.atob === 'function') {
      const binary = globalThis.atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return bytes.buffer;
    }
    if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(base64, 'base64');
      const copy = new Uint8Array(buf.byteLength);
      copy.set(buf);
      return copy.buffer;
    }
  } catch {
    return null;
  }
  return null;
}

export function decodePurr(ctx: BaseAudioContext, mode: Mode) {
  const data = decodeDataUrlToArrayBuffer(purrModes[mode].data);
  if (!data) return Promise.resolve(null);
  return ctx.decodeAudioData(data).then(buffer => {
    // Vorbis leaves a small discontinuity at the wrap. Move just the two
    // endpoints to their midpoint, tapering the correction over 4 ms.
    const n = Math.min(Math.round(buffer.sampleRate * .004), Math.floor(buffer.length / 2));
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const samples = buffer.getChannelData(channel);
      const last = samples.length - 1;
      const jump = samples[0] - samples[last];
      for (let i = 0; i < n; i++) {
        const shift = jump * .25 * (1 + Math.cos(i * Math.PI / n));
        samples[i] -= shift;
        samples[last - i] += shift;
      }
    }
    return buffer;
  }).catch(() => null);
}

function modulate(sound: Sound, param: AudioParam, hz: number, depth: number, at: number) {
  const osc = sound.ctx.createOscillator();
  osc.frequency.value = hz;
  osc.connect(gain(sound.ctx,depth)).connect(param);
  sound.add(osc);
  osc.start(at);
}

export function startPurr(sound: Sound, buffer: AudioBuffer, mode: Mode,
                          at = sound.ctx.currentTime, offset = Math.random() * Math.max(0,buffer.duration - .5)) {
  const ctx = sound.ctx, p = purrModes[mode];
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = true;
  src.playbackRate.value = p.rate;
  modulate(sound,src.playbackRate,1 / 21.3,.022 * p.rate,at);
  const warm = filter(ctx,'peaking',145,.9);
  warm.gain.value = p.warm;
  const cut = filter(ctx,'peaking',2600);
  cut.gain.value = p.cut;
  const low = filter(ctx,'lowpass',p.low,.65);
  const breath = gain(ctx,1), level = gain(ctx,.001);
  modulate(sound,breath.gain,p.breath,p.depth,at);
  src.connect(warm).connect(cut).connect(low).connect(breath).connect(level).connect(sound.output);
  sound.output.gain.setValueAtTime(0, at);
  sound.output.gain.setTargetAtTime(1, at, p.attack / 3);
  sound.add(src);
  src.start(at,offset);
  let previous = -1;
  return {
    mode, sound,
    level(value: number, now = ctx.currentTime) {
      if (value === previous) return;
      previous = value;
      level.gain.setTargetAtTime(Math.max(.001,value ** 1.15 * p.peak), now, .12);
      low.frequency.setTargetAtTime(p.low + p.span * value ** .85, now, .12);
    },
    release(now = ctx.currentTime) {
      const fade = sound.output.gain;
      fade.cancelAndHoldAtTime(now);
      fade.setTargetAtTime(0, now, p.release / 3.2);
      sound.stop(.04,now + p.release - .04);
    },
  };
}

// One finite strip of filtered noise. Only another pointer move can extend it.
const fur = new WeakMap<BaseAudioContext,AudioBuffer>();
function texture(ctx: BaseAudioContext) {
  let buffer = fur.get(ctx);
  if (!buffer) {
    buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 2.5), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let a = 0, b = 0, c = 0;
    for (let i = 0; i < data.length; i++) {
      const w = Math.random() * 2 - 1;
      a = .985 * a + .045 * w;
      b = .930 * b + .070 * w;
      c = .780 * c + .095 * w;
      data[i] = .65 * (a + b + c);
    }
    fur.set(ctx,buffer);
  }
  return buffer;
}

export function startBrush(sound: Sound, at = sound.ctx.currentTime) {
  const ctx = sound.ctx;
  const src = ctx.createBufferSource();
  src.buffer = texture(ctx);
  const band = filter(ctx,'bandpass',680,.95);
  const amp = sound.output.gain;
  amp.value = 0;
  src.connect(band).connect(filter(ctx,'lowpass',1850)).connect(sound.output);
  sound.add(src);
  src.start(at);
  return {
    sound, until: at, limit: at + src.buffer.duration - .06,
    move(velocity: number, mode: Mode, now = ctx.currentTime) {
      const p = purrModes[mode], v = Math.min(1, Math.max(0, velocity));
      band.frequency.setTargetAtTime(p.brush * (.78 + .55 * v),now,.04);
      amp.cancelAndHoldAtTime(now);
      amp.setTargetAtTime(p.friction * v,now,.022);
      this.until = now + .055;
      sound.stop(.033,now + .022);
    },
  };
}
