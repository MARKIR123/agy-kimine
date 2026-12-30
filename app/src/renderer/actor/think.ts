import type { ActorMoveContext, ActorMoveOutput } from './moves-ext.js';
import type { ActorTurn } from './types.js';
import { leg } from './gait.js';
import { angles, axisAngle, inverse, product, slerp, xyz } from './rotation.js';

function ease(t:number) {
  t=Math.max(0,Math.min(1,t));
  return t*t*(3-2*t);
}

// Each group ends on the floor. Leave space to listen between groups.
const groups=[[0,365,2],[1460,310,4],[3920,405,3],[5830,340,2]];
export function toeTap(ms:number) {
  const t=ms%7800;
  for(const [start,period,count] of groups) {
    if(t<start || t>=start+period*count)continue;
    const u=((t-start)%period)/period;
    return ease(u/.59)*(1-ease((u-.59)/.36));
  }
  return 0;
}

// Aim both segments in chest space. Cancel the upper arm's rotation at
// the elbow so the supporting wrist can stay horizontal as the elbow lifts.
function fold(turns:ActorTurn[],side:'L'|'R',k:number,px:number) {
  const left=side==='L',sign=left?-1:1;
  const arm='arm'+side,fore='fore'+side;
  const upper=slerp(xyz([sign*63,-7,0]),xyz(left?[-31,0,-146]:[52,0,82]),k);
  const wrist=slerp(xyz([sign*70,-7,0]),xyz(left?[-33,0,-174]:[-76,0,141]),k);
  const lower=left?wrist:product(axisAngle(2,29*Math.sin(k*Math.PI)),wrist);
  const [x,y,z]=angles(upper),[fx,fy,fz]=angles(product(inverse(upper),lower));
  turns.push([arm,1,7],[arm,0,x-sign*63,left?-2*k*px:0,(left?8.5:6)*k*px],[arm,1,y],[arm,2,z],
    [fore,0,fx-sign*7],[fore,1,fy],[fore,2,fz]);
}

export function thinkPose(ctx:ActorMoveContext,px:number,short:boolean):ActorMoveOutput {
  const {elapsedMs:age,reducedMotion:still}=ctx;
  const release=short?age-900:ctx.thinkReleaseMs??0;
  const stage=(a:number,b:number,c:number,d:number)=>still?1:
    ease((age*(short?1.16:1)-a)/(b-a))*(1-ease((release-c)/(d-c)));
  const shift=stage(0,280,285,500);
  const support=stage(135,610,110,485),chin=stage(235,745,45,435);
  const head=stage(525,880,20,200),eyes=stage(440,710,0,110);
  const glance=still?0:ease(((age%7800)-6920)/180)*(1-ease(((age%7800)-7370)/340));
  const breath=still?0:Math.sin(ctx.idleClock*Math.PI*2);
  const turns:ActorTurn[]=[
    ['root',0,-5*shift],['hips',0,5*shift,-.65*shift*px],
    ['thighL',0,-6*shift],['thighR',0,-6*shift],
    ['chest',0,0,.55*breath*shift*px],
    ['head',0,(8-2*glance)*head],['head',1,(10-3*glance)*head],
    ['head',2,(3+7*glance)*eyes],
    ['earL',1,-4*head],['earR',1,-7*head],
  ];
  fold(turns,'L',support,px);
  fold(turns,'R',chin,px);
  const tap=still||short?0:toeTap(age-950)*shift;
  const pitch=-14*tap,rad=pitch*Math.PI/180;
  // Keep the heel planted while the toes lift around it.
  const forward=5*shift-8.25*(1-Math.cos(rad))+9*Math.sin(rad);
  const up=.65*shift-8.25*Math.sin(rad)+9*(Math.cos(rad)-1);
  const ankle=leg(turns,'R',forward,up,pitch);
  return {
    moodName:eyes>.45?'annoyed':'open', yawDeg:-19*shift, lookDeg:0,
    fists:[ease(support*3),ease(chin*3)],ankles:[0,ankle],turns,
    wave:null,air:0,crouch:0,shadowHeightDots:0,allowBlink:true,
  };
}
