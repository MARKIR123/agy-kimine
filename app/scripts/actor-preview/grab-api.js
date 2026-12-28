import { GrabPlayer } from '@actor/grab.ts';
import { pick, findGrab, GRAB_NAMES, GRAB_SIZE } from '@actor/pickup.ts';
export const grab = { GrabPlayer, pick, findGrab, names: GRAB_NAMES, size: GRAB_SIZE };
