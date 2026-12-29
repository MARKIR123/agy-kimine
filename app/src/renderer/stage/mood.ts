import type { Mood, MoodKey } from '../../shared/types.js';
export type { Mood, MoodKey } from '../../shared/types.js';

export type MoodEvent =
  | { kind: 'pet_enjoy' }
  | { kind: 'pet_annoyed' }
  | { kind: 'talked' }
  | { kind: 'roamed' }
  | { kind: 'app_switched' }
  | { kind: 'screen_changed' }
  | { kind: 'agent_event' }
  | { kind: 'dizzy' }
  | { kind: 'delta'; delta: Partial<Mood> };

export const DIZZY_MOOD_DELTA: Readonly<Partial<Mood>> = {
  affection: -8,
  boredom: -20,
};

export interface MoodOptions {
  boredomPerMin?: number;
  energyPerHour?: number;
  nightEnergyFactor?: number;
  curiosityDecayPerMin?: number;
  affectionDecayPerHour?: number;
}

export interface MoodTickContext {
  hour: number;
  interacting: boolean;
  asleep?: boolean;
}

const MOOD_KEYS: readonly MoodKey[] = ['boredom', 'curiosity', 'energy', 'affection'];

const INITIAL_MOOD: Mood = {
  boredom: 30,
  curiosity: 30,
  energy: 80,
  affection: 50,
};

const DEFAULT_BOREDOM_PER_MIN = 12;
const DEFAULT_ENERGY_PER_HOUR = 20;
const DEFAULT_NIGHT_ENERGY_FACTOR = 2;
const DEFAULT_CURIOSITY_DECAY_PER_MIN = 6;
const DEFAULT_AFFECTION_DECAY_PER_HOUR = 5;

const SLEEP_ENERGY_PER_MIN = 3;
const NIGHT_SLEEP_ENERGY_PER_MIN = 1;
const MAX_DELTA = 30;
const MS_PER_MIN = 60_000;
const MS_PER_HOUR = 3_600_000;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isNightHour(hour: number): boolean {
  return hour >= 22 || hour < 6;
}

export function normalizeMood(input: Partial<Mood>): Mood {
  const mood = { ...INITIAL_MOOD };
  for (const key of MOOD_KEYS) {
    const value = input[key];
    if (typeof value === 'number' && Number.isFinite(value)) mood[key] = clamp(value, 0, 100);
  }
  return mood;
}

export class MoodEngine {
  private readonly boredomPerMin: number;
  private readonly energyPerHour: number;
  private readonly nightEnergyFactor: number;
  private readonly curiosityDecayPerMin: number;
  private readonly affectionDecayPerHour: number;

  private state: Mood;
  private lastTickAt: number | null;

  constructor(opts: MoodOptions & { now?: number } = {}) {
    this.boredomPerMin = opts.boredomPerMin ?? DEFAULT_BOREDOM_PER_MIN;
    this.energyPerHour = opts.energyPerHour ?? DEFAULT_ENERGY_PER_HOUR;
    this.nightEnergyFactor = opts.nightEnergyFactor ?? DEFAULT_NIGHT_ENERGY_FACTOR;
    this.curiosityDecayPerMin = opts.curiosityDecayPerMin ?? DEFAULT_CURIOSITY_DECAY_PER_MIN;
    this.affectionDecayPerHour = opts.affectionDecayPerHour ?? DEFAULT_AFFECTION_DECAY_PER_HOUR;
    this.state = { ...INITIAL_MOOD };
    this.lastTickAt = typeof opts.now === 'number' ? opts.now : null;
  }

  get mood(): Mood {
    return { ...this.state };
  }

  restore(mood: Mood): void {
    this.state = normalizeMood(mood);
  }

  rest(minutes: number, night: boolean): void {
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    this.adjust('energy', minutes * (night ? NIGHT_SLEEP_ENERGY_PER_MIN : SLEEP_ENERGY_PER_MIN));
    this.adjust('curiosity', -this.curiosityDecayPerMin * minutes);
  }

  setBoredom(value: number): void {
    if (!Number.isFinite(value)) return;
    this.state.boredom = clamp(value, 0, 100);
  }

  tick(now: number, ctx: MoodTickContext): void {
    if (this.lastTickAt === null) {
      this.lastTickAt = now;
      return;
    }

    const dtMs = now - this.lastTickAt;
    if (dtMs <= 0) {
      return;
    }
    this.lastTickAt = now;
    this.advance(dtMs, ctx);
  }

  advance(dtMs: number, ctx: MoodTickContext): void {
    const dtMin = dtMs / MS_PER_MIN;
    if (ctx.asleep) {
      this.rest(dtMin, isNightHour(ctx.hour));
      return;
    }
    const dtHour = dtMs / MS_PER_HOUR;

    if (!ctx.interacting) {
      this.adjust('boredom', this.boredomPerMin * dtMin);
      this.adjust('affection', -this.affectionDecayPerHour * dtHour);
    }

    const energyFactor = isNightHour(ctx.hour) ? this.nightEnergyFactor : 1;
    this.adjust('energy', -this.energyPerHour * energyFactor * dtHour);
    this.adjust('curiosity', -this.curiosityDecayPerMin * dtMin);
  }

  apply(ev: MoodEvent, _now: number): void {
    switch (ev.kind) {
      case 'pet_enjoy':
        this.adjust('boredom', -15);
        this.adjust('affection', 5);
        break;
      case 'pet_annoyed':
        this.adjust('affection', -5);
        break;
      case 'talked':
        this.adjust('boredom', -30);
        this.adjust('affection', 5);
        break;
      case 'roamed':
        this.adjust('boredom', -40);
        this.adjust('energy', -5);
        break;
      case 'app_switched':
        this.adjust('curiosity', 15);
        break;
      case 'screen_changed':
        this.adjust('curiosity', 10);
        break;
      case 'agent_event':
        this.adjust('curiosity', 10);
        break;
      case 'dizzy':
        this.apply({ kind: 'delta', delta: DIZZY_MOOD_DELTA }, _now);
        break;
      case 'delta':
        for (const key of MOOD_KEYS) {
          const raw = ev.delta[key];
          if (typeof raw !== 'number' || Number.isNaN(raw)) {
            continue;
          }
          this.adjust(key, clamp(raw, -MAX_DELTA, MAX_DELTA));
        }
        break;
    }
  }

  summary(): string {
    const candidates: Array<{ score: number; text: string }> = [];
    const { boredom, curiosity, energy, affection } = this.state;

    if (boredom >= 80) {
      candidates.push({ score: boredom, text: '非常无聊' });
    } else if (boredom >= 55) {
      candidates.push({ score: boredom, text: '有点无聊' });
    }

    if (curiosity >= 80) {
      candidates.push({ score: curiosity, text: '非常好奇' });
    } else if (curiosity >= 55) {
      candidates.push({ score: curiosity, text: '有点好奇' });
    }

    if (energy <= 20) {
      candidates.push({ score: 100 - energy, text: '很困' });
    } else if (energy <= 40) {
      candidates.push({ score: 100 - energy, text: '有点困' });
    } else if (energy >= 85) {
      candidates.push({ score: energy, text: '精力充沛' });
    } else if (energy >= 70) {
      candidates.push({ score: energy, text: '精神不错' });
    }

    if (affection >= 80) {
      candidates.push({ score: affection, text: '很亲近' });
    } else if (affection >= 65) {
      candidates.push({ score: affection, text: '比较亲近' });
    } else if (affection <= 20) {
      candidates.push({ score: 100 - affection, text: '很冷淡' });
    } else if (affection <= 35) {
      candidates.push({ score: 100 - affection, text: '有点冷淡' });
    }

    if (candidates.length === 0) {
      return '状态平静';
    }

    candidates.sort((a, b) => b.score - a.score);
    return candidates
      .slice(0, 2)
      .map((c) => c.text)
      .join('，');
  }

  private adjust(key: MoodKey, delta: number): void {
    this.state[key] = clamp(this.state[key] + delta, 0, 100);
  }
}
