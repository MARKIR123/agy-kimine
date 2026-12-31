import type { ActorData, ActorFrameInstance } from './types.js';
import type { Point } from './pendulum.js';

export const GRAB_SIZE = { width: 224, height: 224 };
export const GRAB_NAMES = {
  head: '头顶', ahoge: '呆毛', earL: '左耳', earR: '右耳',
  handL: '左手', handR: '右手', waist: '腋下抱起', tail: '尾巴', leg: '腿脚',
};
export type GrabKind = keyof typeof GRAB_NAMES;
export const isLift = (kind: GrabKind) => kind === 'waist' || kind === 'leg';
export interface Anchor extends Point {
  kind: GrabKind;
  joint: number;
  bind: number[];
  rest: number;
  origin?: Point;
}

function transform(b: Float32Array, index: number, p: number[]) {
  return [0,4,8].map(row => {
    const i = index*12+row;
    return b[i]*p[0]+b[i+1]*p[1]+b[i+2]*p[2]+b[i+3];
  });
}
const dot = (a: number[], b: number[]) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross = (a: number[], b: number[]) => [
  a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0],
];

// Invert the actual posed affine transform, including inherited scale.
export function unbind(b: Float32Array, index: number, point: number[]) {
  const i = index*12;
  const [x,y,z] = [0,1,2].map(c => [b[i+c], b[i+c+4], b[i+c+8]]);
  const q = point.map((v,k) => v-b[i+4*k+3]);
  const det = dot(x,cross(y,z));
  return [cross(y,z),cross(z,x),cross(x,y)].map(row => dot(row,q)/det);
}

export function project(data: ActorData, frame: ActorFrameInstance, a: Pick<Anchor,'joint'|'bind'>) {
  const [,y,z] = transform(frame.LM.bone!,a.joint,a.bind);
  return { x: frame.W/2 + y/data.px, y: (frame.H-144)/2 + 11 + (data.top-z)/data.px };
}

// Chest-local contacts stay at the armpits as the shoulders rise and roll.
export function liftPoint(data: ActorData, frame: ActorFrameInstance, side = 0) {
  return project(data, frame, { joint:data.names.indexOf('chest'), bind:[.075,side*.233,.272] });
}

// A click may be on the cuff or fingertip. The closed fist is snapped to
// native dots in the sleeve pass. Pin the glove to its visible pixels,
// using the posed knuckle as a fallback while the hand is occluded.
export function fistPoint(data:ActorData,frame:ActorFrameInstance,anchor:Anchor) {
  const side=anchor.kind==='handL'?1:-1;
  const p=project(data,frame,{joint:anchor.joint,bind:[7.45,side*44,31].map(v=>v*data.px)});
  if(!frame.sample)return p;
  const hand=(data.G as Record<string,number>).hand;
  const cx=Math.floor(p.x),cy=Math.floor(p.y);
  let sx=0,sy=0,n=0;
  for(let y=cy-6;y<=cy+6;y++)for(let x=cx-6;x<=cx+6;x++){
    if(frame.sample(x,y)?.part!==hand)continue;
    sx+=x+.5;sy+=y+.5;n++;
  }
  return n>=6 ? {x:sx/n,y:sy/n} : p;
}

export function pick(data: ActorData, frame: ActorFrameInstance, at: Point): Anchor | null {
  const hit = frame.sample?.(at.x,at.y), b = frame.LM.bone;
  if (!hit || !b) return null;
  const g = data.G as Record<string,number>;
  const u = at.x-frame.W/2, v = at.y-11-(frame.H-144)/2;
  const c = Math.cos(hit.yaw), s = Math.sin(hit.yaw);
  const p = [(c*hit.depth+s*u)*data.px, (c*u-s*hit.depth)*data.px, data.top-v*data.px];
  const part = hit.part;
  let kind: GrabKind = 'head';
  let candidates = ['head'];
  if (part === g.ear) candidates = ['earL','earR'];
  else if (part === g.ahoge) { candidates = ['ahoge']; kind = 'ahoge'; }
  else if (part === g.hand || part === g.cuff) candidates = ['foreL','foreR'];
  else if (part === g.tail) {
    candidates = data.names.filter(n => /^tail\d+$/.test(n));
    kind = 'tail';
  } else if (part === g.leg) {
    candidates = ['thighL','thighR','shinL','shinR'];
    kind = 'leg';
  } else if ([g.skirt,g.bow,g.bbow,g.top,g.gem].includes(part)) {
    candidates = ['hips','chest'];
    kind = 'waist';
  } else if ([g.side,g.back,g.front].includes(part) && p[2] < .52) {
    // Long hair still gives the head reaction, but follows the strand.
    candidates = data.names.filter(n => /^(hair|lock|head)/.test(n));
  }
  let joint = data.names.indexOf('head'), distance = Infinity;
  for (const name of candidates) {
    const i = data.names.indexOf(name);
    if (i < 0) continue;
    const h = transform(b,i,data.heads[i]);
    const d = Math.hypot(...h.map((v,k)=>v-p[k]));
    if (d < distance) { joint = i; distance = d; }
  }
  const name = data.names[joint];
  if (name === 'earL' || name === 'earR') kind = name;
  if (name.startsWith('fore')) kind = name === 'foreL' ? 'handL' : 'handR';
  const rest = isLift(kind) ? 0 : kind === 'handL' ? 42 : kind === 'handR' ? -42
    : Math.max(-19, Math.min(19, Math.atan2(p[1],Math.max(.24,p[2]-.24))*180/Math.PI));
  return { ...at, kind, joint, rest, bind: unbind(b,joint,p) };
}

// Demonstration buttons pick a real visible pixel in the standing model.
// Prefer distal tail, central hand and ear pixels, not silhouette edges.
export function findGrab(data: ActorData, frame: ActorFrameInstance, kind: GrabKind) {
  const target = {
    head:[64,33], ahoge:[64,20], earL:[86,30], earR:[42,30],
    handL:[96,92], handR:[32,92], waist:[64,98], tail:[109,112], leg:[72,135],
  }[kind];
  let best: Anchor | null = null, score = Infinity;
  for (let y=0; y<frame.H; y++) for (let x=0; x<frame.W; x++) {
    const d = Math.hypot(x-target[0],y-target[1]);
    if (d>=score || !frame.has(x,y)) continue;
    const a = pick(data,frame,{x:x+.5,y:y+.5});
    if (a?.kind !== kind) continue;
    const edges = [[1,0],[-1,0],[0,1],[0,-1]].filter(([u,v]) =>
      pick(data,frame,{x:x+u,y:y+v})?.kind !== kind).length;
    if (d+edges*5 < score) { best = a; score = d+edges*5; }
  }
  return best;
}
