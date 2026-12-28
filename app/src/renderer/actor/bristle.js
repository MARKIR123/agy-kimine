// A bind-space shape key in native dots. One target per mesh, shared by
// normal and pickup renderers. UV seams get the same offset on both sides.
const cache = new WeakMap();
const ramp = (a,b,x) => {
  const t=Math.min(1,Math.max(0,(x-a)/(b-a)));
  return t*t*(3-2*t);
};
const point = (d,width) => Math.max(0,1-Math.abs(d)/width);

// Sample the rest chain once. The last joint sits inside the rounded tuft.
function tailPath(actor) {
  const joints=actor.names.flatMap((n,i)=>/^tail\d+$/.test(n)
    ? [actor.heads[i].map(v=>v/actor.px)] : []);
  if(joints.length<2)return [];
  const last=joints.at(-1);
  joints.push([last[0]-1,last[1]+.65,last[2]+3.4]);
  const path=[];
  let length=0;
  for(let i=0;i<joints.length-1;i++){
    for(let step=0;step<=6;step++){
      const t=step/6;
      const p=joints[i].map((b,j)=>{
        const a=joints[Math.max(0,i-1)][j],c=joints[i+1][j],d=joints[Math.min(joints.length-1,i+2)][j];
        return b+.5*t*(c-a+t*(2*a-5*b+4*c-d+t*(3*(b-c)+d-a)));
      });
      if(path.length){
        const q=path.at(-1), dx=p[0]-q.x,dy=p[1]-q.y,dz=p[2]-q.z;
        const span=Math.hypot(dx,dy,dz);
        if(span<.001)continue;
        q.dx=dx/span;q.dy=dy/span;q.dz=dz/span;q.span=span;
        length+=span;
      }
      path.push({x:p[0],y:p[1],z:p[2],length});
    }
  }
  path.pop();
  return path;
}

function brush(path,x,y,z,out,i) {
  let min=Infinity, along=0,rx=0,ry=0,rz=0,axis;
  for(const a of path){
    const u=x-a.x,v=y-a.y,w=z-a.z;
    const t=Math.max(0,Math.min(a.span,u*a.dx+v*a.dy+w*a.dz));
    const h=u-t*a.dx,j=v-t*a.dy,k=w-t*a.dz;
    const d=h*h+j*j+k*k;
    if(d<min){
      min=d;along=a.length+t;rx=h;ry=j;rz=k;axis=a;
    }
  }
  if(!axis || min<.01)return;
  const r=Math.sqrt(min),strength=ramp(3,19,along);
  // Offset neighbouring locks along the shaft so the profile has broken,
  // swept points instead of regular rings. Continue onto the end cap.
  const cap=Math.max(0,rx*axis.dx+ry*axis.dy+rz*axis.dz);
  const angle=Math.atan2(rz*(axis.dy-axis.dx)+(rx-ry)*axis.dz,rx+ry);
  const u=along+cap+.45*Math.sin(2*angle+.1*along);
  const phase=u/7.2+.054*Math.sin(u*.39)+.25;
  const peak=point(phase-Math.round(phase),.35);
  const swept=peak*(6.2+1.1*Math.cos(3*angle+along*.5));
  const tip=Math.atan2(ry,rz);
  const spray=Math.max(0,Math.cos(9*tip+rx*.12+Math.sin(tip*4)))*4.7*ramp(0,3,Math.hypot(ry,rz));
  const tuft=swept+(spray-swept)*ramp(53,58,along);
  const grow=strength*(.48+tuft/Math.max(3,r));
  const sweep=strength*peak*2.7*(1-ramp(0,5,cap));
  out[i]=rx*grow+axis.dx*sweep;
  out[i+1]=ry*grow+axis.dy*sweep;
  out[i+2]=rz*grow+axis.dz*sweep;
}

// Unequal roots, widths and lengths on each side of the long hair.
const locks=[[9,4,7],[14,3,5],[21,5,8],[29,5,7],[36,4,6],[41,4,7],[47,3,5],[54,4,4]];
const crown=[[-15,4,4],[-9,3,5],[-4,3,3],[5,3,4],[11,4,5],[16,3,3]];
function hair(g,part,x,y,z,out,i){
  const side=Math.sign(y),w=Math.abs(y);
  if(part===g.back){
    const ends=ramp(14,35,w)*ramp(57,34,z);
    let spike=0;
    if(w>15 && z<60)for(const [h,r,l] of locks){
      const band=z-h-.18*(x+10)+side*Math.sin(h);
      spike=Math.max(spike,l*point(band,r));
    }
    spike*=ramp(15,33,w)*ramp(-3,-10,x);
    out[i]=-ramp(3,-22,x)*ramp(63,35,z)*(2+spike*.45);
    out[i+1]=side*(4.8*ends+spike);
    out[i+2]=4.3*ends+.92*spike;
  }
  if(part===g.back || part===g.front){
    const top=ramp(72,81,z);
    let lift=0;
    if(top)for(const [c,r,l] of crown)lift=Math.max(lift,l*point(y-c+.08*x,r));
    out[i+1]+=side*top*lift*.46;
    out[i+2]+=top*lift*1.29;
    if(part===g.front)out[i+2]+=.9*ramp(61,48,z);
  }else if(part===g.side){
    out[i+1]=side*ramp(55,32,z)*2;
    out[i+2]=ramp(52,32,z)*1.5;
  }else if(part===g.ear){
    out[i+1]=side*ramp(58,66,z)*ramp(80,69,z)*1.3;
  }else if(part===g.ahoge){
    out[i+1]=-.16*y*ramp(81,92,z);
    out[i+2]=.15*(z-80);
  }
}

export function bristleTarget(actor,raw) {
  if(!actor.heads || !actor.G?.tail)return null;
  if(cache.has(actor.heads))return cache.get(actor.heads);
  const {G:g,nv,nf,px}=actor,path=tailPath(actor);
  if(!path.length)return null;
  // live.js packs 24 bytes per vertex. Position and normal deltas use
  // signed normalized shorts, with normal differences stored at half scale.
  const xyz=new Int16Array(raw,0,nv*12),norm=new Int8Array(raw,0,nv*24);
  const faces=new Uint32Array(raw,nv*24,nf*3);
  const unit=1.2/32767/px;
  const delta=new Float32Array(nv*3),packed=new Int16Array(nv*8);
  const active=new Uint8Array(nv);
  for(let v=0;v<nv;v++){
    const part=xyz[12*v+3]&31;
    if(part!==g.tail && part!==g.back && part!==g.front && part!==g.ear && part!==g.side && part!==g.ahoge)continue;
    const i=v*3,x=xyz[v*12]*unit,y=xyz[v*12+1]*unit,z=xyz[v*12+2]*unit;
    if(part===g.tail){
      brush(path,x,y,z,delta,i);
      packed[8*v+3]=32767;
    }else hair(g,part,x,y,z,delta,i);
    if(delta[i] || delta[i+1] || delta[i+2]){
      active[v]=1;
      for(let j=0;j<3;j++)packed[v*8+j]=Math.round(delta[i+j]*px*32767);
    }
  }
  // Area-weighted target normals, oriented like the original packed normals.
  const sum=new Float32Array(nv*3);
  const pos=(v,j)=>xyz[v*12+j]*unit+delta[v*3+j];
  for(let k=0;k<faces.length;k+=3){
    const a=faces[k],b=faces[k+1],c=faces[k+2];
    if(!(active[a] || active[b] || active[c]))continue;
    const x=pos(b,0)-pos(a,0),y=pos(b,1)-pos(a,1),z=pos(b,2)-pos(a,2);
    const u=pos(c,0)-pos(a,0),v=pos(c,1)-pos(a,1),w=pos(c,2)-pos(a,2);
    for(let j=k;j<k+3;j++){
      const i=3*faces[j];
      sum[i]+=y*w-z*v;sum[i+1]+=z*u-x*w;sum[i+2]+=x*v-y*u;
    }
  }
  for(let v=0;v<nv;v++)if(active[v]){
    const i=v*3,j=v*24+8;
    const len=Math.hypot(sum[i],sum[i+1],sum[i+2]);
    if(len<1e-6)continue;
    const dot=sum[i]*norm[j]+sum[i+1]*norm[j+1]+sum[i+2]*norm[j+2];
    const scale=(dot<0?-1:1)/len;
    for(let k=0;k<3;k++)packed[v*8+4+k]=Math.round((sum[i+k]*scale-norm[j+k]/127)*16383);
  }
  cache.set(actor.heads,packed);
  return packed;
}
