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
  resume(): Promise<void>;
  close?(): Promise<void>;
}

export interface SfxOptions {
  createContext?: () => SfxAudioContext | null;
  now?: () => number;
  random?: () => number;
  volume?: number;
  muted?: boolean;
}

export interface BlipOptions {
  baseFreq?: number;
  durationMs?: number;
}

const DEFAULT_VOLUME = 0.5;
const BLIP_BASE_FREQ_HZ = 620;
const BLIP_PITCH_SPREAD = 0.08;
const BLIP_DURATION_MS = 40;
const BLIP_ATTACK_SEC = 0.005;
const BLIP_DECAY_SEC = 0.020;
const BLIP_THROTTLE_MS = 45;
const BLIP_PEAK_GAIN = 0.16;

const STEP_DURATION_SEC = 0.040;
const STEP_TONE_FREQ_HZ = 120;
const STEP_NOISE_CUTOFF_HZ = 500;
const STEP_TONE_GAIN = 0.09;
const STEP_NOISE_GAIN = 0.07;

const PURR_CARRIER_HZ = 55;
const PURR_AM_HZ = 25;
const PURR_BREATH_PERIOD_SEC = 1.6;
const PURR_NOISE_CUTOFF_HZ = 260;
const PURR_NOISE_GAIN = 0.08;
const PURR_PEAK_GAIN = 0.22;
const PURR_FADE_SEC = 0.2;

const THUD_START_HZ = 180;
const THUD_END_HZ = 60;
const THUD_GLIDE_SEC = 0.12;
const THUD_TONE_GAIN = 0.32;
const THUD_NOISE_SEC = 0.045;
const THUD_NOISE_CUTOFF_HZ = 800;
const THUD_NOISE_GAIN = 0.14;

const DIZZY_NOTE_FREQS_HZ = [520, 370] as const;
const DIZZY_NOTE_DURATION_SEC = 0.075;
const DIZZY_NOTE_GAP_SEC = 0.015;
const DIZZY_ATTACK_SEC = 0.005;
const DIZZY_PEAK_GAIN = 0.16;

const MIN_GAIN = 0.0001;

interface ActivePurr {
  level: number;
  carrier: SfxOscillatorNode;
  amLfo: SfxOscillatorNode;
  breathLfo: SfxOscillatorNode;
  noise: SfxBufferSourceNode;
  envGain: SfxGainNode;
  nodes: SfxAudioNode[];
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_VOLUME;
  return Math.min(1, Math.max(0, value));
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

  private ctx: SfxAudioContext | null = null;
  private masterGain: SfxGainNode | null = null;
  private noiseBuffer: SfxAudioBuffer | null = null;
  private activePurr: ActivePurr | null = null;

  private volume: number;
  private muted: boolean;
  private dnd = false;
  private hasGesture = false;
  private lastBlipAt = -Infinity;

  constructor(opts: SfxOptions = {}) {
    this.createContext = opts.createContext ?? defaultCreateContext;
    this.now = opts.now ?? (() => performance.now());
    this.random = opts.random ?? Math.random;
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
      this.stopPurr();
    }
  }

  setMuted(muted: boolean): void {
    this.muted = Boolean(muted);
    this.syncMasterGain();
    if (this.isSilenced()) {
      this.stopPurr();
    }
  }

  setDnd(dnd: boolean): void {
    this.dnd = Boolean(dnd);
    this.syncMasterGain();
    if (this.dnd) {
      this.stopPurr();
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
    const durationSec = Math.max(0.035, Math.min(0.045, (opts?.durationMs ?? BLIP_DURATION_MS) / 1000));
    const jitter = 1 + (this.random() * 2 - 1) * BLIP_PITCH_SPREAD;
    const freq = baseFreq * jitter;
    const t0 = ctx.currentTime;

    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, t0);

    env.gain.setValueAtTime(MIN_GAIN, t0);
    env.gain.linearRampToValueAtTime(BLIP_PEAK_GAIN, t0 + BLIP_ATTACK_SEC);
    const decayStart = Math.max(t0 + BLIP_ATTACK_SEC, t0 + durationSec - BLIP_DECAY_SEC);
    env.gain.setValueAtTime(BLIP_PEAK_GAIN, decayStart);
    env.gain.linearRampToValueAtTime(MIN_GAIN, t0 + durationSec);

    osc.connect(env);
    env.connect(master);
    osc.onended = () => {
      osc.disconnect();
      env.disconnect();
    };
    osc.start(t0);
    osc.stop(t0 + durationSec + 0.005);
    return true;
  }

  step(): boolean {
    if (this.isSilenced()) return false;
    const ready = this.acquirePlayableContext();
    if (!ready) return false;
    const { ctx, master } = ready;

    const t0 = ctx.currentTime;

    // 1. Short lowpass-filtered noise tap
    const noise = ctx.createBufferSource();
    noise.buffer = this.getNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(STEP_NOISE_CUTOFF_HZ, t0);
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(MIN_GAIN, t0);
    noiseGain.gain.linearRampToValueAtTime(STEP_NOISE_GAIN, t0 + 0.003);
    noiseGain.gain.linearRampToValueAtTime(MIN_GAIN, t0 + STEP_DURATION_SEC);

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(master);
    noise.onended = () => {
      noise.disconnect();
      filter.disconnect();
      noiseGain.disconnect();
    };
    noise.start(t0);
    noise.stop(t0 + STEP_DURATION_SEC + 0.005);

    // 2. Soft 120 Hz triangle thump
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(STEP_TONE_FREQ_HZ, t0);
    const toneGain = ctx.createGain();
    toneGain.gain.setValueAtTime(MIN_GAIN, t0);
    toneGain.gain.linearRampToValueAtTime(STEP_TONE_GAIN, t0 + 0.003);
    toneGain.gain.linearRampToValueAtTime(MIN_GAIN, t0 + STEP_DURATION_SEC);

    osc.connect(toneGain);
    toneGain.connect(master);
    osc.onended = () => {
      osc.disconnect();
      toneGain.disconnect();
    };
    osc.start(t0);
    osc.stop(t0 + STEP_DURATION_SEC + 0.005);
    return true;
  }

  purr(on: boolean, level = 1): void {
    if (!on || this.isSilenced()) {
      this.stopPurr();
      return;
    }
    if (this.activePurr) {
      if (this.ctx && this.activePurr.level!==level) {
        this.activePurr.level = level;
        this.activePurr.envGain.gain.linearRampToValueAtTime(PURR_PEAK_GAIN*clampUnit(level), this.ctx.currentTime+.06);
      }
      return;
    }

    const ready = this.acquirePlayableContext();
    if (!ready) return;
    const { ctx, master } = ready;

    const t0 = ctx.currentTime;

    // Carrier: ~55 Hz triangle wave
    const carrier = ctx.createOscillator();
    carrier.type = 'triangle';
    carrier.frequency.setValueAtTime(PURR_CARRIER_HZ, t0);

    // Amplitude modulation at ~25 Hz for the feline rumble texture
    const amGain = ctx.createGain();
    amGain.gain.setValueAtTime(0.65, t0);
    const amLfo = ctx.createOscillator();
    amLfo.type = 'sine';
    amLfo.frequency.setValueAtTime(PURR_AM_HZ, t0);
    const amDepth = ctx.createGain();
    amDepth.gain.setValueAtTime(0.35, t0);

    // Subtle lowpass noise blended with the rumble
    const noise = ctx.createBufferSource();
    noise.buffer = this.getNoiseBuffer(ctx);
    noise.loop = true;
    const noiseFilter = ctx.createBiquadFilter();
    noiseFilter.type = 'lowpass';
    noiseFilter.frequency.setValueAtTime(PURR_NOISE_CUTOFF_HZ, t0);
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(PURR_NOISE_GAIN, t0);

    // Inhale-exhale undulation (~1.6 s cycle)
    const breathGain = ctx.createGain();
    breathGain.gain.setValueAtTime(0.65, t0);
    const breathLfo = ctx.createOscillator();
    breathLfo.type = 'sine';
    breathLfo.frequency.setValueAtTime(1 / PURR_BREATH_PERIOD_SEC, t0);
    const breathDepth = ctx.createGain();
    breathDepth.gain.setValueAtTime(0.35, t0);

    // 200 ms fade-in envelope
    const envGain = ctx.createGain();
    envGain.gain.setValueAtTime(MIN_GAIN, t0);
    envGain.gain.linearRampToValueAtTime(PURR_PEAK_GAIN, t0 + PURR_FADE_SEC);

    carrier.connect(amGain);
    amLfo.connect(amDepth);
    amDepth.connect(amGain.gain);
    amGain.connect(breathGain);

    noise.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(breathGain);

    breathLfo.connect(breathDepth);
    breathDepth.connect(breathGain.gain);

    breathGain.connect(envGain);
    envGain.connect(master);

    carrier.start(t0);
    amLfo.start(t0);
    breathLfo.start(t0);
    noise.start(t0);

    this.activePurr = {
      level,
      carrier,
      amLfo,
      breathLfo,
      noise,
      envGain,
      nodes: [
        carrier,
        amGain,
        amLfo,
        amDepth,
        noise,
        noiseFilter,
        noiseGain,
        breathGain,
        breathLfo,
        breathDepth,
        envGain,
      ],
    };
  }

  thud(strength: number): boolean {
    const s = Math.min(1, Math.max(0, Number.isFinite(strength) ? strength : 0));
    if (s <= 0 || this.isSilenced()) return false;

    const ready = this.acquirePlayableContext();
    if (!ready) return false;
    const { ctx, master } = ready;

    const t0 = ctx.currentTime;

    // Sine glide 180 Hz -> 60 Hz (~120 ms)
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(THUD_START_HZ, t0);
    osc.frequency.exponentialRampToValueAtTime(THUD_END_HZ, t0 + THUD_GLIDE_SEC);

    const toneGain = ctx.createGain();
    toneGain.gain.setValueAtTime(MIN_GAIN, t0);
    toneGain.gain.linearRampToValueAtTime(THUD_TONE_GAIN * s, t0 + 0.005);
    toneGain.gain.linearRampToValueAtTime(MIN_GAIN, t0 + THUD_GLIDE_SEC + 0.01);

    osc.connect(toneGain);
    toneGain.connect(master);
    osc.onended = () => {
      osc.disconnect();
      toneGain.disconnect();
    };
    osc.start(t0);
    osc.stop(t0 + THUD_GLIDE_SEC + 0.015);

    // Impact noise burst
    const noise = ctx.createBufferSource();
    noise.buffer = this.getNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(THUD_NOISE_CUTOFF_HZ, t0);

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(MIN_GAIN, t0);
    noiseGain.gain.linearRampToValueAtTime(THUD_NOISE_GAIN * s, t0 + 0.003);
    noiseGain.gain.linearRampToValueAtTime(MIN_GAIN, t0 + THUD_NOISE_SEC);

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(master);
    noise.onended = () => {
      noise.disconnect();
      filter.disconnect();
      noiseGain.disconnect();
    };
    noise.start(t0);
    noise.stop(t0 + THUD_NOISE_SEC + 0.005);
    return true;
  }

  dizzy(): boolean {
    if (this.isSilenced()) return false;
    const ready = this.acquirePlayableContext();
    if (!ready) return false;
    const { ctx, master } = ready;

    const t0 = ctx.currentTime;
    const stepSec = DIZZY_NOTE_DURATION_SEC + DIZZY_NOTE_GAP_SEC;
    for (let i = 0; i < DIZZY_NOTE_FREQS_HZ.length; i++) {
      const startAt = t0 + i * stepSec;
      const endAt = startAt + DIZZY_NOTE_DURATION_SEC;

      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(DIZZY_NOTE_FREQS_HZ[i], startAt);

      env.gain.setValueAtTime(MIN_GAIN, startAt);
      env.gain.linearRampToValueAtTime(DIZZY_PEAK_GAIN, startAt + DIZZY_ATTACK_SEC);
      env.gain.linearRampToValueAtTime(MIN_GAIN, endAt);

      osc.connect(env);
      env.connect(master);
      osc.onended = () => {
        osc.disconnect();
        env.disconnect();
      };
      osc.start(startAt);
      osc.stop(endAt + 0.005);
    }
    return true;
  }

  dispose(): void {
    this.stopPurr();
    if (this.ctx?.close) {
      void this.ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.masterGain = null;
    this.noiseBuffer = null;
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

  private getNoiseBuffer(ctx: SfxAudioContext): SfxAudioBuffer {
    if (this.noiseBuffer) return this.noiseBuffer;
    const sampleRate = Math.max(8000, ctx.sampleRate || 44100);
    const length = Math.max(1, Math.floor(sampleRate * 1.0));
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = this.random() * 2 - 1;
    }
    this.noiseBuffer = buffer;
    return buffer;
  }

  private stopPurr(): void {
    const purr = this.activePurr;
    if (!purr || !this.ctx) return;
    this.activePurr = null;

    const t0 = this.ctx.currentTime;
    const stopAt = t0 + PURR_FADE_SEC + 0.02;
    const currentVal = Math.max(MIN_GAIN, purr.envGain.gain.value);

    purr.envGain.gain.cancelScheduledValues(t0);
    purr.envGain.gain.setValueAtTime(currentVal, t0);
    purr.envGain.gain.linearRampToValueAtTime(MIN_GAIN, t0 + PURR_FADE_SEC);

    purr.carrier.onended = () => {
      for (const node of purr.nodes) {
        node.disconnect();
      }
    };
    purr.carrier.stop(stopAt);
    purr.amLfo.stop(stopAt);
    purr.breathLfo.stop(stopAt);
    purr.noise.stop(stopAt);
  }
}
