import { nearKnot, inverse, tangent, product, slerp, xyz, type Quat } from './rotation.js';
import type { ActorScale, ActorTurn } from './types.js';

export const BODY = ['root','hips','chest','head','armL','foreL','armR','foreR','thighL','shinL','thighR','shinR'];
export type ClipPose = 'stand' | 'curl' | 'side' | 'prone' | 'sit';
export interface MotionClip {
  version: 1;
  name: string;
  fps: 24;
  start: ClipPose;
  end: ClipPose;
  bones: string[];
  frames: number[][];
  secondary: [bone:string, axis:0|1|2, values:number[]][];
  scales?: [bone:string, values:[number,number,number][]][];
  /** Local up and forward displacement in native dots. */
  offsets?: [bone:string, values:[number,number][]][];
  tracks: {
    reveal?:number[]; transfer?:number[]; point?:number[]; slide?:number[];
    step?: number[]; tap?: number[]; gaze?: number[];
    bedX?: number[]; bedVisible?: number[];
    gripL?: number[]; gripR?: number[];
    /** Shoe pitch relative to the shin in degrees. */
    ankleL?: number[]; ankleR?: number[];
    side:number[]; prone:number[]; seated:number[]; breath:number[];
  };
  moods:[frame:number,mood:string][];
  events:[frame:number,name:string][];
}

export function readClip(input:unknown):MotionClip {
  const c = input as MotionClip;
  function check(ok:unknown,field:string):asserts ok {
    if (!ok) throw Error('Invalid motion clip '+(c?.name??'')+' / '+field);
  }
  const name = (v:unknown)=>typeof v==='string' && v.trim().length>0;
  const poses = ['stand','curl','side','prone','sit'];
  check(c?.version===1 && c.fps===24 && name(c.name) && poses.includes(c.start) && poses.includes(c.end),'header');
  check(Array.isArray(c.bones) && c.bones.length===BODY.length && BODY.every((b,i)=>b===c.bones[i]),'bones');
  check(Array.isArray(c.frames) && c.frames.length,'frames');
  const count = c.frames.length;
  const row = (a:number[],length=count)=>Array.isArray(a) && a.length===length && a.every(Number.isFinite);
  check(c.frames.every(f=>row(f,2+3*BODY.length)),'frames');
  check(Array.isArray(c.secondary) && c.secondary.every(t=>Array.isArray(t) && t.length===3 &&
    name(t[0]) && [0,1,2].includes(t[1]) && row(t[2])),'secondary');
  if(c.scales!==undefined) check(Array.isArray(c.scales) && c.scales.every(t=>Array.isArray(t) &&
    t.length===2 && name(t[0]) && Array.isArray(t[1]) && t[1].length===count &&
    t[1].every(v=>row(v,3) && v.every(n=>n>0))),'scales');
  if(c.offsets!==undefined) check(Array.isArray(c.offsets) && c.offsets.every(t=>Array.isArray(t) &&
    t.length===2 && name(t[0]) && Array.isArray(t[1]) && t[1].length===count &&
    t[1].every(v=>row(v,2))),'offsets');
  for(const key of ['bedX','bedVisible','gripL','gripR','side','prone','seated','breath','step','tap','gaze','reveal','transfer','point','slide'] as const) {
    const a = c.tracks?.[key];
    if (a===undefined && ['bedX','bedVisible','gripL','gripR','step','tap','gaze','reveal','transfer','point','slide'].includes(key)) continue;
    check(a && row(a) && (key==='bedX' || a.every(n=>n>=0 && n<=1)),key);
  }
  for(const key of ['events','moods'] as const) {
    check(Array.isArray(c[key]) && c[key].every(t=>Array.isArray(t) && t.length===2 &&
      Number.isInteger(t[0]) && t[0]>=0 && t[0]<count && name(t[1])),key);
  }
  for(const key of ['ankleL','ankleR'] as const) {
    const a=c.tracks[key];
    if(a!==undefined)check(row(a) && a.every(n=>Math.abs(n)<=180),key);
  }
  return c;
}

const clamp = (n:number,max=1)=>Math.min(max,Math.max(0,n));
export const durationMs = (clip:MotionClip)=>clip.frames.length*1000/clip.fps;

// Shoemake's spherical cubic. Choose the shortest arc at each knot, including
// across the +/-180 degree seam. Cache control rotations once per asset.
function curve(clip:MotionClip) {
  return BODY.map((_,j)=>{
    const q = clip.frames.map(f=>xyz(f,2+3*j));
    const control = q.map((v,i)=>{
      const back = product(inverse(v),q[i-1]??v);
      const ahead = product(inverse(v),q[i+1]??v);
      return product(v,tangent(back,ahead));
    });
    return {q,control};
  });
}
const curves = new WeakMap<MotionClip,ReturnType<typeof curve>>();

export function sampleClip(clip:MotionClip,ms:number,{mirror=false,strength=1}={}) {
  if (!Number.isFinite(ms) || !Number.isFinite(strength)) throw Error('Invalid clip sample');
  const k = clamp(strength,1.3);
  const rows = clip.frames;
  const p = k ? clamp(ms*clip.fps/1000,rows.length-1) : 0;
  const i = Math.floor(p+1e-9), t = Math.max(0,p-i);
  const j = Math.min(rows.length-1,i+1);
  function value(at:(n:number)=>number) {
    if (!k) return at(0);
    const a = at(i), b = at(j);
    const d = (b-at(Math.max(i-1,0)))/2, e = (at(Math.min(rows.length-1,j+1))-a)/2;
    const v = a+t*(d+t*(3*(b-a)-2*d-e+t*(2*(a-b)+d+e)));
    return k===1 ? v : at(0)+(v-at(0))*k;
  }
  const side = (name:string)=>mirror ? name.replace(/[LR](?=\d*$)/,m=>m==='L'?'R':'L') : name;
  const sign = mirror ? -1 : 1;
  let cache = curves.get(clip);
  if (!cache) curves.set(clip,cache=curve(clip));
  const turns:ActorTurn[] = [];
  for (const [index,name] of BODY.entries()) {
    const {q,control} = cache[index];
    const rot:Quat = t ? slerp(slerp(q[i],q[j],t),slerp(control[i],control[j],t),2*t*(1-t)) : q[i];
    const offset = 2+3*index;
    const v = !t && (k===1 || !i) ? rows[i].slice(offset,offset+3)
      : nearKnot(k===1 ? rot : slerp(q[0],rot,k),rows[i],offset);
    for (const axis of [0,1,2] as const) turns.push([side(name),axis,v[axis]*(axis===1?1:sign)]);
  }
  for(const [bone,axis,a] of clip.secondary) turns.push([side(bone),axis,value(n=>a[n])*(axis===1?1:sign)]);
  const scales:ActorScale[] = (clip.scales??[]).map(([bone,a])=>[side(bone),
    [0,1,2].map(axis=>Math.max(.001,value(n=>a[n][axis]))) as [number,number,number]]);
  const track = (key:keyof MotionClip['tracks'],fallback=0)=>{
    const a = clip.tracks[key];
    return a ? clamp(value(n=>a[n])) : fallback;
  };
  const bed = clip.tracks.bedX;
  const ankle = (a?:number[])=>a ? value(n=>a[n]) : 0;
  let mood = 'shut', at = -1;
  for (const [n,m] of clip.moods) if (n<=i && n>=at) { mood=m; at=n; }
  return { turns, scales, mood, x:sign*value(n=>rows[n][0]), z:value(n=>rows[n][1]),
    offsets:clip.offsets?.map(([bone,a])=>[side(bone),value(n=>a[n][0]),value(n=>a[n][1])] as const),
    reveal:track('reveal'), transfer:track('transfer'), point:track('point'), slide:track('slide'),
    step:track('step'), tap:track('tap'), gaze:track('gaze'),
    bedX:bed ? sign*value(n=>bed[n]) : 0, bedVisible:track('bedVisible',1),
    gripL:track(mirror?'gripR':'gripL'), gripR:track(mirror?'gripL':'gripR'),
    ankleL:ankle(mirror?clip.tracks.ankleR:clip.tracks.ankleL),
    ankleR:ankle(mirror?clip.tracks.ankleL:clip.tracks.ankleR),
    side:track('side'), prone:track('prone'), seated:track('seated'), breath:track('breath') };
}
