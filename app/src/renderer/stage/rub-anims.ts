import type { AtlasJson, PetZone } from '../sprites/atlas.js';
import { hasAnyAnim } from '../sprites/variants.js';
import type { RubStage } from './bigcat.js';

export type RubPose = 0 | 1;
export type RubSide = 'l' | 'r';

export type RubPoseAnim =
  | 'rub_head_l_0'
  | 'rub_head_l_1'
  | 'rub_head_r_0'
  | 'rub_head_r_1'
  | 'rub_head_m_0'
  | 'rub_chin_0'
  | 'rub_chin_1'
  | 'rub_face_l_0'
  | 'rub_face_l_1'
  | 'rub_face_r_0'
  | 'rub_face_r_1'
  | 'rub_ear_twitch_0'
  | 'rub_ear_shy_0'
  | 'rub_belly_shy_0'
  | 'rub_belly_guard_0'
  | 'rub_belly_angry_0';

export type DragPoseAnim = 'float_0' | 'fall_0' | 'land_0' | 'dizzy';

/**
 * Return priority-ordered candidate animation IDs for a petting reaction.
 * The final element is always a guaranteed base animation from `BIG_CAT_ANIMS`.
 */
export function rubAnimCandidates(
  zone: PetZone,
  stage: RubStage,
  pose: RubPose,
  side: RubSide,
): string[] {
  if (stage === 'annoyed') {
    return ['pet_annoyed'];
  }
  if (stage === 'ear_twitch') {
    return ['rub_ear_twitch_0', 'idle_ear_twitch', 'pet_enjoy'];
  }
  if (stage === 'ear_shy') {
    // Shy is not angry: until the shy pose exists, fall back to an ear flick, not the annoyed pose.
    return ['rub_ear_shy_0', 'idle_ear_twitch', 'pet_enjoy'];
  }
  if (stage === 'belly_shy') {
    return ['rub_belly_shy_0', 'pet_enjoy'];
  }
  if (stage === 'belly_guard') {
    return ['rub_belly_guard_0', 'pet_annoyed'];
  }
  if (stage === 'belly_angry') {
    return ['rub_belly_angry_0', 'pet_annoyed'];
  }

  switch (zone) {
    case 'head_l':
      return pose === 1
        ? ['rub_head_l_1', 'rub_head_l_0', 'pet_enjoy@head', 'pet_enjoy']
        : ['rub_head_l_0', 'pet_enjoy@head', 'pet_enjoy'];
    case 'head_r':
      return pose === 1
        ? ['rub_head_r_1', 'rub_head_r_0', 'pet_enjoy@head', 'pet_enjoy']
        : ['rub_head_r_0', 'pet_enjoy@head', 'pet_enjoy'];
    case 'head_m':
      return ['rub_head_m_0', 'pet_enjoy@head', 'pet_enjoy'];
    case 'chin':
      return pose === 1
        ? ['rub_chin_1', 'rub_chin_0', 'pet_enjoy@face', 'pet_enjoy']
        : ['rub_chin_0', 'pet_enjoy@face', 'pet_enjoy'];
    case 'face':
      return pose === 1
        ? [
            `rub_face_${side}_1`,
            `rub_face_${side}_0`,
            `rub_head_${side}_1`,
            `rub_head_${side}_0`,
            'pet_enjoy@head',
            'pet_enjoy',
          ]
        : [
            `rub_face_${side}_0`,
            `rub_head_${side}_0`,
            'pet_enjoy@head',
            'pet_enjoy',
          ];
    case 'ear':
      return ['rub_ear_twitch_0', 'idle_ear_twitch', 'pet_enjoy'];
    case 'belly':
      return ['rub_belly_shy_0', 'pet_enjoy'];
    case 'body':
      return ['pet_enjoy@body', 'pet_enjoy'];
    case 'tail':
      return ['pet_annoyed'];
  }
}

/**
 * Pick the first candidate animation that exists in `atlas` (either in
 * `atlas.puppet.anims` or `atlas.anims`). When `atlas` is null or no
 * candidate matches, returns the final fallback candidate.
 */
export function resolveRubAnim(
  atlas: AtlasJson | null,
  candidates: readonly string[],
): string {
  if (candidates.length === 0) {
    return 'pet_enjoy';
  }
  if (atlas) {
    for (const candidate of candidates) {
      if (hasAnyAnim(atlas, candidate)) {
        return candidate;
      }
    }
  }
  return candidates[candidates.length - 1];
}
