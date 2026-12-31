import type { SessionStatus } from '../../shared/types.js';
import { PHONE_HOLD, PHONE_RELEASE, PHONE_END, type PhoneTime } from '../actor/phone.js';

// Models usually think for 1 to 17 seconds between two tools of one turn.
const MIN_WORK=2200, THINK_GRACE=18_000, FAST_EXIT=620;
// A long tool may be waiting for approval. Glance up now and then, keep tapping.
const GLANCE_EVERY=7000, GLANCE=1400;
const loop=PHONE_RELEASE-PHONE_HOLD;

interface Exit {
  from:number;
  start:number;
  duration:number;
  progress:number;
  up:number;
}

// Only the bound main session drives this clock. All times share draw's ms.
// A confirmed approval freezes the finger phase, not the gaze.
export class PhoneSequence {
  private status?:SessionStatus;
  private changed=0;
  private interruptedUntil=0;
  private elapsed=0;
  private at?:number;
  private up=0;
  private exit?:Exit;
  private answered=false;
  private pending?:()=>void;

  get replying(){return this.answered && !this.active}
  get active(){return this.at!==undefined}
  private get waiting(){return this.status==='waiting'}
  private get unsure(){return this.status==='maybe-waiting'}

  change(status:SessionStatus,now:number){
    this.changed=now;
    this.status=status;
    if(status==='working' || status==='thinking')this.answered=false;
  }

  interrupt(now:number){
    // A down/up pair can complete between draws. Let the arm handoff and
    // poke finish before accepting more work from the same session.
    if(this.active)this.interruptedUntil=now+520;
  }

  reset(){
    this.interruptedUntil=0;
    this.pending=undefined;
    this.status=undefined;
    this.answered=false;
    this.stop();
  }

  private stop(){
    this.at=this.exit=undefined;
    this.elapsed=this.up=0;
    const show=this.pending;
    this.pending=undefined;
    show?.();
  }

  private sample(){
    return this.elapsed<PHONE_HOLD ? this.elapsed : PHONE_HOLD+(this.elapsed-PHONE_HOLD)%loop;
  }

  private close(now:number,fast:boolean){
    if(!this.exit){
      const from=this.sample();
      // If the device hasn't reached the chest yet, follow the path back.
      const duration=from<PHONE_HOLD?from:PHONE_END-PHONE_RELEASE;
      this.exit={from,start:now,duration,progress:0,up:this.up};
    }
    const e=this.exit;
    if(fast && e.duration-(now-e.start)>FAST_EXIT){
      e.progress=this.progress(e,now);
      e.duration=FAST_EXIT;
      e.start=now;
    }
  }
  private progress(e:Exit,now:number){
    return !e.duration?1:Math.min(1,e.progress+(1-e.progress)*Math.max(0,now-e.start)/e.duration);
  }

  bubble(spoken:boolean,now:number,show:()=>void){
    // A thought or notice must not swallow a reply still waiting for the
    // pocket; the reply follows it as soon as the hands are free.
    if(!spoken){show();return}
    this.pending=undefined;
    if(this.status==='working')this.answered=true;
    if(!this.active){show();return}
    this.pending=show;
    this.answered=true;
    this.close(now,true);
  }

  draw(now:number,blocked:boolean,reduced:boolean):PhoneTime|undefined{
    if(blocked || now<this.interruptedUntil){
      if(this.active)this.stop();
      return;
    }
    if(!this.active){
      if(this.status!=='working' || this.answered)return;
      this.at=now;
    }
    const dt=Math.max(0,now-this.at!);
    this.at=now;
    if(!this.exit){
      if(!this.waiting)this.elapsed+=dt;
      else if(this.elapsed<PHONE_HOLD)this.elapsed=Math.min(PHONE_HOLD,this.elapsed+dt);
      const look=this.waiting || (this.unsure && (now-this.changed)%GLANCE_EVERY<GLANCE)?1:0;
      this.up+=Math.sign(look-this.up)*Math.min(Math.abs(look-this.up),dt/240);
      const keep=this.waiting || this.unsure || this.status==='working' ||
        (this.status==='thinking' && now-this.changed<THINK_GRACE);
      if(!keep && (reduced || this.elapsed>=PHONE_HOLD+MIN_WORK))this.close(now,false);
    }
    const exit=this.exit;
    if(!exit)return {ms:this.sample(),lookUp:this.up};
    const p=this.progress(exit,now);
    if(reduced || p>=1){this.stop();return}
    const lookUp=exit.up*Math.max(0,1-4*p);
    if(exit.from<PHONE_HOLD)return {ms:exit.from*(1-p),lookUp};
    return {ms:PHONE_RELEASE+p*(PHONE_END-PHONE_RELEASE),lookUp,from:exit.from,blend:Math.min(1,p*8)};
  }
}
