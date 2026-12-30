import { STRIDE } from '../../shared/walk.js';
import type { ActorTurn } from './types.js';

const rad=Math.PI/180;
const smooth=(v:number)=>v*v*(3-2*v);
const stance=.52;

// The mesh ends at the shin. Its shoe pivots at [8.25, ±8.25, -21] in
// bind space. Solve the two links to the ankle, then level the sole.
export function leg(turns:ActorTurn[], side:'L'|'R', x:number, up:number, pitch:number) {
  const a=19.408,b=11.30;
  const forward=x-.485,down=30.70-up;
  const r=Math.min(a+b,Math.hypot(forward,down));
  const thigh=Math.atan2(-forward,down)-Math.acos(Math.min(1,(a*a+r*r-b*b)/(2*a*r)));
  const knee=Math.acos(Math.min(1,(r*r-a*a-b*b)/(2*a*b)));
  const hip=thigh/rad-1.432;
  const shin=(thigh+knee)/rad;
  turns.push(['thigh'+side,1,hip],['shin'+side,1,shin-hip]);
  return pitch-shin;
}

export function gait(stride:number,weight:number,px:number) {
  const turns:ActorTurn[]=[];
  const phase=2*Math.PI*stride;
  const swing=Math.cos(phase),twist=-6*swing*weight;
  const load=Math.cos(2*phase-.74);
  const drop=(2.66+1.36*load)*weight;
  turns.push(['hips',2,twist,-drop*px],['chest',2,-2*twist],
    ['chest',1,4*weight],['head',1,-3*weight],['head',2,twist*.85],
    ['head',0,0,load*.87*weight*px]);
  function step(side:'L'|'R',sign:number){
    const p=(stride+(sign===1?0:.5))%1;
    const u=Math.max(0,(p-stance)/(1-stance));
    // The stance foot moves backwards exactly one dot per dot travelled.
    // The swing joins with matching velocity at both toe-off and contact.
    const travel=STRIDE*(stance/2-p+smooth(u))*weight;
    const lift=5.8*Math.sin(Math.PI*u)**2*weight;
    const toe=13*Math.sin(2*Math.PI*u)*Math.sin(Math.PI*u)*weight;
    const hipShift=sign*8.25*Math.sin(twist*rad);
    const ankle=leg(turns,side,travel+hipShift,drop+lift,toe);
    const pendulum=Math.cos(phase-.34)*sign*weight;
    turns.push(['arm'+side,1,17*pendulum],['fore'+side,1,5*pendulum-7*weight],
      ['skirt'+side,1,-10*sign*Math.cos(phase-.58)*weight]);
    return ankle;
  }
  const ankles:[number,number]=[step('L',1),step('R',-1)];
  for(const lock of ['hairL','hairC','hairR']){
    turns.push([lock+'1',1,1.8*weight*Math.cos(2*phase-1.22)],
      [lock+'2',1,2.4*weight*Math.cos(2*phase-1.78)]);
  }
  for(let i=1;i<=7;i++)turns.push(['tail'+i,2,weight*3*Math.sin(phase-i*.26)]);
  return {turns,ankles};
}
