import { describe, expect, it } from 'vitest';
import type { AtlasJson } from '../src/renderer/sprites/atlas.js';
import { BigCatBrain } from '../src/renderer/stage/bigcat.js';
import { BodyPhysics, dragReleaseVelocity, type DragSample } from '../src/renderer/stage/body-physics.js';

const tick = 1000 / 60;
const workArea = { x: 0, y: 0, width: 1000, height: 800 };

function makeBody(options: Partial<ConstructorParameters<typeof BodyPhysics>[0]> = {}) {
  return new BodyPhysics({
    x: 400,
    y: 200,
    width: 200,
    footOffsetY: 250,
    workArea,
    ...options,
  });
}

function untilLanding(body: BodyPhysics) {
  for (let i = 0; i < 120; i++) {
    const frame = body.step(tick);
    if (frame.landedSpeed !== undefined) return frame;
  }
  throw new Error('The body did not land');
}

describe('BodyPhysics', () => {
  it('falls under gravity to the work-area bottom', () => {
    const body = makeBody();
    expect(body.step(tick / 2).y).toBe(200);
    expect(body.step(tick / 2)).toMatchObject({ x: 400, y: 200.5, airborne: true });
    expect(untilLanding(body)).toMatchObject({ x: 400, y: 550, airborne: false });
  });

  it('ground follows taskbar side', () => {
    for (const [side, area, groundY] of [
      ['bottom', { x: -1000, y: -80, width: 1000, height: 760 }, 430],
      ['top', { x: -1000, y: -40, width: 1000, height: 760 }, 470],
      ['left', { x: -960, y: -80, width: 960, height: 800 }, 470],
      ['right', { x: -1000, y: -80, width: 960, height: 800 }, 470],
    ] as const) {
      const body = makeBody({ x: -700, workArea: { ...workArea, x: -1000 } });
      body.setWorkArea(area, side);
      expect(untilLanding(body)).toMatchObject({ x: -700, y: groundY });
    }
  });

  it('throw keeps release velocity', () => {
    const body = makeBody();
    body.release(600, -300, 100);
    expect(body.step(tick)).toMatchObject({ x: 410, y: 195.5, airborne: true });
  });

  it('bounces off side edges with 0.5 restitution', () => {
    for (const [x, vx, edge, reflected] of [
      [790, 600, 800, 795],
      [10, -600, 0, 5],
    ]) {
      const body = makeBody({ x });
      body.release(vx, 0, 0);
      expect(body.step(tick).x).toBe(edge);
      expect(body.step(tick).x).toBe(reflected);
    }
  });

  it('thrown cat stays inside work area', () => {
    const body = makeBody({
      x: -600,
      y: -30,
      workArea: { x: -960, y: -50, width: 920, height: 700 },
    });
    body.release(15_000, -8000, 0);
    for (let i = 0; i < 90; i++) {
      const { x, y } = body.step(tick);
      expect(x).toBeGreaterThanOrEqual(-960);
      expect(x + 200).toBeLessThanOrEqual(-40);
      expect(y).toBeGreaterThanOrEqual(-50);
      expect(y + 250).toBeLessThanOrEqual(650);
    }
  });

  it('landing squash scales with speed (1..4 rows)', () => {
    for (const [y, vy, rows] of [
      [549, 0, -1],
      [495, 0, -2],
      [400, 0, -3],
      [549, 1500, -4],
    ]) {
      const body = makeBody({ y });
      body.release(0, vy, 0);
      const frame = untilLanding(body);
      expect(frame.landedSpeed).toBeGreaterThan(0);
      expect(frame.deform.squashRows).toBe(rows);
    }
  });

  it('click squashes 2 rows and springs back', () => {
    const body = makeBody({ y: 550 });
    body.click(0);
    expect(body.step(0).deform.squashRows).toBe(-2);
    const rows: number[] = [];
    for (let i = 0; i < 15; i++) {
      const frame = body.step(tick);
      expect(frame).toMatchObject({ x: 400, y: 550, airborne: false });
      rows.push(frame.deform.squashRows);
    }
    expect(rows).toContain(1);
    expect(rows.at(-1)).toBe(0);
    expect(body.settled).toBe(true);
  });

  it('settles to rest within 1.5s', () => {
    const body = makeBody();
    body.release(1200, -400, 0);
    for (let i = 0; i < 90; i++) body.step(tick);
    expect(body.settled).toBe(true);
    const rest = body.step(0);
    expect(rest).toMatchObject({
      y: 550,
      airborne: false,
      deform: { squashRows: 0, shearPerRow: 0, pivotRow: 0 },
    });
    expect(body.step(100)).toEqual(rest);
  });

  it('dnd release drops in place', () => {
    const body = makeBody({ dnd: () => true });
    body.release(800, -1000, 0);
    const next = body.step(tick);
    expect(next.x).toBe(400);
    expect(next.y).toBeGreaterThan(200);
    expect(untilLanding(body)).toMatchObject({ x: 400, y: 550 });
  });
});

it('uses the last 100 ms of drag motion and drops when the pointer stops', () => {
  const samples: DragSample[] = [
    { x: 0, y: 0, at: 0 },
    { x: 50, y: 25, at: 100 },
    { x: 80, y: 40, at: 150 },
    { x: 130, y: 20, at: 220 },
  ];
  expect(dragReleaseVelocity(samples)).toEqual({ vx: 680, vy: -110 });
  expect(dragReleaseVelocity([...samples, { x: 130, y: 20, at: 400 }]))
    .toEqual({ vx: 0, vy: 0 });
});

it('holds the fall pose until actual landing, then shows the land pose', () => {
  const anim = { frames: ['f0'], ms: 100, loop: false };
  const atlas: AtlasJson = {
    image: 'big.png',
    nativeSize: { w: 1, h: 1 },
    baseline: 0,
    frames: { f0: { x: 0, y: 0, w: 1, h: 1 } },
    anims: { idle: anim, fall_0: anim, land_0: anim },
  };
  const brain = new BigCatBrain({ now: 0, atlas, fallMs: 100, landMs: 100 });
  brain.setBodyMotion(true, false, 0);
  expect(brain.update(500)).toBe('fall_0');
  brain.setBodyMotion(false, true, 500);
  expect(brain.update(500)).toBe('land_0');
  expect(brain.update(600)).toBe('idle');
});
