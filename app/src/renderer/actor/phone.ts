import type { ActorMoveOutput } from './moves-ext.js';
import { rotations, angles, slerp } from './rotation.js';
import { readClip, sampleClip } from './clip.js';
import raw from './clips/phone.json';

const clip=readClip({...raw,secondary:[]});
const event=(key:string)=>clip.events.find(([,name])=>name===key)![0]*1000/clip.fps;
export const PHONE_HOLD=event('hold');
export const PHONE_RELEASE=event('release');
export const PHONE_END=event('rest');
export interface PhonePose {
  /** Projected reach of each hand relative to the extended forearm. */
  reach?: [number,number,number][];
  fade?:number;
  smile:boolean;
  reveal:number;
  transfer:number;
  point:number;
  slide:number;
  tap:number;
}

export interface PhoneTime { ms:number; lookUp:number; from?:number; blend?:number }

export function phonePose({ms,lookUp,from,blend=1}:PhoneTime,px:number):ActorMoveOutput {
  const f=sampleClip(clip,ms);
  // Unwind an arbitrary tap before entering the filmed pocket motion.
  if (from!==undefined && blend<1) {
    const previous=sampleClip(clip,from), a=rotations(previous.turns), b=rotations(f.turns);
    const k=blend*blend*(3-2*blend), mix=(x:number,y:number)=>x+(y-x)*k;
    f.turns.length=0;
    for (const [bone,rotation] of b) {
      angles(slerp(a.get(bone)!,rotation,k)).forEach((r,index)=>f.turns.push([bone,index as 0|1|2,r]));
    }
    f.offsets=f.offsets!.map(([name,z,x],i)=>[name,mix(previous.offsets![i][1],z),mix(previous.offsets![i][2],x)] as const);
    f.scales.forEach(([,scale],i)=>scale.forEach((v,j)=>scale[j]=mix(previous.scales[i][1][j],v)));
    for(const field of ['tap','point','slide'] as const) f[field]=mix(previous[field],f[field]);
  }
  for(const [name,z,x] of f.offsets!) f.turns.push([name,0,0,z*px,x*px]);
  f.turns.push(['head',1,-6*lookUp]);
  const {reveal,transfer,point,slide,tap}=f;
  const reach=f.scales.map(([,v])=>v);
  return {
    moodName:'open',yawDeg:0,lookDeg:0,
    eye:ms>6850 && ms<7040?1:undefined,
    phone:{reach,reveal,transfer,point,slide,tap,smile:f.mood==='smile'},downGaze:f.gaze*(1-lookUp),
    fists:[f.gripL,f.gripR],turns:f.turns,
    wave:null,air:0,crouch:0,shadowHeightDots:0,allowBlink:true,
  };
}
