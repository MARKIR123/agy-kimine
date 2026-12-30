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
const BLIP_DURATION_MS = 48;
const BLIP_ATTACK_SEC = 0.004;
const BLIP_THROTTLE_MS = 45;
const BLIP_PEAK_GAIN = 0.14;
const BLIP_FILTER_HZ = 2100;
const BLIP_FILTER_Q = 0.85;

const STEP_DURATION_SEC = 0.046;
const STEP_TONE_GAIN = 0.075;
const STEP_NOISE_GAIN = 0.095;

const PURR_CARRIER_HZ = 55;
const PURR_AM_HZ = 25;
const PURR_BREATH_PERIOD_SEC = 1.6;
const PURR_NOISE_CUTOFF_HZ = 260;
const PURR_NOISE_GAIN = 0.08;
const PURR_PEAK_GAIN = 0.22;
const PURR_FADE_SEC = 0.2;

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
  private softNoiseBuffer: SfxAudioBuffer | null = null;
  private activePurr: ActivePurr | null = null;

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
    this.stopPurr();
    if (this.ctx?.close) {
      void this.ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.masterGain = null;
    this.noiseBuffer = null;
    this.softNoiseBuffer = null;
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
