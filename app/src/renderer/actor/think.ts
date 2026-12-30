import type { ActorMoveContext, ActorMoveOutput } from './moves-ext.js';
import { leg } from './gait.js';
import { readClip, sampleClip } from './clip.js';
import raw from './clips/think.json';

const clip = readClip(raw);
const [,hold,release,rest] = clip.events.map(([i])=>i*1000/clip.fps);
export const THINK_EXIT = rest-release;

function ease(t:number) {
  t=Math.max(0,Math.min(1,t));
  return t*t*(3-2*t);
}

// Different gaps between glances keep the gaze independent of the shoe loop.
function glance(ms:number) {
  const t=ms%21800;
  for(const start of [3170,6920,13460,18820]){
    if(t>=start && t<start+650)return ease((t-start)/180)*(1-ease((t-start-415)/235));
  }
  return 0;
}

export function thinkPose(ctx:ActorMoveContext,px:number,short:boolean):ActorMoveOutput {
  const {elapsedMs:age,reducedMotion:still}=ctx;
  const exit=Math.max(0,short?age-900:ctx.thinkReleaseMs??0);
  const time=short ? Math.min(hold,age*1.10) : age;
  const loop=time<hold ? time : hold+(time-hold)%(release-hold);
  // Interruptions during entry reverse only the portion already performed.
  const sample=still ? hold : !exit ? loop : time<hold
    ? Math.max(0,time-exit*hold/THINK_EXIT) : release+exit;
  const f=sampleClip(clip,sample);
  const turns=f.turns;
  for(const [bone,up,forward] of f.offsets!) turns.push([bone,0,0,up*px,forward*px]);
  const glanceWeight=short||still?0:glance(age)*(1-ease(exit/180));
  const downGaze=f.gaze*(1-glanceWeight)*(1-ease(exit/110));
  turns.push(['head',2,2.5*glanceWeight],['head',1,-1*glanceWeight]);
  // Settle both soles against the floor after shifting the weight onto L.
  // The heel is the pivot of the lifted shoe. Turn the whole leg outwards
  // after solving its sagittal chain, so the raised toe reads in front view.
  const drop=-(f.offsets!.find(([name])=>name==='hips')![1])+(1-Math.cos(turns[0][2]*Math.PI/180))*39.77;
  const tap=exit>0 && time>=hold && exit<170 ? sampleClip(clip,loop).tap*(1-ease(exit/170)) : f.tap;
  const pitch=-17*tap,rad=pitch*Math.PI/180;
  const forward=14.5*f.step-8.51*(1-Math.cos(rad))+8.51*Math.sin(rad);
  const up=drop-8.51*Math.sin(rad)+8.51*(Math.cos(rad)-1);
  const yaw=turns.findIndex(([name,axis])=>name==='thighR'&&axis===2);
  const [outward]=turns.splice(yaw,1);
  const ankle=leg(turns,'R',forward,up,pitch);
  turns.push(outward);
  const support=leg(turns,'L',0,drop*.93,0);
  return {
    moodName:downGaze>.12||glanceWeight>.01?'annoyed':'open', yawDeg:0, lookDeg:0,
    downGaze,scales:f.scales,fists:[f.gripL,f.gripR],ankles:[support,ankle],turns,
    wave:null,air:0,crouch:0,shadowHeightDots:0,allowBlink:true,
  };
}
