import type { PetZone } from '../sprites/atlas.js';

// Durations in ms. Only the contact clock is accelerated by preview's ×5.
export const PET = {
  motion: 400, moodEvery: 2000, relax: 2000, smile: 8000, melt: 20000,
  limit: 45000, variation: 15000, warning: 10000, minWarning: 3000,
  recover: 40000, newSession: 20000, resist: 650,
  releaseMin: 1500, releaseMax: 5000, shake: 700, rest: 3200,
  chase: 8000, insist: 2000, cooldown: 20000, hiss: 1750,
  faceHold: 500, blink: 110, sideHold: 600, zoneHold: 100,
  rate: { head_l:1, head_m:1, head_r:1, chin:1, face:1.3, body:1.3, ear:2, belly:4, tail:5 },
};
export type PetPhase = 'idle' | 'touch' | 'release' | 'shake' | 'hiss' | 'leave';
type Point = { x:number; y:number };
export const unit = (x:number) => Math.max(0,Math.min(1,x));
export function smooth(x:number) {
  const u = unit(x);
  return u*u*(3-2*u);
}

// Actor coordinates, 128 × 144. Overlap the edges by several native pixels.
// The discrete label is for the atlas. The continuous channels drive the model.
export function contact({x,y}:Point) {
  const dx = Math.abs(x-64);
  const ear = smooth((dx-13)/7)*smooth((42-y)/9);
  const face = smooth((y-46)/9)*(1-smooth((y-64)/7));
  const body = smooth((y-76)/8);
  const belly = body*smooth((20-dx)/8)*(1-smooth((y-98)/9));
  const tail = body*smooth((x-78)/10)*smooth((y-95)/10)*(1-smooth((y-128)/7));
  const zone:PetZone = ear>.5 ? 'ear' : belly>.5 ? 'belly' : tail>.5 ? 'tail'
    : body>.5 ? 'body' : face>.5 ? 'face' : y>=67 ? 'chin'
    : dx<10 ? 'head_m' : x<64 ? 'head_l' : 'head_r';
  const r = PET.rate;
  const rate = 1 + ear*(r.ear-1) + face*(r.face-1) + body*(r.body-1)
    + belly*(r.belly-r.body) + tail*(r.tail-r.body);
  return { zone, ear, belly, tail, rate };
}

export class Petting {
  phase:PetPhase = 'idle';
  since = 0;
  session = 0;
  point:Point = {x:64,y:32};
  zone:PetZone = 'head_m';
  away = 1;
  comfort = 0;
  activeMs = 0;
  releaseMs = 0;
  warning = 0;
  rate = 1;
  belly = 0;
  tail = 0;
  ear = 0;
  speed = 1;
  private limit = PET.limit;
  patienceFactor = 1;
  resist = 1;
  peek = .16;
  private peekRoll = 1;
  get peeking() {
    return this.rubbing && !this.annoyed && this.zone.startsWith('head') &&
      this.peekRoll < this.peek && this.activeMs>=2100 && (this.activeMs-2100)%4800<280;
  }
  private spent = 0;
  private last = 0;
  private motionUntil = 0;
  private released = -Infinity;
  private switched?:number;
  private candidate?:PetZone;
  private candidateAt = 0;
  private sensitiveMs = 0;
  private chaseUntil = -Infinity;
  private chaseMs = 0;
  private quietUntil = -Infinity;
  private pursuing = false;
  private hissMs = PET.hiss;
  private opened = false;
  private releaseComfort = 0;
  private releasedAnnoyed = false;

  constructor(private random = Math.random, private hissDuration = () => PET.hiss) {}

  get rubbing() { return this.phase==='touch'; }
  get rejecting() { return this.phase==='shake' || this.phase==='hiss'; }
  get age() { return this.last-this.since; }
  get resisting() { return this.rubbing && !this.opened && this.age<PET.resist*this.resist; }
  get release() { return this.phase==='release' ? unit(this.age/this.releaseMs) : 0; }
  get remainingMs() { return Math.max(0,this.limit-this.spent)/this.rate; }
  get warningInMs() {
    return Math.max(0,this.remainingMs-Math.max(PET.minWarning,PET.warning/this.rate));
  }
  get settlingFromWarning() { return this.phase==='release' && this.releasedAnnoyed; }
  get annoyed() { return this.pursuing || this.warning>0 || this.belly+this.tail>.5; }
  get moving() { return this.rubbing && this.last<this.motionUntil; }

  private enter(phase:PetPhase, now:number) {
    this.phase = phase;
    this.since = now;
  }

  start(now:number, zone:PetZone, point?:Point) {
    this.update(now);
    if (this.rejecting || this.phase==='leave' || this.rubbing) return;
    const fresh = now-this.released>=PET.newSession;
    if (fresh) {
      const used = this.spent/this.limit;
      this.limit = (PET.limit+this.random()*PET.variation)*this.patienceFactor;
      this.peekRoll = zone.startsWith('head') ? this.random() : 1;
      this.spent = used*this.limit;
      this.activeMs = this.comfort = 0;
      this.session = now;
      this.opened = false;
    }
    this.pursuing = now<this.chaseUntil || now<this.quietUntil;
    if (!this.pursuing) this.chaseMs = 0;
    this.sensitiveMs = 0;
    this.motionUntil = now;
    this.switched = this.candidate = undefined;
    this.releaseMs = 0;
    this.enter('touch',now);
    this.locate(zone,point,true);
    this.away = this.point.x>=64 ? -1 : 1;
    this.updateWarning();
  }

  move(now:number, zone:PetZone, point?:Point) {
    this.update(now);
    if (!this.rubbing || (point && point.x===this.point.x && point.y===this.point.y)) return;
    this.locate(zone,point,false);
    this.motionUntil = now+PET.motion;
    this.updateWarning();
  }

  private locate(zone:PetZone, point:Point|undefined, initial:boolean) {
    const c = point ? contact(point) : {
      zone, rate:PET.rate[zone], belly:+(zone==='belly'), tail:+(zone==='tail'), ear:+(zone==='ear'),
    };
    if (point) this.point = point;
    this.rate = c.rate;
    this.belly = c.belly;
    this.tail = c.tail;
    this.ear = c.ear;
    if (initial || !point || this.zone===c.zone) {
      this.zone = c.zone;
      this.candidate = undefined;
    } else if (this.candidate!==c.zone) {
      this.candidate = c.zone;
      this.candidateAt = this.last;
    }
    if ((this.point.x-64)*this.away>5) this.switched ??= this.last;
    else this.switched = undefined;
    if (this.belly+this.tail<.5) this.sensitiveMs = 0;
  }

  end(now:number) {
    this.update(now);
    if (!this.rubbing) return;
    this.opened = true;
    this.released = now;
    this.releaseComfort = this.comfort;
    this.releasedAnnoyed = this.annoyed;
    this.releaseMs = this.releasedAnnoyed ? PET.releaseMin
      : PET.releaseMin+(PET.releaseMax-PET.releaseMin)*this.comfort;
    this.enter('release',now);
  }

  cancel(now:number) {
    if (this.rubbing) this.end(now);
    this.enter('idle',now);
    this.warning = 0;
    this.pursuing = false;
  }

  private updateWarning() {
    this.warning = this.pursuing ? 1 : unit(1-this.remainingMs/Math.max(PET.minWarning,PET.warning/this.rate));
  }

  update(now:number) {
    const prev = this.last;
    this.last = now = Math.max(prev,now);
    if (this.rubbing) {
      if (this.candidate && now-this.candidateAt>=PET.zoneHold) this.zone = this.candidate;
      if (this.switched!==undefined && now-this.switched>=PET.sideHold) {
        this.away *= -1;
        this.switched = undefined;
      }
      const dt = Math.max(0,Math.min(now,this.motionUntil)-prev)*this.speed;
      this.activeMs += dt;
      const sensitive = this.belly+this.tail;
      this.comfort = unit(this.comfort+dt*(1-sensitive)/PET.melt);
      this.spent = Math.min(this.limit,this.spent+dt*this.rate);
      if (this.pursuing) this.chaseMs += dt;
      if (this.warning && sensitive>.5) this.sensitiveMs += dt;
      else this.sensitiveMs = 0;
      this.updateWarning();
      const provoked = this.chaseMs>=PET.insist || this.sensitiveMs>=PET.insist;
      const atLimit = this.pursuing ? now<this.quietUntil : this.remainingMs<=0;
      if (dt && (provoked || atLimit)) {
        const hiss = provoked && now>=this.quietUntil;
        if (hiss) {
          this.hissMs = this.hissDuration();
          this.quietUntil = now+this.hissMs+PET.cooldown;
        }
        this.opened = true;
        this.released = now;
        this.releaseComfort = this.comfort = 0;
        this.activeMs = 0;
        this.enter(hiss ? 'hiss' : 'shake',now);
      }
      return;
    }
    this.spent = Math.max(0,this.spent-(now-prev)*this.limit/PET.recover);
    this.comfort = this.releaseComfort*unit(1-(now-this.released)/PET.recover);
    if (this.phase==='release') {
      this.warning = Math.max(0,this.warning-(now-prev)/PET.releaseMin);
      if (this.age>=this.releaseMs) this.cancel(now);
    }
    if (this.rejecting && this.age>=(this.phase==='shake' ? PET.shake : this.hissMs)) {
      this.enter('leave',now);
      this.chaseUntil = now+PET.chase;
      this.chaseMs = 0;
    }
  }
}
