import { describe, expect, it } from 'vitest';
import type { AtlasJson, PetZoneRect } from '../src/renderer/sprites/atlas.js';
import {
  getAnimDurationMs,
  hitPetZone,
  hitPetZoneSticky,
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
      { zone: 'ear', x: 10, y: 2, w: 12, h: 16 }, // overlaps head_l on x=[10..21], y=[6..17]
      { zone: 'ear', x: 58, y: 2, w: 12, h: 16 },
      { zone: 'chin', x: 30, y: 58, w: 20, h: 6 },
      { zone: 'face', x: 25, y: 36, w: 30, h: 22 },
      { zone: 'head_l', x: 10, y: 6, w: 20, h: 30 },
      { zone: 'head_m', x: 30, y: 6, w: 20, h: 30 },
      { zone: 'head_r', x: 50, y: 6, w: 20, h: 30 },
      { zone: 'belly', x: 28, y: 74, w: 24, h: 18 },
      { zone: 'tail', x: 60, y: 95, w: 22, h: 20 },
    ];

    it('matches zones in array priority order (ear over head_l)', () => {
      // Ear overlaps head_l -> returns earlier entry ('ear')
      expect(hitPetZone(zones, 15, 10)).toBe('ear');
      // Right ear
      expect(hitPetZone(zones, 62, 10)).toBe('ear');
      // Non-overlapped head_l, head_m, head_r
      expect(hitPetZone(zones, 25, 20)).toBe('head_l');
      expect(hitPetZone(zones, 40, 20)).toBe('head_m');
      expect(hitPetZone(zones, 55, 20)).toBe('head_r');
      // Face, chin, belly, tail
      expect(hitPetZone(zones, 35, 45)).toBe('face');
      expect(hitPetZone(zones, 35, 60)).toBe('chin');
      expect(hitPetZone(zones, 40, 82)).toBe('belly');
      expect(hitPetZone(zones, 70, 105)).toBe('tail');
    });

    it('outside all rects is body', () => {
      // Right/bottom edges are exclusive
      expect(hitPetZone(zones, 82, 105)).toBe('body');
      expect(hitPetZone(zones, 70, 115)).toBe('body');
      // Torso / legs outside any rect -> body
      expect(hitPetZone(zones, 40, 100)).toBe('body');
      // Coordinates outside idle canvas (e.g. tilted pose overhang) -> body without throwing
      expect(hitPetZone(zones, -5, 20)).toBe('body');
      expect(hitPetZone(zones, 120, 150)).toBe('body');
      // Missing/empty zones or non-finite coords -> body
      expect(hitPetZone(undefined, 20, 10)).toBe('body');
      expect(hitPetZone([], 20, 10)).toBe('body');
      expect(hitPetZone(zones, Number.NaN, 10)).toBe('body');
    });
  });

  describe('hitPetZoneSticky', () => {
    const zones: PetZoneRect[] = [
      { zone: 'ear', x: 10, y: 2, w: 12, h: 16 },
      { zone: 'chin', x: 30, y: 58, w: 20, h: 6 },
      { zone: 'face', x: 25, y: 36, w: 30, h: 22 },
      { zone: 'head_l', x: 10, y: 18, w: 20, h: 18 },
      { zone: 'head_m', x: 30, y: 18, w: 20, h: 18 },
      { zone: 'head_r', x: 50, y: 18, w: 20, h: 18 },
      { zone: 'belly', x: 28, y: 74, w: 24, h: 18 },
      { zone: 'tail', x: 60, y: 95, w: 22, h: 20 },
    ];

    it('keeps current zone when pointer leaves rect by 1 px, switches at 2 px', () => {
      // head_m spans x=[30, 50), y=[18, 36)
      // Left edge (x=30): 1 px outside is x=29 (stays head_m), 2 px outside is x=28 (switches to head_l)
      expect(hitPetZoneSticky(zones, 29, 25, 'head_m')).toBe('head_m');
      expect(hitPetZoneSticky(zones, 28, 25, 'head_m')).toBe('head_l');

      // Right edge (last inside pixel x=49, rect.x+w=50): 1 px outside is x=50 (stays head_m), 2 px is x=51 (head_r)
      expect(hitPetZoneSticky(zones, 50, 25, 'head_m')).toBe('head_m');
      expect(hitPetZoneSticky(zones, 51, 25, 'head_m')).toBe('head_r');

      // Bottom edge (last inside pixel y=35, rect.y+h=36): 1 px outside is y=36 (stays head_m), 2 px is y=37 (face)
      expect(hitPetZoneSticky(zones, 40, 36, 'head_m')).toBe('head_m');
      expect(hitPetZoneSticky(zones, 40, 37, 'head_m')).toBe('face');

      // Top edge (y=18): 1 px outside is y=17 (stays head_m), 2 px is y=16 (body)
      expect(hitPetZoneSticky(zones, 40, 17, 'head_m')).toBe('head_m');
      expect(hitPetZoneSticky(zones, 40, 16, 'head_m')).toBe('body');
    });

    it('behaves like hitPetZone when current is null', () => {
      expect(hitPetZoneSticky(zones, 15, 10, null)).toBe('ear');
      expect(hitPetZoneSticky(zones, 29, 25, null)).toBe('head_l');
      expect(hitPetZoneSticky(zones, 40, 100, null)).toBe('body');
    });

    it('does not stick when current is body', () => {
      expect(hitPetZoneSticky(zones, 30, 25, 'body')).toBe('head_m');
      expect(hitPetZoneSticky(zones, 35, 60, 'body')).toBe('chin');
      expect(hitPetZoneSticky(zones, 40, 82, 'body')).toBe('belly');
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
