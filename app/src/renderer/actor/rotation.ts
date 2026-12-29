import type { ActorTurn } from './types.js';

export type Quat = [number, number, number, number];
export const identity: Quat = [0,0,0,1];
const half = Math.PI/360;

export function product([x,y,z,w]:Quat,[a,b,c,d]:Quat):Quat {
  return [w*a+x*d+y*c-z*b,w*b-x*c+y*d+z*a,w*c+x*b-y*a+z*d,w*d-x*a-y*b-z*c];
}
export const inverse = ([x,y,z,w]:Quat):Quat => [-x,-y,-z,w];

export function axisAngle(axis:number, degrees:number):Quat {
  const q:Quat = [0,0,0,Math.cos(degrees*half)];
  q[axis] = Math.sin(degrees*half);
  return q;
}

// live.js left-multiplies each turn about a fixed axis (extrinsic xyz).
export function xyz(row:number[], i=0):Quat {
  return product(axisAngle(2,row[i+2]),product(axisAngle(1,row[i+1]),axisAngle(0,row[i])));
}

export function power([x,y,z,w]:Quat,k:number):Quat {
  const r = Math.hypot(x,y,z);
  if (r<1e-12) return identity;
  const t = k*Math.atan2(r,Math.abs(w));
  const s = (w<0?-1:1)*Math.sin(t)/r;
  return [x*s,y*s,z*s,Math.cos(t)];
}

export function slerp(a:Quat,b:Quat,t:number):Quat {
  return product(a,power(product(inverse(a),b),t));
}

// SQUAD control in the tangent space of the current rotation.
export function tangent(back:Quat,ahead:Quat):Quat {
  const v=[0,0,0];
  for (const q of [back,ahead]) {
    const r=Math.hypot(q[0],q[1],q[2]);
    if (r<1e-12) continue;
    const scale=(q[3]<0 ? .25 : -.25)*Math.atan2(r,Math.abs(q[3]))/r;
    for(let i=0;i<3;i++)v[i]+=q[i]*scale;
  }
  const r=Math.hypot(...v);
  const scale=r ? Math.sin(r)/r : 1;
  return [v[0]*scale,v[1]*scale,v[2]*scale,Math.cos(r)];
}

// The spring drivers read individual angles. Pick the equivalent xyz branch
// closest to the authored knot, including beyond +/-90 degrees of pitch.
export function nearKnot(q:Quat,row:number[],offset:number) {
  const a=angles(q);
  const near=(v:number,i:number)=>v+360*Math.round((row[offset+i]-v)/360);
  const left=a.map(near), right=[a[0]+180,180-a[1],a[2]+180].map(near);
  const error=(v:number[])=>v.reduce((sum,n,i)=>sum+(n-row[offset+i])**2,0);
  return error(left)<=error(right)?left:right;
}

export function angles([x,y,z,w]:Quat):number[] {
  const sin = 2*(w*y-z*x);
  if (Math.abs(sin)>=1-1e-12) return [Math.atan2(x,w)/half,Math.sign(sin)*90,0];
  return [Math.atan2(2*(w*x+y*z),1-2*(x*x+y*y)), Math.asin(sin),
    Math.atan2(2*(w*z+x*y),1-2*(y*y+z*z))].map(v=>v/(2*half));
}

export function rotations(turns:ActorTurn[] = []) {
  const result = new Map<string,Quat>();
  for(const [name,axis,d] of turns) {
    result.set(name,product(axisAngle(axis,d),result.get(name)??identity));
  }
  return result;
}
