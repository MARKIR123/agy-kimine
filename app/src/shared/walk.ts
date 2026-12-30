/** Native pixels per pair of steps. The reference takes 32 frames at 24 fps. */
export const STRIDE = 78;
export const WALK_SPEED = STRIDE * 24 / 32;
export const WALK_RAMP = .2;

// Integral of a trapezoidal velocity profile. Very short walks have no cruise.
export function walkDistance(length:number,speed:number,seconds:number) {
  const ramp=Math.min(WALK_RAMP,length/speed);
  const cruiseEnd=length/speed;
  const t=Math.max(0,seconds);
  if(t>=cruiseEnd+ramp)return length;
  if(t<ramp)return .5*speed*t*t/ramp;
  if(t<cruiseEnd)return speed*(t-.5*ramp);
  return length-.5*speed*(cruiseEnd+ramp-t)**2/ramp;
}
