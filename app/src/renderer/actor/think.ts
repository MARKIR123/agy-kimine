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
  const upper=slerp(xyz([sign*63,-7,0]),xyz(left?[-61,0,-116]:[52,0,62]),k);
  const wrist=slerp(xyz([sign*70,-7,0]),xyz(left?[1,0,-176]:[-75,0,104]),k);
  // Pass the camera diagonally. The right hand swings outside the elbow.
  const lower=product(axisAngle(2,(left?-26:-18)*Math.sin(k*Math.PI)),wrist);
  const [x,y,z]=angles(upper),[fx,fy,fz]=angles(product(inverse(upper),lower));
  turns.push([arm,1,7],[arm,0,x-sign*63,(left?-8:-2.6)*k*px,(left?12.5:9.25)*k*px],[arm,1,y],[arm,2,z],
    [fore,0,fx-sign*7],[fore,1,fy],[fore,2,fz]);
}

export function thinkPose(ctx:ActorMoveContext,px:number,short:boolean):ActorMoveOutput {
  const {elapsedMs:age,reducedMotion:still}=ctx;
  const release=short?age-900:ctx.thinkReleaseMs??0;
  const stage=(a:number,b:number,c:number,d:number)=>still?1:
    ease((age*(short?1.16:1)-a)/(b-a))*(1-ease((release-c)/(d-c)));
  const shift=stage(0,280,285,500);
  const support=stage(135,610,110,485),chin=stage(235,745,45,435);
  const head=stage(525,880,20,200),eyes=stage(340,505,0,110);
  const glance=still?0:ease(((age%7800)-6920)/180)*(1-ease(((age%7800)-7370)/340));
  const breath=still?0:Math.sin(ctx.idleClock*Math.PI*2);
  const turns:ActorTurn[]=[
    ['root',0,-5*shift],['hips',0,5*shift,-.65*shift*px],
    ['thighL',0,-6*shift],['thighR',0,-6*shift],
    ['chest',0,0,.55*breath*shift*px],
    ['head',0,(9-2*glance)*head,.35*head*px],['head',1,(12-3*glance)*head],
    ['head',2,(-6+8*glance)*head],
    ['lockL',0,14*support],['lockR',0,-9*chin],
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
    moodName:eyes>.12?'annoyed':'open', yawDeg:0, lookDeg:0,
    downGaze:eyes*(1-glance),
    scales:[['foreL',[.88,1.25,.54],support],['foreR',[.82,1.04,.67],chin]],
    fists:[ease(support*3),ease(chin*3)],ankles:[0,ankle],turns,
    wave:null,air:0,crouch:0,shadowHeightDots:0,allowBlink:true,
  };
}
