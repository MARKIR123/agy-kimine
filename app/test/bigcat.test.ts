import { describe, expect, it } from 'vitest';
import { BIG_CAT_ANIMS } from '../src/renderer/sprites/atlas.js';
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
});
