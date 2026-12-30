import { Petting } from '../src/renderer/stage/petting.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Sfx,
  decodeDataUrlToArrayBuffer,
  type SfxAudioBuffer,
  type SfxAudioContext,
  type SfxAudioParam,
  type SfxBiquadFilterNode,
  type SfxBufferSourceNode,
  type SfxGainNode,
  type SfxOscillatorNode,
} from '../src/renderer/audio/sfx.js';
import {
  PURR_START_MS,
  normalizeLandingStrength,
  purrLevel,
  shouldPlayWalkStep,
  shouldPurr,
  triggerSpeechBlips,
  walkFrameFromStride,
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
  readonly playbackRate = new FakeAudioParam(1);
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
  readonly decodeCalls: ArrayBuffer[] = [];

  decodeImpl: (data: ArrayBuffer) => Promise<SfxAudioBuffer>;
  readonly decodeAudioData = vi.fn(async (data: ArrayBuffer) => {
    this.decodeCalls.push(data);
    return this.decodeImpl(data);
  });
  readonly resume = vi.fn(async () => {
    this.state = 'running';
  });
  readonly close = vi.fn(async () => {
    this.state = 'closed';
  });

  constructor(initialState: AudioContextState = 'running') {
    this.state = initialState;
    this.decodeImpl = async () => new FakeAudioBuffer(1, 24000, 24000);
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

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('Sfx', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('decodes base64 data URL to an ArrayBuffer without fetch', () => {
    const ab = decodeDataUrlToArrayBuffer('data:audio/ogg;base64,T2dnUw==');
    expect(ab).not.toBeNull();
    const bytes = new Uint8Array(ab!);
    expect(String.fromCharCode(...bytes)).toBe('OggS');

    expect(decodeDataUrlToArrayBuffer('https://example.com/purr.ogg')).toBeNull();
    expect(decodeDataUrlToArrayBuffer('data:audio/ogg;base64,')).toBeNull();
  });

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

    expect(Math.min(...freqs)).toBeCloseTo(620 * 0.92, 3);
    expect(Math.max(...freqs)).toBeCloseTo(620 * 1.08, 3);
    expect(new Set(freqs.map((f) => Math.round(f * 100))).size).toBe(samples.length);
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

    now = 1020;
    sfx.blip();
    now = 1044;
    sfx.blip();
    expect(ctx.oscillators).toHaveLength(1);

    now = 1045;
    sfx.blip();
    expect(ctx.oscillators).toHaveLength(2);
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

  it('purr decodes inline Ogg once, loops with ±3% playbackRate drift, honors level, and fades 0.4s/0.8s', async () => {
    vi.useFakeTimers();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const ctx = new FakeAudioContext('running');
    ctx.currentTime = 2.0;
    const sfx = new Sfx({ createContext: () => ctx });

    // Concurrent calls share a single decodeAudioData invocation
    sfx.purr(true, 0.35);
    sfx.purr(true, 0.4);
    await flushMicrotasks();

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(ctx.decodeAudioData).toHaveBeenCalledTimes(1);
    const header = new Uint8Array(ctx.decodeCalls[0].slice(0, 4));
    expect(String.fromCharCode(...header)).toBe('OggS');

    // Pure recorded sample loop + single gentle ±3% rate drift LFO (no 55Hz carrier drone)
    expect(ctx.sources).toHaveLength(1);
    expect(ctx.sources[0].loop).toBe(true);
    expect(ctx.oscillators).toHaveLength(1);
    const rateLfo = ctx.oscillators[0];
    expect(rateLfo.type).toBe('sine');
    const lfoFreq = rateLfo.frequency.events[0]?.value ?? 0;
    expect(lfoFreq).toBeGreaterThan(0);
    expect(lfoFreq).toBeLessThan(0.1);
    const rateDepthGain = ctx.gains.find((g) => g.connections.includes(ctx.sources[0].playbackRate));
    expect(rateDepthGain).toBeDefined();
    expect(rateDepthGain!.gain.events[0]?.value).toBeCloseTo(0.03, 5);

    // Check 0.4s fade-in envelope connected to masterGain
    const masterGain = ctx.gains[0];
    const fadeGain = ctx.gains.find(
      (g) => g !== masterGain && g.connections.includes(masterGain),
    );
    expect(fadeGain).toBeDefined();
    expect(
      fadeGain!.gain.events.some(
        (e) => e.op === 'linear' && Math.abs(e.time - 2.4) < 1e-6 && e.value === 1,
      ),
    ).toBe(true);

    // Check startup level=0.4 scaled both gain and lowpass cutoff
    const lpFilter = ctx.filters[0];
    expect(lpFilter.type).toBe('lowpass');
    const levelGain = ctx.gains.find((g) => g.connections.includes(fadeGain!));
    expect(levelGain).toBeDefined();
    const startGain = levelGain!.gain.events[0]?.value ?? 0;
    const startCutoff = lpFilter.frequency.events[0]?.value ?? 0;
    expect(startGain).toBeCloseTo(0.44 * Math.pow(0.4, 1.25), 4);
    expect(startCutoff).toBeCloseTo(850 + 4650 * Math.pow(0.4, 0.85), 1);

    // Raising level in real time increases gain and opens lowpass filter warmth
    ctx.currentTime = 3.0;
    sfx.purr(true, 1.0);
    expect(levelGain!.gain.value).toBeGreaterThan(startGain);
    expect(lpFilter.frequency.value).toBeGreaterThan(startCutoff);

    // Stopping triggers 0.8s smooth fade-out
    ctx.currentTime = 4.0;
    sfx.purr(false);
    expect(
      fadeGain!.gain.events.some(
        (e) => e.op === 'linear' && Math.abs(e.time - 4.8) < 1e-6 && e.value! <= 0.001,
      ),
    ).toBe(true);

    // Rapid re-petting during fade-out rescues the SAME source (zero stacking!)
    ctx.currentTime = 4.3;
    sfx.purr(true, 0.9);
    await vi.advanceTimersByTimeAsync(1000);
    expect(ctx.sources).toHaveLength(1);
    expect(ctx.sources[0].stoppedAt).toBeNull();
    expect(ctx.decodeAudioData).toHaveBeenCalledTimes(1);

    // Stopping for real stops & disconnects after fade-out completes
    ctx.currentTime = 5.0;
    sfx.purr(false);
    await vi.advanceTimersByTimeAsync(900);
    expect(ctx.sources[0].stoppedAt).not.toBeNull();
    expect(rateLfo.stoppedAt).not.toBeNull();

    // Restarting reuses the cached AudioBuffer without decoding again
    ctx.currentTime = 7.0;
    sfx.purr(true, 0.7);
    await flushMicrotasks();
    expect(ctx.decodeAudioData).toHaveBeenCalledTimes(1);
    expect(ctx.sources).toHaveLength(2);

    fetchSpy.mockRestore();
  });

  it('does not start purr if purr(false) happens before async decode finishes', async () => {
    const ctx = new FakeAudioContext('running');
    let resolveDecode!: (buf: SfxAudioBuffer) => void;
    ctx.decodeImpl = () =>
      new Promise<SfxAudioBuffer>((resolve) => {
        resolveDecode = resolve;
      });
    const sfx = new Sfx({ createContext: () => ctx });

    sfx.purr(true, 0.8);
    sfx.purr(false);
    resolveDecode(new FakeAudioBuffer(1, 24000, 24000));
    await flushMicrotasks();

    expect(ctx.sources).toHaveLength(0);
    expect(ctx.oscillators).toHaveLength(0);
  });

  it('fails silently on decode error without throwing or falling back to 55Hz hum', async () => {
    const ctx = new FakeAudioContext('running');
    ctx.decodeImpl = async () => {
      throw new Error('decode failed');
    };
    const sfx = new Sfx({ createContext: () => ctx });

    expect(() => sfx.purr(true, 1)).not.toThrow();
    await flushMicrotasks();
    expect(ctx.sources).toHaveLength(0);
    expect(ctx.oscillators).toHaveLength(0);

    // Does not repeatedly retry failed decode
    sfx.purr(true, 1);
    await flushMicrotasks();
    expect(ctx.decodeAudioData).toHaveBeenCalledTimes(1);
  });

  it('thud volume and body scale with strength', () => {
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

    const bodyOsc = ctx.oscillators.find((o) => o.type === 'sine');
    expect(bodyOsc).toBeDefined();
    const startHz = bodyOsc!.frequency.events[0]?.value ?? 0;
    const endHz = bodyOsc!.frequency.events[bodyOsc!.frequency.events.length - 1]?.value ?? 0;
    expect(startHz).toBeGreaterThan(endHz);
  });

  it('muted plays nothing', async () => {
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
    await flushMicrotasks();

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

    expect(createContext).not.toHaveBeenCalled();

    sfx.blip();
    sfx.step();
    sfx.thud(0.5);
    expect(ctx.resume).not.toHaveBeenCalled();
    expect(ctx.oscillators).toHaveLength(0);

    sfx.unlock();
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(ctx.state).toBe('running');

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
    expect(blip).toHaveBeenCalledTimes(8);
  });

  it('step fires on contact frames only', () => {
    expect(shouldPlayWalkStep(null, { anim: 'idle', frameIndex: 0 })).toBe(false);
    expect(shouldPlayWalkStep(null, { anim: 'walk_l', frameIndex: 0 })).toBe(true);
    expect(
      shouldPlayWalkStep({ anim: 'walk_l', frameIndex: 0 }, { anim: 'walk_l', frameIndex: 0 }),
    ).toBe(false);
    expect(
      shouldPlayWalkStep({ anim: 'walk_l', frameIndex: 0 }, { anim: 'walk_l', frameIndex: 1 }),
    ).toBe(false);
    expect(
      shouldPlayWalkStep({ anim: 'walk_l', frameIndex: 1 }, { anim: 'walk_l', frameIndex: 2 }),
    ).toBe(true);
    expect(
      shouldPlayWalkStep({ anim: 'walk_l', frameIndex: 2 }, { anim: 'walk_l', frameIndex: 3 }),
    ).toBe(false);
    expect(
      shouldPlayWalkStep({ anim: 'walk_l', frameIndex: 3 }, { anim: 'walk_l', frameIndex: 0 }),
    ).toBe(true);
    expect(shouldPlayWalkStep(null, { anim: 'walk_r', frameIndex: 2 })).toBe(true);
    let last = null as Parameters<typeof shouldPlayWalkStep>[0];
    const heard: number[] = [];
    for (let i = 0; i < 100; i++) {
      const sample = { anim: 'walk_r', frameIndex: walkFrameFromStride(i / 50) };
      if (shouldPlayWalkStep(last, sample)) heard.push(i);
      last = sample;
    }
    expect(heard).toEqual([13, 38, 63, 88]);
    expect(
      shouldPlayWalkStep({ anim: 'walk_r', frameIndex: 2 }, { anim: 'walk_r', frameIndex: 1 }),
    ).toBe(false);
  });

  it.each(['head_m', 'chin', 'ear', 'body'] as const)(
    'purrs early (~700ms) through the afterglow of %s',
    (zone) => {
      const pet = new Petting(() => 0);
      pet.start(0, zone);
      expect(shouldPurr(pet)).toBe(false);
      expect(purrLevel(pet)).toBe(0);

      for (let t = 0; t <= PURR_START_MS - 100; t += 100) pet.move(t, zone);
      expect(shouldPurr(pet)).toBe(false);

      pet.move(PURR_START_MS + 100, zone);
      expect(shouldPurr(pet)).toBe(true);
      const earlyLevel = purrLevel(pet);
      expect(earlyLevel).toBeGreaterThan(0);
      expect(earlyLevel).toBeLessThan(0.5);

      for (let t = PURR_START_MS + 200; t <= 4200; t += 200) pet.move(t, zone);
      expect(shouldPurr(pet)).toBe(true);
      expect(purrLevel(pet)).toBeGreaterThan(earlyLevel);

      pet.end(4200);
      expect(shouldPurr(pet)).toBe(true);
      pet.update(10000);
      expect(shouldPurr(pet)).toBe(false);

      pet.start(10100, 'belly');
      expect(shouldPurr(pet)).toBe(false);
      pet.move(10200, 'tail');
      expect(shouldPurr(pet)).toBe(false);
    },
  );

  it('dnd silences all sounds', async () => {
    const ctx = new FakeAudioContext('running');
    let now = 0;
    const sfx = new Sfx({
      createContext: () => ctx,
      now: () => (now += 100),
      volume: 0.5,
    });

    sfx.purr(true);
    await flushMicrotasks();
    expect(ctx.sources.length).toBe(1);

    ctx.currentTime = 3.0;
    sfx.setDnd(true);
    expect(ctx.gains[0].gain.value).toBe(0);
    expect(ctx.sources[0].stoppedAt).not.toBeNull();

    const oscBefore = ctx.oscillators.length;
    const srcBefore = ctx.sources.length;
    sfx.blip();
    sfx.step();
    sfx.thud(1);
    sfx.purr(true);
    await flushMicrotasks();
    expect(ctx.oscillators.length).toBe(oscBefore);
    expect(ctx.sources.length).toBe(srcBefore);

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
