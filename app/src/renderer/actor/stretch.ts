import { durationMs, readClip, sampleClip } from './clip.js';
import { leg } from './gait.js';
import type { ActorMoveContext, ActorMoveOutput } from './moves-ext.js';
import raw from './clips/stretch.json';

const clip = readClip(raw);
export const STRETCH_MS = durationMs(clip);
const reopen = clip.moods.at(-1)![0]*1000/clip.fps;
const rest = clip.events.at(-1)![0]*1000/clip.fps;

export function stretchPose(ctx:ActorMoveContext, px:number):ActorMoveOutput {
  const ms=ctx.reducedMotion ? 0 : ctx.elapsedMs;
  const f = sampleClip(clip,ms);
  const { turns, z } = f;
  turns[0][3] = z*px;
  for (const [bone,up,forward] of f.offsets!) turns.push([bone,0,0,up*px,forward*px]);
  // Roll the shoe around its toe, 10.2 dots forward and 8.83 below the ankle.
  const pitch = f.step*24, a = pitch*Math.PI/180;
  const x = 10.2*(1-Math.cos(a))+8.83*Math.sin(a);
  const up = 10.2*Math.sin(a)+8.83*(Math.cos(a)-1)-z;
  const pelvis = turns[4][2];
  const ankle = (side:'L'|'R') => leg(turns,side,x,up,pitch,pelvis);
  // Lift the rib cage with the heels. The tail and hem open with the
  // body, leaving their follow-through to the normal spring pass.
  const lift=f.step;
  const roll=clip.tracks.step!;
  const delayed=(frames:number)=>{
    const t=Math.max(0,Math.min(roll.length-1,ms*clip.fps/1000-frames));
    const i=Math.floor(t);
    return roll[i]+((roll[i+1]??roll[i])-roll[i])*(t-i);
  };
  const base=delayed(2), tip=delayed(5);
  turns.push(['chest',0,0,1.72*lift*px],['tail1',2,-23*base],['tail1',0,-3*base],
    ['tail4',0,22*tip],['tail6',0,20*tip],
    ['skirtL',0,7*lift],['skirtR',0,-7*lift],['skirtF',1,-6*lift],['skirtB',1,6*lift]);
  turns.push(['shinL',2,23*lift],['shinR',2,-23*lift]);
  return {
    moodName:'open', eye:f.mood==='shut' ? 1 : undefined,
    // Do not let a scheduled idle blink close the eyes again on release.
    allowBlink:ctx.reducedMotion || ctx.elapsedMs<reopen || ctx.elapsedMs>=rest,
    turns, rise:z, scales:f.scales, fists:[f.gripL,f.gripR],
    ankles:z || pitch ? [ankle('L'),ankle('R')] : undefined,
    yawDeg:0, lookDeg:0, wave:null, air:0, crouch:0, shadowHeightDots:0,
  };
}
