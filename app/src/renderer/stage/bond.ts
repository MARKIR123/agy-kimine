import type { BondSave, BondSource } from '../../shared/types.js';
export type { BondSave, BondSource } from '../../shared/types.js';

const MIN = 60_000;
const DAILY_LIMIT = 6;
const PET_COOLDOWN = 30 * MIN;
const MAKEUP_DELAY = 10 * MIN;
const VISIT_DELAY = 5 * MIN;
const REWARDS = {
  chat: { amount: 2, limit: 1 }, pet: { amount: 1, limit: 2 }, sleep: { amount: 1, limit: 1 },
  makeup: { amount: 2, limit: 1 }, visit: { amount: 1, limit: 1 },
};
const EFFECTS = [
  { calm: 1, resist: 1, peek: .16 }, { calm: 1.1, resist: .9, peek: .2 },
  { calm: 1.25, resist: .8, peek: .25 }, { calm: 1.4, resist: .7, peek: .3 },
] as const;

export function bondTier(points: number): 0 | 1 | 2 | 3 {
  return points >= 80 ? 3 : points >= 50 ? 2 : points >= 20 ? 1 : 0;
}

export function localDate(now: number): string {
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, '0');
  return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-');
}

function dateOr(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return fallback;
  return localDate(new Date(value + 'T12:00:00').getTime()) === value ? value : fallback;
}

function count(value: unknown, max: number) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(max, Math.floor(value))) : 0;
}

function timestamp(value: unknown, now: number) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.min(value, now) : null;
}

function emptySources() {
  return { chat: 0, pet: 0, sleep: 0, makeup: 0, visit: 0 };
}

export function parseBond(raw: unknown, now: number): BondSave {
  const data = (raw ?? {}) as Partial<BondSave>;
  const today = localDate(now);
  const sources = emptySources();
  for (const key of Object.keys(sources) as BondSource[]) {
    sources[key] = count(data.sources?.[key], REWARDS[key].limit);
  }
  return {
    points: count(data.points, 100), day: dateOr(data.day, today),
    dayGain: count(data.dayGain, DAILY_LIMIT), sources,
    lastPetAt: timestamp(data.lastPetAt, now), grudgeSince: timestamp(data.grudgeSince, now),
    lastSeenDay: dateOr(data.lastSeenDay, today),
  };
}

export class Bond {
  private readonly state: BondSave;
  private visitAt: number | null = null;
  private angry = false;

  constructor(save: unknown, wallNow: number) {
    this.state = parseBond(save, wallNow);
    this.rollDay(localDate(wallNow));
  }

  get tier() { return bondTier(this.state.points); }
  get effects() { return EFFECTS[this.tier]; }

  private rollDay(today: string) {
    if (today <= this.state.day) return;
    this.state.day = today;
    this.state.dayGain = 0;
    this.state.sources = emptySources();
  }

  private award(source: BondSource) {
    const { amount, limit } = REWARDS[source];
    const s = this.state;
    if (s.sources[source] >= limit) return false;
    const gain = Math.min(amount, DAILY_LIMIT - s.dayGain, 100 - s.points);
    if (gain <= 0) return false;
    s.points += gain;
    s.dayGain += gain;
    s.sources[source]++;
    return true;
  }

  opened(wallNow: number) {
    if (localDate(wallNow) > this.state.lastSeenDay) this.visitAt = wallNow + VISIT_DELAY;
    this.tick(wallNow);
  }

  tick(wallNow: number) {
    const today = localDate(wallNow);
    this.rollDay(today);
    if (today > this.state.lastSeenDay) this.state.lastSeenDay = today;
    if (this.visitAt !== null && wallNow >= this.visitAt) {
      this.visitAt = null;
      this.award('visit');
    }
  }

  chatted(wallNow: number) {
    this.tick(wallNow);
    this.award('chat');
  }

  // Once per completed comfortable session, not on individual stroke samples.
  petted(wallNow: number) {
    this.tick(wallNow);
    const last = this.state.lastPetAt;
    if (last !== null && wallNow - last < PET_COOLDOWN) return;
    if (this.award('pet')) this.state.lastPetAt = wallNow;
  }

  rested(wallNow: number) {
    this.tick(wallNow);
    this.award('sleep');
  }

  grudgeChanged(grudge: number, wallNow: number,
    cause: 'disturbed' | 'calmed' | 'passive' = grudge >= 25 ? 'disturbed' : 'calmed') {
    this.tick(wallNow);
    if (cause === 'disturbed') {
      this.visitAt = null;
      if (grudge >= 25 && (!this.angry || this.state.grudgeSince === null)) this.state.grudgeSince = wallNow;
    }
    this.angry = grudge >= 25;
    if (grudge < 15 && this.state.grudgeSince !== null) {
      if (cause === 'calmed' && wallNow - this.state.grudgeSince >= MAKEUP_DELAY) this.award('makeup');
      this.state.grudgeSince = null;
    }
  }

  toSave(): BondSave {
    return { ...this.state, sources: { ...this.state.sources } };
  }
}
