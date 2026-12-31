import { motionLength } from '../actor/library.js';

export const SLEEP = {
  drowsyEnergy: 60, drowsyIdle: 300_000, tiredEnergy: 25, tiredIdle: 60_000,
  nod: 90_000, nesting: motionLength('nest',4_000), deepen: 300_000, wakeEnergy: 90,
  pokesLight: 3, pokesDeep: 6, pokeForget: 20_000,
  liftWake: 3_000, talkRest: 60_000, waking: motionLength('wake',6_000), packing: 2_500,
  rollMin: 120_000, rollMax: 300_000,
  breath: 3_800, rollDuration: 4_000,
};

export type SleepPhase = 'awake' | 'drowsy' | 'nesting' | 'asleep' | 'waking' | 'grumpy' | 'packing';
export type SleepPose = 'curl' | 'side' | 'prone';
export type PokeReaction = 'swat' | 'push' | 'roll' | 'glare' | 'wake';
type WakeCause = 'request' | 'rested' | 'poked' | 'lifted' | 'shaken' | 'dropped';
export type SleepEvent = { kind: 'fell_asleep' } | { kind: 'woke'; cause: WakeCause; depth: number };
export interface SleepInput { energy: number; idleMs: number; blocked: boolean; grumpyMs: number }

export class Sleep {
  phase: SleepPhase = 'awake';
  since = 0;
  depth = 0;
  pose: SleepPose = 'curl';
  rolledFrom: SleepPose = 'curl';
  rolledAt = -Infinity;
  grumpyMs = 4_000;
  pokes = 0;
  held = false;
  carrying = false;
  forWork = false;
  roused = false;
  last?: { kind: PokeReaction | 'nuzzle' | 'ear'; at: number; side: -1 | 1 };

  private events: SleepEvent[] = [];
  private lastPoke = -Infinity;
  liftedAt = 0;
  private quietAt = 0;
  private rollAt = 0;

  constructor(private random = Math.random) {}

  compact = false;
  leaveNest = false;
  // Wall time still earns rest. Keep all animation deadlines on the visible clock.
  delay(ms:number) {
    this.since+=ms;
    this.rolledAt+=ms;
    this.liftedAt+=ms;
    this.lastPoke+=ms;
    this.quietAt+=ms;
    this.rollAt+=ms;
    if(this.last)this.last.at+=ms;
  }

  get pokesNeeded() {
    return Math.round(SLEEP.pokesLight + this.depth * (SLEEP.pokesDeep - SLEEP.pokesLight));
  }
  get inNest() { return this.phase !== 'awake' && this.phase !== 'drowsy'; }
  get sleeping() { return this.phase === 'asleep'; }

  private enter(phase: SleepPhase, now: number) {
    this.phase = phase;
    this.leaveNest = false;
    this.since = now;
  }

  private scheduleRoll(now: number) {
    this.rollAt = now + SLEEP.rollMin + this.random() * (SLEEP.rollMax - SLEEP.rollMin);
  }

  roll(now: number) {
    if (!this.sleeping || this.held || this.roused) return;
    this.rolledAt = now;
    this.rolledFrom = this.pose;
    this.pose = this.pose==='curl' ? 'prone' : this.pose==='prone' ? 'side' : 'curl';
    this.scheduleRoll(now);
  }

  private advanceSleep(now: number) {
    this.depth = Math.max(0, Math.min(1, (now - this.since) / SLEEP.deepen));
    if (now - this.lastPoke >= SLEEP.pokeForget) this.pokes = 0;
    if (now >= this.quietAt) this.roused = false;
  }

  update(now: number, input: SleepInput) {
    this.grumpyMs = input.grumpyMs;
    const age = now - this.since;
    switch (this.phase) {
      case 'awake':
      case 'drowsy': {
        const sleepy = (input.energy < SLEEP.drowsyEnergy && input.idleMs >= SLEEP.drowsyIdle)
          || (input.energy < SLEEP.tiredEnergy && input.idleMs >= SLEEP.tiredIdle);
        if (this.held || input.blocked || !sleepy) {
          if (this.phase === 'drowsy') this.interrupt(now);
        } else if (this.phase === 'awake') this.enter('drowsy', now);
        else if (age >= SLEEP.nod) this.enter('nesting', now);
        break;
      }
      case 'nesting':
        if (input.blocked) this.interrupt(now);
        else if (age >= SLEEP.nesting) this.startAsleep(now);
        break;
      case 'asleep':
        this.advanceSleep(now);
        if (this.held) {
          if (now - this.liftedAt >= SLEEP.liftWake) this.wake(now, 'lifted');
        } else if (!this.roused && !this.carrying) {
          if (input.energy >= SLEEP.wakeEnergy) this.wake(now, 'rested');
          else if (now >= this.rollAt) this.roll(now);
        }
        break;
      case 'waking':
      case 'grumpy':
        if (!this.held && !this.carrying && age >= (this.phase === 'waking' ? SLEEP.waking : Math.max(input.grumpyMs,motionLength('grumpy',0)))) {
          this.enter('packing', now);
        }
        break;
      case 'packing':
        if (age >= SLEEP.packing) this.interrupt(now);
        break;
    }
  }

  startAsleep(now: number, pose: SleepPose = 'curl') {
    this.interrupt(now);
    this.enter('asleep', now);
    this.pose = pose;
    this.scheduleRoll(now);
    this.events.push({ kind: 'fell_asleep' });
  }

  private wake(now: number, cause: WakeCause) {
    this.advanceSleep(now);
    this.roused = false;
    this.enter(cause === 'rested' || cause === 'request' ? 'waking' : 'grumpy', now);
    this.events.push({ kind: 'woke', cause, depth: this.depth });
  }

  request(now: number, reduced: boolean) {
    if (this.sleeping) this.wake(now, 'request');
    if (this.phase === 'waking' || this.phase === 'packing') {
      this.forWork = true;
      if (reduced && !this.held && !this.carrying) this.interrupt(now);
    }
  }

  poke(now: number, side: -1 | 1): PokeReaction | null {
    if (!this.sleeping || this.held) return null;
    this.advanceSleep(now);
    this.lastPoke = now;
    this.pokes++;
    const remaining = this.pokesNeeded - this.pokes;
    const kind = remaining <= 0 ? 'wake' : remaining === 1 ? 'glare'
      : this.pokes === 1 ? 'swat' : this.pokes % 2 === 0 || this.roused ? 'push' : 'roll';
    this.last = { kind, at: now, side };
    if (kind === 'roll') this.roll(now);
    if (kind === 'wake') this.wake(now, 'poked');
    return kind;
  }

  stroke(now: number, side: -1 | 1) {
    if (this.sleeping) this.last = { kind: 'nuzzle', at: now, side };
  }

  notice(now: number) {
    if (this.sleeping) this.last = { kind: 'ear', at: now, side: 1 };
  }

  talk(now: number, active: boolean) {
    if (!this.sleeping) return;
    if (active) {
      this.roused = true;
      this.quietAt = Infinity;
    } else if (this.quietAt === Infinity) {
      this.quietAt = now + SLEEP.talkRest;
    }
  }

  lift(now: number) {
    if (this.held) return;
    if (!this.sleeping) this.interrupt(now);
    this.held = true;
    this.liftedAt = now;
  }

  shake(now: number) {
    if (this.sleeping) this.wake(now, 'shaken');
  }

  putDown(now: number, hard: boolean) {
    if (this.carrying) {
      this.carrying = false;
      if (hard && this.sleeping) this.wake(now, 'dropped');
      return;
    }
    if (!this.held) return;
    this.held = false;
    if (this.phase==='awake') this.since=now;
    if (!this.sleeping) return;
    if (hard) this.wake(now, 'dropped');
    else if (now - this.liftedAt >= SLEEP.liftWake) this.wake(now, 'lifted');
  }

  interrupt(now: number) {
    this.enter('awake', now);
    this.pokes = this.depth = this.quietAt = 0;
    this.rolledAt = -Infinity;
    this.carrying = this.forWork = this.held = this.roused = false;
    this.last = undefined;
  }

  takeEvents(): SleepEvent[] {
    return this.events.splice(0);
  }
}
