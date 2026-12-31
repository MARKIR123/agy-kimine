import { DEFAULT_VOICE, type VoiceSettings } from '../../shared/voice.js';
import { gain, ramp, Sound } from './graph.js';
import { decodePurr, startBrush, startPurr, type Mode } from './purr.js';
import { speak } from './voice.js';

export interface SfxOptions {
  createContext?: () => AudioContext | null;
  random?: () => number;
  volume?: number;
  muted?: boolean;
}

const DEFAULT_VOLUME = .5;
const STEP_DURATION_SEC = 0.046;
const STEP_TONE_GAIN = 0.075;
const STEP_NOISE_GAIN = 0.095;

const THUD_BASE_START_HZ = 128;
const THUD_START_SCALE_HZ = 36;
const THUD_BASE_END_HZ = 48;
const THUD_END_SCALE_HZ = 8;
const THUD_TONE_GAIN = 0.26;
const THUD_KNOCK_GAIN = 0.055;
const THUD_NOISE_GAIN = 0.115;

const DIZZY_NOTES = [
  { startHz: 510, endHz: 435, startOffset: 0, duration: 0.118, gain: 0.145 },
  { startHz: 392, endHz: 298, startOffset: 0.132, duration: 0.135, gain: 0.125 },
] as const;
const DIZZY_ATTACK_SEC = 0.008;
const DIZZY_VIBRATO_HZ = 10.5;
const DIZZY_VIBRATO_DEPTH_HZ = 13;
const DIZZY_FILTER_HZ = 1450;
const DIZZY_FILTER_Q = 1.05;

const MIN_GAIN = 0.0001;

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_VOLUME;
  return Math.min(1, Math.max(0, value));
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalizeBufferRms(data: Float32Array, targetRms: number, maxPeak = 0.92): void {
  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    sumSq += v * v;
    const a = Math.abs(v);
    if (a > peak) peak = a;
  }
  if (sumSq <= 1e-12 || peak <= 1e-9) return;
  const scale = Math.min(targetRms / Math.sqrt(sumSq / data.length), maxPeak / peak);
  for (let i = 0; i < data.length; i++) {
    data[i] *= scale;
  }
}


export class Sfx {
  private readonly random: () => number;
  private ctx?: AudioContext;
  private masterGain?: GainNode;
  private voiceGain?: GainNode;
  private petGain?: GainNode;
  private softNoiseBuffer?: AudioBuffer;
  private volume: number;
  private muted: boolean;
  private dnd = false;
  private hasGesture = false;
  private sleeping = false;
  private active = 0;
  private stepParity: 0 | 1 = 0;
  private settings: VoiceSettings = DEFAULT_VOICE;
  private speech?: Sound;
  private readonly petSounds = new Set<Sound>();
  private purring?: ReturnType<typeof startPurr>;
  private brush?: ReturnType<typeof startBrush>;
  private buffers: Partial<Record<Mode,Promise<AudioBuffer | null>>> = {};
  private wanted?: Mode;
  private level = 0;

  constructor(private readonly opts: SfxOptions = {}) {
    this.random = opts.random ?? Math.random;
    this.volume = clampUnit(opts.volume ?? DEFAULT_VOLUME);
    this.muted = Boolean(opts.muted);
  }

  unlock() { this.hasGesture = true; }

  setVolume(volume: number) {
    this.volume = clampUnit(volume);
    this.syncMasterGain();
  }
  setMuted(muted: boolean) {
    this.muted = muted;
    this.syncMasterGain();
  }
  setDnd(dnd: boolean) {
    this.dnd = dnd;
    this.syncMasterGain();
  }
  setVoice(next: VoiceSettings) {
    if (this.settings.voice !== next.voice || !next.voiceVolume) this.stopSpeech();
    this.settings = next;
    if (this.ctx) {
      ramp(this.voiceGain!.gain,next.voiceVolume,this.ctx.currentTime);
      ramp(this.petGain!.gain,next.purrEnabled ? next.purrVolume : 0,this.ctx.currentTime);
    }
    if (!next.purrEnabled || !next.purrVolume) this.stopPet();
  }

  private isSilenced() { return this.muted || this.dnd || !this.volume; }
  private syncMasterGain() {
    if (this.ctx) ramp(this.masterGain!.gain,this.isSilenced() ? 0 : this.volume,this.ctx.currentTime);
    if (this.isSilenced()) {
      this.stopSpeech();
      this.stopPet();
    }
  }

  // A gesture alone never opens an audio device. Suspend on the final ended
  // event, including the last source in a crossfade. No idle timer.
  private acquirePlayableContext() {
    if (!this.ctx) {
      try {
        const ctx = this.opts.createContext ? this.opts.createContext() : new AudioContext();
        if (!ctx) return;
        this.ctx = ctx;
        this.masterGain = gain(ctx,this.volume);
        this.voiceGain = gain(ctx,this.settings.voiceVolume);
        this.petGain = gain(ctx,this.settings.purrEnabled ? this.settings.purrVolume : 0);
        this.voiceGain.connect(this.masterGain);
        this.petGain.connect(this.masterGain);
        this.masterGain.connect(ctx.destination);
      } catch { return; }
    }
    const ctx = this.ctx;
    if (ctx.state === 'closed') return;
    if (this.sleeping || ctx.state === 'suspended') {
      if (!this.sleeping && !this.hasGesture) return;
      this.sleeping = false;
      void ctx.resume().catch(() => {});
    }
    return { ctx, master: this.masterGain! };
  }

  private finish() {
    if (!--this.active && this.ctx && this.ctx.state !== 'closed') {
      this.sleeping = true;
      void this.ctx.suspend().catch(() => {});
    }
  }

  private track(bus: GainNode) {
    this.active++;
    const sound = new Sound(this.ctx!,bus,() => {
      if (sound === this.speech) this.speech = undefined;
      if (sound === this.brush?.sound) this.brush = undefined;
      this.petSounds.delete(sound);
      this.finish();
    });
    if (bus === this.petGain) this.petSounds.add(sound);
    return sound;
  }

  private nextVoiceAt = 0;
  stopSpeech() {
    if (!this.speech) return;
    this.speech.stop();
    this.nextVoiceAt = this.speech.ctx.currentTime + .006;
    this.speech = undefined;
  }
  say(text: string, thought = false) {
    this.stopSpeech();
    const {voice,voiceVolume} = this.settings;
    if (this.isSilenced() || !voiceVolume || voice === 'off' || !text.trim()) return;
    const ready = this.acquirePlayableContext();
    if (!ready) return;
    const sound = this.track(this.voiceGain!);
    const notes = speak(sound,text,voice,thought,'kimine',Math.max(ready.ctx.currentTime,this.nextVoiceAt));
    if (notes) {
      this.speech = sound;
      return notes;
    }
    sound.output.disconnect();
    this.finish();
  }

  private stopPet() {
    this.wanted = this.purring = this.brush = undefined;
    for (const sound of this.petSounds) sound.stop();
  }
  private canPet() {
    return !this.isSilenced() && this.settings.purrEnabled && this.settings.purrVolume > 0;
  }
  rub(velocity: number, asleep = false) {
    if (!(velocity > 0) || !this.canPet()) return;
    const ready = this.acquirePlayableContext();
    if (!ready) return;
    const now = ready.ctx.currentTime;
    if (!this.brush || now >= this.brush.until || now >= this.brush.limit) {
      this.brush = startBrush(this.track(this.petGain!),now);
    }
    this.brush.move(velocity,asleep ? 'asleep' : 'awake',now);
  }
  purr(on: boolean, level = 1, asleep = false) {
    if (!on || !this.canPet()) {
      if (this.wanted) {
        this.wanted = undefined;
        this.purring?.release();
        this.purring = undefined;
      }
      return;
    }
    const mode = asleep ? 'asleep' : 'awake';
    this.level = clampUnit(level);
    if (this.wanted === mode) {
      if (this.purring?.mode === mode) this.purring.level(this.level);
      return;
    }
    const ready = this.acquirePlayableContext();
    if (!ready) return;
    this.wanted = mode;
    const {ctx} = ready;
    this.active++;
    const buffer = this.buffers[mode] ??= decodePurr(ctx,mode);
    void buffer.then(data => {
      if (this.wanted === mode && this.purring?.mode !== mode && this.ctx === ctx) {
        this.purring?.release();
        this.purring = undefined;
        if (data) {
          this.purring = startPurr(this.track(this.petGain!),data,mode);
          this.purring.level(this.level);
        }
      }
      this.finish();
    });
  }

  step(): boolean {
    if (this.isSilenced()) return false;
    const ready = this.acquirePlayableContext();
    if (!ready) return false;
    const { ctx, master } = ready;

    const t0 = ctx.currentTime;
    const right = this.stepParity === 1;
    this.stepParity = right ? 0 : 1;
    const pitchVar = 1 + (this.random() * 2 - 1) * 0.065;
    const levelVar = 0.9 + this.random() * 0.18;

    const noiseCutoff = (right ? 425 : 365) * pitchVar;
    const toneStartHz = (right ? 172 : 154) * pitchVar;
    const toneEndHz = (right ? 86 : 76) * pitchVar;

    // 1. Plush indoor paw-pad tap (soft bandpass pink noise)
    const noise = ctx.createBufferSource();
    noise.buffer = this.getSoftNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(noiseCutoff, t0);
    filter.Q.setValueAtTime(0.85, t0);
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(MIN_GAIN, t0);
    noiseGain.gain.linearRampToValueAtTime(STEP_NOISE_GAIN * levelVar, t0 + 0.004);
    noiseGain.gain.exponentialRampToValueAtTime(MIN_GAIN, t0 + STEP_DURATION_SEC);

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(master);
    this.active++;
    noise.onended = () => {
      this.finish();
      noise.disconnect();
      filter.disconnect();
      noiseGain.disconnect();
    };
    noise.start(t0);
    noise.stop(t0 + STEP_DURATION_SEC + 0.008);

    // 2. Soft low sine cushion thump
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(toneStartHz, t0);
    osc.frequency.exponentialRampToValueAtTime(toneEndHz, t0 + STEP_DURATION_SEC * 0.8);
    const toneGain = ctx.createGain();
    toneGain.gain.setValueAtTime(MIN_GAIN, t0);
    toneGain.gain.linearRampToValueAtTime(STEP_TONE_GAIN * levelVar, t0 + 0.003);
    toneGain.gain.exponentialRampToValueAtTime(MIN_GAIN, t0 + STEP_DURATION_SEC);

    osc.connect(toneGain);
    toneGain.connect(master);
    this.active++;
    osc.onended = () => {
      this.finish();
      osc.disconnect();
      toneGain.disconnect();
    };
    osc.start(t0);
    osc.stop(t0 + STEP_DURATION_SEC + 0.008);
    return true;
  }

  thud(strength: number): boolean {
    const s = Math.min(1, Math.max(0, Number.isFinite(strength) ? strength : 0));
    if (s <= 0 || this.isSilenced()) return false;

    const ready = this.acquirePlayableContext();
    if (!ready) return false;
    const { ctx, master } = ready;

    const t0 = ctx.currentTime;
    const startHz = THUD_BASE_START_HZ + THUD_START_SCALE_HZ * s;
    const endHz = THUD_BASE_END_HZ + THUD_END_SCALE_HZ * s;
    const glideSec = 0.11 + 0.045 * s;
    const tailSec = glideSec + 0.035;

    // 1. Warm cushioned body thump
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startHz, t0);
    osc.frequency.exponentialRampToValueAtTime(endHz, t0 + glideSec);

    const bodyFilter = ctx.createBiquadFilter();
    bodyFilter.type = 'lowpass';
    bodyFilter.frequency.setValueAtTime(260 + 210 * s, t0);
    bodyFilter.Q.setValueAtTime(0.75, t0);

    const toneGain = ctx.createGain();
    const peakTone = THUD_TONE_GAIN * Math.pow(s, 0.92);
    toneGain.gain.setValueAtTime(MIN_GAIN, t0);
    toneGain.gain.linearRampToValueAtTime(peakTone, t0 + 0.005);
    toneGain.gain.exponentialRampToValueAtTime(MIN_GAIN, t0 + tailSec);

    osc.connect(bodyFilter);
    bodyFilter.connect(toneGain);
    toneGain.connect(master);
    this.active++;
    osc.onended = () => {
      this.finish();
      osc.disconnect();
      bodyFilter.disconnect();
      toneGain.disconnect();
    };
    osc.start(t0);
    osc.stop(t0 + tailSec + 0.01);

    // 2. Soft wood-desk resonance transient
    const knock = ctx.createOscillator();
    knock.type = 'triangle';
    knock.frequency.setValueAtTime(192 + 34 * s, t0);
    knock.frequency.exponentialRampToValueAtTime(118, t0 + 0.032);
    const knockFilter = ctx.createBiquadFilter();
    knockFilter.type = 'lowpass';
    knockFilter.frequency.setValueAtTime(420 + 240 * s, t0);
    knockFilter.Q.setValueAtTime(0.9, t0);
    const knockGain = ctx.createGain();
    knockGain.gain.setValueAtTime(MIN_GAIN, t0);
    knockGain.gain.linearRampToValueAtTime(THUD_KNOCK_GAIN * s, t0 + 0.003);
    knockGain.gain.exponentialRampToValueAtTime(MIN_GAIN, t0 + 0.038);

    knock.connect(knockFilter);
    knockFilter.connect(knockGain);
    knockGain.connect(master);
    this.active++;
    knock.onended = () => {
      this.finish();
      knock.disconnect();
      knockFilter.disconnect();
      knockGain.disconnect();
    };
    knock.start(t0);
    knock.stop(t0 + 0.045);

    // 3. Soft lowpass-filtered pink contact puff
    const noiseDur = 0.044 + 0.026 * s;
    const noise = ctx.createBufferSource();
    noise.buffer = this.getSoftNoiseBuffer(ctx);
    const noiseFilter = ctx.createBiquadFilter();
    noiseFilter.type = 'lowpass';
    noiseFilter.frequency.setValueAtTime(380 + 380 * s, t0);
    noiseFilter.Q.setValueAtTime(0.7, t0);
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(MIN_GAIN, t0);
    noiseGain.gain.linearRampToValueAtTime(THUD_NOISE_GAIN * Math.pow(s, 1.08), t0 + 0.004);
    noiseGain.gain.exponentialRampToValueAtTime(MIN_GAIN, t0 + noiseDur);

    noise.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(master);
    this.active++;
    noise.onended = () => {
      this.finish();
      noise.disconnect();
      noiseFilter.disconnect();
      noiseGain.disconnect();
    };
    noise.start(t0);
    noise.stop(t0 + noiseDur + 0.008);
    return true;
  }

  dizzy(): boolean {
    if (this.isSilenced()) return false;
    const ready = this.acquirePlayableContext();
    if (!ready) return false;
    const { ctx, master } = ready;

    const t0 = ctx.currentTime;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(DIZZY_FILTER_HZ, t0);
    filter.Q.setValueAtTime(DIZZY_FILTER_Q, t0);
    filter.connect(master);

    const vib = ctx.createOscillator();
    vib.type = 'sine';
    vib.frequency.setValueAtTime(DIZZY_VIBRATO_HZ, t0);
    const vibDepth = ctx.createGain();
    vibDepth.gain.setValueAtTime(DIZZY_VIBRATO_DEPTH_HZ, t0);
    vib.connect(vibDepth);

    const lastNote = DIZZY_NOTES[DIZZY_NOTES.length - 1];
    const totalEnd = t0 + lastNote.startOffset + lastNote.duration + 0.02;

    DIZZY_NOTES.forEach((note, idx) => {
      const startAt = t0 + note.startOffset;
      const endAt = startAt + note.duration;

      const osc = ctx.createOscillator();
      const env = ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(note.startHz, startAt);
      osc.frequency.exponentialRampToValueAtTime(note.endHz, endAt);
      vibDepth.connect(osc.frequency);

      env.gain.setValueAtTime(MIN_GAIN, startAt);
      env.gain.linearRampToValueAtTime(note.gain, startAt + DIZZY_ATTACK_SEC);
      env.gain.exponentialRampToValueAtTime(MIN_GAIN, endAt);

      osc.connect(env);
      env.connect(filter);
      this.active++;
      osc.onended = () => {
        this.finish();
        osc.disconnect();
        env.disconnect();
        if (idx === DIZZY_NOTES.length - 1) {
          vib.disconnect();
          vibDepth.disconnect();
          filter.disconnect();
        }
      };
      osc.start(startAt);
      osc.stop(endAt + 0.01);
    });

    vib.start(t0);
    vib.stop(totalEnd);
    return true;
  }

  dispose() {
    this.wanted = undefined;
    void this.ctx?.close().catch(() => {});
    this.ctx = undefined;
  }

  private getSoftNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.softNoiseBuffer) return this.softNoiseBuffer;
    const sampleRate = Math.max(8000, ctx.sampleRate || 44100);
    const length = Math.max(1, Math.floor(sampleRate * 1.0));
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    const rng = mulberry32(0x1f2e3d4c);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = rng() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.963 * b1 + white * 0.2965164;
      b2 = 0.57 * b2 + white * 1.0526913;
      data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.18;
    }
    normalizeBufferRms(data, 0.28, 0.92);
    this.softNoiseBuffer = buffer;
    return buffer;
  }
}
