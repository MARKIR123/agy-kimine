import { Petting } from '../src/renderer/stage/petting.js';
import { describe, expect, it, vi } from 'vitest';
import {
  Sfx,
  type SfxAudioBuffer,
  type SfxAudioContext,
  type SfxAudioParam,
  type SfxBiquadFilterNode,
  type SfxBufferSourceNode,
  type SfxGainNode,
  type SfxOscillatorNode,
} from '../src/renderer/audio/sfx.js';
import {
  normalizeLandingStrength,
  shouldPlayWalkStep,
  shouldPurr,
  triggerSpeechBlips,
} from '../src/renderer/audio/triggers.js';

interface ParamEvent {
  op: 'set' | 'linear' | 'exp' | 'cancel';
  value?: number;
  time: number;
}

class FakeAudioParam implements SfxAudioParam {
  value: number;
  readonly events: ParamEvent[] = [];

  constructor(initial = 0) {
    this.value = initial;
  }

  setValueAtTime(value: number, startTime: number): void {
    this.value = value;
    this.events.push({ op: 'set', value, time: startTime });
  }

  linearRampToValueAtTime(value: number, endTime: number): void {
    this.value = value;
    this.events.push({ op: 'linear', value, time: endTime });
  }

  exponentialRampToValueAtTime(value: number, endTime: number): void {
    this.value = value;
    this.events.push({ op: 'exp', value, time: endTime });
  }

  cancelScheduledValues(cancelTime: number): void {
    this.events.push({ op: 'cancel', time: cancelTime });
  }
}

class FakeNode {
  readonly connections: unknown[] = [];
  disconnected = false;

  connect(destination: unknown): unknown {
    this.connections.push(destination);
    return destination;
  }

  disconnect(): void {
    this.disconnected = true;
  }
}

class FakeGainNode extends FakeNode implements SfxGainNode {
  readonly gain = new FakeAudioParam(1);
}

class FakeOscillatorNode extends FakeNode implements SfxOscillatorNode {
  type: OscillatorType = 'sine';
  readonly frequency = new FakeAudioParam(440);
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  onended: (() => void) | null = null;

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when = 0): void {
    this.stoppedAt = when;
  }
}

class FakeBiquadFilterNode extends FakeNode implements SfxBiquadFilterNode {
  type: BiquadFilterType = 'lowpass';
  readonly frequency = new FakeAudioParam(350);
  readonly Q = new FakeAudioParam(1);
}

class FakeBufferSourceNode extends FakeNode implements SfxBufferSourceNode {
  buffer: SfxAudioBuffer | null = null;
  loop = false;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  onended: (() => void) | null = null;

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when = 0): void {
    this.stoppedAt = when;
  }
}

class FakeAudioBuffer implements SfxAudioBuffer {
  readonly length: number;
  readonly sampleRate: number;
  readonly numberOfChannels: number;
  private readonly channels: Float32Array[];

  constructor(channels: number, length: number, sampleRate: number) {
    this.numberOfChannels = channels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.channels = Array.from({ length: channels }, () => new Float32Array(length));
  }

  getChannelData(channel: number): Float32Array {
    return this.channels[channel];
  }
}

class FakeAudioContext implements SfxAudioContext {
  state: AudioContextState;
  currentTime = 1.0;
  readonly sampleRate = 44100;
  readonly destination: unknown = { kind: 'destination' };

  readonly gains: FakeGainNode[] = [];
  readonly oscillators: FakeOscillatorNode[] = [];
  readonly filters: FakeBiquadFilterNode[] = [];
  readonly sources: FakeBufferSourceNode[] = [];
  readonly resume = vi.fn(async () => {
    this.state = 'running';
  });
  readonly close = vi.fn(async () => {
    this.state = 'closed';
  });

  constructor(initialState: AudioContextState = 'running') {
    this.state = initialState;
  }

  createGain(): SfxGainNode {
    const node = new FakeGainNode();
    this.gains.push(node);
    return node;
  }

  createOscillator(): SfxOscillatorNode {
    const node = new FakeOscillatorNode();
    this.oscillators.push(node);
    return node;
  }

  createBiquadFilter(): SfxBiquadFilterNode {
    const node = new FakeBiquadFilterNode();
    this.filters.push(node);
    return node;
  }

  createBufferSource(): SfxBufferSourceNode {
    const node = new FakeBufferSourceNode();
    this.sources.push(node);
    return node;
  }

  createBuffer(
    numberOfChannels: number,
    length: number,
    sampleRate: number,
  ): SfxAudioBuffer {
    return new FakeAudioBuffer(numberOfChannels, length, sampleRate);
  }
}

describe('Sfx', () => {
  it('blip uses warm filtered triangle and varies pitch within ±8%', () => {
    const ctx = new FakeAudioContext('running');
    let now = 0;
    const samples = [0, 0.25, 0.5, 0.75, 1];
    let idx = 0;
    const sfx = new Sfx({
      createContext: () => ctx,
      now: () => now,
      random: () => samples[idx++ % samples.length],
    });

    const freqs: number[] = [];
    for (let i = 0; i < samples.length; i++) {
      now += 100;
      sfx.blip();
      const osc = ctx.oscillators[ctx.oscillators.length - 1];
      const filter = ctx.filters[ctx.filters.length - 1];
      expect(osc.type).toBe('triangle');
      expect(filter.type).toBe('lowpass');
      const startFreq = osc.frequency.events[0]?.value ?? osc.frequency.value;
      const baseEstimate = startFreq / 0.92;
      freqs.push(baseEstimate);
      expect(baseEstimate).toBeGreaterThanOrEqual(620 * 0.92 - 1e-6);
      expect(baseEstimate).toBeLessThanOrEqual(620 * 1.08 + 1e-6);
    }

    // Verify actual pitch variation across samples
    expect(Math.min(...freqs)).toBeCloseTo(620 * 0.92, 3);
    expect(Math.max(...freqs)).toBeCloseTo(620 * 1.08, 3);
    expect(new Set(freqs.map((f) => Math.round(f * 100))).size).toBe(samples.length);
  });

  it('step uses alternating plush paw taps with soft bandpass noise and sine thump', () => {
    const ctx = new FakeAudioContext('running');
    const sfx = new Sfx({
      createContext: () => ctx,
      random: () => 0.5,
    });

    expect(sfx.step()).toBe(true);
    expect(sfx.step()).toBe(true);
    expect(ctx.sources).toHaveLength(2);
    expect(ctx.oscillators).toHaveLength(2);
    expect(ctx.filters[0].type).toBe('bandpass');
    expect(ctx.oscillators[0].type).toBe('sine');
    const f0 = ctx.oscillators[0].frequency.events[0]?.value ?? 0;
    const f1 = ctx.oscillators[1].frequency.events[0]?.value ?? 0;
    expect(f0).not.toBeCloseTo(f1, 1);
  });

  it('blips are throttled to one per 45ms', () => {
    const ctx = new FakeAudioContext('running');
    let now = 1000;
    const sfx = new Sfx({
      createContext: () => ctx,
      now: () => now,
      random: () => 0.5,
    });

    sfx.blip();
    expect(ctx.oscillators).toHaveLength(1);

    // Within 45ms window -> merged/ignored
    now = 1020;
    sfx.blip();
    now = 1044;
    sfx.blip();
    expect(ctx.oscillators).toHaveLength(1);

    // At 45ms -> plays again
    now = 1045;
    sfx.blip();
    expect(ctx.oscillators).toHaveLength(2);
  });

  it('purr fades in and out', () => {
    const ctx = new FakeAudioContext('running');
    ctx.currentTime = 2.0;
    const sfx = new Sfx({
      createContext: () => ctx,
      random: () => 0.5,
    });

    sfx.purr(true);
    // Calling purr(true) again while active should not duplicate nodes
    const oscCountAfterStart = ctx.oscillators.length;
    sfx.purr(true);
    expect(ctx.oscillators.length).toBe(oscCountAfterStart);

    // Find the envelope gain connected to masterGain (gains[0])
    const masterGain = ctx.gains[0];
    const envGain = ctx.gains.find(
      (g) => g !== masterGain && g.connections.includes(masterGain),
    );
    expect(envGain).toBeDefined();

    // 200ms fade-in from ~0 to positive peak
    const fadeIn = envGain!.gain.events.find(
      (e) => e.op === 'linear' && Math.abs(e.time - 2.2) < 1e-6,
    );
    expect(fadeIn).toBeDefined();
    expect(fadeIn!.value!).toBeGreaterThan(0.05);

    // Fade out at t = 4.0 -> 200ms fade-out to ~0
    ctx.currentTime = 4.0;
    sfx.purr(false);

    const fadeOut = envGain!.gain.events.find(
      (e) => e.op === 'linear' && Math.abs(e.time - 4.2) < 1e-6,
    );
    expect(fadeOut).toBeDefined();
    expect(fadeOut!.value!).toBeLessThanOrEqual(0.001);

    // All purr oscillators & noise sources scheduled to stop after fade-out
    for (const osc of ctx.oscillators) {
      expect(osc.stoppedAt).not.toBeNull();
      expect(osc.stoppedAt!).toBeGreaterThanOrEqual(4.2);
    }
    for (const src of ctx.sources) {
      expect(src.stoppedAt).not.toBeNull();
      expect(src.stoppedAt!).toBeGreaterThanOrEqual(4.2);
    }
  });

  it('thud volume scales with strength', () => {
    const ctx = new FakeAudioContext('running');
    const sfx = new Sfx({
      createContext: () => ctx,
      random: () => 0.5,
    });

    const peakGainFor = (startIdx: number): number => {
      let max = 0;
      for (let i = startIdx; i < ctx.gains.length; i++) {
        for (const ev of ctx.gains[i].gain.events) {
          if (ev.value !== undefined && ev.value > max) {
            max = ev.value;
          }
        }
      }
      return max;
    };

    const g0 = ctx.gains.length;
    sfx.thud(0.15);
    const weakPeak = peakGainFor(g0);

    const g1 = ctx.gains.length;
    sfx.thud(0.5);
    const midPeak = peakGainFor(g1);

    const g2 = ctx.gains.length;
    sfx.thud(1.0);
    const strongPeak = peakGainFor(g2);

    expect(weakPeak).toBeGreaterThan(0);
    expect(midPeak).toBeGreaterThan(weakPeak);
    expect(strongPeak).toBeGreaterThan(midPeak);

    // Body oscillator is filtered sine sweeping downward
    const bodyOsc = ctx.oscillators.find((o) => o.type === 'sine');
    expect(bodyOsc).toBeDefined();
    const startHz = bodyOsc!.frequency.events[0]?.value ?? 0;
    const endHz = bodyOsc!.frequency.events[bodyOsc!.frequency.events.length - 1]?.value ?? 0;
    expect(startHz).toBeGreaterThan(endHz);
  });

  it('muted plays nothing', () => {
    const ctx = new FakeAudioContext('running');
    const createContext = vi.fn(() => ctx);
    let now = 0;
    const sfx = new Sfx({
      createContext,
      now: () => (now += 100),
      muted: true,
    });

    sfx.blip();
    sfx.step();
    sfx.thud(0.8);
    sfx.purr(true);

    expect(ctx.oscillators).toHaveLength(0);
    expect(ctx.sources).toHaveLength(0);
  });

  it('volume setting scales master gain', () => {
    const ctx = new FakeAudioContext('running');
    const sfx = new Sfx({
      createContext: () => ctx,
      volume: 0.5,
    });

    sfx.blip();
    const masterGain = ctx.gains[0];
    expect(masterGain.gain.value).toBeCloseTo(0.5, 5);

    sfx.setVolume(0.75);
    expect(masterGain.gain.value).toBeCloseTo(0.75, 5);

    sfx.setVolume(0.25);
    expect(masterGain.gain.value).toBeCloseTo(0.25, 5);

    sfx.setVolume(0);
    expect(masterGain.gain.value).toBeCloseTo(0, 5);

    // Clamps out-of-range values
    sfx.setVolume(1.5);
    expect(masterGain.gain.value).toBeCloseTo(1, 5);
  });

  it('context resumes only after first user gesture', () => {
    const ctx = new FakeAudioContext('suspended');
    const createContext = vi.fn(() => ctx);
    let now = 0;
    const sfx = new Sfx({
      createContext,
      now: () => (now += 100),
    });

    // Lazy creation: no context created on construction
    expect(createContext).not.toHaveBeenCalled();

    // Playback attempt before any user gesture must not resume AudioContext
    sfx.blip();
    sfx.step();
    sfx.thud(0.5);
    expect(ctx.resume).not.toHaveBeenCalled();
    expect(ctx.oscillators).toHaveLength(0);

    // First user gesture unlocks and resumes the suspended context
    sfx.unlock();
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(ctx.state).toBe('running');

    // Subsequent sounds play normally
    sfx.blip();
    expect(ctx.oscillators).toHaveLength(1);
  });

  it('dizzy sound plays two soft filtered descending notes with gentle vibrato', () => {
    const ctx = new FakeAudioContext('running');
    ctx.currentTime = 2.0;
    const sfx = new Sfx({
      createContext: () => ctx,
      volume: 0.5,
    });

    expect(sfx.dizzy()).toBe(true);
    // 1 vibrato LFO + 2 descending triangle note oscillators
    expect(ctx.oscillators).toHaveLength(3);
    expect(ctx.filters[0].type).toBe('lowpass');

    const [vib, first, second] = ctx.oscillators;
    expect(vib.type).toBe('sine');
    expect(first.type).toBe('triangle');
    expect(second.type).toBe('triangle');

    const freq1 = first.frequency.events[0]?.value ?? first.frequency.value;
    const freq2 = second.frequency.events[0]?.value ?? second.frequency.value;
    expect(freq1).toBeGreaterThan(freq2);

    expect(first.startedAt).toBeCloseTo(2.0, 5);
    expect(second.startedAt).not.toBeNull();
    expect(second.startedAt!).toBeGreaterThan(first.startedAt!);
    expect(first.stoppedAt).not.toBeNull();
    expect(second.stoppedAt).not.toBeNull();
    expect(second.stoppedAt!).toBeGreaterThan(first.stoppedAt!);

    // Silenced when muted or in DND
    sfx.setMuted(true);
    expect(sfx.dizzy()).toBe(false);
    expect(ctx.oscillators).toHaveLength(3);
    sfx.setMuted(false);
    sfx.setDnd(true);
    expect(sfx.dizzy()).toBe(false);
    expect(ctx.oscillators).toHaveLength(3);
  });
});

describe('sfx wiring helpers', () => {
  it('speech blips skip whitespace and punctuation', () => {
    const blip = vi.fn();
    const sink = { blip };

    triggerSpeechBlips('   \t\n', sink);
    expect(blip).not.toHaveBeenCalled();

    triggerSpeechBlips('，。！？…—,.!?;:()[]~～「」', sink);
    expect(blip).not.toHaveBeenCalled();

    triggerSpeechBlips('喵，你好！Hi 123.', sink);
    // Non-whitespace, non-punctuation characters: 喵 你 好 H i 1 2 3 = 8
    expect(blip).toHaveBeenCalledTimes(8);
  });

  it('step fires on contact frames only', () => {
    expect(shouldPlayWalkStep(null, { anim: 'idle', frameIndex: 0 })).toBe(false);
    expect(shouldPlayWalkStep(null, { anim: 'walk_l', frameIndex: 0 })).toBe(true);
    // Same frame repeated across rAF ticks -> does not refire
    expect(
      shouldPlayWalkStep({ anim: 'walk_l', frameIndex: 0 }, { anim: 'walk_l', frameIndex: 0 }),
    ).toBe(false);
    // Frame 1 (mid-stride) -> no step
    expect(
      shouldPlayWalkStep({ anim: 'walk_l', frameIndex: 0 }, { anim: 'walk_l', frameIndex: 1 }),
    ).toBe(false);
    // Frame 2 (second contact) -> fires
    expect(
      shouldPlayWalkStep({ anim: 'walk_l', frameIndex: 1 }, { anim: 'walk_l', frameIndex: 2 }),
    ).toBe(true);
    // Frame 3 (mid-stride) -> no step
    expect(
      shouldPlayWalkStep({ anim: 'walk_l', frameIndex: 2 }, { anim: 'walk_l', frameIndex: 3 }),
    ).toBe(false);
    // Wraps to frame 0 -> fires again
    expect(
      shouldPlayWalkStep({ anim: 'walk_l', frameIndex: 3 }, { anim: 'walk_l', frameIndex: 0 }),
    ).toBe(true);
    // walk_r contact frames also fire
    expect(shouldPlayWalkStep(null, { anim: 'walk_r', frameIndex: 2 })).toBe(true);
    expect(
      shouldPlayWalkStep({ anim: 'walk_r', frameIndex: 2 }, { anim: 'walk_r', frameIndex: 1 }),
    ).toBe(false);
  });

  it.each(['head_m','chin','ear','body'] as const)('purrs through the afterglow of %s',zone=>{
    const pet=new Petting(()=>0);
    pet.start(0,zone);
    expect(shouldPurr(pet)).toBe(false);
    for(let t=0;t<=3000;t+=200) pet.move(t,zone);
    expect(shouldPurr(pet)).toBe(true);
    pet.end(3000);
    expect(shouldPurr(pet)).toBe(true);
    pet.update(6000);
    expect(shouldPurr(pet)).toBe(false);
    pet.start(6100,'belly');
    expect(shouldPurr(pet)).toBe(false);
    pet.move(6200,'tail');
    expect(shouldPurr(pet)).toBe(false);
  });

  it('dnd silences all sounds', () => {
    const ctx = new FakeAudioContext('running');
    let now = 0;
    const sfx = new Sfx({
      createContext: () => ctx,
      now: () => (now += 100),
      volume: 0.5,
    });

    // Start purring first
    sfx.purr(true);
    const purrOscCount = ctx.oscillators.length;
    expect(purrOscCount).toBeGreaterThan(0);

    // Enter DND: stops purr and mutes master gain
    ctx.currentTime = 3.0;
    sfx.setDnd(true);
    expect(ctx.gains[0].gain.value).toBe(0);
    for (const osc of ctx.oscillators) {
      expect(osc.stoppedAt).not.toBeNull();
    }

    // All sounds silenced while DND is active
    const oscBefore = ctx.oscillators.length;
    const srcBefore = ctx.sources.length;
    sfx.blip();
    sfx.step();
    sfx.thud(1);
    sfx.purr(true);
    expect(ctx.oscillators.length).toBe(oscBefore);
    expect(ctx.sources.length).toBe(srcBefore);

    // Exit DND: restores gain and allows sounds again
    sfx.setDnd(false);
    expect(ctx.gains[0].gain.value).toBeCloseTo(0.5, 5);
    sfx.blip();
    expect(ctx.oscillators.length).toBe(oscBefore + 1);
  });

  it('normalizes landing speed to 0..1 thud strength', () => {
    expect(normalizeLandingStrength(0)).toBe(0);
    expect(normalizeLandingStrength(200)).toBeGreaterThan(0);
    expect(normalizeLandingStrength(800)).toBeGreaterThan(normalizeLandingStrength(200));
    expect(normalizeLandingStrength(5000)).toBe(1);
  });
});
