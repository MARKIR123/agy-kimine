import { PET, type Petting } from '../stage/petting.js';

const SPOKEN_CHAR_RE = /[\p{L}\p{N}]/u;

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
  return (pet.rubbing || pet.phase==='release') && !pet.annoyed && !pet.settlingFromWarning &&
    pet.activeMs>=PET.relax && pet.comfort>0;
}

export function normalizeLandingStrength(landedSpeed: number): number {
  if (!Number.isFinite(landedSpeed) || landedSpeed <= 0) {
    return 0;
  }
  return Math.min(1, Math.max(0.15, landedSpeed / 1200));
}
