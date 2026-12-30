import { describe, expect, it, vi } from 'vitest';
import { WALK_SPEED } from '../src/shared/walk.js';
import type { AtlasJson } from '../src/renderer/sprites/atlas.js';
import { BigCatBrain } from '../src/renderer/stage/bigcat.js';
import {
  RoamController,
  type RoamDeps,
  type RoamGeometry,
  type WalkDirection,
  type WalkResult,
} from '../src/renderer/stage/roam.js';

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function flushMicrotasks(): Promise<void> {
  return Promise.resolve().then(() => Promise.resolve());
}

function makeWalkAtlas(extraAnims: string[] = []): AtlasJson {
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
  for (const name of extraAnims) {
    anims[name] = { frames: ['f0', 'f1'], ms: 250, loop: true };
  }
  return {
    image: 'big.png',
    nativeSize: { w: 77, h: 122 },
    baseline: 121,
    frames: {
      f0: { x: 0, y: 0, w: 10, h: 10 },
      f1: { x: 10, y: 0, w: 10, h: 10 },
    },
    anims,
  };
}

function makeHarness(opts?: {
  geometry?: Partial<RoamGeometry>;
  randomValues?: number[];
}) {
  const geometry: RoamGeometry = {
    homeX: 1500,
    currentX: 1500,
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    winWidth: 200,
    scale: 2,
    ...opts?.geometry,
  };

  let randIdx = 0;
  const randomValues = opts?.randomValues ?? [0.25, 0.5];
  const random = () => {
    const val = randomValues[Math.min(randIdx, randomValues.length - 1)] ?? 0.5;
    randIdx += 1;
    return val;
  };

  const walkCalls: Array<{
    targetX: number;
    speed: number;
    deferred: Deferred<WalkResult>;
  }> = [];
  const walkDirs: Array<WalkDirection | null> = [];

  const deps: RoamDeps = {
    getGeometry: () => ({ ...geometry, workArea: { ...geometry.workArea } }),
    walkTo: vi.fn((targetX: number, speed: number) => {
      const deferred = createDeferred<WalkResult>();
      walkCalls.push({ targetX, speed, deferred });
      return deferred.promise;
    }),
    cancelWalk: vi.fn(() => {
      const last = walkCalls[walkCalls.length - 1];
      last?.deferred.resolve('cancelled');
    }),
    setHome: vi.fn(() => {
      geometry.homeX = geometry.currentX;
    }),
    setWalking: vi.fn((dir: WalkDirection | null) => {
      walkDirs.push(dir);
    }),
    onRoamStarted: vi.fn(),
    onRoamEnded: vi.fn(),
    onLinger: vi.fn(),
    random,
  };

  const controller = new RoamController(deps);
  return { controller, deps, geometry, walkCalls, walkDirs };
}

describe('RoamController', () => {
  it('goes out when wantsRoam and not dnd', () => {
    const { controller, deps, geometry, walkCalls, walkDirs } = makeHarness({
      geometry: {
        homeX: 1500,
        currentX: 1500,
        workArea: { x: 0, y: 0, width: 1920, height: 1040 },
        winWidth: 200,
        scale: 2,
      },
      randomValues: [0.1],
    });

    // Blocked while dnd is true
    controller.update(1_000, { wantsRoam: true, dnd: true, interacting: false });
    expect(controller.phase).toBe('home');
    expect(walkCalls).toHaveLength(0);

    // Blocked while interacting is true
    controller.update(2_000, { wantsRoam: true, dnd: false, interacting: true });
    expect(controller.phase).toBe('home');
    expect(walkCalls).toHaveLength(0);

    // Goes out when clear
    controller.update(3_000, { wantsRoam: true, dnd: false, interacting: false });
    expect(controller.phase).toBe('walking_out');
    expect(deps.onRoamStarted).toHaveBeenCalledTimes(1);
    expect(walkCalls).toHaveLength(1);

    const call = walkCalls[0];
    // Native speed is scaled exactly once at the window boundary.
    expect(call.speed).toBe(2 * WALK_SPEED);
    // Target stays inside workArea and within half workArea width of home
    expect(call.targetX).toBeGreaterThanOrEqual(geometry.workArea.x);
    expect(call.targetX + geometry.winWidth).toBeLessThanOrEqual(
      geometry.workArea.x + geometry.workArea.width,
    );
    expect(Math.abs(call.targetX - geometry.homeX)).toBeLessThanOrEqual(
      geometry.workArea.width / 2,
    );
    expect(call.targetX).not.toBe(geometry.homeX);
    expect(walkDirs[walkDirs.length - 1]).toBe(
      call.targetX < geometry.homeX ? 'l' : 'r',
    );
  });

  it('lingers then returns', async () => {
    // random[0] picks roam target; random[1] = 0.5 -> linger = 4000 + 0.5 * 6000 = 7000ms
    const { controller, deps, geometry, walkCalls, walkDirs } = makeHarness({
      geometry: {
        homeX: 1500,
        currentX: 1500,
        workArea: { x: 0, y: 0, width: 1920, height: 1040 },
        winWidth: 200,
        scale: 1,
      },
      randomValues: [0.0, 0.5],
    });

    controller.update(1_000, { wantsRoam: true, dnd: false, interacting: false });
    expect(controller.phase).toBe('walking_out');
    expect(walkCalls[0].speed).toBe(WALK_SPEED);

    // Arrive at outbound target
    geometry.currentX = walkCalls[0].targetX;
    controller.update(5_000, { wantsRoam: false, dnd: false, interacting: false });
    walkCalls[0].deferred.resolve('arrived');
    await flushMicrotasks();

    expect(controller.phase).toBe('lingering');
    expect(walkDirs[walkDirs.length - 1]).toBeNull();
    expect(deps.onLinger).toHaveBeenCalledTimes(1);

    // Still lingering at 5_000 + 6_999
    controller.update(11_999, { wantsRoam: false, dnd: false, interacting: false });
    expect(controller.phase).toBe('lingering');
    expect(walkCalls).toHaveLength(1);

    // At 5_000 + 7_000, starts walking home
    controller.update(12_000, { wantsRoam: false, dnd: false, interacting: false });
    expect(controller.phase).toBe('walking_home');
    expect(walkCalls).toHaveLength(2);
    expect(walkCalls[1].targetX).toBe(1500);
    expect(walkCalls[1].speed).toBe(WALK_SPEED);
    expect(walkDirs[walkDirs.length - 1]).toBe('r');

    // Arrive back home
    geometry.currentX = 1500;
    walkCalls[1].deferred.resolve('arrived');
    await flushMicrotasks();

    expect(controller.phase).toBe('home');
    expect(walkDirs[walkDirs.length - 1]).toBeNull();
    expect(deps.onRoamEnded).toHaveBeenCalledTimes(1);
    expect(deps.onRoamEnded).toHaveBeenLastCalledWith(12_000, true);
  });

  it('busy user does not send her home', async () => {
    const h = makeHarness({
      geometry: { homeX: 1400, currentX: 1400, scale: 2 },
      randomValues: [0.0, 0.5], // 7s linger
    });

    // Can start walking out even when user is busy (non-dnd)
    h.controller.update(1_000, {
      wantsRoam: true,
      dnd: false,
      busy: true,
      interacting: false,
    });
    expect(h.controller.phase).toBe('walking_out');

    // Staying busy during walking_out does not send her home
    h.geometry.currentX = 1100;
    h.controller.update(2_000, {
      wantsRoam: false,
      dnd: false,
      busy: true,
      interacting: false,
    });
    expect(h.deps.cancelWalk).not.toHaveBeenCalled();
    expect(h.controller.phase).toBe('walking_out');
    expect(h.walkCalls).toHaveLength(1);

    // Staying busy during lingering does not send her home early
    h.geometry.currentX = h.walkCalls[0].targetX;
    h.walkCalls[0].deferred.resolve('arrived');
    await flushMicrotasks();
    expect(h.controller.phase).toBe('lingering');

    h.controller.update(3_000, {
      wantsRoam: false,
      dnd: false,
      busy: true,
      interacting: false,
    });
    expect(h.controller.phase).toBe('lingering');
    expect(h.walkCalls).toHaveLength(1);
  });

  it('dnd still sends her home', async () => {
    // Case 1: dnd becomes true during walking_out -> immediately walks home
    const h1 = makeHarness({
      geometry: { homeX: 1400, currentX: 1400, scale: 2 },
      randomValues: [0.0],
    });
    h1.controller.update(1_000, { wantsRoam: true, dnd: false, busy: false, interacting: false });
    expect(h1.controller.phase).toBe('walking_out');

    h1.geometry.currentX = 1100;
    h1.controller.update(2_000, { wantsRoam: false, dnd: true, busy: false, interacting: false });
    expect(h1.deps.cancelWalk).toHaveBeenCalled();
    expect(h1.controller.phase).toBe('walking_home');
    expect(h1.walkCalls).toHaveLength(2);
    expect(h1.walkCalls[1].targetX).toBe(1400);
    expect(h1.walkDirs[h1.walkDirs.length - 1]).toBe('r');

    h1.geometry.currentX = 1400;
    h1.walkCalls[1].deferred.resolve('arrived');
    await flushMicrotasks();
    expect(h1.controller.phase).toBe('home');
    expect(h1.deps.onRoamEnded).toHaveBeenCalledTimes(1);

    // Case 2: dnd becomes true during lingering -> immediately walks home
    const h2 = makeHarness({
      geometry: { homeX: 1400, currentX: 1400, scale: 2 },
      randomValues: [0.0, 1.0], // 10s linger
    });
    h2.controller.update(1_000, { wantsRoam: true, dnd: false, busy: false, interacting: false });
    h2.geometry.currentX = h2.walkCalls[0].targetX;
    h2.walkCalls[0].deferred.resolve('arrived');
    await flushMicrotasks();
    expect(h2.controller.phase).toBe('lingering');

    h2.controller.update(2_000, { wantsRoam: false, dnd: true, busy: false, interacting: false });
    expect(h2.controller.phase).toBe('walking_home');
    expect(h2.walkCalls).toHaveLength(2);
    expect(h2.walkCalls[1].targetX).toBe(1400);

    // Case 3: interacting becomes true during lingering -> immediately walks home
    const h3 = makeHarness({
      geometry: { homeX: 1400, currentX: 1400, scale: 2 },
      randomValues: [0.0, 1.0], // 10s linger
    });
    h3.controller.update(1_000, { wantsRoam: true, dnd: false, busy: false, interacting: false });
    h3.geometry.currentX = h3.walkCalls[0].targetX;
    h3.walkCalls[0].deferred.resolve('arrived');
    await flushMicrotasks();
    expect(h3.controller.phase).toBe('lingering');

    h3.controller.update(2_000, { wantsRoam: false, dnd: false, busy: false, interacting: true });
    expect(h3.controller.phase).toBe('walking_home');
    expect(h3.walkCalls).toHaveLength(2);
    expect(h3.walkCalls[1].targetX).toBe(1400);
  });

  it('drag during roam sets new home', async () => {
    const { controller, deps, geometry, walkCalls, walkDirs } = makeHarness({
      geometry: { homeX: 1500, currentX: 1500, scale: 2 },
      randomValues: [0.0],
    });

    controller.update(1_000, { wantsRoam: true, dnd: false, interacting: false });
    expect(controller.phase).toBe('walking_out');

    // User grabs and drags pet to a new location
    controller.onDragStarted();
    expect(deps.cancelWalk).toHaveBeenCalledTimes(1);
    expect(walkDirs[walkDirs.length - 1]).toBeNull();

    // Even if update ticks while dragging, it must NOT start walking back to old home
    controller.update(1_500, {
      wantsRoam: false,
      dnd: true,
      interacting: true,
      dragging: true,
    });
    expect(walkCalls).toHaveLength(1);

    // User drops pet at x = 620 -> becomes new home, returns to 'home' phase
    geometry.currentX = 620;
    controller.onDragDropped();
    await flushMicrotasks();

    expect(deps.setHome).toHaveBeenCalledTimes(1);
    expect(geometry.homeX).toBe(620);
    expect(controller.phase).toBe('home');
    expect(walkDirs[walkDirs.length - 1]).toBeNull();
    expect(walkCalls).toHaveLength(1);
    expect(deps.onRoamEnded).toHaveBeenCalledTimes(1);
    expect(deps.onRoamEnded).toHaveBeenLastCalledWith(1_500, false);
  });
});

describe('BigCatBrain walking animation', () => {
  it('walking anim falls back to idle without walk art', () => {
    const noWalkAtlas = makeWalkAtlas();
    const fallbackBrain = new BigCatBrain({ now: 0, atlas: noWalkAtlas });

    fallbackBrain.setWalking('l', 100);
    expect(fallbackBrain.update(100)).toBe('idle');
    fallbackBrain.setWalking('r', 200);
    expect(fallbackBrain.update(200)).toBe('idle');

    // Also falls back cleanly when atlas is omitted
    const atlaslessBrain = new BigCatBrain({ now: 0 });
    atlaslessBrain.setWalking('l', 100);
    expect(atlaslessBrain.update(100)).toBe('idle');

    // Plays walk_l / walk_r when present in atlas
    const walkAtlas = makeWalkAtlas(['walk_l', 'walk_r']);
    const walkBrain = new BigCatBrain({ now: 0, atlas: walkAtlas });

    walkBrain.setWalking('l', 100);
    expect(walkBrain.update(100)).toBe('walk_l');
    walkBrain.setWalking('r', 200);
    expect(walkBrain.update(200)).toBe('walk_r');

    // Interaction (e.g. listening) overrides walking animation
    walkBrain.setListening(true, 300);
    expect(walkBrain.update(300)).toBe('listen');
    walkBrain.setListening(false, 400);
    expect(walkBrain.update(400)).toBe('walk_r');

    // Clearing walking returns to idle
    walkBrain.setWalking(null, 500);
    expect(walkBrain.update(500)).toBe('idle');
  });
});

describe('petting retreat',()=>{
  const busy={wantsRoam:false,dnd:false,interacting:true};
  it('leaves on the free side despite the original press, rests, then returns home',async()=>{
    const {controller:c,geometry:g,walkCalls}=makeHarness({geometry:{currentX:1710,homeX:1710}});
    c.leaveAfterPet(100,1);
    c.update(200,busy);
    expect(c.phase).toBe('walking_out');
    expect(walkCalls[0].targetX).toBe(1550);
    g.currentX=1550;
    walkCalls[0].deferred.resolve('arrived');
    await flushMicrotasks();
    expect(c.restSide).toBe(-1);
    c.update(3401,busy);
    expect(c.phase).toBe('walking_home');
    expect(walkCalls[1].targetX).toBe(1710);
    walkCalls[1].deferred.resolve('arrived');
    await flushMicrotasks();
    expect(c.phase).toBe('home');
  });

  it.each([true,false])('turns in place with blocked motion or no room (%s)',blocked=>{
    const {controller:c,walkCalls}=makeHarness({geometry:blocked?{}:{winWidth:1920}});
    c.leaveAfterPet(0,1,blocked);
    expect(c.restSide).toBe(1);
    c.update(1000,{...busy,dnd:true});
    expect(c.restSide).toBe(1);
    c.update(3300,busy);
    expect(c.restSide).toBe(0);
    expect(walkCalls).toHaveLength(0);
  });

  it('cancels the outbound trip if picked up and ignores stale arrival',async()=>{
    const {controller:c,deps,walkCalls}=makeHarness();
    c.leaveAfterPet(0,-1);
    c.onDragStarted();
    c.onDragDropped();
    await flushMicrotasks();
    expect(deps.cancelWalk).toHaveBeenCalledOnce();
    expect(c.phase).toBe('home');
    expect(c.restSide).toBe(0);
    expect(walkCalls).toHaveLength(1);
  });
});
