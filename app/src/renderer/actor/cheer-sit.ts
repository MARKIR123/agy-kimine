import { durationMs, readClip, sampleClip, type MotionClip } from './clip.js';
import { FPS } from './cadence.js';
import type { ActorMoodName, ActorMoveSpec } from './moves-ext.js';
import small from './clips/cheer-b.json';
import big from './clips/cheer-a.json';
import sit from './clips/sit.json';

export const smallCheer = readClip(small);
export const bigCheer = readClip(big);
export const sideSit = readClip(sit);

// A linear root blend extends the shins through the floor by up to six dots.
// Unwind an incomplete sink, or take the push-off path once fully folded.
export function unfoldSit(frame:number,k:number) {
  const start=frame<50 ? frame : Math.max(frame,115);
  const end=frame<50 ? 12 : 155;
  const at=start+(end-start)*k;
  return {...sampleClip(sideSit,at*1000/sideSit.fps),at};
}

export function fittedMove(name:ActorMoveSpec['name'], clip:MotionClip, defaultPx:number):ActorMoveSpec {
  const sitting = clip === sideSit;
  return {
    name, durationMs:durationMs(clip), loop:false, fps:FPS.active, fadeInMs:0, fadeOutMs:0,
    evaluate(_k, ctx) {
      // Reduced motion stays grounded. The large jump shares the small salute.
      const still = ctx.reducedMotion;
      const source = still && !sitting ? smallCheer : clip;
      const ms = still ? (sitting ? 66 : 30)*1000/source.fps : ctx.elapsedMs;
      const f = sampleClip(source, ms);
      const px = ctx.px ?? defaultPx;
      const height = source===bigCheer ? Math.max(0,f.z) : 0;
      f.turns[0][3] = f.z*px;
      for(const [bone,up,forward] of f.offsets!) {
        f.turns.push([bone,0,0,up*px,forward*px]);
      }
      // Breathe above the planted shoulder. Leave the supporting palm still.
      if (f.breath) f.turns.push(['head',0,0,.65*f.breath*px],['armL',0,1.4*f.breath]);
      return {
        turns:f.turns, rise:f.z-height, shadowHeightDots:height,
        yawDeg:0, lookDeg:0, wave:null, air:0, crouch:0,
        fists:[f.gripL,f.gripR], ankles:f.ankleL || f.ankleR ? [f.ankleL,f.ankleR] : undefined,
        seated:f.seated ? {frame:ms*source.fps/1000,px} : undefined, moodName:f.mood as ActorMoodName,
        eye:f.mood==='shut' ? 1 : undefined,
        allowBlink:!still && (f.mood==='open' || f.mood==='sit-settled'),
      };
    },
  };
}
