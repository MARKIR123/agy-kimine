import { WALK_SPEED } from '../../shared/walk.js';
import type { PetApi, SessionStatus } from '../../shared/types.js';
import { tidyBed, TIDY_MS, TIDY_OFFSET } from '../actor/tidy-nest.js';

// The lifted tail extends past the usual 64-dot half-frame.
export const TIDY_RIGHT = 80;
export const TIDY_COOLDOWN = 5 * 60_000;
type Room = { center:number; scale:number; windowX:number; x:number; width:number };
type Port = Partial<Pick<PetApi,'walkTo'|'cancelWalk'>>;
export function canTidy(status:SessionStatus|undefined, phone:boolean, reduced:boolean, occupied:boolean) {
  return !occupied && !phone && !reduced &&
    status!=='working' && status!=='thinking' && status!=='waiting' && status!=='maybe-waiting';
}
type State = 'waiting' | 'walking' | 'turning' | 'playing' | 'fading';
interface Visit {
  bed:number;
  scale:number;
  state:State;
  since:number;
  direction:'walk_l'|'walk_r';
}

function fits(room:Room, bed:number) {
  const {center,x,width,scale}=room;
  return Math.abs(center-bed)<=112*scale && bed-64*scale>=x &&
    bed+(TIDY_OFFSET+TIDY_RIGHT)*scale<=x+width;
}

// The basket stays in desktop coordinates while the window follows the cat.
// Settle from the walk before handing the controller the first planted key.
export class TidyRoutine {
  private visit?:Visit;
  private next=-Infinity;
  private drop?:{until:number; offset:number};
  constructor(private port:Port,private random=()=>Math.random()) {}

  get active(){return !!this.visit && this.visit.state!=='fading'}
  get visible(){return !!this.visit}
  get walking(){return this.visit?.state==='walking'}
  get playing(){return this.visit?.state==='playing'}

  // A sleeping cat can be carried by the basket. Remember one drop, but
  // wait for her to get up before deciding whether to leave the basket out.
  dropped(now:number,asleep:boolean,offset=0){
    this.drop={until:asleep ? Infinity : now+4000,offset};
  }
  get pendingDrop(){return !!this.drop}

  prepare(now:number,room:Room|undefined,natural:boolean,blocked:boolean) {
    const moved=this.drop && now<=this.drop.until ? this.drop : undefined;
    this.drop=undefined;
    if (!room || blocked || (!natural && !moved) || now<this.next || !this.port.walkTo ||
        this.active) return false;
    const bed=room.center+(moved?.offset??0)*room.scale;
    if (!fits(room,bed) || this.random()>=(moved ? .35 : .2)) return false;
    this.visit={bed,scale:room.scale,state:'waiting',since:now,direction:'walk_r'};
    return true;
  }

  interrupt(now:number) {
    const v=this.visit;
    if(!v || v.state==='fading')return;
    if(v.state==='walking')this.port.cancelWalk?.();
    v.state='fading';
    v.since=now;
  }

  step(now:number,room:Room|undefined,awake:boolean,free:boolean) {
    const v=this.visit;
    if(!v)return;
    if(!room || room.scale!==v.scale || !fits(room,v.bed)){
      this.interrupt(now);
      this.visit=undefined;
      return;
    }
    if(v.state==='fading'){
      if(now-v.since>=240)this.visit=undefined;
      return;
    }
    if(!free){this.interrupt(now);return}
    if(!awake){
      if(v.state!=='waiting')this.interrupt(now);
      return;
    }
    const dx=v.bed+TIDY_OFFSET*v.scale-room.center;
    if(v.state==='waiting'){
      if(Math.abs(dx)<1){
        v.state='turning';
        v.since=now;
        return;
      }
      v.state='walking';
      v.since=now;
      v.direction=dx<0?'walk_l':'walk_r';
      void this.port.walkTo!(room.windowX+dx,WALK_SPEED*v.scale,true).then(result=>{
        if(this.visit!==v || v.state!=='walking')return;
        if(result==='arrived'){v.state='turning';v.since=NaN}
        else this.visit=undefined;
      }).catch(()=>{if(this.visit===v && v.state==='walking')this.visit=undefined});
    } else if(v.state==='turning'){
      if(!Number.isFinite(v.since))v.since=now;
      if(now-v.since<320)return;
      if(Math.abs(dx)>1){this.interrupt(now);return}
      v.state='playing';
      v.since=now;
      this.next=now+TIDY_COOLDOWN;
    } else if(v.state==='playing' && (Math.abs(dx)>1 || now-v.since>=TIDY_MS)){
      this.interrupt(now);
    }
  }

  get walkAnim(){return this.walking ? this.visit!.direction : undefined}
  visual(now:number,center:number) {
    const v=this.visit;
    if(!v || v.state==='waiting')return;
    const offset=this.playing ? -TIDY_OFFSET : (v.bed-center)/v.scale;
    return tidyBed(offset,this.playing?now-v.since:0,v.state==='fading'?Math.max(0,1-(now-v.since)/240):1);
  }
}
