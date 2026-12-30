import { STRIDE } from '../../shared/walk.js';
import raw from './clips/walk-v3.json';
import { readClip, sampleClip } from './clip.js';
import type { ActorTurn } from './types.js';

const rad=Math.PI/180;

// The mesh ends at the shin. Its shoe pivots at [8.25, ±8.25, -21] in
// bind space. Solve the two links to the ankle, then level the sole.
export function leg(turns:ActorTurn[], side:'L'|'R', x:number, up:number, pitch:number, pelvis=0) {
  const a=19.408,b=11.30;
  const forward=x-.485,down=30.70-up;
  const r=Math.min(a+b,Math.hypot(forward,down));
  const thigh=Math.atan2(-forward,down)-Math.acos(Math.min(1,(a*a+r*r-b*b)/(2*a*r)));
  const knee=Math.acos(Math.min(1,(r*r-a*a-b*b)/(2*a*b)));
  const hip=thigh/rad-1.432;
  const shin=(thigh+knee)/rad;
  turns.push(['thigh'+side,1,hip-pelvis],['shin'+side,1,shin-hip]);
  return pitch-shin;
}

// The last knot repeats the first. Pad the cubic tangents on both sides
// of the seam with real neighbours, without slowing down the 24-frame loop.
const clip=readClip(raw);
const cycle=clip.frames.length-1;
const pad=<T>(rows:T[])=>[rows[cycle-1],...rows,rows[1]];
const loop=readClip({...clip,frames:pad(clip.frames),tracks:Object.fromEntries(
  Object.entries(clip.tracks).map(([key,rows])=>[key,pad(rows)]))});
const contact=(name:string)=>clip.events.find(([,key])=>key===name)![0];

// Correct only the horizontal component of the planted ankle. Rotate the
// articulated leg as a unit so the approved knee bend survives straight
// extension. The shoe hinge preserves the roll onto the toe.
function plant(phase:number,sign:number,roll:number,pitch:number,yaw:number,hip:number,knee:number,sole:number){
  const a=Math.cos(yaw)*Math.cos(pitch);
  const b=Math.cos(yaw)*Math.sin(pitch)*Math.sin(roll)-Math.sin(yaw)*Math.cos(roll);
  const c=Math.cos(yaw)*Math.sin(pitch)*Math.cos(roll)+Math.sin(yaw)*Math.sin(roll);
  const x=-.485*Math.cos(hip)-19.402*Math.sin(hip)-11.3*Math.sin(hip+knee);
  const z=.485*Math.sin(hip)-19.402*Math.cos(hip)-11.3*Math.cos(hip+knee);
  const u=a*x+c*z,v=a*z-c*x;
  // The loaded point is at the sole, 8.67 dots below the ankle.
  const target=1.455+10.55-phase*STRIDE-1.94*a-sign*8.246*b+8.67*Math.sin(sole);
  // Solve u cos(delta) + v sin(delta) = target on the nearest branch.
  return (Math.asin(target/Math.hypot(u,v))-Math.atan2(u,-v))/-rad;
}

const strikes=[contact('contactR'),contact('contactL')];
export function gait(stride:number,weight:number,px:number) {
  const frame=((stride%1+1)%1)*cycle;
  const {turns,z}=sampleClip(loop,(frame+1)*1000/clip.fps);
  const height=z*weight;
  const angles=turns.map(t=>t[2]*rad);
  const ankles:[number,number]=[0,0];
  for(const side of [0,1] as const){
    const phase=(frame+cycle-strikes[side])%cycle/cycle;
    const thigh=25+side*6;
    const shin=angles[thigh]+angles[thigh+3]+angles[4];
    // Retain toe roll through contact. Release the correction smoothly
    // over the first/last three flight frames, leaving mid-swing intact.
    const free=Math.max(0,Math.min(1,(phase-.5)*8,(1-phase)*8));
    const load=1-free*free*(3-2*free);
    const sole=.66*shin;
    const delta=load ? load*plant(phase>.75?phase-1:phase,side?-1:1,
      angles[3],angles[4],angles[5],angles[thigh],angles[thigh+3],sole) : 0;
    turns[thigh][2]+=delta;
    ankles[side]=load ? (-delta-.34*shin/rad*load)*weight : 0;
  }
  for(const t of turns)t[2]*=weight;
  turns[3][3]=height*px;
  return {turns,ankles,height};
}
