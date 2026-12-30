import type { Petting } from '../stage/petting.js';
import { SLEEP, type Sleep } from '../stage/sleep.js';
import { isEnjoyPetMove, isHissMove, TSUNDERE_SHY_PEEK_START_MS, TSUNDERE_SHY_PEEK_PROB,
  TSUNDERE_SHY_PEEK_PERIOD_MS, TSUNDERE_SHY_PEEK_GLANCE_MS } from './moves-ext.js';
import type { GrabKind } from './pickup.js';

export const FX_NAMES = {
  exclaim:'吃惊', shock:'炸毛', anger:'生气', puff:'哼', sweat:'汗滴', blush:'脸红',
  flower:'小花', heart:'爱心', star:'晕星', gloom:'无语', question:'疑问', zzz:'瞌睡',
};
export type FxName = keyof typeof FX_NAMES;
export type FxMode = 'auto' | 'off' | FxName;

export interface FxInput {
  sleep?: Sleep;
  pet?: Petting;
  now: number;
  anim: string;
  started: number;
  seed: number;
  petStart?: number;
  petSeed?: number;
  rubbing?: boolean;
  impatience?: number;
  grip?: GrabKind;
  dizzy?: boolean;
  reduced?: boolean;
  bristle?: number;
}
export interface Cue {
  name: FxName;
  age: number;
  duration: number;
}
const cooldown: Record<FxName,number> = {
  exclaim:950, shock:800, anger:950, puff:1600, sweat:2000, blush:1500,
  flower:2500, heart:8500, star:1200, gloom:4000, question:3500, zzz:2500,
};
const priority = (name: FxName) => name==='exclaim'||name==='shock' ? 4
  : name==='star' ? 3 : name==='anger' ? 2 : 1;
const secondPeek = TSUNDERE_SHY_PEEK_START_MS + TSUNDERE_SHY_PEEK_PERIOD_MS;

// All windows refer to the original action clock. A missed update cannot
// queue a late puff, and changing stroke direction does not restart a flower.
export function cuesFor(s: FxInput) {
  const cues: Cue[]=[];
  const {anim,now,started,grip}=s;
  const add=(name: FxName, start: number, duration: number) => {
    if(now>=start && now<start+duration)cues.push({name,age:now-start,duration});
  };
  const action=(name: FxName, delay: number, duration: number)=>add(name,started+delay,duration);
  if (s.sleep) {
    const p = s.sleep;
    if (!p.sleeping || p.held || p.roused || s.reduced) return cues;
    const quiet = Math.max(p.since, p.rolledAt + SLEEP.rollDuration,
      p.last ? p.last.at + (p.last.kind === 'nuzzle' ? 900 : 3600) : 0);
    const start = now - (now - p.since) % SLEEP.breath + 400;
    if (start >= quiet) add('zzz', start, 1800);
    return cues;
  }
  if (s.dizzy || anim==='dizzy') action('star',0,Infinity);
  if (grip || anim==='dragged' || anim==='float_0' || anim==='shocked') action('exclaim',0,600);
  if (grip) {
    if (/^(ear|hand)/.test(grip)) action('sweat',650,900);
    return cues;
  }
  if (isHissMove(anim)) {
    action('shock',0,400);
    action('anger',400,1150);
  } else if (s.pet) {
    const p = s.pet;
    if (p.phase==='shake') add('puff',p.since+140,450);
    else if (p.phase==='release' && p.releaseMs>2500) add('puff',p.since+p.releaseMs*.71,450);
    else if (p.rubbing && !p.annoyed) {
      const t = now-p.session;
      const period = p.comfort>.85 ? 2650 : 4350;
      if (p.peeking) add('heart',now-(p.activeMs-2100)%4800,280);
      else if (p.comfort>.9 && t%11500<1200) add('heart',now-t%11500,1100);
      else if (p.comfort>.15) add('flower',now-t%period,1500);
    }
  } else if (anim==='pet_annoyed' || anim==='rub_belly_angry_0') {
    action('puff',180,450);
  } else if (anim==='sulk') {
    action('anger',100,1200);
  } else if (anim==='rub_belly_shy_0' || anim==='rub_ear_shy_0') {
    if (anim==='rub_belly_shy_0') action('sweat',100,1000);
    action('blush',300,1050);
  } else if (anim==='think' || anim==='idle_act_think' || anim==='idle_act_look_up') {
    action('question',180,1100);
  } else if (anim==='doze') {
    const t=Math.floor((now-started)/3800)*3800;
    action('zzz',t+400,1800);
  } else if ((isEnjoyPetMove(anim)||anim==='pet_enjoy@smug') && s.rubbing!==false) {
    const start=s.petStart??started, seed=s.petSeed??s.seed, t=now-start;
    if((s.impatience??0)>.6)return cues;
    // Exact same session seed as the authored shy glance and snap-away.
    // Only the second glance can leak a heart. No extra random draw.
    const toss=secondPeek+TSUNDERE_SHY_PEEK_GLANCE_MS;
    if(isEnjoyPetMove(anim) && seed<.16 && t>=secondPeek-460 && t<toss+450) {
      add('heart',start+secondPeek-460,460+TSUNDERE_SHY_PEEK_GLANCE_MS);
      add('blush',start+secondPeek,620);
      add('puff',start+toss,450);
    } else {
      const period=3500+Math.floor(seed*800);
      add('flower',start+1500+Math.floor(t/period)*period,1450);
      if(isEnjoyPetMove(anim) && seed<TSUNDERE_SHY_PEEK_PROB)add('blush',start+TSUNDERE_SHY_PEEK_START_MS,610);
    }
  }
  return cues;
}

export class MangaFx {
  private last = new Map<FxName,number>();
  private active = new Set<FxName>();
  private heartUsed = false;
  private petStart?: number;
  private rubbing = false;
  private dizzyAt?: number;

  clear() {
    this.last.clear();
    this.active.clear();
    this.heartUsed=this.rubbing=false;
    this.petStart=this.dizzyAt=undefined;
  }

  step(s: FxInput) {
    if ((!this.rubbing && s.rubbing) || (!s.rubbing && s.petStart!==this.petStart)) this.heartUsed=false;
    this.petStart=s.petStart;
    this.rubbing=!!s.rubbing;
    if(s.dizzy || s.anim==='dizzy') this.dizzyAt??=s.dizzy?s.now:s.started;
    else this.dizzyAt=undefined;
    const next: Cue[]=[];
    let main=false;
    for(const cue of cuesFor(s).sort((a,b)=>priority(b.name)-priority(a.name))){
      const {name}=cue;
      if(main && name!=='blush')continue;
      if(name==='star')cue.age=s.now-this.dizzyAt!;
      const start=Math.round(s.now-cue.age), last=this.last.get(name);
      if(!this.active.has(name) || last!==start){
        if(last!==undefined && start-last<cooldown[name])continue;
        if(name==='heart' && this.heartUsed)continue;
        if(name==='heart')this.heartUsed=true;
        this.last.set(name,start);
      }
      next.push(cue);
      if(name!=='blush')main=true;
    }
    this.active=new Set(next.map(c=>c.name));
    return next;
  }
}

export function fxFrame(c: Cue, count: number, reduced: boolean) {
  const last=count-1;
  if(reduced)return c.name==='puff'?Math.min(1,last):last;
  const tick=Math.floor(c.age/100);
  if(c.name==='star')return tick%count;
  if(c.name==='puff')return Math.min(last,tick===0?0:tick<3?1:2);
  return Math.min(last,tick,Math.max(0,Math.ceil((c.duration-c.age)/100)-1));
}
