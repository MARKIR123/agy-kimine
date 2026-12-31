import {WALK_SPEED} from '../../shared/walk.js';
import {isDrag} from '../../main/window-geometry.js';
import type {MainBubble,PetApi,Rect} from '../../shared/types.js';
import {motion} from '../actor/library.js';
import {GRAB_SIZE,type GrabKind} from '../actor/pickup.js';
import bed from '../actor/nest/nest.json';
import type {BigCatBrain} from './bigcat.js';
import {MoodEngine} from './mood.js';
import {PET} from './petting.js';
import {Sleep,SLEEP} from './sleep.js';
import {parseTemper,Temper,TEMPER} from './temper.js';

// Offsets from her standing centre in native dots. The leading edge can enter
// from off-screen until she steps in. The wrist seam is 50 dots from centre.
function nestExtent() {
  const clip=motion('nest');
  const half=GRAB_SIZE.width/2;
  let left=half,right=half,edge=half;
  if(clip) {
    const event=(name:string)=>clip.events.find(e=>e[1]===name)?.[0]??0;
    const grab=event('grab'),release=event('release'),enter=event('enter');
    clip.frames.forEach(([x],i)=>{
      left=Math.max(left,half-x);
      right=Math.max(right,half+x);
      const bx=clip.tracks.bedX?.[i]??0;
      if(i>=grab && i<release)right=Math.max(right,bx-50);
      if(i>=enter){
        right=Math.max(right,bx+bed.w-bed.anchor[0]);
        left=Math.max(left,bed.anchor[0]-bx);
      }
      edge=Math.max(edge,bx+bed.w-bed.anchor[0]);
    });
  }
  return {left:Math.ceil(left),right:Math.ceil(right),edge:Math.ceil(Math.max(right,edge))};
}
export const extent=nestExtent();
type Area=Pick<Rect,'x'|'width'>;
type Room=Area & {center:number;scale:number;windowX:number};
export function nestPlacement(current:number,area:Area,scale:number){
  const end=area.x+area.width;
  const compact=(extent.left+extent.right)*scale>area.width;
  const left=compact?Math.min(area.width/2,GRAB_SIZE.width/2*scale):extent.left*scale;
  const right=compact?left:extent.right*scale;
  const center=Math.round(Math.max(area.x+left,Math.min(current,end-right)));
  return {center,compact,clipRight:Math.min(end,center+extent.edge*scale)};
}

type Ports=Partial<Pick<PetApi,'saveTemper'|'sleepState'|'sendMain'|'walkTo'|'cancelWalk'|'homeReady'>>;
type Input={blocked:boolean;interacting?:boolean;room?:Room;shaken?:boolean};
type Press={side:-1|1;sensitive:boolean;stroke:boolean};
const SAVE_MS=30_000;
/** Go back to sleep if the end of a turn never reaches us. A late reply still shows and still counts. */
export const REPLY_WAIT_MS=5*60_000;

export class SleepWiring {
  readonly sleep=new Sleep();
  readonly mood: MoodEngine;
  readonly temper: Temper;
  private touched:number;
  private at:number;
  private saved:number;
  private paused=new Set<string>();
  private lastState='';
  private gesture?:Press;
  private rubbing?:{ms:number;moved:boolean;annoyed:boolean};
  private walkId=0;
  private completedIds=new Set<string>();
  private talking=false;
  private talkingSince=0;
  walking:'l'|'r'|null=null;

  constructor(private brain:BigCatBrain,private port:Ports,raw:unknown,now:number,wall:number){
    this.at=this.touched=now;
    this.saved=wall;
    this.mood=new MoodEngine({now});
    this.temper=new Temper(this.mood,parseTemper(raw,wall),wall);
    if(this.temper.startsAsleep)this.sleep.startAsleep(now);
    this.sync(now,wall);
  }

  get quiet(){return this.sleep.phase!=='awake'}
  get canSpeak(){return !this.sleep.held && (!this.sleep.sleeping || this.sleep.roused)}
  get suspended(){return this.paused.size>0}
  visual(ready:boolean){return ready && !this.walking ? this.sleep : undefined}

  private save(wall:number){
    this.saved=wall;
    this.port.saveTemper?.(this.temper.toSave(wall));
  }

  private sync(now:number,wall:number){
    const s=this.sleep;
    const events=s.takeEvents();
    for(const event of events)this.temper.apply(event,wall);
    this.brain.setDozing(this.quiet && !this.walking);
    this.brain.setMood(this.mood.mood,now);
    const state=s.phase+(this.walking??'');
    if(this.lastState!==state || events.length || wall-this.saved>=SAVE_MS || wall<this.saved){
      this.save(wall);
      if(this.lastState!==state)this.port.sleepState?.(this.quiet,s.sleeping);
      this.lastState=state;
    }
  }

  hide(now:number,wall:number){
    this.gesture=undefined;
    this.touch(now);
    this.sleep.interrupt(now);
    this.sync(now,wall);
  }

  pause(reason:string,on:boolean,now:number,wall:number){
    const before=this.suspended;
    if(on)this.paused.add(reason);else this.paused.delete(reason);
    if(before===this.suspended)return;
    if(before)this.sleep.delay(Math.max(0,now-this.at));
    this.temper.tick(wall,before || this.sleep.sleeping);
    this.at=now;
    this.save(wall);
  }

  private returning=false;
  goHome(now:number,wall:number,skip:boolean){
    this.touch(now);
    this.stopTalking(now);
    this.returning=true;
    this.gesture=undefined;
    if(skip || this.sleep.sleeping || this.suspended){
      if(!this.sleep.sleeping)this.sleep.startAsleep(now);
      this.sync(now,wall);
      this.save(wall);
      this.port.homeReady?.();
      return;
    }
    this.sleep.interrupt(now);
    this.sleep.phase='drowsy';
    this.sleep.since=now-SLEEP.nod;
  }

  step(now:number,wall:number,input:Input){
    if(this.returning){
      if(this.sleep.sleeping)return;
      input={room:input.room,blocked:false};
    }
    if(this.suspended)return;
    const elapsed=now-this.at;
    this.at=now;
    const s=this.sleep;
    if(this.talking && now-this.talkingSince>=REPLY_WAIT_MS)this.stopTalking(now);
    if(elapsed>=TEMPER.away)s.delay(elapsed);
    this.temper.tick(wall,s.sleeping,input.interacting);
    if(input.shaken && s.held)s.shake(now);
    if(this.walking && input.blocked)this.touch(now);
    if(!this.walking){
      if(s.phase==='drowsy' && !input.blocked && now-s.since>=SLEEP.nod && input.room){
        const room=input.room;
        const p=nestPlacement(room.center,room,room.scale);
        s.compact=p.compact;
        const dx=p.center-room.center;
        if(Math.abs(dx)>=1 && this.port.walkTo){
          const id=++this.walkId;
          this.walking=dx<0?'l':'r';
          this.brain.setWalking(this.walking,now);
          this.port.walkTo(room.windowX+dx,WALK_SPEED*room.scale,true).then(result=>{
            if(id!==this.walkId)return;
            this.walking=null;
            this.brain.setWalking(null,this.at);
            if(result!=='arrived')this.touch(this.at);
          }).catch(()=>{if(id===this.walkId)this.touch(this.at)});
        }
      }
      if(!this.walking)s.update(now,{energy:this.returning?0:this.mood.mood.energy,idleMs:this.returning?Infinity:now-this.touched,
        blocked:input.blocked || (!this.returning && this.talking),grumpyMs:this.temper.grumpyMs});
    }
    this.sync(now,wall);
    if(this.returning && s.sleeping)this.port.homeReady?.();
  }

  touch(now:number){
    if(this.returning)return;
    this.touched=now;
    if(this.walking){
      ++this.walkId;
      this.walking=null;
      this.port.cancelWalk?.();
      this.brain.setWalking(null,now);
    }
    if(this.sleep.phase==='drowsy' || this.sleep.phase==='nesting'){
      this.sleep.interrupt(now);
      this.brain.setDozing(false);
    }
  }

  press(side:-1|1,sensitive:boolean){
    if(this.sleep.sleeping)this.gesture={side,sensitive,stroke:false};
  }
  get pressing(){return !!this.gesture}
  move(dx:number,dy:number,now:number,part?:GrabKind){
    const g=this.gesture;
    if(!g || !isDrag(dx,dy))return;
    g.stroke=true;
    g.sensitive ||= part==='waist'||part==='tail';
    if(!g.sensitive)this.sleep.stroke(now,g.side);
  }
  release(now:number,wall:number,cancel=false){
    const g=this.gesture;
    this.gesture=undefined;
    if(!g || cancel)return;
    if(!g.stroke || g.sensitive)this.sleep.poke(now,g.side);
    this.sync(now,wall);
  }
  lift(now:number){
    this.touch(now);
    if(this.quiet)this.sleep.lift(now);
  }
  land(now:number,hard:boolean,wall:number){
    if(!this.sleep.held && !this.sleep.carrying)return;
    this.sleep.putDown(now,hard);
    this.sync(now,wall);
  }
  request(now:number,reduced=false){
    if(this.returning || this.suspended)return;
    this.touch(now);
    this.talking=true;
    this.talkingSince=now;
    this.sleep.request(now,reduced);
  }
  async sendMain(id:string,text:string,now:number,reduced=false){
    this.request(now,reduced);
    try{await this.port.sendMain?.(id,text)}
    catch(error){this.stopTalking(now);throw error}
  }
  stopTalking(now:number){
    this.talking=false;
    this.sleep.talk(now,false);
  }
  completed(id:string,valid:boolean,now:number,wall:number){
    if(this.completedIds.has(id))return;
    this.completedIds.add(id);
    if(this.completedIds.size>64)this.completedIds.delete(this.completedIds.values().next().value!);
    this.stopTalking(now);
    if(!valid)return;
    this.touched=now;
    this.mood.apply({kind:'talked'},now);
    this.temper.apply({kind:'talked'},wall);
    this.save(wall);
  }
  bubble(message:MainBubble,now:number,show:(message:MainBubble)=>void){
    if(message.kind==='notice'){
      this.sleep.notice(now);
      if(message.retryId)this.stopTalking(now);
    }
    show(message);
  }

  petStart(){
    const p=this.brain.petting;
    p.patienceFactor=[1,.8,.6][this.temper.level];
    const effects=this.temper.bond.effects;
    p.resist=effects.resist;
    p.peek=effects.peek;
    this.rubbing={ms:p.activeMs,moved:false,annoyed:false};
  }
  petProgress(wall:number){
    const session=this.rubbing,p=this.brain.petting;
    if(!session)return;
    session.annoyed ||= p.annoyed || p.rejecting || p.phase==='leave' || p.settlingFromWarning;
    const delta=p.activeMs-(session.ms>p.activeMs ? 0 : session.ms);
    session.moved ||= delta>0;
    if(!session.annoyed && delta>0)this.temper.apply({kind:'petted',ms:delta},wall);
    session.ms=p.activeMs;
  }
  petEnd(wall:number){
    if(!this.rubbing)return;
    this.petProgress(wall);
    const p=this.brain.petting;
    if(this.rubbing.moved && !this.rubbing.annoyed && p.comfort>=PET.relax/PET.melt)this.temper.bond.petted(wall);
    this.rubbing=undefined;
    this.save(wall);
  }
  dispose(now:number,wall:number){
    if(this.returning){this.save(wall);return;}
    this.touch(now);
    this.sleep.interrupt(now);
    this.sync(now,wall);
    this.save(wall);
  }
}
