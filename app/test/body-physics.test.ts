import { describe, expect, it } from 'vitest';
import type { AtlasJson } from '../src/renderer/sprites/atlas.js';
import { BigCatBrain } from '../src/renderer/stage/bigcat.js';
import {
  BodyPhysics,
  DEFAULT_GRAVITY,
  DIZZY_LANDING_SPEED,
  dragReleaseVelocity,
  isDizzyLanding,
  rowShearOffset,
  type DragSample,
} from '../src/renderer/stage/body-physics.js';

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

  it('rows below the pivot shear more', () => {
    const body = makeBody();
    body.grab({ x: 43, y: 20 }, 0);
    body.drag(45, 0, tick);

    const { deform } = body.step(0);
    expect(deform.pivotRow).toBe(20);
    expect(deform.shearPerRow).toBeLessThan(0);

    const near = rowShearOffset(40, deform);
    const mid = rowShearOffset(80, deform);
    const feet = rowShearOffset(120, deform);

    expect(Number.isInteger(near)).toBe(true);
    expect(Number.isInteger(mid)).toBe(true);
    expect(Number.isInteger(feet)).toBe(true);
    expect(near).toBeLessThan(0);
    expect(Math.abs(mid)).toBeGreaterThan(Math.abs(near));
    expect(Math.abs(feet)).toBeGreaterThan(Math.abs(mid));
  });

  it('pivot row never moves', () => {
    const body = makeBody();
    body.grab({ x: 43, y: 35 }, 0);

    let sawNegative = false;
    let sawPositive = false;
    let now = 0;
    for (const dx of [60, 40, -100, -80, 0, 0, 0, 0]) {
      now += tick;
      body.drag(dx, 0, now);
      const { deform } = body.step(tick);
      if (deform.shearPerRow < 0) sawNegative = true;
      if (deform.shearPerRow > 0) sawPositive = true;
      expect(deform.pivotRow).toBe(35);
      expect(Object.is(rowShearOffset(35, deform), 0)).toBe(true);
    }
    expect(sawNegative).toBe(true);
    expect(sawPositive).toBe(true);
  });

  it('horizontal drag swings and damps out', () => {
    const body = makeBody();
    body.grab({ x: 43, y: 20 }, 0);

    // Pure vertical drag should not create horizontal swing.
    body.drag(0, -40, tick);
    expect(body.step(tick).deform.shearPerRow).toBe(0);

    // Drag right steadily so the body lags left, then stop moving.
    let now = tick;
    for (let i = 0; i < 6; i++) {
      now += tick;
      body.drag(15, 0, now);
      body.step(tick);
    }
    const atStop = body.step(0).deform.shearPerRow;
    expect(atStop).toBeLessThan(0);

    // After stopping, inertia swings past vertical and damps to rest within 1.5s.
    const shears: number[] = [];
    for (let i = 0; i < 90; i++) {
      shears.push(body.step(tick).deform.shearPerRow);
    }
    expect(Math.max(...shears)).toBeGreaterThan(0);
    expect(shears.at(-1)).toBe(0);
    expect(body.settled).toBe(true);
    expect(body.step(100).deform.shearPerRow).toBe(0);
  });

  it('interaction resets deformation', () => {
    const body = makeBody({ y: 550 });
    body.grab({ x: 43, y: 20 }, 0);
    body.drag(50, 0, tick);
    expect(body.step(0).deform.shearPerRow).not.toBe(0);

    body.reset();
    expect(body.settled).toBe(true);
    expect(body.step(0).deform).toEqual({ squashRows: 0, shearPerRow: 0, pivotRow: 0 });
    expect(body.step(tick).deform).toEqual({ squashRows: 0, shearPerRow: 0, pivotRow: 0 });

    // Also resets active click squash.
    body.click(tick);
    expect(body.step(0).deform.squashRows).toBe(-2);
    body.reset();
    expect(body.settled).toBe(true);
    expect(body.step(0).deform).toEqual({ squashRows: 0, shearPerRow: 0, pivotRow: 0 });
  });

  it('landing speed threshold matches about 200px fall', () => {
    // Continuous free fall from 200px under gravity=1800: sqrt(2 * 1800 * 200) ≈ 848.5 px/s
    const expectedFrom200 = Math.sqrt(2 * DEFAULT_GRAVITY * 200);
    expect(Math.abs(DIZZY_LANDING_SPEED - expectedFrom200)).toBeLessThan(20);

    // ground = workArea.y + workArea.height - footOffsetY = 550
    const lowFall = untilLanding(makeBody({ y: 550 - 150 }));
    expect(lowFall.landedSpeed).toBeLessThan(DIZZY_LANDING_SPEED);
    expect(isDizzyLanding(lowFall.landedSpeed)).toBe(false);

    const belowFall = untilLanding(makeBody({ y: 550 - 180 }));
    expect(belowFall.landedSpeed).toBeLessThan(DIZZY_LANDING_SPEED);
    expect(isDizzyLanding(belowFall.landedSpeed)).toBe(false);

    const highFall = untilLanding(makeBody({ y: 550 - 220 }));
    expect(highFall.landedSpeed).toBeGreaterThanOrEqual(DIZZY_LANDING_SPEED);
    expect(isDizzyLanding(highFall.landedSpeed)).toBe(true);

    // Thrown sideways into a wall from >200px still triggers based on landing speed
    const wallThrow = makeBody({ x: 750, y: 550 - 230 });
    wallThrow.release(1200, 0, 0);
    const wallLanded = untilLanding(wallThrow);
    expect(isDizzyLanding(wallLanded.landedSpeed)).toBe(true);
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
