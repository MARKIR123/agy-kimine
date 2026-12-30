import { PET, smooth, unit, type Petting } from '../stage/petting.js';
import { guardArms, type ActorMoodName } from './moves-ext.js';
import type { ActorTurn } from './types.js';

const bell = (x:number) => Math.exp(-x*x);
const wave = (phase:number) => Math.sin(phase*2*Math.PI);

// Continuous, unquantized contact field. Local +Y is screen right (her L).
// vx and vy are low-pass filtered hand speeds, normalized to a brisk stroke.
export function petTarget(x:number, y:number, vx:number, vy:number, comfort:number) {
  const dx = x-64;
  const lateral = Math.tanh(dx/22);
  const cheek = bell((y-57)/17);
  const chin = bell((y-74)/13);
  const crown = bell((y-32)/20);
  const lean = (.65+.35*comfort)*(.26+.74*bell((y-49)/43));
  const ear = (sign:number) => bell((dx-20*sign)/12)*bell((y-31)/13);
  const brush = (sign:number) => bell((dx-19*sign)/17)*bell((y-53)/36);
  return {
    look: lean*(lateral*(12+11*cheek)+vx*5),
    tilt: -lean*(lateral*(10+4*cheek)+vx*4),
    pitch: (7*crown-13*chin+4*vy)*(.75+.25*comfort)+3*bell((y-105)/24),
    press: crown*(1+Math.abs(vx)+Math.abs(vy)*.5),
    chest: -lateral*lean*3, yaw:lateral*4,
    leftEar:ear(1), rightEar:ear(-1),
    left:brush(1)*(vx*10+vy*3), right:brush(-1)*(vx*10-vy*3),
    tuft:-vx*18*crown,
    guard:smooth((y-76)/11)*(1-smooth((y-98)/10))*bell(dx/19),
  };
}

type Channels = ReturnType<typeof petTarget>;
const zero = ():Channels => ({look:0,tilt:0,pitch:0,press:0,chest:0,yaw:0,
  leftEar:0,rightEar:0,left:0,right:0,tuft:0,guard:0});
const channels = Object.keys(zero()) as (keyof Channels)[];

export class PetMotion {
  private pos = zero();
  private vel = zero();
  private x = 64;
  private y = 32;
  private vx = 0;
  private vy = 0;
  private tailClock = 0;
  private face:ActorMoodName = 'open';
  private changed = -Infinity;
  private blink?:number;
  private active = false;
  private leavingAt?:number;
  private amount = 0;
  private heldComfort = 0;

  private expression(want:ActorMoodName, now:number, reduced:boolean):ActorMoodName {
    if (want===this.face) this.blink = undefined;
    else if (now-this.changed>=PET.faceHold) {
      this.blink ??= now;
      if (!reduced && now-this.blink<PET.blink) return 'shut';
      this.face = want;
      this.changed = now;
      this.blink = undefined;
    }
    return this.face;
  }

  step(p:Petting|undefined, now:number, dt:number, px:number, reduced:boolean,
       base:{yawDeg:number;lookDeg:number;pitchDeg:number;tiltDeg:number}) {
    const touching = p?.phase==='touch' || p?.phase==='release' || p?.phase==='shake';
    if (!touching && !this.active) return;
    if (!this.active) {
      this.x = p!.point.x;
      this.y = p!.point.y;
      Object.assign(this.pos,{look:base.lookDeg,tilt:base.tiltDeg,pitch:base.pitchDeg,yaw:base.yawDeg});
      this.active = true;
    }
    if (touching) this.leavingAt = undefined;
    else this.leavingAt ??= now;
    const exit = this.leavingAt===undefined ? 0 : smooth((now-this.leavingAt)/(p?.phase==='hiss'?75:380));
    if (exit===1 || (!touching && reduced)) {
      this.active = false;
      this.amount = this.vx = this.vy = 0;
      this.vel = zero();
      this.pos = zero();
      this.changed = -Infinity;
      this.face = 'open';
      return;
    }
    const point = p?.point ?? {x:this.x,y:this.y};
    const response = 1-Math.exp(-dt*13);
    this.vx += (Math.tanh((point.x-this.x)/Math.max(.1,dt*125))-this.vx)*response;
    this.vy += (Math.tanh((point.y-this.y)/Math.max(.1,dt*125))-this.vy)*response;
    this.x = point.x;
    this.y = point.y;
    // The session ends immediately at the limit. Let the ears lift over
    // the first shake instead of snapping upright on that same frame.
    if (p?.rubbing || p?.phase==='release') this.heldComfort = p.comfort;
    const c = p?.phase==='shake' ? this.heldComfort*(1-smooth(p.age/260)) : p?.comfort ?? 0;
    const release = p?.release ?? 0;
    const hold = touching ? 1-smooth((release-.15)/.48) : 0;
    const glance = smooth((release-.44)/.12)*(1-smooth((release-.64)/.1));
    const huff = p && p.releaseMs>2500 ? smooth((release-.65)/.11)*(1-smooth((release-.83)/.17)) : 0;
    const away = p?.away ?? 1;
    const warn = p?.warning ?? 0;
    const shake = p?.phase==='shake' ? unit(p.age/PET.shake) : 0;
    const toss = reduced ? 0 : Math.sin(shake*Math.PI)*wave(shake*2);
    const target = petTarget(this.x,this.y,this.vx,this.vy,c);
    const resist = p?.resisting && !p.annoyed ? 1 : 0;
    const dodge = Math.max(warn,p?.tail ?? 0,(p?.belly ?? 0)*.55,resist*.5)*hold;
    const lean = hold*(1-dodge)*(1-smooth(shake*3));
    const peek = p?.peeking ? -away : Math.tanh((this.x-64)/25)*glance;
    target.look = target.look*lean + away*(dodge*17+huff*16+shake*7)+peek*10;
    target.yaw = target.yaw*lean + away*(dodge*9+huff*7+shake*12);
    target.pitch = target.pitch*lean - 5*huff + dodge*3;
    target.tilt = target.tilt*lean + away*(2*dodge-4*huff);
    target.press *= lean;
    target.chest *= lean;
    target.guard *= hold*(1-shake);
    target.leftEar *= hold;
    target.rightEar *= hold;
    // Slightly underdamped second order response. Fixed-size substeps keep
    // crossings consistent between 16 Hz capture and high refresh displays.
    const a = this.pos;
    const steps = Math.ceil(dt*120);
    if (reduced) Object.assign(a,target);
    for (let i=0;i<steps && !reduced;i++) {
      const h = dt/steps;
      for (const key of channels) {
        const v = this.vel[key] += ((target[key]-a[key])*260-this.vel[key]*24)*h;
        const rate = key==='yaw' ? 250 : key==='look' ? 130 : Infinity;
        a[key] += Math.max(-rate,Math.min(rate,v))*h;
      }
    }
    this.amount = reduced ? 1 : 1-(1-this.amount)*Math.exp(-dt*10);
    const weight = this.amount*(1-exit);
    if (!reduced) this.tailClock += dt/(1.8+c*2.6);
    const tick = reduced ? 0 : now/1000;
    const twitch = Math.max(0,wave(tick*.74))**8*warn;
    const ears = weight*(c*19*(1-smooth((release-.38)/.55))+warn*9);
    const turns:ActorTurn[] = [
      ['earL',0,-ears-weight*(a.leftEar*25+twitch*14)],
      ['earR',0,ears+weight*(a.rightEar*25+twitch*7)],
      ['chest',0,a.chest*weight], ['chest',1,-5*a.guard*weight],
      ['head',0,0,-a.press*weight*px],
    ];
    for(let i=1;i<=7;i++) {
      turns.push(['tail'+i,2,weight*((3+4*c)*wave(this.tailClock-i*.065)
        + (i>4 ? 17*twitch*wave(tick*3) : 0))]);
    }
    const guard = guardArms(Math.round(unit(a.guard*weight)*100)/100,px);
    turns.push(...guard.turns);
    // Caught enjoying it: a blushing glance, never a blank stare after bliss.
    const caught:ActorMoodName = c>=PET.relax/PET.melt && !p?.settlingFromWarning ? 'shy' : 'open';
    const face:ActorMoodName = release>.9 ? 'open' : huff>.18 ? 'smug' : release>.47 || p?.peeking ? caught
      : shake || warn>.45 || dodge>.75 ? 'annoyed'
      : (p?.belly??0)>.35 ? 'shy' : warn || resist ? 'sulk'
      : c>=PET.smile/PET.melt ? 'happy' : c>=PET.relax/PET.melt ? 'calm' : 'open';
    return {
      yawDeg:a.yaw*(1-exit)+base.yawDeg*exit,
      lookDeg:(a.look+18*toss)*(1-exit)+base.lookDeg*exit,
      pitchDeg:a.pitch*(1-exit)+base.pitchDeg*exit,
      tiltDeg:(a.tilt-8*toss)*(1-exit)+base.tiltDeg*exit,
      brush:{left:a.left*weight,right:a.right*weight,tuft:a.tuft*weight},
      face:this.expression(touching ? face : 'open',now,reduced),
      turns, scales:guard.scales,
      moving:!reduced && (!touching || p.phase!=='touch' || p.moving || p.age<900 || warn>0),
    };
  }
}
