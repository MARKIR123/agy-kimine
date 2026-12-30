import { STRIDE } from '../../shared/walk.js';
import clip from './walk-profile.json';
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

// Only the complete pitch and arm traces wrap. Across the flight segment
// use the neighbouring planted samples for the endpoint velocities.
function sample(values:number[],frame:number,before?:number,after?:number) {
  const n=values.length,i=Math.floor(frame),u=frame-i;
  const a=values[i-1]??before??values[n-1],b=values[i],c=values[(i+1)%n];
  const d=values[i+2]??after??values[(i+2)%n];
  return b+.5*u*(c-a+u*(2*a-5*b+4*c-d+u*(3*(b-c)+d-a)));
}

function planted(frame:number,weight:number) {
  const pitch=frame>=4 && frame<=11 ? 0 : sample(clip.pitch,frame)*weight;
  const s=Math.sin(pitch*rad),c=Math.cos(pitch*rad);
  // Rotate the ankle about the contact point. At zero pitch both
  // solutions give the same flat footprint, regardless of pivot.
  const pivot=pitch<0 ? -8.4 : 10.2;
  const floor=pivot*s+8.83*(c-1);
  const x=STRIDE*(.25-frame/32)*weight+pivot*(1-c)+8.83*s;
  return {x,floor,pitch};
}

const before=planted(17,1),after=planted(1,1);
const swingX=clip.swing.map(p=>p[0]), swingZ=clip.swing.map(p=>p[1]);
function foot(p:number,sign:number,weight:number,twist:number,pelvis:number) {
  const frame=p*32;
  const {floor,pitch,x:stance}=planted(frame,weight);
  let x=stance;
  let up=floor;
  if(frame>18) {
    x=sample(swingX,frame-18,before.x,after.x)*weight;
    up=Math.max(floor,sample(swingZ,frame-18,before.floor,after.floor)*weight);
  }
  // Undo the pelvis yaw so the point loaded on the floor stays put.
  x=(x+1.455+sign*8.246*Math.sin(twist))/Math.cos(twist)-1.455;
  // Both hip sockets are 1.94 dots ahead of the pelvis pivot. Solve in
  // the translated socket frame before converting thigh pitch to local.
  x+=1.94*(1-Math.cos(pelvis));
  const reach=30.70-up-Math.sqrt(30.708**2-(x-.485)**2);
  return {x,up,pitch,reach};
}

export function gait(stride:number,weight:number,px:number) {
  const turns:ActorTurn[]=[];
  const phase=2*Math.PI*stride;
  const twist=-5*Math.cos(phase)*weight;
  const pelvis=-(1.35+.3*Math.cos(2*phase))*weight;
  const chest=(-5+.75*Math.cos(2*phase+.26))*weight;
  const head=(4.35+.245*Math.sin(2*phase+.15))*weight;
  const left=foot(stride%1,1,weight,twist*rad,pelvis*rad);
  const right=foot((stride+.5)%1,-1,weight,twist*rad,pelvis*rad);
  const drop=Math.max((.025+1.93*Math.cos(phase)**2)*weight,left.reach,right.reach);
  // Lower the pivot by the amount its pitch lifts the thigh sockets, so
  // the existing knee trajectory survives even at full leg extension.
  const height=-drop+1.94*Math.sin(pelvis*rad);
  turns.push(['hips',1,pelvis,height*px],['hips',2,twist],
    ['chest',1,chest],['chest',2,-.98*twist],['head',1,head],['head',2,-.02*twist]);
  const ankles:[number,number]=[leg(turns,'L',left.x,left.up+drop,left.pitch,pelvis),
    leg(turns,'R',right.x,right.up+drop,right.pitch,pelvis)];
  const arm=sample(clip.arm,(stride%1)*16)*weight;
  for(const [side,sign] of [['L',1],['R',-1]] as const) {
    const swing=arm*sign;
    turns.push(['arm'+side,0,sign*4.8*weight],['arm'+side,1,swing+5*weight],
      ['fore'+side,1,-8*weight+3*Math.sin(phase)*sign*weight],
      ['skirt'+side,1,-7*sign*Math.cos(phase-.45)*weight]);
  }
  return {turns,ankles,height};
}
