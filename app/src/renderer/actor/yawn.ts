import type { ActorMoodName, ActorMoveContext, ActorMoveOutput } from './moves-ext.js';
import { durationMs, readClip, sampleClip } from './clip.js';
import a from './clips/yawn-a.json';
import b from './clips/yawn-b.json';

const cover = readClip(a);
const rub = readClip(b);
export const YAWN_MS = durationMs(cover);

// 0 is the unmodified face. 1 and 2 reuse rows of the full yawn mouth.
export type YawnMouth = 0 | 1 | 2 | 3;
export function yawnPose(ctx:ActorMoveContext, px:number):ActorMoveOutput {
  const short = !ctx.reducedMotion && (ctx.seed ?? 0) >= .75;
  const clip = short ? rub : cover;
  const time = ctx.reducedMotion ? 0 : ctx.elapsedMs;
  const f = sampleClip(clip,time);
  const i = Math.floor(time*clip.fps/1000+1e-9);
  const mouth = f.mood !== 'yawn' ? 0 : short
    ? i<28 || i>=50 ? 1 : 2
    : i<29 || i>=81 ? 1 : i<36 || i>=76 ? 2 : 3;
  for (const [bone,up,forward] of f.offsets!) f.turns.push([bone,0,0,up*px,forward*px]);
  return {
    turns:f.turns, yawDeg:0, lookDeg:0, wave:null, air:0, crouch:0,
    moodName:f.mood as ActorMoodName, shadowHeightDots:0,
    allowBlink:f.mood==='open' && (!short || i<8 || i>=89),
    fists:[f.gripL,0], yawn:mouth,
  };
}
