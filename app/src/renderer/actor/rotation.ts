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
