import { describe, expect, it } from 'vitest';
import { BIG_CAT_ANIMS, type AtlasJson } from '../src/renderer/sprites/atlas.js';
import { BigCatBrain } from '../src/renderer/stage/bigcat.js';

const validBigAnims = new Set<string>(BIG_CAT_ANIMS);

describe('BigCatBrain', () => {
  describe('petting rhythm and patience recovery', () => {
    it('progresses from pet_enjoy (1-3) to pet_annoyed (4-6) to hiss (7) then sulk then idle', () => {
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });

      expect(brain.update(0)).toBe('idle');

      // Clicks 1-3 at 300ms intervals -> pet_enjoy
      for (let i = 0; i < 3; i++) {
        const t = i * 300;
        brain.pet(t);
        const anim = brain.update(t);
        expect(anim).toBe('pet_enjoy');
        expect(validBigAnims.has(anim)).toBe(true);
      }

      // Clicks 4-6 at 300ms intervals -> pet_annoyed
      for (let i = 3; i < 6; i++) {
        const t = i * 300;
        brain.pet(t);
        const anim = brain.update(t);
        expect(anim).toBe('pet_annoyed');
      }

      // Click 7 at t = 1800 -> hiss -> sulk -> idle
      brain.pet(1800);
      expect(brain.update(1800)).toBe('hiss');
      expect(brain.update(2500)).toBe('hiss');

      // Transitions to sulk after hiss finishes (default hissMs = 800)
      expect(brain.update(2600)).toBe('sulk');
      expect(brain.update(5000)).toBe('sulk');

      // Turns back to idle on her own after sulk finishes (default sulkMs = 3000)
      expect(brain.update(5600)).toBe('idle');
    });

    it('recovers full patience after 10 seconds without petting following hiss', () => {
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });

      for (let i = 0; i < 7; i++) {
        brain.pet(i * 300);
      }
      expect(brain.update(1800)).toBe('hiss');

      // Stop petting for 10 seconds after the 7th click (1800 + 10000 = 11800)
      expect(brain.update(11800)).toBe('idle');
      expect(brain.patience).toBe(7);

      // Petting once now yields pet_enjoy again
      brain.pet(11800);
      expect(brain.update(11800)).toBe('pet_enjoy');
    });

    it('returns to idle after pet_enjoy holds briefly when user stops petting', () => {
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });

      brain.pet(100);
      expect(brain.update(100)).toBe('pet_enjoy');
      expect(brain.update(1000)).toBe('pet_enjoy');
      expect(brain.update(1300)).toBe('idle');
    });

    it('supports custom patienceMax and recoverPerSec constructor options', () => {
      const brain = new BigCatBrain({
        now: 0,
        patienceMax: 4,
        recoverPerSec: 2,
        recoverDelayMs: 1000,
        random: () => 0.99,
      });

      // With patienceMax = 4, annoyedThreshold = 2:
      // click 1 -> remaining 3 (>2) enjoy
      // click 2 -> remaining 2 (<=2) annoyed
      // click 3 -> remaining 1 (<=2) annoyed
      // click 4 -> remaining 0 hiss
      brain.pet(0);
      expect(brain.update(0)).toBe('pet_enjoy');
      brain.pet(200);
      expect(brain.update(200)).toBe('pet_annoyed');
      brain.pet(400);
      expect(brain.update(400)).toBe('pet_annoyed');
      brain.pet(600);
      expect(brain.update(600)).toBe('hiss');

      // 1s delay + 2s at 2/sec = 3s total to full patience (4)
      expect(brain.update(4500)).toBe('idle');
      expect(brain.patience).toBe(4);
    });
  });

  describe('reports and priority queue', () => {
    it('prioritizes waiting report over petting reactions', () => {
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });

      // Pet until hiss
      for (let i = 0; i < 7; i++) {
        brain.pet(i * 300);
      }
      expect(brain.update(1800)).toBe('hiss');

      // Waiting report immediately overrides hiss/petting
      brain.report('waiting', 1900);
      expect(brain.update(1900)).toBe('wave_oh');

      // Petting while waiting report is active does not override wave_oh
      brain.pet(2000);
      expect(brain.update(2000)).toBe('wave_oh');
    });

    it('plays shocked then cry then idle on error report', () => {
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });

      brain.report('error', 100);
      expect(brain.update(100)).toBe('shocked');
      expect(brain.update(1299)).toBe('shocked');
      expect(brain.update(1300)).toBe('cry');
      expect(brain.update(3099)).toBe('cry');
      expect(brain.update(3100)).toBe('idle');
    });

    it('plays cheer then idle on done report', () => {
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });

      brain.report('done', 0);
      expect(brain.update(0)).toBe('cheer');
      expect(brain.update(2499)).toBe('cheer');
      expect(brain.update(2500)).toBe('idle');
    });

    it('queues simultaneous reports and inserts waiting at the front', () => {
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });

      brain.report('done', 0);
      brain.report('error', 0);
      brain.report('waiting', 0);

      // waiting plays first (0..2000)
      expect(brain.update(0)).toBe('wave_oh');
      expect(brain.update(1999)).toBe('wave_oh');

      // done plays second (2000..4500)
      expect(brain.update(2000)).toBe('cheer');
      expect(brain.update(4499)).toBe('cheer');

      // error plays third: shocked (4500..5700) -> cry (5700..7500)
      expect(brain.update(4500)).toBe('shocked');
      expect(brain.update(5700)).toBe('cry');

      // returns to idle at 7500
      expect(brain.update(7500)).toBe('idle');
    });

    it('inserts newly arrived waiting ahead of queued non-waiting reports while one is playing', () => {
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });

      brain.report('done', 0);
      expect(brain.update(0)).toBe('cheer');

      // While cheer is playing, error arrives first then waiting arrives
      brain.report('error', 500);
      brain.report('waiting', 600);

      // Still finishing cheer until 2500
      expect(brain.update(2499)).toBe('cheer');

      // waiting jumps ahead of error
      expect(brain.update(2500)).toBe('wave_oh');
      expect(brain.update(4500)).toBe('shocked');
      expect(brain.update(5700)).toBe('cry');
      expect(brain.update(7500)).toBe('idle');
    });
  });

  describe('idle variants, doze, and wake-up', () => {
    it('triggers idle variants occasionally after 60s using injected random while returning valid anim', () => {
      let roll = 0.05; // triggers 'blink' (< 0.1)
      const brain = new BigCatBrain({
        now: 0,
        random: () => roll,
      });

      // Before 60s -> no idle variant
      expect(brain.update(0)).toBe('idle');
      expect(brain.idleVariant).toBe('none');
      expect(brain.update(59_999)).toBe('idle');
      expect(brain.idleVariant).toBe('none');

      // At 60s -> blink triggered, anim stays valid BIG_CAT_ANIMS ('idle')
      const anim = brain.update(60_000);
      expect(anim).toBe('idle');
      expect(validBigAnims.has(anim)).toBe(true);
      expect(brain.idleVariant).toBe('blink');

      // Ends after variant duration (800ms)
      expect(brain.update(60_800)).toBe('idle');
      expect(brain.idleVariant).toBe('none');

      // Next check interval (5000ms later at 65_800) with tail_flick roll
      roll = 0.15;
      expect(brain.update(65_800)).toBe('idle');
      expect(brain.idleVariant).toBe('tail_flick');

      // With high roll (> chance), stays none
      roll = 0.95;
      expect(brain.update(66_600)).toBe('idle');
      expect(brain.idleVariant).toBe('none');
      expect(brain.update(71_600)).toBe('idle');
      expect(brain.idleVariant).toBe('none');
    });

    it('enters doze after 10 minutes without events and wakes on any event', () => {
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });

      expect(brain.update(0)).toBe('idle');
      expect(brain.update(599_999)).toBe('idle');
      expect(brain.update(600_000)).toBe('doze');
      expect(brain.idleVariant).toBe('none');

      // Petting wakes from doze
      brain.pet(601_000);
      expect(brain.update(601_000)).toBe('pet_enjoy');
      expect(brain.update(603_000)).toBe('idle');

      // Falls asleep again 10 minutes after returning to idle
      expect(brain.update(1_203_000)).toBe('doze');

      // Report wakes from doze
      brain.report('done', 1_205_000);
      expect(brain.update(1_205_000)).toBe('cheer');
      expect(brain.update(1_208_000)).toBe('idle');

      // Falls asleep again, setListening wakes from doze
      expect(brain.update(1_808_000)).toBe('doze');
      brain.setListening(true);
      expect(brain.update(1_808_100)).toBe('listen');
      brain.setListening(false);
      expect(brain.update(1_808_200)).toBe('idle');
    });
  });

  describe('listening, thinking, and dragged states', () => {
    it('returns listen when listening and think when thinking', () => {
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });

      brain.setListening(true);
      expect(brain.update(100)).toBe('listen');

      // Thinking takes priority over listening while input bubble may remain open
      brain.setThinking(true);
      expect(brain.update(200)).toBe('think');

      brain.setThinking(false);
      expect(brain.update(300)).toBe('listen');

      brain.setListening(false);
      expect(brain.update(400)).toBe('idle');
    });

    it('returns dragged with highest priority while being dragged', () => {
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });

      brain.report('waiting', 0);
      expect(brain.update(0)).toBe('wave_oh');

      brain.setDragged(true, 100);
      expect(brain.update(100)).toBe('dragged');

      brain.setDragged(false, 200);
      expect(brain.update(200)).toBe('wave_oh');
    });
  });

  describe('zoned petting, head smug easter egg, and multi-variant hiss', () => {
    function makeVariantAtlas(includeZoneAndHissVariants: boolean): AtlasJson {
      const anims: AtlasJson['anims'] = {
        idle: { frames: ['f0', 'f1'], ms: 650, loop: true },
        doze: { frames: ['f0', 'f1'], ms: 900, loop: true },
        pet_enjoy: { frames: ['f0', 'f1'], ms: 320, loop: true },
        pet_annoyed: { frames: ['f0', 'f1'], ms: 220, loop: true },
        hiss: { frames: ['f0', 'f1'], ms: 180, loop: false, next: 'sulk' },
        sulk: { frames: ['f0', 'f1'], ms: 500, loop: true },
        wave_oh: { frames: ['f0', 'f1'], ms: 200, loop: true },
        cheer: { frames: ['f0', 'f1'], ms: 220, loop: true },
        shocked: { frames: ['f0', 'f1'], ms: 120, loop: true },
        cry: { frames: ['f0', 'f1'], ms: 220, loop: true },
        listen: { frames: ['f0', 'f1'], ms: 650, loop: true },
        think: { frames: ['f0', 'f1'], ms: 500, loop: true },
        dragged: { frames: ['f0', 'f1'], ms: 140, loop: true },
      };
      if (includeZoneAndHissVariants) {
        anims['pet_enjoy@head'] = { frames: ['f0', 'f1'], ms: 300, loop: true };
        anims['pet_enjoy@face'] = { frames: ['f0', 'f1'], ms: 300, loop: true };
        anims['pet_enjoy@body'] = { frames: ['f0', 'f1'], ms: 300, loop: true };
        anims['pet_enjoy@smug'] = { frames: ['f0', 'f1'], ms: 350, loop: true };
        anims['hiss@1'] = { frames: ['f0', 'f1', 'f2'], ms: [150, 200, 350], loop: false, next: 'sulk' }; // 700ms
        anims['hiss@2'] = { frames: ['f0', 'f1', 'f2', 'f3'], ms: [250, 250, 300, 400], loop: false, next: 'sulk' }; // 1200ms
      }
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
        anims,
      };
    }

    it('applies per-zone patience cost multipliers (head 0.5, face 0.75, body 1, tail 2)', () => {
      const atlas = makeVariantAtlas(true);
      const brain = new BigCatBrain({ now: 0, atlas, random: () => 0.99 });

      brain.pet(0, 'head_m');
      expect(brain.patience).toBeCloseTo(6.5);
      expect(brain.update(0)).toBe('pet_enjoy@head');

      brain.pet(100, 'face');
      expect(brain.patience).toBeCloseTo(5.75);
      expect(brain.update(100)).toBe('pet_enjoy@face');

      brain.pet(200, 'body');
      expect(brain.patience).toBeCloseTo(4.75);
      expect(brain.update(200)).toBe('pet_enjoy@body');

      brain.pet(300, 'tail');
      expect(brain.patience).toBeCloseTo(2.75);
      expect(brain.update(300)).toBe('pet_annoyed');
    });

    it('immediately enters pet_annoyed when petting tail even with high patience', () => {
      const atlas = makeVariantAtlas(true);
      const brain = new BigCatBrain({ now: 0, atlas, random: () => 0.99 });

      // Full patience 7 -> tail deducts 2 -> 5 (> annoyedThreshold 3), yet still annoyed
      brain.pet(0, 'tail');
      expect(brain.patience).toBeCloseTo(5);
      expect(brain.update(0)).toBe('pet_annoyed');
    });

    it('triggers pet_enjoy@smug after N consecutive head pets above annoyedThreshold and resets on interruption', () => {
      const atlas = makeVariantAtlas(true);
      const brain = new BigCatBrain({ now: 0, atlas, headSmugStreak: 5, random: () => 0.99 });

      // 3 head pets, then interrupted by face -> streak resets
      brain.pet(0, 'head_m');
      expect(brain.update(0)).toBe('pet_enjoy@head');
      brain.pet(200, 'head_m');
      brain.pet(400, 'head_m');
      brain.pet(600, 'face');
      expect(brain.update(600)).toBe('pet_enjoy@face');

      // Wait for full patience recovery, then 5 slow head pets -> 5th triggers smug once
      let t = 15_000;
      for (let i = 1; i <= 4; i++) {
        brain.pet(t, 'head_m');
        expect(brain.update(t)).toBe('pet_enjoy@head');
        t += 2000; // let pet_enjoy return to idle between slow head pets
      }
      brain.pet(t, 'head_m');
      expect(brain.update(t)).toBe('pet_enjoy@smug');

      // Next head pet returns to regular pet_enjoy@head (streak reset after firing once)
      t += 2000;
      brain.pet(t, 'head_m');
      expect(brain.update(t)).toBe('pet_enjoy@head');

      // Dropping into annoyed (via tail) resets streak as well
      t += 200;
      brain.pet(t, 'tail');
      expect(brain.update(t)).toBe('pet_annoyed');
      t += 10_000;
      for (let i = 1; i <= 4; i++) {
        brain.pet(t, 'head_m');
        expect(brain.update(t)).toBe('pet_enjoy@head');
        t += 300;
      }
      brain.pet(t, 'head_m');
      expect(brain.update(t)).toBe('pet_enjoy@smug');
    });

    it('picks non-repeating hiss variants and transitions to sulk after the chosen variant finishes', () => {
      const atlas = makeVariantAtlas(true);
      // Variants in atlas: ['hiss' (360ms), 'hiss@1' (700ms), 'hiss@2' (1200ms)]
      const rolls = [0.5, 0.99, 0.0];
      let rollIdx = 0;
      const brain = new BigCatBrain({
        now: 0,
        atlas,
        patienceMax: 2,
        recoverDelayMs: 500,
        recoverPerSec: 10,
        random: () => rolls[rollIdx++] ?? 0,
      });

      // First hiss: pool=['hiss','hiss@1','hiss@2'], roll 0.5 -> 'hiss@1' (700ms)
      brain.pet(0, 'tail'); // 2 - 2 = 0 -> hiss
      expect(brain.update(0)).toBe('hiss@1');
      expect(brain.update(699)).toBe('hiss@1');
      expect(brain.update(700)).toBe('sulk');
      expect(brain.update(3699)).toBe('sulk');
      expect(brain.update(3700)).toBe('idle');

      // Second hiss: last='hiss@1', pool=['hiss','hiss@2'], roll 0.99 -> 'hiss@2' (1200ms)
      brain.pet(10_000, 'tail');
      expect(brain.update(10_000)).toBe('hiss@2');
      expect(brain.update(11_199)).toBe('hiss@2');
      expect(brain.update(11_200)).toBe('sulk');
      expect(brain.update(14_200)).toBe('idle');

      // Third hiss: last='hiss@2', pool=['hiss','hiss@1'], roll 0.0 -> 'hiss' (360ms)
      brain.pet(20_000, 'tail');
      expect(brain.update(20_000)).toBe('hiss');
      expect(brain.update(20_359)).toBe('hiss');
      expect(brain.update(20_360)).toBe('sulk');
    });

    it('falls back gracefully to base anims when atlas lacks tagged variants', () => {
      const atlas = makeVariantAtlas(false);
      const brain = new BigCatBrain({ now: 0, atlas, headSmugStreak: 2, random: () => 0.5 });

      brain.pet(0, 'head_m');
      expect(brain.update(0)).toBe('pet_enjoy');
      brain.pet(200, 'head_m');
      expect(brain.update(200)).toBe('pet_enjoy'); // smug falls back to pet_enjoy
      brain.pet(400, 'face');
      expect(brain.update(400)).toBe('pet_enjoy');

      // Drain patience to trigger hiss -> falls back to base 'hiss' (360ms)
      brain.pet(500, 'tail');
      brain.pet(600, 'tail');
      brain.pet(700, 'tail');
      expect(brain.update(700)).toBe('hiss');
      expect(brain.update(1059)).toBe('hiss');
      expect(brain.update(1060)).toBe('sulk');
    });
  });
});
