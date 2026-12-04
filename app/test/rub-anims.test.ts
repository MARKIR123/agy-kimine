import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BIG_CAT_ANIMS,
  type AtlasJson,
  type PetZone,
} from '../src/renderer/sprites/atlas.js';
import { hasAnyAnim } from '../src/renderer/sprites/variants.js';
import placeholderBigRaw from '../src/renderer/sprites/placeholder/big.json';
import type { RubStage } from '../src/renderer/stage/bigcat.js';
import {
  resolveRubAnim,
  rubAnimCandidates,
  type RubPose,
  type RubSide,
} from '../src/renderer/stage/rub-anims.js';

const ALL_ZONES: readonly PetZone[] = [
  'head_l',
  'head_m',
  'head_r',
  'ear',
  'face',
  'chin',
  'belly',
  'tail',
  'body',
];

const ALL_STAGES: readonly RubStage[] = [
  'enjoy',
  'ear_twitch',
  'ear_shy',
  'belly_shy',
  'belly_guard',
  'belly_angry',
  'annoyed',
];

const ALL_POSES: readonly RubPose[] = [0, 1];
const ALL_SIDES: readonly RubSide[] = ['l', 'r'];

function makeAtlasWithPuppetAnims(puppetAnimNames: string[]): AtlasJson {
  const base = structuredClone(placeholderBigRaw) as AtlasJson;
  const puppetAnims: NonNullable<AtlasJson['puppet']>['anims'] = {};
  for (const name of puppetAnimNames) {
    puppetAnims[name] = {
      base: 'idle',
      loop: true,
      durationMs: 400,
      keys: [{ t: 0 }],
    };
  }
  base.puppet = {
    rig: {
      canvas: { w: 87, h: 130 },
      base: { idle: { frames: ['idle_0'], ms: 650, headOffset: [[0, 0]] } },
      layers: ['base'],
      headSlots: [],
      parts: {},
      defaults: {},
    },
    anims: puppetAnims,
  };
  return base;
}

describe('rub-anims', () => {
  it('candidates end with existing anim', () => {
    const allowedFinals = new Set<string>([...BIG_CAT_ANIMS, 'idle_ear_twitch']);

    for (const zone of ALL_ZONES) {
      for (const stage of ALL_STAGES) {
        for (const pose of ALL_POSES) {
          for (const side of ALL_SIDES) {
            const candidates = rubAnimCandidates(zone, stage, pose, side);
            expect(candidates.length).toBeGreaterThan(0);
            const last = candidates[candidates.length - 1];
            expect(
              allowedFinals.has(last),
              `unexpected terminal candidate "${last}" for (${zone}, ${stage}, ${pose}, ${side})`,
            ).toBe(true);
          }
        }
      }
    }
  });

  it('every rub anim id resolves in current atlas', () => {
    const neonBigPath = path.resolve(
      import.meta.dirname,
      '../src/renderer/sprites/neon/big.json',
    );
    const currentAtlas: AtlasJson = fs.existsSync(neonBigPath)
      ? (JSON.parse(fs.readFileSync(neonBigPath, 'utf8')) as AtlasJson)
      : (placeholderBigRaw as unknown as AtlasJson);
    const placeholderAtlas = placeholderBigRaw as unknown as AtlasJson;

    for (const atlas of [currentAtlas, placeholderAtlas]) {
      for (const zone of ALL_ZONES) {
        for (const stage of ALL_STAGES) {
          for (const pose of ALL_POSES) {
            for (const side of ALL_SIDES) {
              const candidates = rubAnimCandidates(zone, stage, pose, side);
              const resolved = resolveRubAnim(atlas, candidates);
              expect(
                hasAnyAnim(atlas, resolved),
                `resolved "${resolved}" missing from atlas for (${zone}, ${stage}, ${pose}, ${side})`,
              ).toBe(true);
            }
          }
        }
      }
    }
  });

  it('follows per-zone fallback chains and tries same-side rub_head before pet_enjoy@head for face', () => {
    // Full fallback atlas with current puppet variants (no new rub_* art yet)
    const currentPuppetAtlas = makeAtlasWithPuppetAnims([
      'pet_enjoy@head',
      'pet_enjoy@face',
      'pet_enjoy@body',
      'idle_ear_twitch',
    ]);

    expect(resolveRubAnim(currentPuppetAtlas, rubAnimCandidates('head_l', 'enjoy', 0, 'l'))).toBe('pet_enjoy@head');
    expect(resolveRubAnim(currentPuppetAtlas, rubAnimCandidates('head_r', 'enjoy', 1, 'r'))).toBe('pet_enjoy@head');
    expect(resolveRubAnim(currentPuppetAtlas, rubAnimCandidates('head_m', 'enjoy', 0, 'l'))).toBe('pet_enjoy@head');
    expect(resolveRubAnim(currentPuppetAtlas, rubAnimCandidates('face', 'enjoy', 0, 'l'))).toBe('pet_enjoy@head');
    expect(resolveRubAnim(currentPuppetAtlas, rubAnimCandidates('chin', 'enjoy', 0, 'l'))).toBe('pet_enjoy@face');
    expect(resolveRubAnim(currentPuppetAtlas, rubAnimCandidates('ear', 'ear_twitch', 0, 'l'))).toBe('idle_ear_twitch');
    expect(resolveRubAnim(currentPuppetAtlas, rubAnimCandidates('ear', 'ear_shy', 0, 'l'))).toBe('idle_ear_twitch');
    expect(resolveRubAnim(currentPuppetAtlas, rubAnimCandidates('belly', 'belly_shy', 0, 'l'))).toBe('pet_enjoy');
    expect(resolveRubAnim(currentPuppetAtlas, rubAnimCandidates('belly', 'belly_guard', 0, 'l'))).toBe('pet_annoyed');
    expect(resolveRubAnim(currentPuppetAtlas, rubAnimCandidates('belly', 'belly_angry', 0, 'l'))).toBe('pet_annoyed');
    expect(resolveRubAnim(currentPuppetAtlas, rubAnimCandidates('body', 'enjoy', 0, 'l'))).toBe('pet_enjoy@body');
    expect(resolveRubAnim(currentPuppetAtlas, rubAnimCandidates('tail', 'annoyed', 0, 'l'))).toBe('pet_annoyed');
    expect(resolveRubAnim(currentPuppetAtlas, rubAnimCandidates('face', 'annoyed', 0, 'r'))).toBe('pet_annoyed');

    // When rub_face_* is missing but same-side rub_head_* exists, face uses rub_head_*
    const headOnlyAtlas = makeAtlasWithPuppetAnims([
      'rub_head_l_0',
      'rub_head_l_1',
      'rub_head_r_0',
      'rub_head_r_1',
      'pet_enjoy@head',
    ]);
    expect(resolveRubAnim(headOnlyAtlas, rubAnimCandidates('face', 'enjoy', 0, 'l'))).toBe('rub_head_l_0');
    expect(resolveRubAnim(headOnlyAtlas, rubAnimCandidates('face', 'enjoy', 1, 'l'))).toBe('rub_head_l_1');
    expect(resolveRubAnim(headOnlyAtlas, rubAnimCandidates('face', 'enjoy', 0, 'r'))).toBe('rub_head_r_0');
    expect(resolveRubAnim(headOnlyAtlas, rubAnimCandidates('face', 'enjoy', 1, 'r'))).toBe('rub_head_r_1');

    // When rub_face_* exists, face prefers rub_face_* over rub_head_*
    const faceAtlas = makeAtlasWithPuppetAnims([
      'rub_face_l_0',
      'rub_face_l_1',
      'rub_face_r_0',
      'rub_face_r_1',
      'rub_head_l_0',
      'rub_head_r_0',
    ]);
    expect(resolveRubAnim(faceAtlas, rubAnimCandidates('face', 'enjoy', 0, 'l'))).toBe('rub_face_l_0');
    expect(resolveRubAnim(faceAtlas, rubAnimCandidates('face', 'enjoy', 1, 'r'))).toBe('rub_face_r_1');

    // When atlas is null, falls back to terminal base anim
    expect(resolveRubAnim(null, rubAnimCandidates('head_l', 'enjoy', 0, 'l'))).toBe('pet_enjoy');
    expect(resolveRubAnim(null, rubAnimCandidates('belly', 'belly_guard', 0, 'l'))).toBe('pet_annoyed');
  });
});
