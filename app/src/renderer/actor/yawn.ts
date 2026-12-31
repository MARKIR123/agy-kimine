import type { YawnFace } from './yawn-face.js';
import type { ActorMoodName, ActorMoveContext, ActorMoveOutput } from './moves-ext.js';
import { durationMs, readClip, sampleClip } from './clip.js';
import a from './clips/yawn-a.json';
import b from './clips/yawn-b.json';

const cover = readClip(a);
const rub = readClip(b);
export const YAWN_MS = durationMs(cover);

// B resumes at source frame 72 on output frame 54.
function expression(short:boolean, i:number, mood:string):YawnFace {
  if (mood==='shy') return 'peek';
  if (short && i>=57 && i<78) return 'rub';
  if (mood!=='yawn') return 0;
  if (short) return i>=30 ? 'covered' : i<28 ? 1 : 2;
  if (i<29 || i>=81) return 1;
  return i<36 || i>=76 ? 2 : 3;
}

export function yawnPose(ctx:ActorMoveContext, px:number):ActorMoveOutput {
  const short = !ctx.reducedMotion && (ctx.seed ?? 0) >= .75;
  const clip = short ? rub : cover;
  const time = ctx.reducedMotion ? 0 : ctx.elapsedMs;
  const f = sampleClip(clip,time);
  const i = Math.floor(time*clip.fps/1000+1e-9);
  const face=expression(short,i,f.mood);
  // The release key opens in just two frames. Start tapering the mitten
  // as it clears the cheek so it meets the width of the resting hand.
  const coverSize=.74+.16*Math.min(f.gripL,Math.max(0,(94-i)/7));
  for (const [bone,up,forward] of f.offsets!) f.turns.push([bone,0,0,up*px,forward*px]);
  return {
    turns:f.turns, yawDeg:0, lookDeg:0, wave:null, air:0, crouch:0,
    moodName:face==='peek' ? 'open' : f.mood as ActorMoodName, shadowHeightDots:0,
    allowBlink:f.mood==='open' && (!short || i<8 || i>=89),
    fists:[f.gripL,0], yawn:face,
    wrists:f.gripL>.22 ? [short
      ? {shape:'fist',twist:35,size:.82+.12*f.gripL}
      : {shape:'open',size:coverSize},null] : undefined,
  };
}
