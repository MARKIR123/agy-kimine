import type { TemperSave } from '../../shared/types.js';
import { Bond, localDate, parseBond } from './bond.js';
import { MoodEngine, normalizeMood } from './mood.js';
import type { SleepEvent } from './sleep.js';

export const TEMPER = {
  halfLife: 10_800_000, away: 300_000, nestAfter: 3_600_000,
  poked: [15, 25], rough: 35, rested: -20, petPerMin: -10, talked: -5,
  grumpyMs: [4_000, 30_000, 120_000], restedAffection: 10,
};

const MIN = 60_000;
type TemperEvent = SleepEvent | { kind: 'petted'; ms: number } | { kind: 'talked' };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value: number): number {
  return Math.max(0, Math.min(100, value));
}

export function decayedGrudge(grudge: number, elapsedMs: number): number {
  return grudge * 2 ** (-Math.max(0, elapsedMs) / TEMPER.halfLife);
}

export function grudgeLevel(grudge: number): 0 | 1 | 2 {
  return grudge < 25 ? 0 : grudge <= 60 ? 1 : 2;
}

export function parseTemper(raw: unknown, wallNow: number): TemperSave | null {
  if (!record(raw) || raw.version !== 1 || !record(raw.mood)) return null;
  const date = localDate(wallNow);
  const count = record(raw.woken) && raw.woken.date === date ? raw.woken.count : 0;
  return {
    version: 1,
    savedAt: finite(raw.savedAt) && raw.savedAt >= 0 ? Math.min(raw.savedAt, wallNow) : wallNow,
    mood: normalizeMood(raw.mood),
    ...(raw.bond === undefined ? {} : { bond: parseBond(raw.bond, wallNow) }),
    grudge: finite(raw.grudge) ? clamp(raw.grudge) : 0,
    woken: { date, count: finite(count) && Number.isSafeInteger(count) && count > 0 ? count : 0 },
    lastWokeAt: finite(raw.lastWokeAt) && raw.lastWokeAt >= 0 ? Math.min(raw.lastWokeAt, wallNow) : null,
  };
}

export class Temper {
  readonly startsAsleep: boolean;
  readonly bond: Bond;
  private startupWake: boolean;
  grudge: number;
  private woken: TemperSave['woken'];
  private lastWokeAt: number | null;
  private lastDecay: number;
  private lastTick: number;

  constructor(private mood: MoodEngine, save: TemperSave | null, wallNow: number) {
    const savedAt = Math.min(save?.savedAt ?? wallNow, wallNow);
    this.lastTick = wallNow;
    this.lastDecay = savedAt;
    this.grudge = save?.grudge ?? 0;
    this.woken = save ? { ...save.woken } : { date: localDate(wallNow), count: 0 };
    this.lastWokeAt = save?.lastWokeAt ?? null;
    this.startsAsleep = wallNow - savedAt >= TEMPER.nestAfter;
    this.startupWake = this.startsAsleep;
    this.bond = new Bond(save?.bond, wallNow);
    this.bond.opened(wallNow);
    if (save) {
      this.mood.restore(save.mood);
      this.rest(savedAt, wallNow);
      this.decay(wallNow);
    }
  }

  get level() { return grudgeLevel(this.grudge); }
  get grumpyMs() { return TEMPER.grumpyMs[this.level]; }
  get wokenToday() { return this.woken.count; }

  private decay(now: number) {
    this.grudge = decayedGrudge(this.grudge, now - this.lastDecay);
    this.lastDecay = now;
    this.bond.grudgeChanged(this.grudge, now, 'passive');
    const date = localDate(now);
    if (this.woken.date !== date) this.woken = { date, count: 0 };
    if (this.lastWokeAt !== null && this.lastWokeAt > now) this.lastWokeAt = now;
  }

  private rest(from: number, to: number) {
    if (to <= from) return;
    // Even at the night rate, 100 minutes fills an empty energy meter.
    // Shorter intervals can cross at most one local dawn or dusk.
    const boundary = new Date(from);
    const hour = boundary.getHours();
    const night = hour < 6 || hour >= 22;
    const split = to - from >= 100 * MIN ? to
      : Math.min(to, boundary.setHours(hour < 6 ? 6 : hour < 22 ? 22 : 30, 0, 0, 0));
    this.mood.rest((split - from) / MIN, night);
    if (split < to) this.mood.rest((to - split) / MIN, !night);
  }

  // This drives mood as well. Do not also tick MoodEngine for the same interval.
  tick(wallNow: number, asleep: boolean, interacting = false) {
    this.decay(wallNow);
    const from = this.lastTick;
    this.lastTick = wallNow;
    if (wallNow <= from) return;
    if (asleep || wallNow - from >= TEMPER.away) {
      this.rest(from, wallNow);
    } else {
      this.mood.advance(wallNow - from, { hour: new Date(wallNow).getHours(), interacting, asleep });
    }
  }

  apply(ev: TemperEvent, wallNow: number) {
    this.decay(wallNow);
    switch (ev.kind) {
      case 'fell_asleep':
        return;
      case 'talked':
        this.grudge += TEMPER.talked * this.bond.effects.calm;
        this.bond.chatted(wallNow);
        break;
      case 'petted':
        if (!finite(ev.ms) || ev.ms <= 0) return;
        this.grudge += TEMPER.petPerMin * ev.ms / MIN * this.bond.effects.calm;
        break;
      case 'woke': {
        this.lastWokeAt = wallNow;
        const startup = this.startupWake;
        this.startupWake = false;
        // Taking a request is neither a disturbance nor a full night's rest.
        if (ev.cause === 'request') return;
        if (ev.cause === 'rested') {
          if (startup) return;
          this.bond.rested(wallNow);
          this.grudge += TEMPER.rested;
          this.mood.apply({ kind: 'delta', delta: { affection: TEMPER.restedAffection } }, wallNow);
        } else {
          this.woken.count++;
          const [light, deep] = TEMPER.poked;
          this.grudge += ev.cause === 'shaken' || ev.cause === 'dropped'
            ? TEMPER.rough : light + (deep - light) * ev.depth;
        }
        break;
      }
    }
    this.grudge = clamp(this.grudge);
    this.bond.grudgeChanged(this.grudge, wallNow,
      ev.kind !== 'woke' ? 'calmed' : ev.cause === 'rested' ? 'passive' : 'disturbed');
  }

  toSave(wallNow: number): TemperSave {
    this.decay(wallNow);
    return {
      version: 1, savedAt: wallNow, mood: this.mood.mood, grudge: this.grudge,
      bond: this.bond.toSave(),
      woken: { ...this.woken }, lastWokeAt: this.lastWokeAt,
    };
  }
}
