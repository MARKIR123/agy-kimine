import purrOggDataUrl from './purr.ogg?inline';

export interface SfxAudioParam {
  value: number;
  setValueAtTime(value: number, startTime: number): unknown;
  linearRampToValueAtTime(value: number, endTime: number): unknown;
  exponentialRampToValueAtTime(value: number, endTime: number): unknown;
  cancelScheduledValues(cancelTime: number): unknown;
}

export interface SfxAudioNode {
  connect(destination: SfxAudioNode | SfxAudioParam): unknown;
  disconnect(): void;
}

export interface SfxGainNode extends SfxAudioNode {
  readonly gain: SfxAudioParam;
}

export interface SfxOscillatorNode extends SfxAudioNode {
  type: OscillatorType;
  readonly frequency: SfxAudioParam;
  onended: (() => void) | null;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface SfxBiquadFilterNode extends SfxAudioNode {
  type: BiquadFilterType;
  readonly frequency: SfxAudioParam;
  readonly Q: SfxAudioParam;
}

export interface SfxAudioBuffer {
  readonly length: number;
  readonly sampleRate: number;
  readonly numberOfChannels: number;
  getChannelData(channel: number): Float32Array;
}

export interface SfxBufferSourceNode extends SfxAudioNode {
  buffer: SfxAudioBuffer | null;
  loop: boolean;
  readonly playbackRate?: SfxAudioParam;
  onended: (() => void) | null;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface SfxAudioContext {
  readonly state: AudioContextState;
  readonly currentTime: number;
  readonly sampleRate: number;
  readonly destination: SfxAudioNode | unknown;
  createGain(): SfxGainNode;
  createOscillator(): SfxOscillatorNode;
  createBiquadFilter(): SfxBiquadFilterNode;
  createBufferSource(): SfxBufferSourceNode;
  createBuffer(
    numberOfChannels: number,
    length: number,
    sampleRate: number,
  ): SfxAudioBuffer;
  decodeAudioData?(audioData: ArrayBuffer): Promise<SfxAudioBuffer>;
  resume(): Promise<void>;
  close?(): Promise<void>;
}

export interface SfxOptions {
  createContext?: () => SfxAudioContext | null;
  now?: () => number;
  random?: () => number;
  volume?: number;
  muted?: boolean;
  purrDataUrl?: string;
}

export interface BlipOptions {
  baseFreq?: number;
  durationMs?: number;
}

const DEFAULT_VOLUME = 0.5;

const BLIP_BASE_FREQ_HZ = 620;
const BLIP_PITCH_SPREAD = 0.08;
const BLIP_DURATION_MS = 48;
const BLIP_ATTACK_SEC = 0.004;
const BLIP_THROTTLE_MS = 45;
const BLIP_PEAK_GAIN = 0.14;
const BLIP_FILTER_HZ = 2100;
const BLIP_FILTER_Q = 0.85;

const STEP_DURATION_SEC = 0.046;
const STEP_TONE_GAIN = 0.075;
const STEP_NOISE_GAIN = 0.095;

// Real cat purr loop (Wikimedia Commons File:Whiskers' purr edit.ogg, Public Domain)
const PURR_PEAK_GAIN = 0.44;
const PURR_GAIN_EXP = 1.25;
const PURR_CUTOFF_MIN_HZ = 850;
const PURR_CUTOFF_SPAN_HZ = 4650;
const PURR_CUTOFF_EXP = 0.85;
const PURR_FILTER_Q = 0.7;
const PURR_FADE_IN_SEC = 0.4;
const PURR_FADE_OUT_SEC = 0.8;
const PURR_LEVEL_RAMP_SEC = 0.085;
// Gentle ±3% playback-rate drift with period coprime to the 6.75s loop so long purrs never sound repetitive
const PURR_RATE_DRIFT_DEPTH = 0.03;
const PURR_RATE_DRIFT_PERIOD_SEC = 21.3;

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

interface ActivePurr {
  level: number;
  src: SfxBufferSourceNode;
  rateLfo: SfxOscillatorNode | null;
  lpFilter: SfxBiquadFilterNode;
  levelGain: SfxGainNode;
  fadeGain: SfxGainNode;
  fadeStartAt: number;
  fadeStartVal: number;
  fadeTargetVal: number;
  fadeDurationSec: number;
  fadingOut: boolean;
  stopTimer: ReturnType<typeof setTimeout> | null;
  nodes: SfxAudioNode[];
}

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

function defaultCreateContext(): SfxAudioContext | null {
  if (typeof window === 'undefined') return null;
  const ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!ctor) return null;
  try {
    return new ctor() as unknown as SfxAudioContext;
  } catch {
    return null;
  }
}

export class Sfx {
  private readonly createContext: () => SfxAudioContext | null;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly purrDataUrl: string;

  private ctx: SfxAudioContext | null = null;
  private masterGain: SfxGainNode | null = null;
  private softNoiseBuffer: SfxAudioBuffer | null = null;
  private decodedPurrBuffer: SfxAudioBuffer | null = null;
  private purrDecodePromise: Promise<SfxAudioBuffer | null> | null = null;
  private purrDecodeFailed = false;
  private activePurr: ActivePurr | null = null;
  private purrWanted = false;
  private purrWantedLevel = 0;

  private volume: number;
  private muted: boolean;
  private dnd = false;
  private hasGesture = false;
  private lastBlipAt = -Infinity;
  private stepParity: 0 | 1 = 0;

  constructor(opts: SfxOptions = {}) {
    this.createContext = opts.createContext ?? defaultCreateContext;
    this.now = opts.now ?? (() => performance.now());
    this.random = opts.random ?? Math.random;
    this.purrDataUrl = opts.purrDataUrl ?? purrOggDataUrl;
    this.volume = clampUnit(opts.volume ?? DEFAULT_VOLUME);
    this.muted = Boolean(opts.muted);
  }

  get currentVolume(): number {
    return this.volume;
  }

  get isMuted(): boolean {
    return this.muted;
  }

  get isDnd(): boolean {
    return this.dnd;
  }

  unlock(): void {
    this.hasGesture = true;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  }

  setVolume(volume: number): void {
    this.volume = clampUnit(volume);
    this.syncMasterGain();
    if (this.isSilenced()) {
      this.forceStopPurr();
    }
  }

  setMuted(muted: boolean): void {
    this.muted = Boolean(muted);
    this.syncMasterGain();
    if (this.isSilenced()) {
      this.forceStopPurr();
    }
  }

  setDnd(dnd: boolean): void {
    this.dnd = Boolean(dnd);
    this.syncMasterGain();
    if (this.dnd) {
      this.forceStopPurr();
    }
  }

  blip(opts?: BlipOptions): boolean {
    if (this.isSilenced()) return false;
    const nowMs = this.now();
    if (nowMs - this.lastBlipAt < BLIP_THROTTLE_MS) {
      return false;
    }

    const ready = this.acquirePlayableContext();
    if (!ready) return false;
    const { ctx, master } = ready;

    this.lastBlipAt = nowMs;

    const baseFreq = opts?.baseFreq ?? BLIP_BASE_FREQ_HZ;
    const durationSec = Math.max(
      0.032,
      Math.min(0.08, (opts?.durationMs ?? BLIP_DURATION_MS) / 1000),
    );
    const jitter = 1 + (this.random() * 2 - 1) * BLIP_PITCH_SPREAD;
    const freq = baseFreq * jitter;
    const t0 = ctx.currentTime;

    // Warm filtered triangle with a gentle upward bubble pop
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const env = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq * 0.92, t0);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.07, t0 + durationSec * 0.52);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.01, t0 + durationSec);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(BLIP_FILTER_HZ, t0);
    filter.Q.setValueAtTime(BLIP_FILTER_Q, t0);

    env.gain.setValueAtTime(MIN_GAIN, t0);
    env.gain.linearRampToValueAtTime(BLIP_PEAK_GAIN, t0 + BLIP_ATTACK_SEC);
    env.gain.exponentialRampToValueAtTime(MIN_GAIN, t0 + durationSec);

    osc.connect(filter);
    filter.connect(env);
    env.connect(master);
    osc.onended = () => {
      osc.disconnect();
      filter.disconnect();
      env.disconnect();
    };
    osc.start(t0);
    osc.stop(t0 + durationSec + 0.008);
    return true;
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
    noise.onended = () => {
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
    osc.onended = () => {
      osc.disconnect();
      toneGain.disconnect();
    };
    osc.start(t0);
    osc.stop(t0 + STEP_DURATION_SEC + 0.008);
    return true;
  }

  purr(on: boolean, level = 1): void {
    const clampedLevel = clampUnit(level);
    if (!on || clampedLevel <= 0 || this.isSilenced()) {
      this.purrWanted = false;
      this.purrWantedLevel = 0;
      if (this.isSilenced()) {
        this.forceStopPurr();
      } else {
        this.fadeOutPurr();
      }
      return;
    }

    this.purrWanted = true;
    this.purrWantedLevel = clampedLevel;

    // If a purr instance already exists (playing OR fading out), reuse it smoothly so rapid re-petting never stacks
    if (this.activePurr && this.ctx) {
      const t0 = this.ctx.currentTime;
      if (this.activePurr.fadingOut) {
        this.resumeFadingPurr(this.activePurr, t0);
      }
      if (Math.abs(this.activePurr.level - clampedLevel) > 1e-4) {
        this.activePurr.level = clampedLevel;
        this.applyPurrLevel(this.activePurr, clampedLevel, t0, PURR_LEVEL_RAMP_SEC);
      }
      return;
    }

    const ready = this.acquirePlayableContext();
    if (!ready) return;
    const { ctx, master } = ready;

    if (this.decodedPurrBuffer) {
      this.startPurrSource(ctx, master, this.decodedPurrBuffer, clampedLevel);
      return;
    }

    if (this.purrDecodeFailed || typeof ctx.decodeAudioData !== 'function') {
      return;
    }

    if (!this.purrDecodePromise) {
      this.purrDecodePromise = this.decodePurrAudio(ctx);
      void this.purrDecodePromise.then((buffer) => {
        if (!buffer) return;
        if (!this.purrWanted || this.isSilenced() || this.purrWantedLevel <= 0) return;
        if (this.ctx !== ctx || !this.masterGain || ctx.state === 'closed') return;
        if (this.activePurr) {
          if (this.activePurr.fadingOut) {
            this.resumeFadingPurr(this.activePurr, ctx.currentTime);
          }
          if (Math.abs(this.activePurr.level - this.purrWantedLevel) > 1e-4) {
            this.activePurr.level = this.purrWantedLevel;
            this.applyPurrLevel(this.activePurr, this.purrWantedLevel, ctx.currentTime, PURR_LEVEL_RAMP_SEC);
          }
          return;
        }
        this.startPurrSource(ctx, this.masterGain, buffer, this.purrWantedLevel);
      });
    }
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
    osc.onended = () => {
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
    knock.onended = () => {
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
    noise.onended = () => {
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
      osc.onended = () => {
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

  dispose(): void {
    this.purrWanted = false;
    this.purrWantedLevel = 0;
    this.forceStopPurr();
    if (this.ctx?.close) {
      void this.ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.masterGain = null;
    this.softNoiseBuffer = null;
    this.decodedPurrBuffer = null;
    this.purrDecodePromise = null;
    this.purrDecodeFailed = false;
  }

  private async decodePurrAudio(ctx: SfxAudioContext): Promise<SfxAudioBuffer | null> {
    if (typeof ctx.decodeAudioData !== 'function') {
      this.purrDecodeFailed = true;
      return null;
    }
    const bytes = decodeDataUrlToArrayBuffer(this.purrDataUrl);
    if (!bytes) {
      this.purrDecodeFailed = true;
      return null;
    }
    try {
      const buffer = await ctx.decodeAudioData(bytes);
      if (this.ctx === ctx) {
        this.decodedPurrBuffer = buffer;
      }
      return buffer;
    } catch {
      if (this.ctx === ctx) {
        this.purrDecodeFailed = true;
      }
      return null;
    } finally {
      if (this.ctx === ctx) {
        this.purrDecodePromise = null;
      }
    }
  }

  private startPurrSource(
    ctx: SfxAudioContext,
    master: SfxGainNode,
    buffer: SfxAudioBuffer,
    level: number,
  ): void {
    const t0 = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;

    const nodes: SfxAudioNode[] = [src];
    let rateLfo: SfxOscillatorNode | null = null;
    if (src.playbackRate) {
      src.playbackRate.setValueAtTime(1, t0);
      rateLfo = ctx.createOscillator();
      rateLfo.type = 'sine';
      rateLfo.frequency.setValueAtTime(1 / PURR_RATE_DRIFT_PERIOD_SEC, t0);
      const rateDepth = ctx.createGain();
      rateDepth.gain.setValueAtTime(PURR_RATE_DRIFT_DEPTH, t0);
      rateLfo.connect(rateDepth);
      rateDepth.connect(src.playbackRate);
      nodes.push(rateLfo, rateDepth);
    }

    const lpFilter = ctx.createBiquadFilter();
    lpFilter.type = 'lowpass';
    lpFilter.Q.setValueAtTime(PURR_FILTER_Q, t0);

    const levelGain = ctx.createGain();
    const fadeGain = ctx.createGain();
    fadeGain.gain.setValueAtTime(MIN_GAIN, t0);
    fadeGain.gain.linearRampToValueAtTime(1, t0 + PURR_FADE_IN_SEC);

    nodes.push(lpFilter, levelGain, fadeGain);

    src.connect(lpFilter);
    lpFilter.connect(levelGain);
    levelGain.connect(fadeGain);
    fadeGain.connect(master);

    const active: ActivePurr = {
      level,
      src,
      rateLfo,
      lpFilter,
      levelGain,
      fadeGain,
      fadeStartAt: t0,
      fadeStartVal: MIN_GAIN,
      fadeTargetVal: 1,
      fadeDurationSec: PURR_FADE_IN_SEC,
      fadingOut: false,
      stopTimer: null,
      nodes,
    };

    this.applyPurrLevel(active, level, t0, 0);

    src.start(t0);
    rateLfo?.start(t0);
    this.activePurr = active;
  }

  private getInterpolatedFade(purr: ActivePurr, nowSec: number): number {
    if (purr.fadeDurationSec <= 0) return purr.fadeTargetVal;
    const u = Math.max(0, Math.min(1, (nowSec - purr.fadeStartAt) / purr.fadeDurationSec));
    const val = purr.fadeStartVal + (purr.fadeTargetVal - purr.fadeStartVal) * u;
    return Math.max(MIN_GAIN, Math.min(1, val));
  }

  private applyPurrLevel(
    purr: ActivePurr,
    level: number,
    nowSec: number,
    rampSec: number,
  ): void {
    const targetGain = Math.max(MIN_GAIN, PURR_PEAK_GAIN * Math.pow(level, PURR_GAIN_EXP));
    const targetCutoff = PURR_CUTOFF_MIN_HZ + PURR_CUTOFF_SPAN_HZ * Math.pow(level, PURR_CUTOFF_EXP);

    if (rampSec <= 0) {
      purr.levelGain.gain.setValueAtTime(targetGain, nowSec);
      purr.lpFilter.frequency.setValueAtTime(targetCutoff, nowSec);
      return;
    }

    const endAt = nowSec + rampSec;
    purr.levelGain.gain.linearRampToValueAtTime(targetGain, endAt);
    purr.lpFilter.frequency.linearRampToValueAtTime(targetCutoff, endAt);
  }

  private resumeFadingPurr(purr: ActivePurr, nowSec: number): void {
    if (purr.stopTimer !== null) {
      clearTimeout(purr.stopTimer);
      purr.stopTimer = null;
    }
    const currentVal = this.getInterpolatedFade(purr, nowSec);
    const remainingSec = Math.max(0.05, PURR_FADE_IN_SEC * (1 - currentVal));
    purr.fadeGain.gain.cancelScheduledValues(nowSec);
    purr.fadeGain.gain.setValueAtTime(currentVal, nowSec);
    purr.fadeGain.gain.linearRampToValueAtTime(1, nowSec + remainingSec);
    purr.fadeStartAt = nowSec;
    purr.fadeStartVal = currentVal;
    purr.fadeTargetVal = 1;
    purr.fadeDurationSec = remainingSec;
    purr.fadingOut = false;
  }

  private fadeOutPurr(): void {
    const purr = this.activePurr;
    if (!purr || !this.ctx || purr.fadingOut) return;

    const t0 = this.ctx.currentTime;
    const currentVal = this.getInterpolatedFade(purr, t0);
    const fadeOutSec = Math.max(0.05, PURR_FADE_OUT_SEC * currentVal);

    purr.fadeGain.gain.cancelScheduledValues(t0);
    purr.fadeGain.gain.setValueAtTime(currentVal, t0);
    purr.fadeGain.gain.linearRampToValueAtTime(MIN_GAIN, t0 + fadeOutSec);
    purr.fadeStartAt = t0;
    purr.fadeStartVal = currentVal;
    purr.fadeTargetVal = MIN_GAIN;
    purr.fadeDurationSec = fadeOutSec;
    purr.fadingOut = true;

    // Defer calling src.stop() until fade-out completes so rapid re-petting can rescue the same source seamlessly
    purr.stopTimer = setTimeout(() => {
      purr.stopTimer = null;
      if (this.activePurr !== purr || !purr.fadingOut) return;
      this.activePurr = null;
      this.stopAndDisconnectPurr(purr, this.ctx?.currentTime ?? t0 + fadeOutSec);
    }, Math.ceil(fadeOutSec * 1000) + 40);
  }

  private forceStopPurr(): void {
    const purr = this.activePurr;
    if (!purr) return;
    this.activePurr = null;
    if (purr.stopTimer !== null) {
      clearTimeout(purr.stopTimer);
      purr.stopTimer = null;
    }
    const nowSec = this.ctx?.currentTime ?? 0;
    purr.fadeGain.gain.cancelScheduledValues(nowSec);
    purr.fadeGain.gain.setValueAtTime(MIN_GAIN, nowSec);
    this.stopAndDisconnectPurr(purr, nowSec + 0.01);
  }

  private stopAndDisconnectPurr(purr: ActivePurr, stopAt: number): void {
    purr.src.onended = () => {
      for (const node of purr.nodes) {
        node.disconnect();
      }
    };
    try {
      purr.src.stop(stopAt);
    } catch {
      // Source may already be stopped
    }
    try {
      purr.rateLfo?.stop(stopAt);
    } catch {
      // Oscillator may already be stopped
    }
  }

  private isSilenced(): boolean {
    return this.muted || this.dnd || this.volume <= 0;
  }

  private effectiveGain(): number {
    return this.muted || this.dnd ? 0 : this.volume;
  }

  private syncMasterGain(): void {
    if (!this.masterGain) return;
    this.masterGain.gain.value = this.effectiveGain();
  }

  private ensureContext(): SfxAudioContext | null {
    if (this.ctx) return this.ctx;
    const created = this.createContext();
    if (!created) return null;
    this.ctx = created;
    this.masterGain = created.createGain();
    this.masterGain.gain.value = this.effectiveGain();
    this.masterGain.connect(created.destination as SfxAudioNode);
    return created;
  }

  private acquirePlayableContext(): { ctx: SfxAudioContext; master: SfxGainNode } | null {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return null;
    if (ctx.state === 'suspended') {
      if (!this.hasGesture) {
        return null;
      }
      void ctx.resume().catch(() => {});
    }
    if (ctx.state === 'closed') {
      return null;
    }
    return { ctx, master: this.masterGain };
  }

  private getSoftNoiseBuffer(ctx: SfxAudioContext): SfxAudioBuffer {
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
