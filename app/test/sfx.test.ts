import { Petting } from '../src/renderer/stage/petting.js';
import { describe, expect, it, vi } from 'vitest';
import { Sfx } from '../src/renderer/audio/sfx.js';
import { phrase } from '../src/renderer/audio/voice.js';
import { decodePurr, decodeDataUrlToArrayBuffer } from '../src/renderer/audio/purr.js';
import { preview } from '../src/renderer/audio/preview.js';
import { DEFAULT_VOICE } from '../src/shared/voice.js';
import {
  PURR_START_MS,
  normalizeLandingStrength,
  purrLevel,
  shouldPlayWalkStep,
  shouldPurr,
  walkFrameFromStride,
} from '../src/renderer/audio/triggers.js';

interface ParamEvent {
  op: 'set' | 'linear' | 'exp' | 'cancel';
  value?: number;
  time: number;
}

class FakeAudioParam {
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

  setTargetAtTime(value: number, time: number) { this.setValueAtTime(value,time); }
  cancelAndHoldAtTime(cancelTime: number): void {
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

class FakeGainNode extends FakeNode {
  readonly gain = new FakeAudioParam(1);
}

class FakeOscillatorNode extends FakeNode {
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

class FakeBiquadFilterNode extends FakeNode {
  readonly gain = new FakeAudioParam(0);
  type: BiquadFilterType = 'lowpass';
  readonly frequency = new FakeAudioParam(350);
  readonly Q = new FakeAudioParam(1);
}

class FakeBufferSourceNode extends FakeNode {
  buffer: FakeAudioBuffer | null = null;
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

class FakeAudioBuffer {
  get duration() { return this.length / this.sampleRate; }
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

class FakeAudioContext {
  get native() { return this as unknown as AudioContext; }
  state: AudioContextState;
  currentTime = 1.0;
  readonly sampleRate = 44100;
  readonly destination: unknown = { kind: 'destination' };

  readonly gains: FakeGainNode[] = [];
  readonly oscillators: FakeOscillatorNode[] = [];
  readonly filters: FakeBiquadFilterNode[] = [];
  readonly sources: FakeBufferSourceNode[] = [];
  readonly decodeCalls: ArrayBuffer[] = [];

  decodeImpl: (data: ArrayBuffer) => Promise<FakeAudioBuffer>;
  readonly decodeAudioData = vi.fn(async (data: ArrayBuffer) => {
    this.decodeCalls.push(data);
    return this.decodeImpl(data);
  });
  readonly suspend = vi.fn(async () => { this.state='suspended'; });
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

  createGain(): FakeGainNode {
    const node = new FakeGainNode();
    this.gains.push(node);
    return node;
  }

  createOscillator(): FakeOscillatorNode {
    const node = new FakeOscillatorNode();
    this.oscillators.push(node);
    return node;
  }

  createBiquadFilter(): FakeBiquadFilterNode {
    const node = new FakeBiquadFilterNode();
    this.filters.push(node);
    return node;
  }

  createBufferSource(): FakeBufferSourceNode {
    const node = new FakeBufferSourceNode();
    this.sources.push(node);
    return node;
  }

  createBuffer(
    numberOfChannels: number,
    length: number,
    sampleRate: number,
  ): FakeAudioBuffer {
    return new FakeAudioBuffer(numberOfChannels, length, sampleRate);
  }
}

// Let the whole decode and seam-correction chain settle before checking nodes.
function flushMicrotasks(): Promise<void> {
  return new Promise(resolve => setImmediate(resolve));
}

describe('Sfx', () => {

  it('decodes base64 data URL to an ArrayBuffer without fetch', () => {
    const ab = decodeDataUrlToArrayBuffer('data:audio/ogg;base64,T2dnUw==');
    expect(ab).not.toBeNull();
    const bytes = new Uint8Array(ab!);
    expect(String.fromCharCode(...bytes)).toBe('OggS');

    expect(decodeDataUrlToArrayBuffer('https://example.com/sample.ogg')).toBeNull();
    expect(decodeDataUrlToArrayBuffer('data:audio/ogg;base64,')).toBeNull();
  });

  it('tapers decoded purr edges without changing the middle of the loop',async()=>{
    const ctx = new FakeAudioContext();
    const buffer = new FakeAudioBuffer(1,1000,48000);
    const samples = buffer.getChannelData(0);
    samples[0] = .15;
    samples[500] = .5;
    samples[999] = .07;
    ctx.decodeImpl = async () => buffer;
    await decodePurr(ctx.native,'asleep');
    expect(samples[0]).toBeCloseTo(samples[999],6);
    expect(samples[500]).toBe(.5);
  });

  it('preview is isolated, respects mute and returns a stop handle',()=>{
    const ctx = new FakeAudioContext();
    const make = vi.fn(function() { return ctx; });
    vi.stubGlobal('AudioContext',make);
    try {
      const settings = {...DEFAULT_VOICE,soundMuted:true,soundVolume:.4};
      preview('say',settings)();
      expect(make).not.toHaveBeenCalled();
      const stop = preview('thought',{...settings,soundMuted:false},'喵');
      expect(ctx.gains[0].gain.value).toBeCloseTo(.32);
      stop();
      for(const node of [...ctx.oscillators,...ctx.sources]){
        expect(node.stoppedAt).toBeCloseTo(ctx.currentTime+.006);
        node.onended?.();
      }
      expect(ctx.close).toHaveBeenCalledOnce();
    } finally { vi.unstubAllGlobals(); }
  });

  it('off is lazy, chime plays once per bubble and interruption releases old notes', () => {
    const ctx = new FakeAudioContext();
    const createContext = vi.fn(() => ctx.native);
    const sfx = new Sfx({createContext});
    sfx.setVoice({...DEFAULT_VOICE,voice:'off'});
    sfx.unlock();
    sfx.say('喵，喵');
    expect(createContext).not.toHaveBeenCalled();
    sfx.setVoice({...DEFAULT_VOICE,voice:'chime'});
    sfx.say('喵，你好！');
    expect(ctx.oscillators.map(o=>o.frequency.value)).toEqual([659.3,880]);
    ctx.currentTime += .03;
    sfx.say('好',true);
    expect(ctx.oscillators.map(o=>o.frequency.value)).toEqual([659.3,880,587.3,698.5]);
    expect(ctx.oscillators[0].stoppedAt).toBeLessThanOrEqual(ctx.oscillators[2].startedAt!);
    sfx.stopSpeech();
    expect(ctx.oscillators.at(-1)?.stoppedAt).toBeCloseTo(ctx.currentTime + .006);
    for (const o of ctx.oscillators) o.onended?.();
    expect(ctx.suspend).toHaveBeenCalledOnce();
  });

  it('meow uses two formants and quieter thoughts, beep switches waveform and filter',()=>{
    const ctx = new FakeAudioContext();
    const sfx = new Sfx({createContext:()=>ctx.native});
    sfx.say('喵？');
    const peak = () => Math.max(...ctx.gains.flatMap(g=>g.gain.events.filter(e=>e.op==='linear').map(e=>e.value!)));
    const loud = peak();
    expect(ctx.filters.map(f=>f.frequency.value)).toContain(980*1.06);
    expect(ctx.filters.map(f=>f.frequency.value)).toContain(1620*1.06);
    for(const g of ctx.gains)g.gain.events.length=0;
    sfx.say('喵',true);
    expect(peak()).toBeCloseTo(loud*.52);
    expect(ctx.filters.at(-1)?.frequency.value).toBe(2100);
    sfx.setVoice({...DEFAULT_VOICE,voice:'beep'});
    sfx.say('好');
    expect(ctx.oscillators.at(-1)?.type).toBe('square');
    expect(ctx.filters.at(-1)?.frequency.value).toBe(1950);
    sfx.say('好',true);
    expect(ctx.oscillators.at(-1)?.type).toBe('triangle');
    expect(ctx.filters.at(-1)?.frequency.value).toBe(1250);
  });

  it('schedules pauses, accelerates to 1.42x, and fades the last syllables of a capped line',()=>{
    expect(phrase('，。、！？…—,.!?;:()[]~～「」','beep')).toHaveLength(0);
    expect(phrase('你，喵','meow')[1].at).toBeCloseTo(.076*2.9);
    expect(phrase('基米','meow','kitten')[1].at).toBeCloseTo(.064);
    expect(phrase('喵'.repeat(18),'beep')[1].at).toBeCloseTo(.056);
    const notes = phrase('喵'.repeat(90),'beep');
    expect(notes).toHaveLength(26);
    expect(notes[1].at).toBeCloseTo(.056/1.42,6);
    expect(notes.slice(-4).map(n=>n.tail)).toEqual([1,.84,.58,.31]);
  });

  it('silencing for hide, mute or pause cancels even future sounds and blocks new audio',()=>{
    const ctx = new FakeAudioContext();
    const sfx = new Sfx({createContext:()=>ctx.native});
    sfx.say('长长长长长长长');
    const total = ctx.oscillators.length;
    sfx.setMuted(true);
    sfx.say('不要出声');
    expect(ctx.oscillators).toHaveLength(total);
    for(const node of [...ctx.oscillators,...ctx.sources])expect(node.stoppedAt).toBeCloseTo(ctx.currentTime+.006);
  });

  it('step uses alternating plush paw taps with soft bandpass noise and sine thump', () => {
    const ctx = new FakeAudioContext('running');
    const sfx = new Sfx({
      createContext: () => ctx.native,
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

  it('decodes each purr once, crossfades sleep changes and applies live volume and disable',async()=>{
    const ctx = new FakeAudioContext();
    const sfx = new Sfx({createContext:()=>ctx.native,volume:.5});
    sfx.purr(true,.35);
    sfx.purr(true,.4);
    await flushMicrotasks();
    expect(ctx.sources).toHaveLength(1);
    expect(ctx.sources[0].playbackRate.value).toBe(.94);
    expect(ctx.oscillators[0].frequency.value).toBeCloseTo(1/21.3);
    expect(ctx.filters[0].gain.value).toBe(2.5);
    expect(ctx.filters[2].frequency.value).toBeCloseTo(620+1400*.4**.85);
    ctx.currentTime += 2;
    sfx.purr(true,1,true);
    await flushMicrotasks();
    expect(ctx.sources[0].stoppedAt).toBeCloseTo(ctx.currentTime+1.30);
    expect(ctx.sources[1].playbackRate.value).toBe(.88);
    expect(ctx.filters[5].frequency.value).toBeCloseTo(1320);
    sfx.purr(true,.8);
    await flushMicrotasks();
    expect(ctx.sources[1].stoppedAt).toBeCloseTo(ctx.currentTime+1.55);
    expect(ctx.decodeCalls).toHaveLength(2);
    sfx.setVoice({...DEFAULT_VOICE,voiceVolume:.6,purrVolume:.25});
    expect(ctx.gains[0].gain.value*ctx.gains[1].gain.value).toBeCloseTo(.3);
    expect(ctx.gains[0].gain.value*ctx.gains[2].gain.value).toBeCloseTo(.125);
    sfx.setVoice({...DEFAULT_VOICE,purrEnabled:false});
    sfx.rub(1);
    sfx.purr(true);
    expect(ctx.sources).toHaveLength(3);
    expect(ctx.sources[2].stoppedAt).toBeCloseTo(ctx.currentTime+.006);
  });

  it('brush follows motion without looping and stops 55ms after the last movement',()=>{
    const ctx = new FakeAudioContext();
    const sfx = new Sfx({createContext:()=>ctx.native});
    sfx.rub(0);
    expect(ctx.sources).toHaveLength(0);
    sfx.rub(.4);
    expect(ctx.filters[0].frequency.value).toBeCloseTo(680);
    ctx.currentTime += .016;
    sfx.rub(.4,true);
    expect(ctx.filters[0].frequency.value).toBeCloseTo(520);
    expect(ctx.sources[0].loop).toBe(false);
    expect(ctx.sources[0].stoppedAt).toBeCloseTo(ctx.currentTime+.055);
    expect(ctx.gains[3].gain.value).toBe(0);
    ctx.sources[0].onended?.();
    expect(ctx.suspend).toHaveBeenCalledOnce();
  });

  it('does not start purr if purr(false) happens before async decode finishes', async () => {
    const ctx = new FakeAudioContext('running');
    let resolveDecode!: (buf: FakeAudioBuffer) => void;
    ctx.decodeImpl = () =>
      new Promise<FakeAudioBuffer>((resolve) => {
        resolveDecode = resolve;
      });
    const sfx = new Sfx({ createContext: () => ctx.native });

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
    const sfx = new Sfx({ createContext: () => ctx.native });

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
      createContext: () => ctx.native,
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
    const createContext = vi.fn(() => ctx.native);
    const sfx = new Sfx({
      createContext,
      muted: true,
    });

    sfx.say('喵');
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
      createContext: () => ctx.native,
      volume: 0.5,
    });

    sfx.say('喵');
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
    const createContext = vi.fn(() => ctx.native);
    const sfx = new Sfx({
      createContext,
    });

    expect(createContext).not.toHaveBeenCalled();

    sfx.say('喵');
    sfx.step();
    sfx.thud(0.5);
    expect(ctx.resume).not.toHaveBeenCalled();
    expect(ctx.oscillators).toHaveLength(0);

    sfx.unlock();
    sfx.say('喵');
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(ctx.state).toBe('running');

    expect(ctx.oscillators).toHaveLength(3);
  });

  it('dizzy sound plays two soft filtered descending notes with gentle vibrato', () => {
    const ctx = new FakeAudioContext('running');
    ctx.currentTime = 2.0;
    const sfx = new Sfx({
      createContext: () => ctx.native,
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
    'purrs early (~180ms) through the afterglow of %s',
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
    const sfx = new Sfx({
      createContext: () => ctx.native,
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
    sfx.say('喵');
    sfx.step();
    sfx.thud(1);
    sfx.purr(true);
    await flushMicrotasks();
    expect(ctx.oscillators.length).toBe(oscBefore);
    expect(ctx.sources.length).toBe(srcBefore);

    sfx.setDnd(false);
    expect(ctx.gains[0].gain.value).toBeCloseTo(0.5, 5);
    sfx.say('喵');
    expect(ctx.oscillators.length).toBe(oscBefore + 3);
  });

  it('normalizes landing speed to 0..1 thud strength', () => {
    expect(normalizeLandingStrength(0)).toBe(0);
    expect(normalizeLandingStrength(200)).toBeGreaterThan(0);
    expect(normalizeLandingStrength(800)).toBeGreaterThan(normalizeLandingStrength(200));
    expect(normalizeLandingStrength(5000)).toBe(1);
  });
});
