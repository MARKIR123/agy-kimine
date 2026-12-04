import type { Mood } from './mood.js';

interface TalkSchedulerOptions {
  random: () => number;
  minMs: number;
  maxMs: number;
  maxPerHour: number;
  ignoreLimit: number;
}

interface TalkState {
  mood: Mood;
  dnd: boolean;
  interacting: boolean;
}

const HOUR_MS = 3_600_000;
const TALK_MOOD_THRESHOLD = 50;

export class TalkScheduler {
  private nextAt: number | null = null;
  private intervalMs = 0;
  private ignored = 0;
  private readonly spokeAt: number[] = [];

  constructor(private readonly opts: TalkSchedulerOptions) {}

  due(now: number, { mood, dnd, interacting }: TalkState): boolean {
    if (this.nextAt === null) {
      this.schedule(now);
      return false;
    }
    if (now < this.nextAt) return false;

    while (this.spokeAt.length > 0 && now - this.spokeAt[0] >= HOUR_MS) {
      this.spokeAt.shift();
    }
    if (this.spokeAt.length >= this.opts.maxPerHour) return false;

    const interested = mood.boredom >= TALK_MOOD_THRESHOLD || mood.curiosity >= TALK_MOOD_THRESHOLD;
    if (dnd || interacting || !interested) {
      this.schedule(now);
      return false;
    }
    return true;
  }

  onSpoke(now: number): void {
    this.spokeAt.push(now);
    this.schedule(now);
  }

  onSpeechShown(now: number): void {
    const interval = this.intervalMs * (this.ignored >= this.opts.ignoreLimit ? 2 : 1);
    this.nextAt = Math.max(this.nextAt ?? now, now + interval);
  }

  onUserInteraction(now: number): void {
    this.ignored = 0;
    this.schedule(now);
  }

  onBubbleIgnored(): void {
    this.ignored += 1;
    if (this.ignored === this.opts.ignoreLimit && this.nextAt !== null) {
      this.nextAt += this.intervalMs;
    }
  }

  onBubbleClicked(now: number): void {
    this.onUserInteraction(now);
  }

  private schedule(now: number): void {
    const { random, minMs, maxMs, ignoreLimit } = this.opts;
    this.intervalMs = minMs + random() * (maxMs - minMs);
    this.nextAt = now + this.intervalMs * (this.ignored >= ignoreLimit ? 2 : 1);
  }
}
