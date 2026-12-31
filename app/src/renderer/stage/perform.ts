import type { PerformAction, PerformCatalog, PerformResult } from '../../shared/types.js';
import type { AtlasJson } from '../sprites/atlas.js';
import { hasAnyAnim, listAllAtlasAnims } from '../sprites/variants.js';
import type { BigCatBrain } from './bigcat.js';
import type { MoodEngine } from './mood.js';
import type { RoamController } from './roam.js';

const FACE_ANIMS = new Map<string, readonly string[]>([
  ['happy', ['pet_enjoy']],
  ['smug', ['pet_enjoy@smug']],
  ['annoyed', ['pet_annoyed']],
  ['sleepy', ['idle_act_yawn', 'doze']],
  ['thinking', ['think']],
  ['surprised', ['shocked']],
  ['shy', ['rub_belly_shy_0', 'rub_ear_shy_0']],
  ['cry', ['cry']],
  ['moved', ['face_moved']],
  ['scheming', ['face_scheme']],
]);
const BASE_POSES = new Set(['idle', 'think', 'cheer', 'clap', 'listen']);
const IDLE_PREFIX = 'idle_act_';
const DEFAULT_PERFORMANCE_MS = 2_000;

function findFace(atlas: AtlasJson, face: string): string | undefined {
  return FACE_ANIMS.get(face)?.find((anim) => hasAnyAnim(atlas, anim));
}

export function buildPerformCatalog(atlas: AtlasJson): PerformCatalog {
  const poses = new Set([...BASE_POSES].filter((name) => hasAnyAnim(atlas, name)));
  for (const { name } of listAllAtlasAnims(atlas)) {
    if (name.startsWith(IDLE_PREFIX) && name.length > IDLE_PREFIX.length) {
      poses.add(name.slice(IDLE_PREFIX.length));
    }
  }
  return {
    faces: [...FACE_ANIMS.keys()].filter((face) => findFace(atlas, face) !== undefined),
    poses: [...poses],
  };
}

interface PerformContext {
  atlas: AtlasJson;
  brain: BigCatBrain;
  mood: MoodEngine;
  roam: RoamController;
  now: number;
  cursorX: number;
  dnd: boolean;
  interacting: boolean;
  waitForSpeech?: boolean;
  canMove?: () => boolean;
}

export function executePerform(action: PerformAction, ctx: PerformContext): PerformResult {
  switch (action.kind) {
    case 'emote': {
      const anim = findFace(ctx.atlas, action.face);
      if (!anim) return { ok: false, error: `没有这个姿势：${action.face}` };
      if (!ctx.interacting) {
        ctx.brain.playPerformance(anim, ctx.brain.performanceDuration(anim, DEFAULT_PERFORMANCE_MS), ctx.now, ctx.waitForSpeech);
      }
      break;
    }
    case 'pose': {
      const direct = BASE_POSES.has(action.name) && hasAnyAnim(ctx.atlas, action.name);
      const anim = direct ? action.name : `${IDLE_PREFIX}${action.name}`;
      if (!action.name || !hasAnyAnim(ctx.atlas, anim)) {
        return { ok: false, error: `没有这个姿势：${action.name}` };
      }
      if (!ctx.interacting) {
        ctx.brain.playPerformance(anim, action.ms ?? ctx.brain.performanceDuration(anim, DEFAULT_PERFORMANCE_MS), ctx.now, ctx.waitForSpeech);
      }
      break;
    }
    case 'move':
      if (!ctx.dnd && !ctx.interacting) {
        ctx.brain.queuePerformanceMove((now) => {
          if (ctx.canMove?.() !== false) ctx.roam.move(action.to, now, ctx.cursorX);
        }, ctx.now, ctx.waitForSpeech);
      }
      break;
    case 'set_mood':
      ctx.mood.apply({ kind: 'delta', delta: action.delta }, ctx.now);
      ctx.brain.setMood(ctx.mood.mood, ctx.now);
      break;
  }
  return { ok: true };
}
