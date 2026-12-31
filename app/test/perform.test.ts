import { describe, expect, it, vi } from 'vitest';
import { WALK_SPEED } from '../src/shared/walk.js';
import type { AtlasJson } from '../src/renderer/sprites/atlas.js';
import { BigCatBrain } from '../src/renderer/stage/bigcat.js';
import { MoodEngine } from '../src/renderer/stage/mood.js';
import { buildPerformCatalog, executePerform } from '../src/renderer/stage/perform.js';
import { RoamController } from '../src/renderer/stage/roam.js';
import type { WalkResult } from '../src/shared/types.js';

const frameAnim = { frames: ['frame'], ms: 100, loop: false };

function fixture() {
  const atlas: AtlasJson = {
    image: 'test.png',
    nativeSize: { w: 64, h: 64 },
    baseline: 64,
    frames: { frame: { x: 0, y: 0, w: 1, h: 1 } },
    anims: {
      idle: frameAnim,
      listen: frameAnim,
      pet_enjoy: frameAnim,
      idle_act_stretch: frameAnim,
      doze: frameAnim,
    },
    puppet: {
      rig: {
        canvas: { w: 64, h: 64 },
        base: {},
        layers: [],
        headSlots: [],
        parts: {},
        defaults: {},
      },
      anims: {
        'pet_enjoy@smug': { base: 'idle', loop: false, durationMs: 100, keys: [] },
        idle_act_yawn: { base: 'idle', loop: false, durationMs: 100, keys: [] },
      },
    },
  };
  const brain = new BigCatBrain({ atlas, now: 0 });
  const mood = new MoodEngine();
  const walkTo = vi.fn<(x: number, speed: number) => Promise<WalkResult>>(async () => 'arrived');
  const roam = new RoamController({
    getGeometry: () => ({
      homeX: 500,
      currentX: 450,
      workArea: { x: 100, y: 0, width: 900, height: 600 },
      winWidth: 100,
      scale: 1,
    }),
    walkTo,
    cancelWalk: () => {},
    setHome: () => {},
    setWalking: () => {},
  });
  return {
    walkTo,
    ctx: { atlas, brain, mood, roam, now: 10, cursorX: 900, dnd: false, interacting: false },
  };
}

describe('performance tools', () => {
  it('uses the full actor clip for a sleepy emote unless an explicit pose time was supplied', () => {
    const {ctx}=fixture();
    ctx.brain=new BigCatBrain({atlas:ctx.atlas,getAnimDurationMs:()=>4792});
    executePerform({kind:'emote',face:'sleepy'},ctx);
    expect(ctx.brain.update(4801)).toBe('idle_act_yawn');
    expect(ctx.brain.update(4802)).toBe('idle');
    ctx.now=5000;
    executePerform({kind:'pose',name:'yawn',ms:500},ctx);
    expect(ctx.brain.update(5499)).toBe('idle_act_yawn');
    expect(ctx.brain.update(5500)).toBe('idle');
  });

  it('unknown pose falls back', () => {
    const { ctx } = fixture();
    expect(executePerform({ kind: 'pose', name: 'cartwheel' }, ctx)).toEqual({
      ok: false,
      error: '没有这个姿势：cartwheel',
    });
    expect(ctx.brain.update(ctx.now)).toBe('idle');
    executePerform({ kind: 'pose', name: 'stretch' }, ctx);
    expect(executePerform({ kind: 'emote', face: 'unknown' }, ctx)).toEqual({
      ok: false,
      error: '没有这个姿势：unknown',
    });
    expect(ctx.brain.update(ctx.now)).toBe('idle_act_stretch');
  });

  it('emote maps to existing anim', () => {
    const { ctx } = fixture();
    expect(executePerform({ kind: 'emote', face: 'smug' }, ctx)).toEqual({ ok: true });
    expect(ctx.brain.update(ctx.now)).toBe('pet_enjoy@smug');
  });

  it('catalog lists only anims present in atlas', () => {
    const { ctx } = fixture();
    const catalog = buildPerformCatalog(ctx.atlas);
    expect(catalog.faces.sort()).toEqual(['happy', 'sleepy', 'smug']);
    expect(catalog.poses.sort()).toEqual(['idle', 'listen', 'stretch', 'yawn']);
  });

  it('move blocked by dnd is a silent no-op', () => {
    const { ctx, walkTo } = fixture();
    expect(executePerform({ kind: 'move', to: 'right' }, { ...ctx, dnd: true }))
      .toEqual({ ok: true });
    expect(walkTo).not.toHaveBeenCalled();
  });

  it('move toward the cursor uses the roam work area', () => {
    const { ctx, walkTo } = fixture();
    expect(executePerform({ kind: 'move', to: 'toward_cursor' }, ctx)).toEqual({ ok: true });
    expect(walkTo).toHaveBeenCalledWith(850, WALK_SPEED);
  });

  it('set_mood clamps delta', () => {
    const { ctx } = fixture();
    expect(executePerform({ kind: 'set_mood', delta: { energy: 100, affection: -100 } }, ctx))
      .toEqual({ ok: true });
    expect(ctx.mood.mood).toEqual({ boredom: 30, curiosity: 30, energy: 100, affection: 20 });
  });

  it('plays performances in order and cancels the rest on interaction', () => {
    const { ctx } = fixture();
    ctx.brain.playPerformance('pet_enjoy', 100, 10);
    ctx.brain.playPerformance('idle_act_stretch', 100, 20);
    expect(ctx.brain.update(20)).toBe('pet_enjoy');
    expect(ctx.brain.update(110)).toBe('idle_act_stretch');
    ctx.brain.playPerformance('pet_enjoy', 100, 120);
    ctx.brain.setListening(true, 130);
    expect(ctx.brain.update(130)).toBe('listen');
    ctx.brain.setListening(false, 140);
    expect(ctx.brain.update(140)).toBe('idle');
  });

  it('starts with speech and keeps a later move behind the pose', () => {
    const { ctx, walkTo } = fixture();
    const waiting = { ...ctx, waitForSpeech: true };
    executePerform({ kind: 'pose', name: 'stretch', ms: 100 }, waiting);
    executePerform({ kind: 'move', to: 'right' }, waiting);
    expect(ctx.brain.update(25)).toBe('idle');
    expect(walkTo).not.toHaveBeenCalled();

    ctx.brain.releasePerformances(50);
    expect(ctx.brain.update(50)).toBe('idle_act_stretch');
    expect(walkTo).not.toHaveBeenCalled();
    ctx.brain.update(150);
    expect(walkTo).toHaveBeenCalledExactlyOnceWith(530, WALK_SPEED);
  });
});
