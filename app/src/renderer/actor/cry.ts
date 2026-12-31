import type { ActorMoveOutput } from './moves-ext.js';
import type { ActorTurn } from './types.js';
import { leg } from './gait.js';

export interface CryFrame {
  ms: number;
  lower: number;
  rise: number;
  lip: number;
  tears: [number,number];
  /** One hand has left the chest, so the folded cuffs do not apply. */
  parted?: boolean;
}

function ease(t:number) {
  const u=Math.min(1,Math.max(0,t));
  return u*u*(3-2*u);
}

function pulse(t:number, peak:number, attack:number, release:number) {
  return t<peak ? ease(1+(t-peak)/attack) : ease(1-(t-peak)/release);
}

// Two short catches, a breath, then three shallower catches. Vary both
// spacing and strength within the ten-second plea.
const catches=[
  [1150,1],[1480,.75], [2380,.87],[2630,.65],[2990,1],
  [5030,.8],[5370,1], [6250,1],[6530,.7],[6930,.85],
  [8900,.8],[9320,1],
];

export function cryPose(elapsed:number,px:number):ActorMoveOutput {
  const ms=elapsed%10000;
  let sob=0;
  for (const [peak,strength] of catches) sob+=strength*pulse(ms,peak,105,190);
  const sniff=pulse(ms,4530,170,290)+pulse(ms,8360,160,340);
  const lower=ease((ms-790)/430)-ease((ms-3350)/400)
    +ease((ms-4660)/460)-ease((ms-7210)/510)
    +ease((ms-8500)/440)-ease((ms-9490)/510);
  const tremor=sob*Math.sin(ms*.047);
  const rise=1.6*sob+.85*sniff;
  const face:CryFrame={
    ms,lower,rise,
    lip:sniff>.55 ? 2 : sob>.38 ? 1 : 0,
    tears:[((ms+570)%1840)/1840,((ms+910)%2130)/2130],
  };
  const turns:ActorTurn[]=[
    ['hips',2,0,-6*px],['chest',0,0,(-1.5+rise)*px],
    ['head',1,-5.5+5.7*lower+1.25*sob-1.6*sniff],
    ['head',0,1.5+.75*tremor],['head',2,4+.45*tremor],
    ['tail3',0,-5],['tail4',2,20],['tail5',0,-6],['tail6',0,-22],
  ];
  // Fitted B9 folded-arm transforms. Both hands follow the chest, while
  // the shoulders rise a little farther during each intake of breath.
  for(const [side,sign] of [['L',1],['R',-1]] as const){
    const arm='arm'+side,fore='fore'+side;
    turns.push(['ear'+side,0,-sign*(4+10*lower+3*sob)],
      [arm,1,7],[arm,0,-14.252*sign,(1.636+.35*sob)*px,4.127*px],
      [arm,2,-166.819*sign],[fore,0,102.118*sign],
      [fore,1,-48.1335],[fore,2,14.6222*sign]);
  }
  return {
    cry:face,moodName:'cry',eye:0,yawDeg:0,lookDeg:0,wave:null,air:0,crouch:0,
    turns,fists:[1,1],ankles:[leg(turns,'L',0,6,0),leg(turns,'R',0,6,0)],
    side:tremor*2,back:sob*2,flare:0,shadowHeightDots:0,allowBlink:false,
  };
}

export const FAREWELL_RAISE_MS=420;

// The tearful goodbye: one hand stays at her chest while the other lifts into
// a small, slow wave. Interpolate the same six turns so the arm never jumps.
export function farewellPose(elapsed:number,px:number):ActorMoveOutput {
  const pose=cryPose(elapsed,px);
  const k=ease(elapsed/FAREWELL_RAISE_MS);
  const swing=Math.sin(Math.max(0,elapsed-FAREWELL_RAISE_MS)/1000*2*Math.PI*1.1);
  const raised=new Map<string,number>([
    ['armL0',70],['armL1',7],['armL2',-22],['foreL0',58+13*swing],['foreL1',0],['foreL2',0],
  ]);
  pose.turns=pose.turns.map(([bone,axis,degrees,up=0,forward=0])=>{
    const goal=raised.get(bone+axis);
    return goal===undefined ? [bone,axis,degrees,up,forward]
      : [bone,axis,degrees+(goal-degrees)*k,up*(1-k),forward*(1-k)];
  });
  pose.turns.push(['head',2,-3*k]);
  pose.fists=[1-k,1];
  pose.cry={...pose.cry!,parted:true};
  return pose;
}
