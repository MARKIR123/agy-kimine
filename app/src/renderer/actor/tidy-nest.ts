import { durationMs, readClip, sampleClip } from './clip.js';
import { FPS } from './cadence.js';
import type { ActorMoodName, ActorMoveSpec } from './moves-ext.js';
import clip from './clips/tidy-nest.json';
import art from './nest/nest.json';

export const tidyClip = readClip(clip);
export const TIDY_MS = durationMs(tidyClip);
export const TIDY_OFFSET = 79;

export function tidyMove(defaultPx:number): ActorMoveSpec {
  return {
    name:'tidy-nest', durationMs:TIDY_MS, loop:false, fps:FPS.active, fadeInMs:0, fadeOutMs:0,
    evaluate(_k,ctx) {
      const f=sampleClip(tidyClip,ctx.reducedMotion ? 0 : ctx.elapsedMs);
      const px=ctx.px??defaultPx;
      f.turns[0][3]=f.z*px;
      f.turns[0][4]=f.offsets![0][2]*px;
      return { turns:f.turns,rise:f.z,shadowHeightDots:0,yawDeg:0,lookDeg:0,wave:null,air:0,crouch:0,
        fists:[f.gripL,f.gripR],ankles:[f.ankleL,f.ankleR],moodName:f.mood as ActorMoodName,allowBlink:false };
    },
  };
}

// One dot of give one source frame after each strike. Keep the base fixed.
export function tidyBed(offset:number, elapsed:number, opacity=1) {
  const t=elapsed*tidyClip.fps/1000;
  const press=tidyClip.events.some(([at,key])=>key==='pat' && t>=at+.5 && t<at+2);
  return {x:64+offset-art.anchor[0],y:141-art.anchor[1],width:art.w,height:art.h,
    hidden:0,folded:false,lift:0,opacity,press};
}
