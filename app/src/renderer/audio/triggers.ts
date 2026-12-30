import { type Petting } from '../stage/petting.js';

const SPOKEN_CHAR_RE = /[\p{L}\p{N}]/u;

export const PURR_START_MS = 700;
const PURR_RAMP_MS = 3200;

export function shouldBlipChar(ch: string): boolean {
  return SPOKEN_CHAR_RE.test(ch);
}

export function triggerSpeechBlips(
  chunk: string,
  sfx: { blip(): unknown },
): number {
  let count = 0;
  for (const ch of chunk) {
    if (shouldBlipChar(ch)) {
      sfx.blip();
      count += 1;
    }
  }
  return count;
}

export interface WalkAnimSample {
  anim: string;
  frameIndex: number;
}

/** The 3D gait lands one foot at stride 0 and the other at 0.5, matching atlas frames 0 and 2. */
export function walkFrameFromStride(stride: number): number {
  return Math.floor((((stride % 1) + 1) % 1) * 4) % 4;
}

export function shouldPlayWalkStep(
  prev: WalkAnimSample | null,
  curr: WalkAnimSample,
): boolean {
  if (curr.anim !== 'walk_l' && curr.anim !== 'walk_r') {
    return false;
  }
  if (curr.frameIndex !== 0 && curr.frameIndex !== 2) {
    return false;
  }
  if (prev && prev.anim === curr.anim && prev.frameIndex === curr.frameIndex) {
    return false;
  }
  return true;
}

export function shouldPurr(pet: Petting): boolean {
  return (
    (pet.rubbing || pet.phase === 'release') &&
    !pet.annoyed &&
    !pet.settlingFromWarning &&
    pet.activeMs >= PURR_START_MS &&
    pet.comfort > 0
  );
}

export function purrLevel(pet: Petting): number {
  if (!shouldPurr(pet)) return 0;
  const active = Math.max(0, pet.activeMs - PURR_START_MS);
  const onset = Math.min(1, active / PURR_RAMP_MS);
  const easedOnset = onset * onset * (3 - 2 * onset);
  const comfortBoost = 0.72 + 0.28 * Math.min(1, Math.max(0, pet.comfort));
  const base = Math.min(1, easedOnset * comfortBoost);
  return pet.phase === 'release' ? base * Math.max(0, Math.min(1, 1 - pet.release)) : base;
}

export function normalizeLandingStrength(landedSpeed: number): number {
  if (!Number.isFinite(landedSpeed) || landedSpeed <= 0) {
    return 0;
  }
  return Math.min(1, Math.max(0.15, landedSpeed / 1200));
}
