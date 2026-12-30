import type { ActorData } from './types.js';
import type { Joint } from './collision.js';

// Only the uploaded vertex buffer changes. Blend out the two new joints at
// the forearm seam, so bending the trim cannot open a gap in the sleeve.
export function cuffRig(data:ActorData,raw:ArrayBuffer) {
  const verts=new Uint8Array(raw,0,Number(data.nv)*24).slice();
  const view=new DataView(raw), material=(data.G as Record<string,number>).cuff;
  const joints=['foreL','foreR'].map(name=>({
    parent:data.names.indexOf(name),head:[0,0,0],near:Infinity,far:0,count:0,
  }));
  const scale=1.2/32767;
  const rows:number[]=[];
  for(let i=0;i<verts.length;i+=24) {
    if((verts[i+6]&31)!==material)continue;
    const j=joints.find(b=>b.parent===verts[i+16]);
    if(!j)continue;
    rows.push(i);
    const y=Math.abs(view.getInt16(i+2,true))*scale;
    j.near=Math.min(j.near,y);
    j.far=Math.max(j.far,y);
    j.head[0]+=view.getInt16(i,true)*scale;
    j.head[2]+=view.getInt16(i+4,true)*scale;
    j.count++;
  }
  for(const [k,j] of joints.entries())if(j.count){
    j.head[0]/=j.count;
    j.head[1]=k?-j.near:j.near;
    j.head[2]/=j.count;
  }
  for(const i of rows){
    const k=verts[i+16]===joints[0].parent?0:1;
    const j=joints[k];
    const y=Math.abs(view.getInt16(i+2,true))*scale;
    const weight=Math.round(255*(y-j.near)/(j.far-j.near||1));
    verts[i+17]=data.names.length+k;
    verts.set([255-weight,weight,0,0],i+20);
  }
  return {verts,joints};
}

const clamp=(v:number,low:number,high:number)=>Math.max(low,Math.min(high,v));
const gravity=(r:number[],index:number)=>
  clamp((index?-1:1)*r[7]/(Math.hypot(r[1],r[4],r[7])||1),-1,1);

export interface Drape {
  coverage:number;
  rise:number;
  travel:number;
}

// Exact damped response to a linearly moving target. Integrating the ramp
// rather than a sequence of held samples keeps the delay independent of FPS.
class Hem {
  value=0;
  speed=0;
  goal=0;

  step(height:number,dt:number):Drape {
    // Below the lowest relaxed fold the hanging mesh owns the silhouette.
    const goal=Math.max(-.60,height);
    if(dt<0 || dt>.3){
      this.value=goal;
      this.speed=0;
    }else if(dt>0){
      const decay=14,frequency=21;
      const slope=(goal-this.goal)/dt;
      const delay=2*decay*slope/(decay*decay+frequency*frequency);
      const a=this.value-this.goal+delay,b=(this.speed-slope+decay*a)/frequency;
      const c=Math.cos(frequency*dt),s=Math.sin(frequency*dt),k=Math.exp(-decay*dt);
      const offset=k*(a*c+b*s);
      this.value=goal-delay+offset;
      this.speed=slope-decay*offset+k*frequency*(b*c-a*s);
      if(Math.abs(this.value-goal)<.002 && Math.abs(this.speed)<.04){
        this.value=goal;
        this.speed=0;
      }
    }
    this.goal=goal;
    const t=clamp((goal+.60)/.46,0,1);
    return {coverage:t*t*(3-2*t),rise:clamp(this.value,0,1),
      travel:clamp(3.8*(goal-this.value),-1.6,1.6)};
  }
}

export class CuffSprings {
  private lastFold?:number;
  private hems=[new Hem(),new Hem()];
  get moving(){
    return this.lastFold!==undefined && this.hems.some(h=>h.speed!==0 || h.value!==h.goal);
  }

  reset(){
    this.at=this.lastFold=undefined;
    for(const s of this.state)s.angle=s.speed=s.height=0;
  }

  drape(arms:Joint[],now?:number,disabled=false){
    const dt=disabled || now===undefined || this.lastFold===undefined ? Infinity : (now-this.lastFold)/1000;
    this.lastFold=disabled?undefined:now;
    return this.hems.map((h,i)=>h.step(gravity(arms[i].r,i),dt));
  }

  private at?:number;
  private state=Array.from({length:2},()=>({angle:0,speed:0,height:0}));
  step(arms:Joint[],now?:number,disabled=false) {
    const dt=now===undefined || this.at===undefined ? 0 : (now-this.at)/1000;
    this.at=disabled?undefined:now;
    return this.state.map((s,k)=>{
      const r=arms[k]?.r,sign=k?-1:1;
      if(!r)return 0;
      const height=gravity(r,k);
      const down=-sign*r[8]/(Math.hypot(r[2],r[5],r[8])||1);
      if(disabled || dt<0 || dt>.3 || now===undefined) {
        s.angle=s.speed=0;
      } else if(dt>0){
        const impulse=sign*(s.height-height)/dt*2;
        const goal=Math.max(-9,Math.min(9,down*6+impulse));
        const n=Math.ceil(dt*120),h=dt/n;
        for(let i=0;i<n;i++){
          s.speed+=((goal-s.angle)*270-18*s.speed)*h;
          s.angle=Math.max(-10,Math.min(10,s.angle+s.speed*h));
        }
        if(Math.abs(s.angle-goal)<.01 && Math.abs(s.speed)<.1){s.angle=goal;s.speed=0;}
      }
      s.height=height;
      return s.angle;
    });
  }
}
