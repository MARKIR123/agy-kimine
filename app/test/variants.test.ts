import { describe, expect, it } from 'vitest';
import type { AtlasJson, PetZoneRect } from '../src/renderer/sprites/atlas.js';
import {
  getAnimDurationMs,
  hitPetZone,
  listVariants,
  pickRandomVariant,
  resolveAnim,
} from '../src/renderer/sprites/variants.js';

function makeAtlasWithVariants(): AtlasJson {
  return {
    image: 'big.png',
    nativeSize: { w: 89, h: 130 },
    baseline: 129,
    frames: {
      f0: { x: 0, y: 0, w: 10, h: 10 },
      f1: { x: 10, y: 0, w: 10, h: 10 },
      f2: { x: 20, y: 0, w: 10, h: 10 },
      f3: { x: 30, y: 0, w: 10, h: 10 },
    },
    anims: {
      idle: { frames: ['f0', 'f1'], ms: 650, loop: true },
      pet_enjoy: { frames: ['f0', 'f1'], ms: 320, loop: true },
      'pet_enjoy@head': { frames: ['f0', 'f1'], ms: 300, loop: true },
      'pet_enjoy@smug': { frames: ['f0', 'f1'], ms: 350, loop: true },
      hiss: { frames: ['f0', 'f1'], ms: 180, loop: false, next: 'sulk' },
      'hiss@1': { frames: ['f0', 'f1', 'f2'], ms: [150, 200, 350], loop: false, next: 'sulk' },
      'hiss@2': { frames: ['f0', 'f1', 'f2', 'f3'], ms: [120, 180, 240, 360], loop: false, next: 'sulk' },
      'hiss@10': { frames: ['f0', 'f1'], ms: 250, loop: false, next: 'sulk' },
      'hiss@tail': { frames: ['f0', 'f1'], ms: 180, loop: false, next: 'sulk' },
      sulk: { frames: ['f0', 'f1'], ms: 500, loop: true },
    },
  };
}

describe('animation variants and pet zones', () => {
  describe('resolveAnim', () => {
    it('returns base@tag when present and falls back to base when missing', () => {
      const atlas = makeAtlasWithVariants();
      expect(resolveAnim(atlas, 'pet_enjoy', 'head')).toBe('pet_enjoy@head');
      expect(resolveAnim(atlas, 'pet_enjoy', 'smug')).toBe('pet_enjoy@smug');
      expect(resolveAnim(atlas, 'pet_enjoy', 'face')).toBe('pet_enjoy');
      expect(resolveAnim(atlas, 'pet_enjoy', 'body')).toBe('pet_enjoy');
      expect(resolveAnim(atlas, 'pet_enjoy')).toBe('pet_enjoy');
    });

    it('falls back to untagged base when given a missing pre-tagged key', () => {
      const atlas = makeAtlasWithVariants();
      expect(resolveAnim(atlas, 'pet_enjoy@head')).toBe('pet_enjoy@head');
      expect(resolveAnim(atlas, 'pet_enjoy@face')).toBe('pet_enjoy');
      expect(resolveAnim(atlas, 'hiss@99')).toBe('hiss');
    });
  });

  describe('listVariants', () => {
    it('returns base plus numeric-tagged variants sorted numerically, excluding non-numeric tags', () => {
      const atlas = makeAtlasWithVariants();
      expect(listVariants(atlas, 'hiss')).toEqual(['hiss', 'hiss@1', 'hiss@2', 'hiss@10']);
      expect(listVariants(atlas, 'pet_enjoy')).toEqual(['pet_enjoy']);
      expect(listVariants(atlas, 'idle')).toEqual(['idle']);
    });
  });

  describe('pickRandomVariant', () => {
    it('returns base when no numeric variants exist', () => {
      const atlas = makeAtlasWithVariants();
      expect(pickRandomVariant(atlas, 'idle', 'idle', () => 0.5)).toBe('idle');
      expect(pickRandomVariant(atlas, 'pet_enjoy', 'pet_enjoy', () => 0.2)).toBe('pet_enjoy');
    });

    it('avoids repeating last when >= 2 variants exist', () => {
      const atlas = makeAtlasWithVariants();
      // Variants: ['hiss', 'hiss@1', 'hiss@2', 'hiss@10']
      // With last = 'hiss@1', pool is ['hiss', 'hiss@2', 'hiss@10']
      expect(pickRandomVariant(atlas, 'hiss', 'hiss@1', () => 0.0)).toBe('hiss');
      expect(pickRandomVariant(atlas, 'hiss', 'hiss@1', () => 0.5)).toBe('hiss@2');
      expect(pickRandomVariant(atlas, 'hiss', 'hiss@1', () => 0.99)).toBe('hiss@10');

      // Sequential picks never repeat consecutive values across deterministic rolls
      const rolls = [0.0, 0.0, 0.34, 0.67, 0.99, 0.1];
      let last: string | null = null;
      for (const r of rolls) {
        const picked = pickRandomVariant(atlas, 'hiss', last, () => r);
        expect(picked).not.toBe(last);
        last = picked;
      }
    });
  });

  describe('hitPetZone', () => {
    const zones: PetZoneRect[] = [
      { zone: 'head', x: 10, y: 2, w: 60, h: 35 },
      { zone: 'face', x: 25, y: 30, w: 30, h: 25 }, // overlaps head on y=[30..36] to verify priority
      { zone: 'tail', x: 60, y: 95, w: 22, h: 20 },
    ];

    it('matches zones in list priority order and defaults to body on miss', () => {
      expect(hitPetZone(zones, 20, 10)).toBe('head');
      // Overlapping point prefers earlier entry ('head')
      expect(hitPetZone(zones, 30, 32)).toBe('head');
      // Below head bottom (y=37), hits face
      expect(hitPetZone(zones, 30, 37)).toBe('face');
      // Tail hit
      expect(hitPetZone(zones, 70, 105)).toBe('tail');
      // Right/bottom edges are exclusive
      expect(hitPetZone(zones, 82, 105)).toBe('body');
      expect(hitPetZone(zones, 70, 115)).toBe('body');
      // Torso / legs -> default body
      expect(hitPetZone(zones, 40, 80)).toBe('body');
      // Missing zones -> default body
      expect(hitPetZone(undefined, 20, 10)).toBe('body');
      expect(hitPetZone([], 20, 10)).toBe('body');
    });
  });

  describe('getAnimDurationMs', () => {
    it('sums per-frame durations for scalar and array ms definitions', () => {
      const atlas = makeAtlasWithVariants();
      expect(getAnimDurationMs(atlas, 'hiss')).toBe(360);
      expect(getAnimDurationMs(atlas, 'hiss@1')).toBe(700);
      expect(getAnimDurationMs(atlas, 'hiss@2')).toBe(900);
      expect(getAnimDurationMs(atlas, 'nonexistent')).toBeNull();
    });
  });
});
