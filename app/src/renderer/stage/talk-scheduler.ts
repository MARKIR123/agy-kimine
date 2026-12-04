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
  busy?: boolean;
}

const HOUR_MS = 3_600_000;
const TALK_MOOD_THRESHOLD = 50;
const BUSY_INTERVAL_FACTOR = 1.5;

export class TalkScheduler {
  private scheduledAt: number | null = null;
  private intervalMs = 0;
  private ignored = 0;
  private readonly spokeAt: number[] = [];

  constructor(private readonly opts: TalkSchedulerOptions) {}

  due(now: number, { mood, dnd, interacting, busy = false }: TalkState): boolean {
    if (this.scheduledAt === null) {
      this.schedule(now);
      return false;
    }
    const ignoreFactor = this.ignored >= this.opts.ignoreLimit ? 2 : 1;
    const busyFactor = busy ? BUSY_INTERVAL_FACTOR : 1;
    const dueAt = this.scheduledAt + this.intervalMs * ignoreFactor * busyFactor;
    if (now < dueAt) return false;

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
    this.scheduledAt = Math.max(this.scheduledAt ?? now, now);
  }

  onUserInteraction(now: number): void {
    this.ignored = 0;
    this.schedule(now);
  }

  onBubbleIgnored(): void {
    this.ignored += 1;
  }

  onBubbleClicked(now: number): void {
    this.onUserInteraction(now);
  }

  private schedule(now: number): void {
    const { random, minMs, maxMs } = this.opts;
    this.intervalMs = minMs + random() * (maxMs - minMs);
    this.scheduledAt = now;
  }
}
