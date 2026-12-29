import type { ActorData } from './types.js';

export type Vec = [number,number,number];
export type Shape = {
  name:string; joint:number; a:Vec; b:Vec; radius:number; axes?:Vec;
};
export function sub(a:Vec,b:Vec):Vec { return [a[0]-b[0],a[1]-b[1],a[2]-b[2]]; }
export function dot(a:Vec,b:Vec) { return a[0]*b[0]+a[1]*b[1]+a[2]*b[2]; }
export function plus(a:Vec,b:Vec,t:number):Vec { return [a[0]+b[0]*t,a[1]+b[1]*t,a[2]+b[2]*t]; }
export function length(v:Vec) { return Math.sqrt(dot(v,v)); }
export function unit(v:Vec):Vec {
  const d=length(v)||1;
  return [v[0]/d,v[1]/d,v[2]/d];
}
function percentile(values:number[],p:number) {
  return values[Math.floor((values.length-1)*p)];
}

// Mesh packing is shared with live.js: 24 bytes, signed normalized positions,
// material in the low five bits, then four bone indices and four byte weights.
export function fitVolumes(data:ActorData,raw:ArrayBuffer):Shape[] {
  const names=data.names, groups=data.G as Record<string,number>;
  const heads=data.heads.map(p=>p.map(x=>x/data.px) as Vec);
  const clouds=new Map<string,Vec[]>();
  const scale=1.2/32767/data.px;
  const bytes=new Uint8Array(raw), view=new DataView(raw);
  for (let i=0;i<Number(data.nv)*24;i+=24) {
    const part=bytes[i+6]&31;
    let main=0;
    for (let k=1;k<4;k++) if (bytes[i+20+k]>bytes[i+20+main]) main=k;
    let name=names[bytes[i+16+main]];
    if (name==='head' && ![groups.face,groups.front,groups.back].includes(part)) continue;
    if (name==='chest' && part!==groups.top) continue;
    if (name==='hips' && part!==groups.skirt && part!==groups.top && part!==groups.leg) continue;
    if (part===groups.hand) name=name.replace('fore','hand');
    if (!clouds.has(name)) clouds.set(name,[]);
    clouds.get(name)!.push([view.getInt16(i,true)*scale,view.getInt16(i+2,true)*scale,view.getInt16(i+4,true)*scale]);
  }
  const result:Shape[]=[];
  const sorted=(v:number[])=>v.sort((a,b)=>a-b);
  for (const [name,points] of clouds) {
    if (!/^(head|hips|chest|(arm|fore|hand|thigh|shin)[LR]|hair[CLR][12]|tail[1-7])$/.test(name)) continue;
    const joint=names.indexOf(name.replace('hand','fore'));
    if (joint<0) continue;
    if (['head','chest','hips'].includes(name)) {
      const ranges=[0,1,2].map(k=>sorted(points.map(p=>p[k])));
      // Hip weights include the flared skirt. Fit its inner shell, not the hem.
      const trim=name==='hips'?.14:.02;
      const lo=ranges.map(r=>percentile(r,trim)) as Vec;
      const hi=ranges.map(r=>percentile(r,1-trim)) as Vec;
      const axes=hi.map((n,k)=>Math.max(1,(n-lo[k])/2)) as Vec;
      const a=plus(lo,axes,1);
      result.push({name,joint,a,b:a,radius:Math.max(...axes),axes});
      continue;
    }
    const root=heads[joint];
    const next=heads[data.parents.indexOf(joint)];
    const centre=points.reduce((v,p)=>plus(v,p,1/points.length),[0,0,0] as Vec);
    const hair=name.startsWith('hair');
    // Some locks have a pivot far outside the strand. Fit the axis through
    // the weighted cloud instead of inflating its radius to reach the pivot.
    const along=unit(sub(next??centre,root));
    const origin=hair ? plus(centre,along,dot(sub(root,centre),along)) : root;
    const heights:number[]=[], widths:number[]=[];
    for (const p of points) {
      const d=sub(p,origin), t=dot(d,along);
      heights.push(t);
      widths.push(Math.sqrt(Math.max(0,dot(d,d)-t*t)));
    }
    sorted(heights);
    // A robust section radius excludes ribbons, lace and individual stray vertices.
    const radius=percentile(sorted(widths),.8);
    const chain=name.startsWith('tail');
    const start=chain?0:Math.max(0,percentile(heights,.02)+radius*.65);
    const end=chain && next?length(sub(next,root)):percentile(heights,.98)-radius*.62;
    result.push({name,joint,radius,a:plus(origin,along,Math.min(start,end)),b:plus(origin,along,end)});
  }
  return result;
}
