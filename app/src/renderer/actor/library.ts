import { durationMs, readClip, type MotionClip, type ClipPose } from './clip.js';

const assets = import.meta.glob('./clips/*.json',{eager:true,import:'default'});
const library = new Map<string,MotionClip>();
for (const raw of Object.values(assets)) {
  const clip = readClip(raw);
  if (library.has(clip.name)) throw Error('Duplicate motion clip '+clip.name);
  library.set(clip.name,clip);
}

export const motion = (name:string)=>library.get(name);
export function rollMotion(from:ClipPose,to:ClipPose) {
  return [...library.values()].find(c=>c.start===from && c.end===to && from!==to);
}

export function motionLength(name:string,fallbackMs:number) {
  const clip = motion(name);
  return clip ? durationMs(clip) : fallbackMs;
}
