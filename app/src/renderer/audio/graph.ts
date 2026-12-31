// All scheduling is on the audio clock, including cancellation and cleanup.
export function gain(ctx: BaseAudioContext, value: number) {
  const node = ctx.createGain();
  node.gain.value = value;
  return node;
}

export function filter(ctx: BaseAudioContext, type: BiquadFilterType, hz: number, q = 1) {
  const node = ctx.createBiquadFilter();
  node.type = type;
  node.frequency.value = hz;
  node.Q.value = q;
  return node;
}

export function ramp(param: AudioParam, value: number, now: number, seconds = 0.008) {
  param.cancelAndHoldAtTime(now);
  param.linearRampToValueAtTime(value, now + seconds);
}

/** Shared envelope for a sound, including sources whose start is still in the future. */
export class Sound {
  readonly output: GainNode;
  private sources = new Set<AudioScheduledSourceNode>();
  constructor(readonly ctx: BaseAudioContext, destination: AudioNode,
              private readonly ended: () => void, level = 1) {
    this.output = gain(ctx, level);
    this.output.connect(destination);
  }

  add(source: AudioScheduledSourceNode) {
    this.sources.add(source);
    source.onended = () => {
      source.disconnect();
      this.sources.delete(source);
      if (!this.sources.size) {
        this.output.disconnect();
        this.ended();
      }
    };
  }

  stop(duration = 0.006, now = this.ctx.currentTime) {
    ramp(this.output.gain, 0, now, duration);
    for (const source of this.sources) source.stop(now + duration);
  }
}
