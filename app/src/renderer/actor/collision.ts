import type { ActorData,ActorPose } from './types.js';
import { dot,fitVolumes,length,plus,sub,unit,type Vec,type Shape } from './collision-fit.js';
import { FPS } from './cadence.js';
import bed from './nest/nest.json';

export interface Joint { r:number[]; t:number[] }
type Volume=Shape & { basis?:number[]; group:number; reach:number; centre:Vec };
type Contact={ p:Vec; n:Vec; depth:number };
type Pair={ a:Volume; b:Volume; allowance:number };
export type Depths=Record<string,number>;
const clamp=(x:number,lo=0,hi=1)=>Math.max(lo,Math.min(hi,x));
const zero=():Vec=>[0,0,0];
function cross(a:Vec,b:Vec):Vec {
  return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
}
function transform(j:Joint,v:Vec,px:number):Vec {
  const {r,t}=j,x=v[0],y=v[1],z=v[2];
  return [r[0]*x+r[1]*y+r[2]*z+t[0]/px,r[3]*x+r[4]*y+r[5]*z+t[1]/px,r[6]*x+r[7]*y+r[8]*z+t[2]/px];
}
function col(m:number[],i:number):Vec { return [m[i],m[i+3],m[i+6]]; }
function rotate(p:Vec,origin:Vec,m:number[]) {
  const x=p[0]-origin[0],y=p[1]-origin[1],z=p[2]-origin[2];
  p[0]=origin[0]+x*m[0]+y*m[1]+z*m[2];
  p[1]=origin[1]+x*m[3]+y*m[4]+z*m[5];
  p[2]=origin[2]+x*m[6]+y*m[7]+z*m[8];
}
function rotation(v:Vec) {
  const a=length(v),x=v[0]/a,y=v[1]/a,z=v[2]/a;
  const c=Math.cos(a),s=Math.sin(a),t=1-c;
  return [c+x*x*t,x*y*t-z*s,x*z*t+y*s,x*y*t+z*s,c+y*y*t,y*z*t-x*s,x*z*t-y*s,y*z*t+x*s,c+z*z*t];
}
function group(name:string) {
  if (/^tail/.test(name)) return 4;
  if (/^hair/.test(name)) return 3;
  if (/^(arm|fore|hand)/.test(name)) return 2;
  if (/^(shin|thigh)/.test(name)) return 1;
  return 0;
}
function enabled(a:Volume,b:Volume) {
  if (a.group===4) {
    if (a.name==='tail1' && b.name==='hips') return false;
    return b.group!==4 || +a.name.slice(-1)-(+b.name.slice(-1))>1;
  }
  if (a.group===3) return (b.group===0 || b.group===2) && !(b.name==='head' && a.name.endsWith('1'));
  if (a.group===2) return b.group===0 && !(a.name.startsWith('arm') && b.name==='chest');
  return a.group===1 && b.group===0 && !(a.name.startsWith('thigh') && b.name==='hips');
}

// Segment/segment closest points with endpoints clamped, including zero-length
// capsules. In the ellipsoid frame minimize distance in normalized coordinates.
function collision(a:Volume,b:Volume):Contact|null {
  const ca=a.centre,cb=b.centre;
  if ((ca[0]-cb[0])**2+(ca[1]-cb[1])**2+(ca[2]-cb[2])**2>(a.reach+b.reach)**2) return null;
  const u=sub(a.b,a.a),w=sub(a.a,b.a);
  if (b.axes && b.basis) {
    const m=b.basis;
    const local=(v:Vec):Vec=>[(m[0]*v[0]+m[3]*v[1]+m[6]*v[2])/b.axes![0],
      (m[1]*v[0]+m[4]*v[1]+m[7]*v[2])/b.axes![1],(m[2]*v[0]+m[5]*v[1]+m[8]*v[2])/b.axes![2]];
    const d=local(u),o=local(w);
    const t=clamp(-dot(o,d)/(dot(d,d)||1));
    const n=plus(w,u,t),r=length(n),l=length(plus(o,d,t));
    const depth=(l>1e-6?r/l:Math.min(...b.axes))+a.radius-r;
    if (depth<=0) return null;
    // The normal of an ellipsoid is the gradient of its implicit surface.
    // A radial push has zero torque if the pivot is near the hip centre.
    const g=plus(o,d,t).map((v,i)=>v/b.axes![i]);
    const normal:Vec=[0,3,6].map(i=>m[i]*g[0]+m[i+1]*g[1]+m[i+2]*g[2]) as Vec;
    return {p:plus(a.a,u,t),n:r>1e-5?unit(normal):[1,0,0],depth};
  }
  const v=sub(b.b,b.a),uu=dot(u,u),vv=dot(v,v),uv=dot(u,v),uw=dot(u,w),vw=dot(v,w);
  const det=uu*vv-uv*uv;
  let t=det>1e-8?clamp((uv*vw-vv*uw)/det):0;
  const k=clamp((vw+t*uv)/(vv||1));
  t=clamp((k*uv-uw)/(uu||1));
  const p=plus(a.a,u,t),n=sub(p,plus(b.a,v,k)),distance=length(n);
  const depth=a.radius+b.radius-distance;
  if (depth<=0) return null;
  return {p,n:distance>1e-6?unit(n):length(sub(ca,cb))>1e-6?unit(sub(ca,cb)):[1,0,0],depth};
}

export interface Support { floor:number; rim?:{ y:number; z:number; scale:number } }
function support(a:Volume,s:Support):Contact|null {
  const low=a.a[2]<a.b[2]?a.a:a.b;
  let depth=s.floor+a.radius-low[2],p=low,n:Vec=[0,0,1];
  if (s.rim) {
    const {y,z,scale}=s.rim;
    const {depthRadius:rx,widthRadius:ry,rimRadius:r}=bed.collision;
    if (low[2]>=z+r*scale+a.radius && depth<=0) return null;
    if ((low[0]/rx)**2+((low[1]-y)/ry)**2>1) depth-=bed.h*scale*(1-bed.collision.cushionRow/bed.h);
    // Sample the cylindrical shaft as well as both caps against the ring.
    const steps=Math.max(1,Math.ceil((a.reach-a.radius)/3)),shaft=sub(a.b,a.a);
    for(let i=0;i<=steps;i++){
      const v=plus(a.a,shaft,i/steps);
      const x=v[0],dy=v[1]-y,dz=v[2]-z;
      const rho=Math.sqrt((x/rx)**2+(dy/ry)**2);
      if(rho<.01 || dz>r*scale+a.radius) continue;
      const radial=1-1/rho;
      const offset:Vec=[x*radial,dy*radial,dz];
      const l=length(offset), overlap=r*scale+a.radius-l;
      if(overlap>depth){
        depth=overlap;p=v;
        n=dz>-.8*r*scale ? unit([offset[0],offset[1],Math.max(dz,r*scale*.9)]) :
          l>.001?unit(offset):[0,0,1];
      }
    }
  }
  return depth>0?{p,n,depth}:null;
}

// An arm or tuft may pass in front of the skull without touching it in 3D.
// Keep the small projected eye/mouth area clear as a separate visual constraint.
function face(a:Volume,head:Volume,yaw:number,stretch:boolean):Contact|null {
  const c=Math.cos(yaw),s=Math.sin(yaw),h=head.axes!,m=head.basis!;
  const centre=plus(head.centre,col(m,2),-h[2]*.23);
  const rel=sub(a.a,centre),v=sub(a.b,a.a);
  const side=rel[1]*c+rel[0]*s,du=v[1]*c+v[0]*s;
  const t=clamp(-(side*du+rel[2]*v[2])/(du*du+v[2]*v[2]||1));
  const p=plus(a.a,v,t);
  if ((p[0]-centre[0])*c-(p[1]-centre[1])*s<h[0]*.42) return null;
  const x=side+du*t,z=p[2]-centre[2],l=Math.sqrt(x*x+z*z);
  // The stretch tucks the fists against the cheeks. Reserve the centre
  // of the face for the eyes and mouth while keeping full skull contact.
  const depth=a.radius+h[1]*(a.group!==2 ? .57 : stretch ? .45 : .74)-l;
  return depth>0?{p,n:l>.001?[s*x/l,c*x/l,z/l]:[0,0,-1],depth}:null;
}

// All coordinates below are in native dots. The solver owns one history per
// renderer; the incoming world matrices are fresh on every pose evaluation.
export class Collision {
  readonly volumes:Volume[];
  readonly pairs:Pair[]=[];
  readonly heads:Vec[];
  readonly joints:number[]=[];
  readonly chain:number[][]=[];
  readonly children:number[][]=[];
  readonly affected:Volume[][]=[];
  private pivots:Vec[]=[];
  private correction:Vec[]=[];
  private last:Vec[]=[];
  private previous:Vec[]=[];
  private time=-Infinity;
  private body?:Support;
  private head?:Volume;
  private matrices:Joint[]=[];
  private priorInput:Vec[]=[];
  private px:number;
  private yaw=0;
  private fists=0;
  private coverMouth=false;
  private stretch=false;
  private binds:Shape[];
  private ground:number;
  private seated=false;
  private allowedFloor=new Map<string,number>();
  constructor(data:ActorData,shapes:Shape[]) {
    this.px=data.px;
    this.ground=data.top/data.px-((Number(data.height)||144)-144)/2+11-141;
    this.heads=data.heads.map(p=>p.map(x=>x/data.px) as Vec);
    this.binds=shapes.slice().sort((a,b)=>group(a.name)-group(b.name)||a.joint-b.joint);
    this.volumes=this.binds.map(s=>({...s,centre:zero(),reach:0,group:group(s.name)}));
    this.head=this.volumes.find(v=>v.name==='head');
    for(const a of this.volumes) {
      if(!a.group) continue;
      for(const b of this.volumes) if(enabled(a,b)) this.pairs.push({a,b,allowance:0});
      if(this.chain[a.joint])continue;
      const path:number[]=[];
      for(let j=a.joint;j>=0 && group(data.names[j])===a.group;j=data.parents[j])path.push(j);
      this.chain[a.joint]=path;
      this.joints.push(a.joint);
    }
    for(const i of this.joints){
      this.children[i]=this.joints.filter(j=>this.chain[j].includes(i));
      this.affected[i]=this.volumes.filter(v=>this.children[i].includes(v.joint));
      this.last[i]=zero();
    }
    this.calibrate(data.names.map(()=>({r:[1,0,0,0,1,0,0,0,1],t:[0,0,0]})));
  }

  static fit(data:ActorData,raw:ArrayBuffer) { return new Collision(data,fitVolumes(data,raw)); }

  get support(){ return this.body; }
  onReset?:()=>void;

  reset() {
    this.onReset?.();
    this.time=-Infinity;
    this.previous=[];
    this.priorInput=[];
    for(const i of this.joints)this.last[i]=zero();
  }

  calibrate(bind:Joint[]) {
    this.place(bind,{});
    for(const pair of this.pairs)pair.allowance=Math.max(pair.allowance,collision(pair.a,pair.b)?.depth??0);
    for(const a of this.volumes) this.allowedFloor.set(a.name,Math.max(0,this.ground+a.radius-Math.min(a.a[2],a.b[2])));
  }

  private place(matrices:Joint[],pose:ActorPose) {
    this.matrices=matrices;
    const scene=pose.collision, nest=scene?.nest;
    const floor=scene?.floor??this.ground;
    this.body=scene?.floating?undefined:{floor};
    if(nest){
      const {rimRow,cushionRow}=bed.collision;
      const scale=nest.height/bed.h;
      this.body={floor:nest.z-cushionRow*scale,rim:{y:nest.x,z:nest.z-rimRow*scale,scale}};
    }
    this.seated=!!pose.seated;
    this.coverMouth=pose.yawn!==undefined;
    this.stretch=!!pose.stretch;
    this.fists=Math.max(...(pose.fists??[0,0]));
    this.yaw=pose.yaw??0;
    for(const i of this.joints) this.pivots[i]=transform(matrices[i],this.heads[i],this.px);
    for(let i=0;i<this.volumes.length;i++){
      const a=this.volumes[i],src=this.binds[i],j=matrices[a.joint];
      a.a=transform(j,src.a,this.px);
      a.b=transform(j,src.b,this.px);
      a.centre=plus(a.a,sub(a.b,a.a),.5);
      if(src.axes){
        a.basis=j.r.slice();
        a.axes=src.axes.map((r,k)=>{
          const scale=length(col(j.r,k))||1;
          for(let l=k;l<9;l+=3)a.basis![l]/=scale;
          return r*scale;
        }) as Vec;
        a.radius=Math.max(...a.axes);
      } else {
        // Radial stretch is the geometric mean in the section normal to the
        // shaft, not the scale along a lengthened sleeve.
        const area=Math.abs(dot(col(j.r,0),cross(col(j.r,1),col(j.r,2))));
        const stretch=length(sub(a.b,a.a))/(length(sub(src.b,src.a))||1);
        a.radius=src.radius*Math.sqrt(area/(stretch||1));
        if(a.group===4)a.radius*=pose.tailWidth??1;
        if(a.name.startsWith('hand')){
          const k=pose.fists?.[a.name.endsWith('L')?0:1]??0;
          const facing=clamp(((a.name.endsWith('L')?1:-1)*unit(col(j.r,1))[0]-.24)/.48);
          const radius=3.32+4.18*facing*facing*(3-2*facing);
          a.radius+=(radius-a.radius)*k;
          a.a=plus(a.a,sub(a.centre,a.a),k);
          a.b=plus(a.b,sub(a.centre,a.b),k);
        }
      }
      a.reach=a.radius+.5*length(sub(a.a,a.b));
    }
  }

  private turn(i:number,v:Vec) {
    if(dot(v,v)<1e-10)return;
    const r=rotation(v),origin=this.pivots[i];
    for(const a of this.affected[i]){
      rotate(a.a,origin,r);rotate(a.b,origin,r);rotate(a.centre,origin,r);
    }
    for(const j of this.children[i]){
      if(j!==i)rotate(this.pivots[j],origin,r);
      const m=this.matrices[j],src=m.r;
      const out=new Array<number>(9);
      for(let k=0;k<9;k+=3)for(let l=0;l<3;l++)
        out[k+l]=r[k]*src[l]+r[k+1]*src[l+3]+r[k+2]*src[l+6];
      const t=m.t.slice() as Vec;
      rotate(t,plus(zero(),origin,this.px),r);
      this.matrices[j]={r:out,t};
    }
    this.correction[i]=plus(this.correction[i],v,1);
  }

  // Damped angular projection. Ancestors share the displacement, with higher
  // compliance at the free end. No translation or bone rescaling is introduced.
  private push(a:Volume,hit:Contact,depth:number) {
    const path=this.chain[a.joint];
    const axes:Vec[]=[];
    let sum=1;
    for(let k=0;k<path.length;k++){
      const i=path[k],arm=sub(hit.p,this.pivots[i]);
      const axis=cross(arm,hit.n);
      if(dot(axis,axis)<.01 && k===0){
        const ref=this.previous[this.volumes.indexOf(a)]??[1,0,0];
        const tangent=cross(arm,ref);
        if(length(tangent)>.01)axes.push(unit(tangent));else axes.push([0,1,0]);
      } else axes.push(axis);
      sum+=dot(axes[k],axes[k])/(1+2*k*k*k);
    }
    for(let k=0;k<path.length;k++){
      const i=path[k],axis=axes[k];
      const angle=Math.min(.22,depth*.96*length(axis)/sum/(1+2*k*k*k));
      if(angle<.0002) continue;
      const delta=plus(zero(),unit(axis),angle);
      const next=plus(this.correction[i],delta,1);
      const max=a.group===4?1.08:a.group===1?1.35:1.24;
      if(length(next)>max) this.turn(i,sub(plus(zero(),unit(next),max),this.correction[i]));
      else this.turn(i,delta);
    }
  }

  private contacts(report?:Depths) {
    let worst=0;
    const apply=(v:Volume,b:string,h:Contact|null,allowed:number,margin:number)=>{
      if(!h || h.depth<=allowed)return;
      const d=h.depth-allowed;
      if(report){ report[v.name+'/'+b]=d;return; }
      if(d>margin+.04){
        worst=Math.max(worst,d-margin);
        this.push(v,h,d-margin);
      }
    };
    for(const {a,b,allowance} of this.pairs){
      const h=collision(a,b);
      if(!report && h && h.depth>allowance && this.previous.length) {
        const from=sub(this.previous[this.volumes.indexOf(a)],this.previous[this.volumes.indexOf(b)]);
        if(dot(h.n,from)<0 && dot(from,from)>1)h.n=unit(from);
      }
      // With a fluffed tail, two caps sharing the intervening link already
      // touch when straight. Don't spend the next pass pushing along the link.
      const adjacentCaps=a.group===4 && b.group===4 && a.joint-b.joint===2;
      apply(a,b.name,h,allowance,adjacentCaps?1.8:b.name==='head' && a.group===2?1.4:.75);
    }
    for(const a of this.volumes){
      if(!a.group)continue;
      if(this.body){
        const nest=this.body.rim;
        // The round hand capsule extends past the planted fingertips.
        // Use the same support point as the side-sit IK for this contact.
        const finger=this.seated && !nest && a.name==='handR'
          ? transform(this.matrices[a.joint],[7.688,-49.573,33.725],this.px) : undefined;
        const contact:Contact|null=finger
          ? {p:finger,n:[0,0,1],depth:this.body.floor-finger[2]} : support(a,this.body);
        apply(a,nest?'nest':'floor',contact,nest?0:this.allowedFloor.get(a.name)??0,
          nest?bed.collision.softness*.65:.55);
      }
      if(this.head && (a.group===4 || (a.group===2 && this.fists>.15))) {
        // Intentional screen overlap at the mouth and gold eye. Keep all
        // physical contacts with the head, hair and chest above.
        if(this.coverMouth && a.group===2 && a.name.endsWith('L'))continue;
        apply(a,'gaze',face(a,this.head,this.yaw,this.stretch),0,.15);
      }
    }
    return worst;
  }

  /** Maximum penetration in native dots per constrained pair, after subtracting
   * only the calibrated rest overlap. A missing pair has zero penetration. */
  depths() {
    const result:Depths={};
    this.contacts(result);
    return result;
  }
  snapshot() {
    const depths=this.depths();
    return {volumes:structuredClone(this.volumes),body:this.body,depths,yaw:this.yaw};
  }

  // Test/diagnostic entry point. The solver replaces only displaced joints,
  // so an untouched pose is bit-for-bit identical to the incoming one.
  inspect(matrices:Joint[],pose:ActorPose) {
    this.place(matrices,pose);
    return this.depths();
  }
  solve(matrices:Joint[],pose:ActorPose) {
    const now=pose.collision?.now??(Number.isFinite(this.time)?this.time+1000/FPS.active:0);
    if(now<this.time || now-this.time>300)this.reset();
    const elapsed=Number.isFinite(this.time)?now-this.time:Infinity;
    this.time=now;
    this.place(matrices,pose);
    const raw=this.volumes.map(v=>v.centre.slice() as Vec);
    let travel=0;
    for(let i=0;i<raw.length && this.previous.length;i++) {
      const d=sub(raw[i],this.priorInput[i]);
      travel=Math.max(travel,dot(d,d));
    }
    this.priorInput=raw;
    const steps=Math.min(8,Math.max(1,Math.ceil(Math.sqrt(travel)/6)));
    const start:Vec[]=[];
    let constrained=false;
    for(const i of this.joints){
      this.correction[i]=zero();
      start[i]=this.last[i];
      if(dot(start[i],start[i])>1e-7)constrained=true;
    }
    const decay=Math.exp(-elapsed/175);
    const target=matrices.slice();
    let excess=0;
    for(let k=1;k<=steps;k++){
      if(k>1) {
        for(const j of this.joints)matrices[j]=target[j];
        this.place(matrices,pose);
        for(const j of this.joints)this.correction[j]=zero();
      }
      const blend=1-k/steps;
      for(const i of this.joints) {
        const last=start[i];
        if(dot(last,last)>1e-7)this.turn(i,plus(zero(),last,decay+(1-decay)*blend));
        if(blend>0){
          const a=this.volumes.find(v=>v.joint===i)!;
          const prev=this.previous[this.volumes.indexOf(a)];
          const pivot=this.pivots[i];
          const from=unit(sub(a.centre,pivot)),to=unit(sub(prev,pivot));
          const axis=cross(from,to),theta=Math.atan2(length(axis),dot(from,to));
          if(theta>.02)this.turn(i,plus(zero(),unit(axis),theta*blend));
        }
      }
      for(let pass=0;pass<(k===steps?9:2);pass++){
        excess=this.contacts();
        if(excess>0)constrained=true;
        if(excess<.09 || (pass>=4 && excess<1)) break;
      }
      // Interpolation alone is not a contact correction. Only carry it
      // while following an existing surface or after hitting a new one.
      if(blend>0 && constrained) {
        for(const i of this.joints)start[i]=plus(start[i],sub(this.correction[i],start[i]),.2);
      }
    }
    // In a tight pinch (e.g. hair against the rim), cached bends can keep
    // pressing into the opposite surface. Retry from a lighter bend using
    // the same side constraints, accepting only a close, better solution.
    if(excess>1.25 && this.previous.length){
      const saved=matrices.slice(),bends=this.correction;
      const worst=Math.max(0,...Object.values(this.depths()));
      if(worst>2.05){
        const centres=this.volumes.map(v=>v.centre);
        this.correction=[];
        for(const i of this.joints){matrices[i]=target[i];this.correction[i]=zero();}
        this.place(matrices,pose);
        for(const i of this.joints)this.turn(i,plus(zero(),bends[i],.5));
        for(let pass=0;pass<5;pass++)if(this.contacts()<.14)break;
        const improved=Math.max(0,...Object.values(this.depths()))<worst-.2;
        if(!improved || this.volumes.some((v,i)=>length(sub(v.centre,centres[i]))>8)){
          for(const i of this.joints)matrices[i]=saved[i];
          this.correction=bends;
          this.place(matrices,pose);
        }
      }
    }
    this.last=this.correction;
    this.correction=[];
    this.previous=this.volumes.map(v=>v.centre);
    return matrices;
  }
}
