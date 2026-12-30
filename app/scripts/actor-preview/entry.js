export { tidyBed, TIDY_OFFSET } from '../../src/renderer/actor/tidy-nest.ts';
export { FrameBudget, FPS } from '../../src/renderer/actor/cadence.ts';
export { Speech } from '../../src/renderer/actor/speech.ts';
export { WALK_SPEED, STRIDE, walkDistance } from '../../src/shared/walk.ts';
export { placeImage, screenPixel, visiblePixel } from '../../src/renderer/actor/placement.ts';
export { PetStage } from './petting.js';
export { SleepStage, loadNest } from './sleep-stage.js';
export { drawVolumes } from './volumes.js';
export { sleepFrame } from '../../src/renderer/actor/sleep-pose.ts';
export { fx } from '@fx';
// Bundled once per worktree by build.mjs; "@actor" points at that worktree's src/renderer/actor.
import '@actor/live.js';
import '@actor/frame.js';
import '@actor/moves.js';
import * as controller from '@actor/controller.ts';
import * as moves from '@actor/moves-ext.ts';

export { hands } from '@hands';
export { grab } from '@grab';
// Each version captures its own renderer, even when another bundle loads last.
const model = window.LiveModel, frame = window.ActorFrame;
export function createFrame(data, size) {
  window.LiveModel = model;
  return frame(data, size);
}
export const lightFor = controller.mapLightStateToActorLight;
export const Controller = controller.Actor3dController;
export const supports = controller.isActor3dSupportedAnim;
const table = moves;
export const getSpec = (anim) => (table['getActorMoveSpec'] || table['getStep2MoveSpec'])(anim);

export { evalPuppet } from '../../src/renderer/sprites/puppet.ts';
export const thirdMoves = table['STEP3_MOVE_NAMES'] ?? [];
