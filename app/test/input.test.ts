import { describe, expect, it, vi } from 'vitest';
import type { PetZone, PetZoneRect } from '../src/renderer/sprites/atlas.js';
import { BigCatBrain } from '../src/renderer/stage/bigcat.js';
import {
  classifyPointerDown,
  resolveRubSide,
  RubSession,
  type RubTarget,
} from '../src/renderer/stage/input.js';
import type { RubSide } from '../src/renderer/stage/rub-anims.js';

const ZONES: PetZoneRect[] = [
  { zone: 'ear', x: 17, y: 12, w: 13, h: 15 },
  { zone: 'ear', x: 55, y: 12, w: 14, h: 15 },
  { zone: 'chin', x: 32, y: 58, w: 24, h: 6 },
  { zone: 'face', x: 29, y: 39, w: 30, h: 19 },
  { zone: 'head_l', x: 9, y: 1, w: 23, h: 38 },
  { zone: 'head_m', x: 32, y: 1, w: 23, h: 38 },
  { zone: 'head_r', x: 55, y: 1, w: 23, h: 38 },
  { zone: 'belly', x: 35, y: 73, w: 20, h: 11 },
  { zone: 'tail', x: 60, y: 96, w: 23, h: 21 },
];

function makeSpyTarget(): RubTarget & {
  rubStart: ReturnType<typeof vi.fn<(now: number, zone: PetZone, side?: RubSide) => void>>;
  rubStroke: ReturnType<typeof vi.fn<(now: number, zone: PetZone, side?: RubSide) => void>>;
  rubEnd: ReturnType<typeof vi.fn<(now: number) => void>>;
} {
  return {
    rubStart: vi.fn(),
    rubStroke: vi.fn(),
    rubEnd: vi.fn(),
  };
}

describe('classifyPointerDown', () => {
  it('classifies middle button on big or mini cat as drag', () => {
    expect(classifyPointerDown(1, false, 'big')).toBe('drag');
    expect(classifyPointerDown(1, true, 'big')).toBe('drag');
    expect(classifyPointerDown(1, false, 'mini-1')).toBe('drag');
    expect(classifyPointerDown(1, true, 'mini-1')).toBe('drag');
  });

  it('classifies Alt+left button on big or mini cat as drag', () => {
    expect(classifyPointerDown(0, true, 'big')).toBe('drag');
    expect(classifyPointerDown(0, true, 'mini-1')).toBe('drag');
  });

  it('classifies plain left button on big as rub and on mini as mini-click', () => {
    expect(classifyPointerDown(0, false, 'big')).toBe('rub');
    expect(classifyPointerDown(0, false, 'mini-1')).toBe('mini-click');
  });

  it('returns null on miss or unsupported mouse buttons', () => {
    expect(classifyPointerDown(0, false, null)).toBeNull();
    expect(classifyPointerDown(0, true, null)).toBeNull();
    expect(classifyPointerDown(1, false, null)).toBeNull();
    expect(classifyPointerDown(1, true, null)).toBeNull();
    expect(classifyPointerDown(2, false, null)).toBeNull();

    expect(classifyPointerDown(2, false, 'big')).toBeNull();
    expect(classifyPointerDown(2, true, 'big')).toBeNull();
    expect(classifyPointerDown(2, false, 'mini-1')).toBeNull();
    expect(classifyPointerDown(2, true, 'mini-1')).toBeNull();
    expect(classifyPointerDown(3, false, 'big')).toBeNull();
    expect(classifyPointerDown(4, false, 'mini-1')).toBeNull();
  });
});

describe('resolveRubSide', () => {
  it('maps head_l, head_r, and face halves to l/r and leaves other zones undefined', () => {
    expect(resolveRubSide(ZONES, 'head_l', 15)).toBe('l');
    expect(resolveRubSide(ZONES, 'head_r', 70)).toBe('r');
    // face rect: x=29, w=30 -> midpoint = 44
    expect(resolveRubSide(ZONES, 'face', 30)).toBe('l');
    expect(resolveRubSide(ZONES, 'face', 43.9)).toBe('l');
    expect(resolveRubSide(ZONES, 'face', 44)).toBe('r');
    expect(resolveRubSide(ZONES, 'face', 55)).toBe('r');

    expect(resolveRubSide(ZONES, 'head_m', 40)).toBeUndefined();
    expect(resolveRubSide(ZONES, 'chin', 40)).toBeUndefined();
    expect(resolveRubSide(ZONES, 'ear', 20)).toBeUndefined();
    expect(resolveRubSide(ZONES, 'belly', 40)).toBeUndefined();
    expect(resolveRubSide(ZONES, 'tail', 70)).toBeUndefined();
    expect(resolveRubSide(ZONES, 'body', 10)).toBeUndefined();
  });
});

describe('RubSession', () => {
  it('cancel ends rub', () => {
    const spy = makeSpyTarget();
    const session = new RubSession(spy, ZONES);

    session.start(1, 100, 40, 45, 200, 200);
    expect(session.isActive).toBe(true);
    expect(spy.rubStart).toHaveBeenCalledWith(100, 'face', 'l');

    const cancelled = session.cancel(250, 1);
    expect(cancelled).toBe(true);
    expect(session.isActive).toBe(false);
    expect(spy.rubStroke).not.toHaveBeenCalled();
    expect(spy.rubEnd).toHaveBeenCalledTimes(1);
    expect(spy.rubEnd).toHaveBeenCalledWith(250);

    // Subsequent cancel/move/end are no-ops
    expect(session.cancel(300, 1)).toBe(false);
    expect(session.move(1, 320, 45, 45, 210, 200)).toBeNull();
    expect(session.end(1, 350, 45, 45, 210, 200)).toBeNull();

    // Integration with real BigCatBrain: patience begins recovering after cancel
    const brain = new BigCatBrain({ now: 0 });
    const brainSession = new RubSession(brain, ZONES);
    brainSession.start(7, 100, 70, 105, 300, 300); // tail
    brainSession.move(7, 150, 74, 105, 308, 300);
    brainSession.move(7, 200, 73, 105, 306, 300); // reversal -> 1 tail stroke (-1.5 -> 8.5)
    expect(brain.patience).toBe(8.5);
    expect(brain.rubZone).toBe('tail');

    brainSession.cancel(250, 7);
    expect(brain.rubZone).toBeNull();
    // 1000 ms cooldown -> at 1250 still 8.5; at 1750 (+0.5s * 2/s = +1) -> 9.5
    brain.update(1250);
    expect(brain.patience).toBe(8.5);
    brain.update(1750);
    expect(brain.patience).toBe(9.5);
  });

  it('synthesizes one rubStroke on tap without drag before rubEnd', () => {
    const spy = makeSpyTarget();
    const session = new RubSession(spy, ZONES);

    const startZone = session.start(2, 100, 40, 60, 100, 100);
    expect(startZone).toBe('chin');
    // Tiny jitter <= DRAG_THRESHOLD_PX (4px)
    const moveRes = session.move(2, 120, 40.5, 60, 101, 100);
    expect(moveRes).toEqual({ stroked: false, zone: 'chin' });

    const endZone = session.end(2, 150, 40.5, 60, 101, 100);
    expect(endZone).toBe('chin');
    expect(session.isActive).toBe(false);
    expect(spy.rubStart).toHaveBeenCalledWith(100, 'chin', undefined);
    expect(spy.rubStroke).toHaveBeenCalledTimes(1);
    expect(spy.rubStroke).toHaveBeenCalledWith(150, 'chin', undefined);
    expect(spy.rubEnd).toHaveBeenCalledWith(150);
  });

  it('triggers rubStroke on move with sticky zone and face/head side, without extra tap stroke on end', () => {
    const spy = makeSpyTarget();
    const session = new RubSession(spy, ZONES);

    // Start on right half of face (x=47, y=45; face rect x=29..59, midpoint=44)
    expect(session.start(3, 100, 47, 45, 200, 200)).toBe('face');
    expect(spy.rubStart).toHaveBeenCalledWith(100, 'face', 'r');

    // Move straight right to x=59.5 (+12.5px -> stroke; outside face [29, 59) by < 1px -> sticky keeps 'face')
    expect(session.move(3, 140, 59.5, 45, 225, 200)).toEqual({
      stroked: true,
      zone: 'face',
    });
    expect(spy.rubStroke).toHaveBeenLastCalledWith(140, 'face', 'r');

    // Move straight left across face to left half (x=40, -19.5px >= 12px -> stroke on face left)
    expect(session.move(3, 300, 40, 45, 186, 200)).toEqual({
      stroked: true,
      zone: 'face',
    });
    expect(spy.rubStroke).toHaveBeenLastCalledWith(300, 'face', 'l');

    // Move >= 2px outside face into head_l (x=12, y=20)
    expect(session.move(3, 460, 12, 20, 130, 150)).toEqual({
      stroked: true,
      zone: 'head_l',
    });
    expect(spy.rubStroke).toHaveBeenLastCalledWith(460, 'head_l', 'l');

    // Release after moving -> should NOT add an extra tap rubStroke
    const strokeCountBeforeEnd = spy.rubStroke.mock.calls.length;
    expect(session.end(3, 500, 12, 20, 116, 150)).toBe('head_l');
    expect(spy.rubStroke).toHaveBeenCalledTimes(strokeCountBeforeEnd);
    expect(spy.rubEnd).toHaveBeenCalledWith(500);
  });

  it('ignores move, end, and cancel for unrelated pointer ids', () => {
    const spy = makeSpyTarget();
    const session = new RubSession(spy, ZONES);

    session.start(5, 100, 40, 60, 100, 100);
    expect(session.move(99, 120, 55, 60, 130, 100)).toBeNull();
    expect(session.end(99, 130, 55, 60, 130, 100)).toBeNull();
    expect(session.cancel(140, 99)).toBe(false);
    expect(session.isActive).toBe(true);
    expect(spy.rubEnd).not.toHaveBeenCalled();

    expect(session.cancel(150, 5)).toBe(true);
    expect(session.isActive).toBe(false);
    expect(spy.rubEnd).toHaveBeenCalledWith(150);
  });
});
