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

export class CuffSprings {
  private at?:number;
  private state=Array.from({length:2},()=>({angle:0,speed:0,height:0}));
  step(arms:Joint[],now?:number,disabled=false) {
    const dt=now===undefined || this.at===undefined ? 0 : (now-this.at)/1000;
    this.at=disabled?undefined:now;
    return this.state.map((s,k)=>{
      const r=arms[k]?.r,sign=k?-1:1;
      if(!r)return 0;
      const height=sign*r[7]/(Math.hypot(r[1],r[4],r[7])||1);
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
      return Math.round(s.angle);
    });
  }
}
