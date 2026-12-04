import { describe, expect, it } from 'vitest';
import { BIG_CAT_ANIMS, type AtlasJson, type PetZone } from '../src/renderer/sprites/atlas.js';
import { MoodEngine } from '../src/renderer/stage/mood.js';
import { BigCatBrain, DIZZY_LANDING_SPEED } from '../src/renderer/stage/bigcat.js';
import type { Mood } from '../src/renderer/stage/mood.js';
import { TalkScheduler } from '../src/renderer/stage/talk-scheduler.js';

const validBigAnims = new Set<string>(BIG_CAT_ANIMS);

describe('BigCatBrain', () => {
  describe('cursor gaze', () => {
    const pose = { frames: ['f0'], ms: 2000, loop: true };
    const atlas: AtlasJson = {
      image: 'big.png',
      nativeSize: { w: 89, h: 130 },
      baseline: 129,
      frames: { f0: { x: 0, y: 0, w: 10, h: 10 } },
      anims: { idle: pose, gaze_l: pose, idle_act_look_up: pose, clap: pose },
    };

    it('gaze shows only while idle', () => {
      const brain = new BigCatBrain({ now: 0, atlas });
      expect(brain.update(0)).toBe('idle');
      brain.setGaze('gaze_l');
      expect(brain.update(1)).toBe('gaze_l');
      brain.setListening(true, 2);
      expect(brain.update(2)).toBe('listen');
      brain.setThinking(true, 3);
      expect(brain.update(3)).toBe('think');
      brain.setThinking(false, 4);
      brain.setListening(false, 4);
      brain.setMenuOpen(true, 4);
      expect(brain.update(4)).toBe('listen');
      brain.setMenuOpen(false, 5);
      brain.setWalking('l', 5);
      expect(brain.update(5)).toBe('idle');
      brain.setWalking(null, 6);
      brain.report('done', 6);
      expect(brain.update(6)).toBe('cheer');
      brain.setDragged(true, 7);
      expect(brain.update(7)).toBe('dragged');
    });

    it('gaze interrupts idle actions but not performances', () => {
      const brain = new BigCatBrain({ now: 0, atlas, random: () => 0 });
      expect(brain.update(15_000)).toBe('idle_act_look_up');
      brain.setGaze('gaze_l');
      expect(brain.update(15_001)).toBe('gaze_l');
      expect(brain.idleAction).toBeNull();
      brain.playPerformance('clap', 1000, 15_002);
      expect(brain.update(15_002)).toBe('clap');
      expect(brain.update(16_002)).toBe('gaze_l');
    });

    it('no gaze while dozing or rubbing', () => {
      const brain = new BigCatBrain({ now: 0, atlas, dozeAfterMs: 1000 });
      brain.setGaze('gaze_l');
      expect(brain.update(999)).toBe('gaze_l');
      expect(brain.update(1000)).toBe('doze');
      brain.rubStart(1001, 'head_m');
      brain.rubStroke(1002, 'head_m');
      expect(brain.update(1002)).toBe('pet_enjoy');
      brain.rubEnd(1003);
      expect(brain.update(1003)).toBe('pet_enjoy');
    });
  });

  describe('rubbing state machine and lenient patience', () => {
    it('chin and head never lower patience', () => {
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });
      expect(brain.patience).toBe(10);

      const favoriteZones: PetZone[] = ['head_l', 'head_m', 'head_r', 'chin'];
      let t = 0;
      for (const zone of favoriteZones) {
        brain.rubStart(t, zone);
        for (let i = 0; i < 100; i++) {
          t += 50;
          brain.rubStroke(t, zone);
          expect(brain.zoneStage).toBe('enjoy');
          expect(brain.update(t)).toBe('pet_enjoy');
        }
        brain.rubEnd(t);
        expect(brain.patience).toBe(10);
      }
    });

    it('chin refunds', () => {
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });

      // 5 face strokes at 0.2 each -> 10 - 1 = 9
      brain.rubStart(0, 'face');
      for (let i = 1; i <= 5; i++) {
        brain.rubStroke(i * 100, 'face');
      }
      expect(brain.patience).toBeCloseTo(9);

      // Switch to chin: 5 strokes at +0.2 each -> 10 (capped at patienceMax)
      for (let i = 6; i <= 10; i++) {
        brain.rubStroke(i * 100, 'chin');
      }
      expect(brain.patience).toBe(10);

      // Extra chin stroke stays capped at 10
      brain.rubStroke(1100, 'chin');
      expect(brain.patience).toBe(10);
      brain.rubEnd(1100);
    });

    it('ear stages', () => {
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });

      brain.rubStart(0, 'ear');
      expect(brain.rubZone).toBe('ear');

      // 1st and 2nd strokes: ear_twitch and no patience cost
      brain.rubStroke(100, 'ear');
      expect(brain.zoneStage).toBe('ear_twitch');
      expect(brain.patience).toBe(10);
      expect(brain.update(100)).toBe('pet_enjoy');

      brain.rubStroke(200, 'ear');
      expect(brain.zoneStage).toBe('ear_twitch');
      expect(brain.patience).toBe(10);
      expect(brain.update(200)).toBe('pet_enjoy');

      // 3rd stroke: ear_shy and deducts 1
      brain.rubStroke(300, 'ear');
      expect(brain.zoneStage).toBe('ear_shy');
      expect(brain.patience).toBe(9);
      // Shy is not angry: without the shy pose it falls back to a happy face, never pet_annoyed.
      expect(brain.update(300)).toBe('pet_enjoy');

      // Continuing until patience <= 4 turns ear to annoyed
      for (let i = 4; i <= 7; i++) {
        brain.rubStroke(i * 100, 'ear');
        expect(brain.zoneStage).toBe('ear_shy');
      }
      expect(brain.patience).toBe(5);

      brain.rubStroke(800, 'ear');
      expect(brain.patience).toBe(4);
      expect(brain.zoneStage).toBe('annoyed');
      expect(brain.update(800)).toBe('pet_annoyed');
      brain.rubEnd(800);
    });

    it('belly stages', () => {
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });

      brain.rubStart(0, 'belly');

      // 1st stroke: belly_shy, free
      brain.rubStroke(100, 'belly');
      expect(brain.zoneStage).toBe('belly_shy');
      expect(brain.patience).toBe(10);

      // 2nd and 3rd strokes: belly_guard, -2 each (8, 6)
      brain.rubStroke(200, 'belly');
      expect(brain.zoneStage).toBe('belly_guard');
      expect(brain.patience).toBe(8);

      brain.rubStroke(300, 'belly');
      expect(brain.zoneStage).toBe('belly_guard');
      expect(brain.patience).toBe(6);

      // 4th and 5th strokes: belly_angry, -2 each (4, 2)
      brain.rubStroke(400, 'belly');
      expect(brain.zoneStage).toBe('belly_angry');
      expect(brain.patience).toBe(4);

      brain.rubStroke(500, 'belly');
      expect(brain.zoneStage).toBe('belly_angry');
      expect(brain.patience).toBe(2);

      // 6th stroke: patience reaches 0 -> hiss -> sulk -> idle
      brain.rubStroke(600, 'belly');
      expect(brain.patience).toBe(0);
      const hissAnim = brain.update(600);
      expect(hissAnim).toBe('hiss');
      expect(validBigAnims.has(hissAnim)).toBe(true);
      expect(brain.update(1399)).toBe('hiss');
      expect(brain.update(1400)).toBe('sulk');
      expect(brain.update(4399)).toBe('sulk');
      expect(brain.update(4400)).toBe('idle');
    });

    it('counters reset 2s after release', () => {
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });

      // Rub ear 3 times -> reaches ear_shy
      brain.rubStart(0, 'ear');
      brain.rubStroke(100, 'ear');
      brain.rubStroke(200, 'ear');
      brain.rubStroke(300, 'ear');
      expect(brain.zoneStage).toBe('ear_shy');
      expect(brain.patience).toBe(9);
      brain.rubEnd(400);

      // Before 2000ms after release (400 + 1999 = 2399): counter has not reset yet
      brain.rubStart(2399, 'ear');
      brain.rubStroke(2399, 'ear');
      expect(brain.zoneStage).toBe('ear_shy');
      brain.rubEnd(2400);

      // Exactly 2000ms after release (2400 + 2000 = 4400): counter resets -> ear_twitch again
      brain.rubStart(4400, 'ear');
      const patienceBefore = brain.patience;
      brain.rubStroke(4400, 'ear');
      expect(brain.zoneStage).toBe('ear_twitch');
      expect(brain.patience).toBe(patienceBefore);
      brain.rubEnd(4400);
    });

    it('recovery', () => {
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });

      // Drain 4 points via 2 paid belly strokes (1 free + 2 paid = 6 remaining)
      brain.rubStart(0, 'belly');
      brain.rubStroke(100, 'belly'); // free -> 10
      brain.rubStroke(200, 'belly'); // -2 -> 8
      brain.rubStroke(300, 'belly'); // -2 -> 6
      expect(brain.patience).toBe(6);

      // While still holding (no rubEnd yet), patience does not recover even after 5s
      brain.update(5300);
      expect(brain.patience).toBe(6);

      // Release at t = 6000
      brain.rubEnd(6000);
      expect(brain.rubZone).toBeNull();

      // Before t + 1000 (delay): no recovery
      brain.update(6999);
      expect(brain.patience).toBe(6);
      brain.update(7000);
      expect(brain.patience).toBe(6);

      // At t + 2000 (1s past delay): +2 points -> 8
      brain.update(8000);
      expect(brain.patience).toBeCloseTo(8);

      // At t + 3000 (2s past delay): +4 points -> 10 (capped)
      brain.update(9000);
      expect(brain.patience).toBe(10);
    });

    it('annoyed below threshold', () => {
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });

      // Drain patience to 4 via 4 tail strokes (4 * 1.5 = 6 -> 10 - 6 = 4)
      brain.rubStart(0, 'tail');
      for (let i = 1; i <= 4; i++) {
        brain.rubStroke(i * 50, 'tail');
      }
      expect(brain.patience).toBeCloseTo(4);

      // Non-favorite zones at patience <= 4 -> annoyed
      brain.rubStroke(250, 'face');
      expect(brain.zoneStage).toBe('annoyed');
      expect(brain.update(250)).toBe('pet_annoyed');

      brain.rubStroke(300, 'body');
      expect(brain.zoneStage).toBe('annoyed');
      expect(brain.update(300)).toBe('pet_annoyed');

      brain.rubStroke(350, 'tail');
      expect(brain.zoneStage).toBe('annoyed');
      expect(brain.update(350)).toBe('pet_annoyed');

      // Favorite zones (chin / head_l / head_m / head_r) stay enjoy even when patience <= 4
      for (const fav of ['chin', 'head_l', 'head_m', 'head_r'] as const) {
        brain.rubStroke(400, fav);
        expect(brain.patience).toBeLessThanOrEqual(4);
        expect(brain.zoneStage).toBe('enjoy');
        expect(brain.update(400)).toBe('pet_enjoy');
      }

      brain.rubEnd(400);
    });

    it('returns to idle after rub reaction holds briefly when user releases', () => {
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });

      brain.rubStart(100, 'head_m');
      brain.rubStroke(100, 'head_m');
      brain.rubEnd(100);
      expect(brain.rubZone).toBeNull();
      expect(brain.update(100)).toBe('pet_enjoy');
      expect(brain.update(1000)).toBe('pet_enjoy');
      expect(brain.update(1300)).toBe('idle');
    });

    it('supports custom patienceMax, strokeCost, freeStrokes, annoyedThreshold, and recoverPerSec options', () => {
      const brain = new BigCatBrain({
        now: 0,
        patienceMax: 4,
        strokeCost: { body: 1 },
        freeStrokes: { ear: 1 },
        annoyedThreshold: 2,
        recoverPerSec: 2,
        recoverDelayMs: 500,
        random: () => 0.99,
      });

      brain.rubStart(0, 'body');
      brain.rubStroke(0, 'body'); // 3 (>2) enjoy
      expect(brain.zoneStage).toBe('enjoy');
      expect(brain.update(0)).toBe('pet_enjoy');

      brain.rubStroke(200, 'body'); // 2 (<=2) annoyed
      expect(brain.zoneStage).toBe('annoyed');
      expect(brain.update(200)).toBe('pet_annoyed');

      brain.rubStroke(400, 'body'); // 1 (<=2) annoyed
      expect(brain.zoneStage).toBe('annoyed');
      expect(brain.update(400)).toBe('pet_annoyed');

      brain.rubStroke(600, 'body'); // 0 -> hiss
      expect(brain.update(600)).toBe('hiss');

      // 0.5s delay + 2s at 2/sec = 2.5s to full patience (4); sulk ends at 600 + 800 + 3000 = 4400
      expect(brain.update(4500)).toBe('idle');
      expect(brain.patience).toBe(4);
    });
  });

  describe('reports and priority queue', () => {
    it('prioritizes waiting report over rubbing and hiss reactions', () => {
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });

      // Rub tail until hiss (7 strokes * 1.5 = 10.5 -> 0)
      brain.rubStart(0, 'tail');
      for (let i = 0; i < 7; i++) {
        brain.rubStroke(i * 300, 'tail');
      }
      expect(brain.update(1800)).toBe('hiss');

      // Waiting report immediately overrides hiss/rubbing
      brain.report('waiting', 1900);
      expect(brain.update(1900)).toBe('wave_oh');

      // Rubbing while waiting report is active does not override wave_oh
      brain.rubStart(2000, 'head_l');
      brain.rubStroke(2000, 'head_l');
      expect(brain.update(2000)).toBe('wave_oh');
      brain.rubEnd(2000);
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

      // Rubbing wakes from doze
      brain.rubStart(601_000, 'head_m');
      brain.rubStroke(601_000, 'head_m');
      brain.rubEnd(601_000);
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

  describe('multi-variant hiss', () => {
    function makeVariantAtlas(includeHissVariants: boolean): AtlasJson {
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
      if (includeHissVariants) {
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

    it('picks non-repeating hiss variants and transitions to sulk after the chosen variant finishes', () => {
      const atlas = makeVariantAtlas(true);
      // Variants in atlas: ['hiss' (360ms), 'hiss@1' (700ms), 'hiss@2' (1200ms)]
      const rolls = [0.5, 0.99, 0.0];
      let rollIdx = 0;
      const brain = new BigCatBrain({
        now: 0,
        atlas,
        patienceMax: 1.5,
        recoverDelayMs: 500,
        recoverPerSec: 10,
        random: () => rolls[rollIdx++] ?? 0,
      });

      // First hiss: pool=['hiss','hiss@1','hiss@2'], roll 0.5 -> 'hiss@1' (700ms)
      brain.rubStart(0, 'tail');
      brain.rubStroke(0, 'tail'); // 1.5 - 1.5 = 0 -> hiss
      expect(brain.update(0)).toBe('hiss@1');
      expect(brain.update(699)).toBe('hiss@1');
      expect(brain.update(700)).toBe('sulk');
      expect(brain.update(3699)).toBe('sulk');
      expect(brain.update(3700)).toBe('idle');

      // Second hiss: last='hiss@1', pool=['hiss','hiss@2'], roll 0.99 -> 'hiss@2' (1200ms)
      brain.rubStart(10_000, 'tail');
      brain.rubStroke(10_000, 'tail');
      expect(brain.update(10_000)).toBe('hiss@2');
      expect(brain.update(11_199)).toBe('hiss@2');
      expect(brain.update(11_200)).toBe('sulk');
      expect(brain.update(14_200)).toBe('idle');

      // Third hiss: last='hiss@2', pool=['hiss','hiss@1'], roll 0.0 -> 'hiss' (360ms)
      brain.rubStart(20_000, 'tail');
      brain.rubStroke(20_000, 'tail');
      expect(brain.update(20_000)).toBe('hiss');
      expect(brain.update(20_359)).toBe('hiss');
      expect(brain.update(20_360)).toBe('sulk');
    });

    it('falls back gracefully to base hiss when atlas lacks hiss variants', () => {
      const atlas = makeVariantAtlas(false);
      const brain = new BigCatBrain({ now: 0, atlas, patienceMax: 3, random: () => 0.5 });

      brain.rubStart(0, 'tail');
      brain.rubStroke(100, 'tail'); // 1.5
      brain.rubStroke(200, 'tail'); // 0 -> hiss (360ms)
      expect(brain.update(200)).toBe('hiss');
      expect(brain.update(559)).toBe('hiss');
      expect(brain.update(560)).toBe('sulk');
    });
  });

  describe('rub pose rhythm, side tracking, and fallbacks', () => {
    function makeRubPoseAtlas(puppetAnimNames: string[]): AtlasJson {
      const puppetAnims: NonNullable<AtlasJson['puppet']>['anims'] = {};
      for (const name of puppetAnimNames) {
        puppetAnims[name] = {
          base: 'idle',
          loop: true,
          durationMs: 400,
          keys: [{ t: 0 }],
        };
      }
      return {
        image: 'big.png',
        nativeSize: { w: 89, h: 130 },
        baseline: 129,
        frames: {
          f0: { x: 0, y: 0, w: 10, h: 10 },
          f1: { x: 10, y: 0, w: 10, h: 10 },
        },
        anims: {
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
        },
        puppet: {
          rig: {
            canvas: { w: 89, h: 130 },
            base: { idle: { frames: ['f0'], ms: 650, headOffset: [[0, 0]] } },
            layers: ['base'],
            headSlots: [],
            parts: {},
            defaults: {},
          },
          anims: puppetAnims,
        },
      };
    }

    it('pose flips per stroke', () => {
      const atlas = makeRubPoseAtlas(['rub_head_l_0', 'rub_head_l_1']);
      const brain = new BigCatBrain({ now: 0, atlas, random: () => 0.99 });

      brain.rubStart(0, 'head_l');
      brain.rubStroke(0, 'head_l');
      expect(brain.update(0)).toBe('rub_head_l_0');

      brain.rubStroke(300, 'head_l');
      expect(brain.update(300)).toBe('rub_head_l_1');

      brain.rubStroke(600, 'head_l');
      expect(brain.update(600)).toBe('rub_head_l_0');
      brain.rubEnd(600);
    });

    it('rapid strokes respect min hold', () => {
      const atlas = makeRubPoseAtlas(['rub_head_l_0', 'rub_head_l_1']);
      const brain = new BigCatBrain({ now: 0, atlas, random: () => 0.99 });

      brain.rubStart(0, 'head_l');
      let prevAnim = brain.update(0);
      expect(prevAnim).toBe('rub_head_l_0');

      const changeTimes: number[] = [];
      for (let i = 1; i <= 10; i++) {
        const t = i * 30;
        brain.rubStroke(t, 'head_l');
        const anim = brain.update(t);
        if (anim !== prevAnim) {
          changeTimes.push(t);
          prevAnim = anim;
        }
      }

      // 10 strokes at 30ms intervals cover 300ms -> at most 2 flips (at 150ms and 300ms)
      expect(changeTimes).toEqual([150, 300]);
      for (let i = 1; i < changeTimes.length; i++) {
        expect(changeTimes[i] - changeTimes[i - 1]).toBeGreaterThanOrEqual(150);
      }
      brain.rubEnd(300);
    });

    it('relax after 800ms', () => {
      const atlas = makeRubPoseAtlas(['rub_head_l_0', 'rub_head_l_1']);
      const brain = new BigCatBrain({ now: 0, atlas, random: () => 0.99 });

      brain.rubStart(0, 'head_l');
      brain.rubStroke(0, 'head_l');
      expect(brain.update(0)).toBe('rub_head_l_0');

      brain.rubStroke(300, 'head_l');
      expect(brain.update(300)).toBe('rub_head_l_1');

      // Still holding pose 1 before 800ms elapses
      expect(brain.update(1099)).toBe('rub_head_l_1');

      // At 800ms without a new stroke, relaxes back to pose 0
      expect(brain.update(1100)).toBe('rub_head_l_0');
      brain.rubEnd(1100);
    });

    it('face side follows pointer', () => {
      const atlas = makeRubPoseAtlas([
        'rub_face_l_0',
        'rub_face_l_1',
        'rub_face_r_0',
        'rub_face_r_1',
      ]);
      const brain = new BigCatBrain({ now: 0, atlas, random: () => 0.99 });

      brain.rubStart(0, 'face');
      brain.rubStroke(0, 'face', 'l');
      expect(brain.update(0)).toBe('rub_face_l_0');

      brain.rubStroke(300, 'face', 'r');
      expect(brain.update(300)).toBe('rub_face_r_1');

      brain.rubStroke(600, 'face', 'l');
      expect(brain.update(600)).toBe('rub_face_l_0');
      brain.rubEnd(600);
    });

    it('resolves zone fallback puppet anims when rub poses are absent', () => {
      const atlas = makeRubPoseAtlas([
        'pet_enjoy@head',
        'pet_enjoy@face',
        'pet_enjoy@body',
        'idle_ear_twitch',
      ]);
      const brain = new BigCatBrain({ now: 0, atlas, random: () => 0.99 });

      // Head zones fall back to pet_enjoy@head during rub and brief release hold
      brain.rubStart(0, 'head_m');
      brain.rubStroke(0, 'head_m');
      expect(brain.update(0)).toBe('pet_enjoy@head');
      brain.rubEnd(0);
      expect(brain.update(100)).toBe('pet_enjoy@head');

      // Chin falls back to pet_enjoy@face
      brain.rubStart(200, 'chin');
      brain.rubStroke(200, 'chin');
      expect(brain.update(200)).toBe('pet_enjoy@face');

      // Body falls back to pet_enjoy@body
      brain.rubStroke(400, 'body');
      expect(brain.update(400)).toBe('pet_enjoy@body');

      // Ear twitch falls back to idle_ear_twitch, and so does ear_shy (shy is not angry)
      brain.rubStroke(600, 'ear');
      expect(brain.update(600)).toBe('idle_ear_twitch');
      brain.rubStroke(800, 'ear');
      expect(brain.update(800)).toBe('idle_ear_twitch');
      brain.rubStroke(1000, 'ear');
      expect(brain.update(1000)).toBe('idle_ear_twitch');
      brain.rubEnd(1000);
    });
  });

  describe('drag phases (float -> fall -> land)', () => {
    function makeDragAtlas(puppetAnimNames: string[]): AtlasJson {
      const puppetAnims: NonNullable<AtlasJson['puppet']>['anims'] = {};
      for (const name of puppetAnimNames) {
        puppetAnims[name] = {
          base: 'idle',
          loop: true,
          durationMs: 400,
          keys: [{ t: 0 }],
        };
      }
      return {
        image: 'big.png',
        nativeSize: { w: 89, h: 130 },
        baseline: 129,
        frames: {
          f0: { x: 0, y: 0, w: 10, h: 10 },
          f1: { x: 10, y: 0, w: 10, h: 10 },
        },
        anims: {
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
        },
        puppet: {
          rig: {
            canvas: { w: 89, h: 130 },
            base: { idle: { frames: ['f0'], ms: 650, headOffset: [[0, 0]] } },
            layers: ['base'],
            headSlots: [],
            parts: {},
            defaults: {},
          },
          anims: puppetAnims,
        },
      };
    }

    it('middle press during rub ends rub', () => {
      const atlas = makeDragAtlas(['float_0', 'rub_head_l_0', 'rub_head_l_1']);
      const brain = new BigCatBrain({ now: 0, atlas, random: () => 0.99 });

      brain.rubStart(0, 'head_l');
      brain.rubStroke(100, 'head_l');
      expect(brain.rubZone).toBe('head_l');
      expect(brain.update(100)).toBe('rub_head_l_0');

      // Middle press (even without explicit now) immediately ends rub and enters float
      brain.setDragged(true);
      expect(brain.rubZone).toBeNull();
      expect(brain.dragPhase).toBe('float');
      expect(brain.update(200)).toBe('float_0');

      // Releasing middle press does not leave residual rub reaction
      brain.setDragged(false, 300);
      expect(brain.dragPhase).toBe('none');
      expect(brain.update(300)).toBe('idle');

      // Also falls back to 'dragged' when float_0 is absent
      const fallbackBrain = new BigCatBrain({ now: 0, random: () => 0.99 });
      fallbackBrain.rubStart(0, 'belly');
      fallbackBrain.rubStroke(100, 'belly'); // free -> 10
      fallbackBrain.rubStroke(200, 'belly'); // -2 -> 8
      fallbackBrain.setDragged(true, 300);
      expect(fallbackBrain.rubZone).toBeNull();
      expect(fallbackBrain.dragPhase).toBe('float');
      expect(fallbackBrain.update(300)).toBe('dragged');
      fallbackBrain.setDragged(false, 400);
      expect(fallbackBrain.update(400)).toBe('idle');
      // Patience recovery starts from the drag-triggered rubEnd at 300ms (delay 1000ms -> 1300ms)
      fallbackBrain.update(2300);
      expect(fallbackBrain.patience).toBe(10);
    });

    it('fall then land timing', () => {
      const atlas = makeDragAtlas(['float_0', 'fall_0', 'land_0']);
      const brain = new BigCatBrain({ now: 0, atlas, random: () => 0.99 });

      expect(brain.dragPhase).toBe('none');
      brain.setDragged(true, 1000);
      expect(brain.dragPhase).toBe('float');
      expect(brain.update(1000)).toBe('float_0');

      brain.setDragged(false, 1000);
      expect(brain.dragPhase).toBe('fall');
      expect(brain.update(1000)).toBe('fall_0');
      expect(brain.update(1529)).toBe('fall_0');
      expect(brain.dragPhase).toBe('fall');

      expect(brain.update(1530)).toBe('land_0');
      expect(brain.dragPhase).toBe('land');
      expect(brain.update(2399)).toBe('land_0');
      expect(brain.dragPhase).toBe('land');

      expect(brain.update(2400)).toBe('idle');
      expect(brain.dragPhase).toBe('none');

      // Custom fallMs and landMs options
      const customBrain = new BigCatBrain({
        now: 0,
        atlas,
        fallMs: 200,
        landMs: 300,
        random: () => 0.99,
      });
      customBrain.setDragged(true, 0);
      customBrain.setDragged(false, 100);
      expect(customBrain.update(299)).toBe('fall_0');
      expect(customBrain.update(300)).toBe('land_0');
      expect(customBrain.update(599)).toBe('land_0');
      expect(customBrain.update(600)).toBe('idle');
    });

    it('rub ignored during fall', () => {
      const atlas = makeDragAtlas(['float_0', 'fall_0', 'land_0', 'rub_head_l_0']);
      const brain = new BigCatBrain({ now: 0, atlas, random: () => 0.99 });

      brain.setDragged(true, 0);
      brain.setDragged(false, 100);
      expect(brain.dragPhase).toBe('fall');
      expect(brain.update(200)).toBe('fall_0');

      // Attempting to rub during fall has no effect
      brain.rubStart(300, 'belly');
      brain.rubStroke(350, 'belly');
      brain.rubStroke(400, 'belly');
      expect(brain.rubZone).toBeNull();
      expect(brain.dragPhase).toBe('fall');
      expect(brain.patience).toBe(10);
      expect(brain.update(400)).toBe('fall_0');
    });

    it('rub interrupts land', () => {
      const atlas = makeDragAtlas(['float_0', 'fall_0', 'land_0', 'rub_head_l_0']);
      const brain = new BigCatBrain({ now: 0, atlas, random: () => 0.99 });

      brain.setDragged(true, 0);
      brain.setDragged(false, 100);
      expect(brain.update(630)).toBe('land_0');
      expect(brain.dragPhase).toBe('land');

      brain.rubStart(700, 'head_l');
      expect(brain.dragPhase).toBe('none');
      expect(brain.rubZone).toBe('head_l');
      expect(brain.update(700)).toBe('rub_head_l_0');

      // Also works when rubStart arrives after fallMs elapsed without an intervening update()
      brain.rubEnd(750);
      brain.setDragged(true, 800);
      brain.setDragged(false, 900);
      // 900 + 530 = 1430 -> in land at 1500
      brain.rubStart(1500, 'head_l');
      expect(brain.dragPhase).toBe('none');
      expect(brain.rubZone).toBe('head_l');
      expect(brain.update(1500)).toBe('rub_head_l_0');
    });

    it('drag interrupts fall', () => {
      const atlas = makeDragAtlas(['float_0', 'fall_0', 'land_0']);
      const brain = new BigCatBrain({ now: 0, atlas, random: () => 0.99 });

      brain.setDragged(true, 0);
      brain.setDragged(false, 100);
      expect(brain.update(300)).toBe('fall_0');
      expect(brain.dragPhase).toBe('fall');

      // Re-grabbing mid-fall returns to float and stays floating
      brain.setDragged(true, 350);
      expect(brain.dragPhase).toBe('float');
      expect(brain.update(350)).toBe('float_0');
      expect(brain.update(2000)).toBe('float_0');
      expect(brain.dragPhase).toBe('float');

      // Also interrupts land back to float
      brain.setDragged(false, 2100);
      expect(brain.update(2630)).toBe('land_0');
      expect(brain.dragPhase).toBe('land');
      brain.setDragged(true, 2700);
      expect(brain.dragPhase).toBe('float');
      expect(brain.update(2700)).toBe('float_0');
    });

    it('missing fall art skips to idle', () => {
      // No fall_0 (even if float_0 and land_0 exist) -> skips fall/land straight to idle
      const atlasNoFall = makeDragAtlas(['float_0', 'land_0']);
      const brain = new BigCatBrain({ now: 0, atlas: atlasNoFall, random: () => 0.99 });

      brain.setDragged(true, 100);
      expect(brain.dragPhase).toBe('float');
      expect(brain.update(100)).toBe('float_0');

      brain.setDragged(false, 200);
      expect(brain.dragPhase).toBe('none');
      expect(brain.update(200)).toBe('idle');

      // fall_0 present but land_0 missing -> plays fall_0 then skips straight to idle
      const atlasNoLand = makeDragAtlas(['float_0', 'fall_0']);
      const brainNoLand = new BigCatBrain({ now: 0, atlas: atlasNoLand, random: () => 0.99 });
      brainNoLand.setDragged(true, 0);
      brainNoLand.setDragged(false, 100);
      expect(brainNoLand.dragPhase).toBe('fall');
      expect(brainNoLand.update(629)).toBe('fall_0');
      expect(brainNoLand.update(630)).toBe('idle');
      expect(brainNoLand.dragPhase).toBe('none');
    });
  });

  describe('idle actions (idle_act_*)', () => {
    function makeIdleActionAtlas(opts: {
      puppetAnims?: NonNullable<AtlasJson['puppet']>['anims'];
      extraSpriteAnims?: AtlasJson['anims'];
      includePuppet?: boolean;
    } = {}): AtlasJson {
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
        ...(opts.extraSpriteAnims ?? {}),
      };
      const atlas: AtlasJson = {
        image: 'big.png',
        nativeSize: { w: 89, h: 130 },
        baseline: 129,
        frames: {
          f0: { x: 0, y: 0, w: 10, h: 10 },
          f1: { x: 10, y: 0, w: 10, h: 10 },
        },
        anims,
      };
      if (opts.includePuppet ?? true) {
        atlas.puppet = {
          rig: {
            canvas: { w: 89, h: 130 },
            base: { idle: { frames: ['f0'], ms: 650, headOffset: [[0, 0]] } },
            layers: ['base'],
            headSlots: [],
            parts: {},
            defaults: {},
          },
          anims: opts.puppetAnims ?? {},
        };
      }
      return atlas;
    }

    function makeTwoActionAtlas(): AtlasJson {
      return makeIdleActionAtlas({
        puppetAnims: {
          idle_act_scratch: {
            base: 'idle',
            loop: false,
            durationMs: 1500,
            keys: [{ t: 0 }],
          },
          idle_act_look_up: {
            base: 'idle',
            loop: false,
            durationMs: 2000,
            keys: [{ t: 0 }],
          },
        },
      });
    }

    it('no idle actions without idle_act anims', () => {
      const atlas = makeIdleActionAtlas({
        puppetAnims: {
          idle_blink: { base: 'idle', loop: false, durationMs: 240, keys: [{ t: 0 }] },
          idle_tail_flick: { base: 'idle', loop: false, durationMs: 400, keys: [{ t: 0 }] },
          idle_ear_twitch: { base: 'idle', loop: false, durationMs: 300, keys: [{ t: 0 }] },
        },
      });
      const allowed = new Set(['idle', 'idle_blink', 'idle_tail_flick', 'idle_ear_twitch']);
      let tick = 0;
      const brain = new BigCatBrain({
        now: 0,
        atlas,
        random: () => ((tick++ % 3) * 0.1), // cycles through blink, tail_flick, ear_twitch
      });

      for (let t = 0; t <= 300_000; t += 1000) {
        const anim = brain.update(t);
        expect(allowed.has(anim), `unexpected anim "${anim}" at t=${t}`).toBe(true);
        expect(brain.idleAction).toBeNull();
      }
    });

    it('plays an idle action after idleActionAfterMs', () => {
      const atlas = makeTwoActionAtlas();
      const brain = new BigCatBrain({
        now: 0,
        atlas,
        random: () => 0,
      });

      // Before 15s -> never plays idle action
      expect(brain.update(0)).toBe('idle');
      expect(brain.idleAction).toBeNull();
      expect(brain.update(14_999)).toBe('idle');
      expect(brain.idleAction).toBeNull();

      // At 15s -> picks first sorted candidate ('idle_act_look_up', 2000ms)
      expect(brain.update(15_000)).toBe('idle_act_look_up');
      expect(brain.idleAction).toBe('idle_act_look_up');
      expect(brain.update(16_999)).toBe('idle_act_look_up');
      expect(brain.idleAction).toBe('idle_act_look_up');

      // Returns to idle once durationMs elapses
      expect(brain.update(17_000)).toBe('idle');
      expect(brain.idleAction).toBeNull();
    });

    it('does not repeat the same action twice in a row', () => {
      const atlas = makeTwoActionAtlas();
      const brain = new BigCatBrain({
        now: 0,
        atlas,
        random: () => 0,
      });

      // 1st action at 15_000: idle_act_look_up (2000ms -> ends 17_000)
      const first = brain.update(15_000);
      expect(first).toBe('idle_act_look_up');
      expect(brain.update(17_000)).toBe('idle');

      // 2nd action after 20s cooldown at 37_000: must be idle_act_scratch (1500ms -> ends 38_500)
      const second = brain.update(37_000);
      expect(second).toBe('idle_act_scratch');
      expect(second).not.toBe(first);
      expect(brain.update(38_499)).toBe('idle_act_scratch');
      expect(brain.update(38_500)).toBe('idle');

      // 3rd action after 20s cooldown at 58_500: switches back to idle_act_look_up
      const third = brain.update(58_500);
      expect(third).toBe('idle_act_look_up');
      expect(third).not.toBe(second);

      // Single candidate is allowed to repeat
      const singleAtlas = makeIdleActionAtlas({
        extraSpriteAnims: {
          idle_act_yawn: { frames: ['f0', 'f1'], ms: 600, loop: false }, // 1200ms sprite anim
        },
        includePuppet: false,
      });
      const singleBrain = new BigCatBrain({
        now: 0,
        atlas: singleAtlas,
        random: () => 0,
      });
      expect(singleBrain.update(15_000)).toBe('idle_act_yawn');
      expect(singleBrain.update(16_199)).toBe('idle_act_yawn');
      expect(singleBrain.update(16_200)).toBe('idle');
      expect(singleBrain.update(36_200)).toBe('idle_act_yawn');
    });

    it('cooldown between actions', () => {
      const atlas = makeTwoActionAtlas();
      const brain = new BigCatBrain({
        now: 0,
        atlas,
        random: () => 0,
      });

      // Action 1: 15_000 .. 17_000
      expect(brain.update(15_000)).toBe('idle_act_look_up');
      expect(brain.update(17_000)).toBe('idle');

      // During 20s cooldown (17_000 .. 36_999), no new action triggers
      for (const t of [17_001, 25_000, 33_000, 36_999]) {
        expect(brain.update(t)).toBe('idle');
        expect(brain.idleAction).toBeNull();
      }

      // At 37_000 (endAt + 20_000), next action triggers
      expect(brain.update(37_000)).toBe('idle_act_scratch');
      expect(brain.idleAction).toBe('idle_act_scratch');

      // Missed roll retries every idleActionCheckIntervalMs (8000ms)
      let roll = 0.9;
      const retryBrain = new BigCatBrain({
        now: 0,
        atlas,
        random: () => roll,
      });
      expect(retryBrain.update(15_000)).toBe('idle');
      expect(retryBrain.update(22_999)).toBe('idle');
      roll = 0;
      expect(retryBrain.update(23_000)).toBe('idle_act_look_up');
    });

    it('activity interrupts an idle action', () => {
      const atlas = makeTwoActionAtlas();
      const brain = new BigCatBrain({
        now: 0,
        atlas,
        random: () => 0,
      });

      expect(brain.update(15_000)).toBe('idle_act_look_up');
      expect(brain.idleAction).toBe('idle_act_look_up');

      // rubStart immediately interrupts idle action and resets idle timer
      brain.rubStart(15_500, 'head_m');
      expect(brain.idleAction).toBeNull();
      expect(brain.update(15_500)).toBe('pet_enjoy');
      brain.rubEnd(15_500);
      expect(brain.update(15_500)).toBe('idle');

      // Timer reset: does not trigger again until 15s after last activity (15_500 + 15_000 = 30_500)
      expect(brain.update(30_499)).toBe('idle');
      expect(brain.idleAction).toBeNull();
      expect(brain.update(30_500)).toBe('idle_act_scratch');

      // Report / menu / drag / listen / think also interrupt immediately
      brain.report('done', 31_000);
      expect(brain.idleAction).toBeNull();
      expect(brain.update(31_000)).toBe('cheer');
      expect(brain.update(33_500)).toBe('idle'); // done finishes at 33_500

      // 33_500 + 15_000 = 48_500
      expect(brain.update(48_499)).toBe('idle');
      expect(brain.update(48_500)).toBe('idle_act_look_up');
      brain.setMenuOpen(true, 49_000);
      expect(brain.idleAction).toBeNull();
      expect(brain.update(49_000)).toBe('listen');
    });

    it('doze wins over idle actions', () => {
      const atlas = makeTwoActionAtlas();

      // Case 1: doze starts while an idle action is in progress -> interrupts to doze
      const brain = new BigCatBrain({
        now: 0,
        atlas,
        dozeAfterMs: 16_000,
        random: () => 0,
      });
      expect(brain.update(15_000)).toBe('idle_act_look_up');
      expect(brain.idleAction).toBe('idle_act_look_up');
      expect(brain.update(16_000)).toBe('doze');
      expect(brain.idleAction).toBeNull();
      expect(brain.update(50_000)).toBe('doze');
      expect(brain.idleAction).toBeNull();

      // Case 2: dozeAfterMs <= idleActionAfterMs -> never plays idle action
      const sleepyBrain = new BigCatBrain({
        now: 0,
        atlas,
        dozeAfterMs: 10_000,
        idleActionAfterMs: 15_000,
        random: () => 0,
      });
      expect(sleepyBrain.update(10_000)).toBe('doze');
      expect(sleepyBrain.update(15_000)).toBe('doze');
      expect(sleepyBrain.update(40_000)).toBe('doze');
      expect(sleepyBrain.idleAction).toBeNull();
    });

    it('idle variants and actions are mutually exclusive', () => {
      const atlas = makeIdleActionAtlas({
        puppetAnims: {
          idle_blink: { base: 'idle', loop: false, durationMs: 2000, keys: [{ t: 0 }] },
          idle_act_look_up: { base: 'idle', loop: false, durationMs: 2000, keys: [{ t: 0 }] },
          idle_act_scratch: { base: 'idle', loop: false, durationMs: 1500, keys: [{ t: 0 }] },
        },
      });

      // Part 1: while an idle action is playing, idle variant does not trigger
      const actionFirst = new BigCatBrain({
        now: 0,
        atlas,
        idleActionAfterMs: 15_000,
        idleVariantAfterMs: 16_000,
        random: () => 0,
      });
      expect(actionFirst.update(15_000)).toBe('idle_act_look_up');
      expect(actionFirst.idleAction).toBe('idle_act_look_up');
      expect(actionFirst.idleVariant).toBe('none');

      // At 16_000 (variant check time), action is still playing -> no variant
      expect(actionFirst.update(16_000)).toBe('idle_act_look_up');
      expect(actionFirst.idleAction).toBe('idle_act_look_up');
      expect(actionFirst.idleVariant).toBe('none');

      // Once action ends at 17_000, variant may play (mutually exclusive)
      expect(actionFirst.update(17_000)).toBe('idle_blink');
      expect(actionFirst.idleAction).toBeNull();
      expect(actionFirst.idleVariant).toBe('blink');

      // Part 2: while an idle variant is playing, idle action does not trigger
      const variantFirst = new BigCatBrain({
        now: 0,
        atlas,
        idleVariantAfterMs: 10_000,
        idleActionAfterMs: 11_000,
        random: () => 0,
      });
      expect(variantFirst.update(10_000)).toBe('idle_blink');
      expect(variantFirst.idleVariant).toBe('blink');
      expect(variantFirst.idleAction).toBeNull();

      // At 11_000 (action check time), variant is still playing -> no action
      expect(variantFirst.update(11_000)).toBe('idle_blink');
      expect(variantFirst.idleVariant).toBe('blink');
      expect(variantFirst.idleAction).toBeNull();

      // Once variant ends at 12_000, idle action can now play
      expect(variantFirst.update(12_000)).toBe('idle_act_look_up');
      expect(variantFirst.idleVariant).toBe('none');
      expect(variantFirst.idleAction).toBe('idle_act_look_up');
    });

    it('falls back to 3000ms duration when idle_act anim duration is unavailable', () => {
      const atlas = makeIdleActionAtlas({
        puppetAnims: {
          idle_act_mystery: {
            base: 'idle',
            loop: false,
            durationMs: 0,
            keys: [{ t: 0 }],
          },
        },
      });
      const brain = new BigCatBrain({
        now: 0,
        atlas,
        random: () => 0,
      });

      expect(brain.update(15_000)).toBe('idle_act_mystery');
      expect(brain.update(17_999)).toBe('idle_act_mystery');
      expect(brain.update(18_000)).toBe('idle');
    });
  });

  describe('mood-driven idle behavior', () => {
    function makeMoodAtlas(idleActNames: string[]): AtlasJson {
      const puppetAnims: NonNullable<AtlasJson['puppet']>['anims'] = {};
      for (const name of idleActNames) {
        puppetAnims[name] = {
          base: 'idle',
          loop: false,
          durationMs: 1500,
          keys: [{ t: 0 }],
        };
      }
      return {
        image: 'big.png',
        nativeSize: { w: 89, h: 130 },
        baseline: 129,
        frames: {
          f0: { x: 0, y: 0, w: 10, h: 10 },
          f1: { x: 10, y: 0, w: 10, h: 10 },
        },
        anims: {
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
        },
        puppet: {
          rig: {
            canvas: { w: 89, h: 130 },
            base: { idle: { frames: ['f0'], ms: 650, headOffset: [[0, 0]] } },
            layers: ['base'],
            headSlots: [],
            parts: {},
            defaults: {},
          },
          anims: puppetAnims,
        },
      };
    }

    function sampleIdleActions(
      atlas: AtlasJson,
      mood: Mood,
      samples: number,
    ): Record<string, number> {
      const counts: Record<string, number> = {};
      for (let i = 0; i < samples; i++) {
        let call = 0;
        const brain = new BigCatBrain({
          now: 0,
          atlas,
          idleActionChance: 1,
          random: () => {
            call += 1;
            return call === 1 ? 0 : (i + 0.5) / samples;
          },
        });
        brain.setMood(mood);
        const anim = brain.update(15_000);
        counts[anim] = (counts[anim] ?? 0) + 1;
      }
      return counts;
    }

    const neutralMood: Mood = {
      boredom: 30,
      curiosity: 30,
      energy: 80,
      affection: 50,
    };

    it('low energy prefers yawn', () => {
      const atlas = makeMoodAtlas([
        'idle_act_yawn',
        'idle_act_rub_eyes',
        'idle_act_scratch',
        'idle_act_wave',
      ]);

      // Weights with energy < 25: yawn(3), rub_eyes(3), scratch(1), sit(1) -> total 8
      const lowEnergyCounts = sampleIdleActions(
        atlas,
        { ...neutralMood, energy: 20 },
        80,
      );
      expect(lowEnergyCounts.idle_act_yawn).toBe(30);
      expect(lowEnergyCounts.idle_act_rub_eyes).toBe(30);
      expect(lowEnergyCounts.idle_act_scratch).toBe(10);
      expect(lowEnergyCounts.idle_act_wave).toBe(10);

      // Boundary: energy === 25 does not boost sleepy actions
      const boundaryCounts = sampleIdleActions(
        atlas,
        { ...neutralMood, energy: 25 },
        80,
      );
      expect(boundaryCounts.idle_act_yawn).toBe(20);
      expect(boundaryCounts.idle_act_rub_eyes).toBe(20);
      expect(boundaryCounts.idle_act_scratch).toBe(20);
      expect(boundaryCounts.idle_act_wave).toBe(20);
    });

    it('very low energy dozes early', () => {
      const atlas = makeMoodAtlas(['idle_act_yawn', 'idle_act_scratch']);
      const brain = new BigCatBrain({
        now: 0,
        atlas,
        dozeAfterMs: 600_000,
        random: () => 0.99,
      });

      // Boundary: energy === 10 stays idle before dozeAfterMs
      brain.setMood({ ...neutralMood, energy: 10 });
      expect(brain.update(5_000)).toBe('idle');

      // energy < 10 while idle immediately enters doze without waiting 10 minutes
      brain.setMood({ ...neutralMood, energy: 9 });
      expect(brain.update(5_100)).toBe('doze');

      // Interaction wakes from low-energy doze
      brain.setListening(true, 6_000);
      expect(brain.update(6_000)).toBe('listen');

      // Returns to doze once idle again if energy is still < 10
      brain.setListening(false, 7_000);
      expect(brain.update(7_000)).toBe('doze');

      // Recovers to idle once energy rises back to >= 10
      brain.setMood({ ...neutralMood, energy: 50 });
      expect(brain.update(8_000)).toBe('idle');
    });

    it('bored prefers pace', () => {
      const atlas = makeMoodAtlas([
        'idle_act_pace',
        'idle_act_stretch',
        'idle_act_scratch',
        'idle_act_wave',
      ]);

      // Weights with boredom > 60: pace(3), stretch(3), scratch(1), sit(1) -> total 8
      const boredCounts = sampleIdleActions(
        atlas,
        { ...neutralMood, boredom: 65 },
        80,
      );
      expect(boredCounts.idle_act_pace).toBe(30);
      expect(boredCounts.idle_act_stretch).toBe(30);
      expect(boredCounts.idle_act_scratch).toBe(10);
      expect(boredCounts.idle_act_wave).toBe(10);

      // Boundary: boredom === 60 does not boost bored actions
      const boundaryCounts = sampleIdleActions(
        atlas,
        { ...neutralMood, boredom: 60 },
        80,
      );
      expect(boundaryCounts.idle_act_pace).toBe(20);
      expect(boundaryCounts.idle_act_stretch).toBe(20);
      expect(boundaryCounts.idle_act_scratch).toBe(20);
      expect(boundaryCounts.idle_act_wave).toBe(20);
    });

    it('curious prefers look_up', () => {
      const atlas = makeMoodAtlas([
        'idle_act_look_up',
        'idle_act_look_back',
        'idle_act_think',
        'idle_act_scratch',
        'idle_act_wave',
      ]);

      // Weights with curiosity > 60: look_up(3), look_back(3), think(3), scratch(1), sit(1) -> total 11
      const curiousCounts = sampleIdleActions(
        atlas,
        { ...neutralMood, curiosity: 65 },
        110,
      );
      expect(curiousCounts.idle_act_look_up).toBe(30);
      expect(curiousCounts.idle_act_look_back).toBe(30);
      expect(curiousCounts.idle_act_think).toBe(30);
      expect(curiousCounts.idle_act_scratch).toBe(10);
      expect(curiousCounts.idle_act_wave).toBe(10);

      // Boundary: curiosity === 60 does not boost curious actions
      const boundaryCounts = sampleIdleActions(
        atlas,
        { ...neutralMood, curiosity: 60 },
        100,
      );
      expect(boundaryCounts.idle_act_look_up).toBe(20);
      expect(boundaryCounts.idle_act_look_back).toBe(20);
      expect(boundaryCounts.idle_act_think).toBe(20);
      expect(boundaryCounts.idle_act_scratch).toBe(20);
      expect(boundaryCounts.idle_act_wave).toBe(20);
    });

    it('falls back to uniform when no matching anims', () => {
      const atlas = makeMoodAtlas(['idle_act_scratch', 'idle_act_wave']);

      for (const mood of [
        { ...neutralMood, energy: 15 },
        { ...neutralMood, boredom: 85 },
        { ...neutralMood, curiosity: 85 },
      ]) {
        const counts = sampleIdleActions(atlas, mood, 100);
        expect(counts.idle_act_scratch).toBe(50);
        expect(counts.idle_act_wave).toBe(50);
      }
    });

    it('wantsRoam after 20s of high boredom', () => {
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });
      expect(brain.wantsRoam).toBe(false);

      // Boredom below 75 never triggers wantsRoam
      brain.setMood({ ...neutralMood, boredom: 74 });
      brain.update(0);
      brain.update(120_000);
      expect(brain.wantsRoam).toBe(false);

      // Boredom >= 75 starting at t = 120_000 needs a full 20s
      brain.setMood({ ...neutralMood, boredom: 75 });
      brain.update(120_000);
      expect(brain.wantsRoam).toBe(false);
      brain.update(139_999);
      expect(brain.wantsRoam).toBe(false);
      brain.update(140_000);
      expect(brain.wantsRoam).toBe(true);

      // Dropping below 75 resets the 20s timer
      brain.setMood({ ...neutralMood, boredom: 60 });
      brain.update(141_000);
      expect(brain.wantsRoam).toBe(false);

      brain.setMood({ ...neutralMood, boredom: 80 });
      brain.update(141_000);
      brain.update(160_999);
      expect(brain.wantsRoam).toBe(false);
      brain.update(161_000);
      expect(brain.wantsRoam).toBe(true);

      // roamStarted clears wantsRoam until roamEnded + another 20s
      brain.roamStarted();
      expect(brain.wantsRoam).toBe(false);
      brain.update(230_000);
      expect(brain.wantsRoam).toBe(false);
      brain.roamEnded();
      expect(brain.wantsRoam).toBe(false);
      brain.update(230_000);
      brain.update(249_999);
      expect(brain.wantsRoam).toBe(false);
      brain.update(250_000);
      expect(brain.wantsRoam).toBe(true);
    });

    it('boredom reaches roam threshold within about 4 minutes', () => {
      const mood = new MoodEngine({ now: 0 });
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });
      brain.setMood(mood.mood, 0);

      // Advance in 5s increments; boredom hits 75 at 225s and wantsRoam turns true at 245s (~4 min)
      let firstRoamAt: number | null = null;
      for (let t = 5_000; t <= 300_000; t += 5_000) {
        mood.tick(t, { hour: 14, interacting: false });
        brain.setMood(mood.mood, t);
        brain.update(t);
        if (brain.wantsRoam && firstRoamAt === null) {
          firstRoamAt = t;
          break;
        }
      }

      expect(firstRoamAt).not.toBeNull();
      expect(firstRoamAt!).toBeGreaterThanOrEqual(210_000);
      expect(firstRoamAt!).toBeLessThanOrEqual(255_000);
    });

    it('forceRoamSoon makes wantsRoam true immediately', () => {
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });
      brain.setMood({ ...neutralMood, boredom: 30 }, 0);
      expect(brain.wantsRoam).toBe(false);

      brain.forceRoamSoon(5_000);
      expect(brain.wantsRoam).toBe(true);
    });

    it('wantsRoam false while interacting', () => {
      const brain = new BigCatBrain({ now: 0, random: () => 0.99 });
      brain.setMood({ ...neutralMood, boredom: 80 });
      brain.update(0);
      brain.update(60_000);
      expect(brain.wantsRoam).toBe(true);

      // Listening (input open) suppresses wantsRoam
      brain.setListening(true, 60_100);
      expect(brain.wantsRoam).toBe(false);
      brain.setListening(false, 60_200);
      expect(brain.wantsRoam).toBe(true);

      // Thinking suppresses wantsRoam
      brain.setThinking(true, 60_300);
      expect(brain.wantsRoam).toBe(false);
      brain.setThinking(false, 60_400);
      expect(brain.wantsRoam).toBe(true);

      // Context menu suppresses wantsRoam
      brain.setMenuOpen(true, 60_500);
      expect(brain.wantsRoam).toBe(false);
      brain.setMenuOpen(false, 60_600);
      expect(brain.wantsRoam).toBe(true);

      // Dragging suppresses wantsRoam
      brain.setDragged(true, 60_700);
      expect(brain.wantsRoam).toBe(false);
      brain.setDragged(false, 60_800);
      expect(brain.wantsRoam).toBe(true);

      // Rubbing and post-rub reaction hold suppress wantsRoam
      brain.rubStart(61_000, 'head_m');
      brain.rubStroke(61_000, 'head_m');
      expect(brain.wantsRoam).toBe(false);
      brain.rubEnd(61_000);
      expect(brain.wantsRoam).toBe(false);
      brain.update(62_500); // petReactionMs (1200ms) finished
      expect(brain.wantsRoam).toBe(true);

      // Active report suppresses wantsRoam
      brain.report('done', 63_000);
      expect(brain.wantsRoam).toBe(false);
      brain.update(63_000);
      expect(brain.wantsRoam).toBe(false);
      brain.update(65_500); // cheerMs (2500ms) finished
      expect(brain.wantsRoam).toBe(true);

      // Dozing (low energy or long idle) suppresses wantsRoam
      brain.setMood({ ...neutralMood, boredom: 80, energy: 5 });
      expect(brain.wantsRoam).toBe(false);
      brain.setMood({ ...neutralMood, boredom: 80, energy: 80 });
      expect(brain.wantsRoam).toBe(true);

      // Long idle doze (10 minutes after last activity at 65_500 -> 665_500)
      expect(brain.update(665_500)).toBe('doze');
      expect(brain.wantsRoam).toBe(false);
    });
  });

  describe('hard landing dizzy sequence', () => {
    function makeDizzyAtlas(opts: {
      includeDizzy?: boolean;
      includeAnnoyed?: boolean;
      includeLand?: boolean;
      includeIdleAct?: boolean;
    } = {}): AtlasJson {
      const includeDizzy = opts.includeDizzy ?? true;
      const includeAnnoyed = opts.includeAnnoyed ?? true;
      const includeLand = opts.includeLand ?? true;
      const includeIdleAct = opts.includeIdleAct ?? false;

      const puppetAnims: NonNullable<AtlasJson['puppet']>['anims'] = {
        float_0: { base: 'idle', loop: true, durationMs: 400, keys: [{ t: 0 }] },
        fall_0: { base: 'idle', loop: true, durationMs: 400, keys: [{ t: 0 }] },
      };
      if (includeLand) {
        puppetAnims.land_0 = { base: 'idle', loop: false, durationMs: 870, keys: [{ t: 0 }] };
      }
      if (includeDizzy) {
        puppetAnims.dizzy = { base: 'idle', loop: true, durationMs: 330, keys: [{ t: 0 }] };
      }
      if (includeIdleAct) {
        puppetAnims.idle_act_look_up = { base: 'idle', loop: false, durationMs: 1500, keys: [{ t: 0 }] };
      }

      const anims: AtlasJson['anims'] = {
        idle: { frames: ['f0', 'f1'], ms: 650, loop: true },
        doze: { frames: ['f0', 'f1'], ms: 900, loop: true },
        pet_enjoy: { frames: ['f0', 'f1'], ms: 320, loop: true },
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
      if (includeAnnoyed) {
        anims.pet_annoyed = { frames: ['f0', 'f1'], ms: 220, loop: true };
      }

      return {
        image: 'big.png',
        nativeSize: { w: 89, h: 130 },
        baseline: 129,
        frames: {
          f0: { x: 0, y: 0, w: 10, h: 10 },
          f1: { x: 10, y: 0, w: 10, h: 10 },
        },
        anims,
        puppet: {
          rig: {
            canvas: { w: 89, h: 130 },
            base: { idle: { frames: ['f0'], ms: 650, headOffset: [[0, 0]] } },
            layers: ['base'],
            headSlots: [],
            parts: {},
            defaults: {},
          },
          anims: puppetAnims,
        },
      };
    }

    it('hard landing plays dizzy then annoyed then idle', () => {
      const atlas = makeDizzyAtlas();
      const brain = new BigCatBrain({ now: 0, atlas, random: () => 0.99 });

      brain.setBodyMotion(true, false, 0);
      expect(brain.update(200)).toBe('fall_0');

      brain.setBodyMotion(false, true, 500, DIZZY_LANDING_SPEED);
      expect(brain.dragPhase).toBe('land');
      expect(brain.update(500)).toBe('land_0');
      expect(brain.update(619)).toBe('land_0');

      expect(brain.update(620)).toBe('dizzy');
      expect(brain.dragPhase).toBe('dizzy');
      expect(brain.update(2819)).toBe('dizzy');

      expect(brain.update(2820)).toBe('pet_annoyed');
      expect(brain.dragPhase).toBe('dizzy_annoyed');
      expect(brain.update(4019)).toBe('pet_annoyed');

      expect(brain.update(4020)).toBe('idle');
      expect(brain.dragPhase).toBe('none');

      // dizzyLandingSpeed can be overridden via BigCatOptions
      const sensitive = new BigCatBrain({
        now: 0,
        atlas,
        dizzyLandingSpeed: 400,
        random: () => 0.99,
      });
      sensitive.setBodyMotion(true, false, 0);
      sensitive.setBodyMotion(false, true, 100, 450);
      expect(sensitive.update(100)).toBe('land_0');
      expect(sensitive.update(220)).toBe('dizzy');
    });

    it('soft landing just lands', () => {
      const atlas = makeDizzyAtlas();
      const brain = new BigCatBrain({ now: 0, atlas, random: () => 0.99 });

      brain.setBodyMotion(true, false, 0);
      expect(brain.update(200)).toBe('fall_0');

      brain.setBodyMotion(false, true, 500, DIZZY_LANDING_SPEED - 100);
      expect(brain.dragPhase).toBe('land');
      expect(brain.update(500)).toBe('land_0');
      expect(brain.update(1369)).toBe('land_0');
      expect(brain.update(1370)).toBe('idle');
      expect(brain.dragPhase).toBe('none');
    });

    it('rubbing during dizzy jumps to annoyed', () => {
      const atlas = makeDizzyAtlas();
      const brain = new BigCatBrain({ now: 0, atlas, random: () => 0.99 });

      brain.setBodyMotion(true, false, 0);
      brain.setBodyMotion(false, true, 500, DIZZY_LANDING_SPEED + 100);
      expect(brain.update(620)).toBe('dizzy');

      // Rubbing even a favorite zone during dizzy jumps straight to annoyed
      brain.rubStart(1000, 'head_m');
      brain.rubStroke(1050, 'head_m');
      expect(brain.isRubbing).toBe(false);
      expect(brain.dragPhase).toBe('dizzy_annoyed');
      expect(brain.update(1050)).toBe('pet_annoyed');
      brain.rubEnd(1100);

      expect(brain.update(2199)).toBe('pet_annoyed');
      expect(brain.update(2200)).toBe('idle');
      expect(brain.dragPhase).toBe('none');
    });

    it('drag interrupts the dizzy sequence', () => {
      const atlas = makeDizzyAtlas();
      const brain = new BigCatBrain({ now: 0, atlas, random: () => 0.99 });

      // Interrupt during dizzy
      brain.setBodyMotion(true, false, 0);
      brain.setBodyMotion(false, true, 500, DIZZY_LANDING_SPEED + 100);
      expect(brain.update(700)).toBe('dizzy');

      brain.setDragged(true, 1000, true);
      expect(brain.dragPhase).toBe('float');
      expect(brain.update(1000)).toBe('float_0');

      // Gentle drop afterwards does not resume dizzy
      brain.setDragged(false, 1200, true);
      brain.setBodyMotion(false, true, 1300, 200);
      expect(brain.update(1300)).toBe('land_0');
      expect(brain.update(2170)).toBe('idle');

      // Also interrupts during dizzy_annoyed
      brain.setBodyMotion(true, false, 3000);
      brain.setBodyMotion(false, true, 3500, DIZZY_LANDING_SPEED + 100);
      expect(brain.update(5820)).toBe('pet_annoyed');
      brain.setDragged(true, 6000, true);
      expect(brain.dragPhase).toBe('float');
      expect(brain.update(6000)).toBe('float_0');
    });

    it('missing dizzy anim goes straight to annoyed', () => {
      // Missing dizzy, pet_annoyed present -> land_0 -> pet_annoyed -> idle
      const noDizzyAtlas = makeDizzyAtlas({ includeDizzy: false, includeAnnoyed: true });
      const brain = new BigCatBrain({ now: 0, atlas: noDizzyAtlas, random: () => 0.99 });

      brain.setBodyMotion(true, false, 0);
      brain.setBodyMotion(false, true, 500, DIZZY_LANDING_SPEED + 100);
      expect(brain.update(500)).toBe('land_0');
      expect(brain.update(619)).toBe('land_0');
      expect(brain.update(620)).toBe('pet_annoyed');
      expect(brain.dragPhase).toBe('dizzy_annoyed');
      expect(brain.update(1819)).toBe('pet_annoyed');
      expect(brain.update(1820)).toBe('idle');
      expect(brain.dragPhase).toBe('none');

      // Missing both dizzy and pet_annoyed -> normal landing only
      const neitherAtlas = makeDizzyAtlas({ includeDizzy: false, includeAnnoyed: false });
      const plainBrain = new BigCatBrain({ now: 0, atlas: neitherAtlas, random: () => 0.99 });
      plainBrain.setBodyMotion(true, false, 0);
      plainBrain.setBodyMotion(false, true, 500, DIZZY_LANDING_SPEED + 100);
      expect(plainBrain.update(500)).toBe('land_0');
      expect(plainBrain.update(1369)).toBe('land_0');
      expect(plainBrain.update(1370)).toBe('idle');
      expect(plainBrain.dragPhase).toBe('none');
    });

    it('no idle actions or talk during dizzy', () => {
      const atlas = makeDizzyAtlas({ includeIdleAct: true });
      const brain = new BigCatBrain({
        now: 0,
        atlas,
        idleActionAfterMs: 0,
        idleActionChance: 1,
        random: () => 0,
      });
      const highBoredom: Mood = { boredom: 80, curiosity: 50, energy: 80, affection: 50 };
      brain.setMood(highBoredom, 0);

      const talkScheduler = new TalkScheduler({
        random: () => 0,
        minMs: 1_000,
        maxMs: 1_000,
        maxPerHour: 12,
        ignoreLimit: 3,
      });
      talkScheduler.due(0, { mood: highBoredom, dnd: false, interacting: false });

      brain.setBodyMotion(true, false, 500);
      brain.setBodyMotion(false, true, 600, DIZZY_LANDING_SPEED + 100);

      // During dizzy (720..2919): no idle actions, busy, no proactive talk
      expect(brain.update(1500)).toBe('dizzy');
      expect(brain.idleAction).toBeNull();
      expect(brain.triggerIdleAction(['idle_act_look_up'], 1500)).toBeNull();
      expect(brain.busyWithOtherAnim).toBe(true);
      expect(brain.wantsRoam).toBe(false);
      expect(
        talkScheduler.due(1500, {
          mood: highBoredom,
          dnd: false,
          interacting: brain.dragPhase !== 'none',
        }),
      ).toBe(false);

      // During annoyed (2920..4119): still no idle actions or proactive talk
      expect(brain.update(3000)).toBe('pet_annoyed');
      expect(brain.idleAction).toBeNull();
      expect(brain.triggerIdleAction(['idle_act_look_up'], 3000)).toBeNull();
      expect(brain.busyWithOtherAnim).toBe(true);
      expect(
        talkScheduler.due(3000, {
          mood: highBoredom,
          dnd: false,
          interacting: brain.dragPhase !== 'none',
        }),
      ).toBe(false);

      // After recovering from dizzy (4120+): idle actions and talk can trigger again
      expect(brain.update(4120)).toBe('idle_act_look_up');
      expect(brain.dragPhase).toBe('none');
      expect(
        talkScheduler.due(5200, {
          mood: highBoredom,
          dnd: false,
          interacting: brain.dragPhase !== 'none',
        }),
      ).toBe(true);
    });
  });
});
