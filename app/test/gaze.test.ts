import { describe, expect, it } from 'vitest';
import type { AtlasJson } from '../src/renderer/sprites/atlas.js';
import { GazeController, pickGazeDir, resolveGazeAnim } from '../src/renderer/stage/gaze.js';

function gazeAtlas(...names: string[]): AtlasJson {
  return {
    image: 'big.png',
    nativeSize: { w: 89, h: 130 },
    baseline: 129,
    frames: {},
    anims: {},
    puppet: {
      rig: { canvas: { w: 89, h: 130 }, base: {}, layers: [], headSlots: [], parts: {}, defaults: {} },
      anims: Object.fromEntries(names.map((name) => [
        name, { base: 'body', durationMs: 100, loop: true, keys: [] },
      ])),
    },
  };
}

const head = { x: 44, y: 40 };
const right = { x: 164, y: 40 };
const outside = { x: 165, y: 40 };
const up = { x: 44, y: -20 };
const idle = { busyWithOtherAnim: false, overCat: false };

function newGaze(): GazeController {
  return new GazeController(gazeAtlas('gaze_r', 'gaze_dr', 'gaze_u'));
}

describe('gaze', () => {
  it('picks 8 directions by angle', () => {
    expect([
      pickGazeDir(3, 1), pickGazeDir(1, 1), pickGazeDir(1, 3), pickGazeDir(-1, 1),
      pickGazeDir(-3, -1), pickGazeDir(-1, -1), pickGazeDir(-1, -3), pickGazeDir(1, -1),
    ]).toEqual(['r', 'dr', 'd', 'dl', 'l', 'ul', 'u', 'ur']);
  });

  it('hysteresis keeps direction near the boundary', () => {
    const gaze = newGaze();
    const pointAt = (degrees: number) => ({
      x: head.x + 60 * Math.cos(degrees * Math.PI / 180),
      y: head.y + 60 * Math.sin(degrees * Math.PI / 180),
    });
    gaze.update(0, right, idle);
    expect(gaze.update(300, right, idle)).toBe('gaze_r');
    expect(gaze.update(400, pointAt(32), idle)).toBe('gaze_r');
    expect(gaze.update(650, pointAt(32), idle)).toBe('gaze_r');
    gaze.update(700, pointAt(33), idle);
    expect(gaze.update(950, pointAt(33), idle)).toBe('gaze_dr');
    gaze.update(1000, pointAt(13), idle);
    expect(gaze.update(1250, pointAt(13), idle)).toBe('gaze_dr');
    gaze.update(1300, pointAt(12), idle);
    expect(gaze.update(1550, pointAt(12), idle)).toBe('gaze_r');
  });

  it('starts looking only after 300ms in range', () => {
    const gaze = newGaze();
    expect(gaze.update(0, right, idle)).toBeNull();
    expect(gaze.update(200, outside, idle)).toBeNull();
    expect(gaze.update(300, right, idle)).toBeNull();
    expect(gaze.update(599, right, idle)).toBeNull();
    expect(gaze.update(600, right, idle)).toBe('gaze_r');
  });

  it('direction change needs 250ms', () => {
    const gaze = newGaze();
    gaze.update(0, right, idle);
    expect(gaze.update(300, right, idle)).toBe('gaze_r');
    expect(gaze.update(400, up, idle)).toBe('gaze_r');
    expect(gaze.update(600, right, idle)).toBe('gaze_r');
    expect(gaze.update(650, up, idle)).toBe('gaze_r');
    expect(gaze.update(899, up, idle)).toBe('gaze_r');
    expect(gaze.update(900, up, idle)).toBe('gaze_u');
  });

  it('returns to front 600ms after cursor leaves', () => {
    const gaze = newGaze();
    gaze.update(0, right, idle);
    expect(gaze.update(300, right, idle)).toBe('gaze_r');
    expect(gaze.update(400, outside, idle)).toBe('gaze_r');
    expect(gaze.update(999, null, idle)).toBe('gaze_r');
    expect(gaze.update(1000, null, idle)).toBeNull();
  });

  it('still cursor for 4s returns to front', () => {
    const gaze = newGaze();
    gaze.update(0, right, idle);
    expect(gaze.update(300, right, idle)).toBe('gaze_r');
    expect(gaze.update(4599, right, idle)).toBe('gaze_r');
    expect(gaze.update(4600, right, idle)).toBeNull();
    expect(gaze.update(6000, right, idle)).toBeNull();
    expect(gaze.update(6100, up, idle)).toBeNull();
    expect(gaze.update(6400, up, idle)).toBe('gaze_u');
  });

  it('no gaze when cursor is over the cat', () => {
    const gaze = newGaze();
    gaze.update(0, right, idle);
    expect(gaze.update(300, right, idle)).toBe('gaze_r');
    expect(gaze.update(301, head, { ...idle, overCat: true })).toBeNull();
    expect(gaze.update(1000, head, { ...idle, overCat: true })).toBeNull();
    expect(gaze.update(1001, right, idle)).toBeNull();
    expect(gaze.update(1301, right, idle)).toBe('gaze_r');
    expect(gaze.update(1302, right, { ...idle, busyWithOtherAnim: true })).toBeNull();
    expect(gaze.update(1700, right, idle)).toBeNull();
  });

  it('falls back to nearest available anim', () => {
    expect(resolveGazeAnim(gazeAtlas('gaze_dl', 'gaze_l', 'gaze_d'), 'dl')).toBe('gaze_dl');
    expect(resolveGazeAnim(gazeAtlas('gaze_r', 'gaze_d'), 'dr')).toBe('gaze_r');
    expect(resolveGazeAnim(gazeAtlas('gaze_l', 'gaze_d'), 'dl')).toBe('gaze_l');
    expect(resolveGazeAnim(gazeAtlas('gaze_d'), 'dl')).toBe('gaze_d');
    expect(resolveGazeAnim(gazeAtlas('gaze_u', 'gaze_l'), 'ul')).toBe('gaze_u');
    expect(resolveGazeAnim(gazeAtlas('gaze_u', 'gaze_r'), 'ur')).toBe('gaze_u');
    expect(resolveGazeAnim(gazeAtlas('gaze_l'), 'ul')).toBe('gaze_l');
    expect(resolveGazeAnim(gazeAtlas('gaze_r'), 'ur')).toBe('gaze_r');
    expect(resolveGazeAnim(gazeAtlas('gaze_u'), 'r')).toBeNull();
  });

  it('null when atlas has no gaze anims', () => {
    const atlas = gazeAtlas('idle');
    expect(resolveGazeAnim(atlas, 'r')).toBeNull();
    const gaze = new GazeController(atlas);
    expect(gaze.update(0, right, idle)).toBeNull();
    expect(gaze.update(300, right, idle)).toBeNull();
  });
});
