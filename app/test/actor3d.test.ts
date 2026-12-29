// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import {
  ACTOR_BASELINE,
  ACTOR_CENTER_X,
  ACTOR_IDLE_INTERVAL_MS,
  ACTOR_NATIVE_H,
  ACTOR_NATIVE_W,
  ACTOR_PET_SESSION_GRACE_MS,
  ACTOR_STRIDE_DOTS,
  ACTOR_TILT_EASE_MS,
  ACTOR_TILT_HOLD_MAX_MS,
  ACTOR_TILT_HOLD_MIN_MS,
  ACTOR_TILT_MAX_DEG,
  ACTOR_TILT_MIN_DEG,
  ACTOR_URGENT_INTERVAL_MS,
  ACTOR_WALK_INTERVAL_MS,
  Actor3dController,
  applyYawSignToTilt,
  bigNativeToActor,
  buildActorPose,
  computeActorAlignment,
  computeActorGazeAngles,
  computeActorStagePad,
  isActor3dSupportedAnim,
  mapLightStateToActorLight,
  quantizeActorPose,
  roundTiltDeg,
  snapAngleDeg,
} from '../src/renderer/actor/controller.js';
import {
  ACTOR_MOVE_NAMES,
  computeMoveStrength,
  computeSitDropDots,
  DEFAULT_ACTOR_MOODS,
  DEFAULT_ACTOR_PX,
  evaluateActorMove,
  evaluateStep2Move,
  getActorMoveSpec,
  getStep2MoveSpec,
  isActorMove,
  isStep2Move,
  isStep3Move,
  resolveMoodIndex,
  SIT_FLOOR_DROP_DOTS,
  SIT_THIGH_HEIGHT_M,
  SIT_VIEW_YAW_DEG,
  sitThighHeightDots,
  STEP2_MOVE_NAMES,
  STEP3_MOVE_NAMES,
} from '../src/renderer/actor/moves-ext.js';
import { Actor3dRuntime } from '../src/renderer/actor/runtime.js';
import type { ActorFrameInstance, ActorLight, ActorPose } from '../src/renderer/actor/types.js';
import type { LightState } from '../src/renderer/pixelfx/lighting.js';
import type { AtlasJson } from '../src/renderer/sprites/atlas.js';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BigCatBrain } from '../src/renderer/stage/bigcat.js';
import { listAllAtlasAnims } from '../src/renderer/sprites/variants.js';
import type { StagePad } from '../src/renderer/stage/layout.js';
import { buildContextMenuModel } from '../src/renderer/ui/context-menu.js';
import { BRAIN_MODEL_HYDROGEN } from '../src/shared/config.js';

// The local atlas is optional in a clean placeholder-only checkout.
const neonPath = resolve(import.meta.dirname, '../src/renderer/sprites/neon/big.json');
const neon: AtlasJson | null = existsSync(neonPath) ? JSON.parse(readFileSync(neonPath, 'utf8')) : null;

const OFF_LIGHT: LightState = { mode: 'off', hour: 12 };
const NEON_SIZE = { w: 89, h: 130 };
const NEON_BASELINE = 129;

function makeFakeImageData(w = ACTOR_NATIVE_W, h = ACTOR_NATIVE_H): ImageData {
  return {
    width: w,
    height: h,
    data: new Uint8ClampedArray(w * h * 4),
    colorSpace: 'srgb',
  } as ImageData;
}

function makeMockFrame(): {
  frame: Pick<ActorFrameInstance, 'draw'>;
  calls: { pose: ActorPose; light: ActorLight | undefined }[];
} {
  const img = makeFakeImageData();
  const calls: { pose: ActorPose; light: ActorLight | undefined }[] = [];
  const frame: Pick<ActorFrameInstance, 'draw'> = {
    draw: vi.fn((pose: ActorPose, light?: ActorLight) => {
      calls.push({ pose: { ...pose }, light });
      return img;
    }),
  };
  return { frame, calls };
}

it('keeps the original 2D fallback alongside the requested cheek pose until the reaction ends', () => {
  const brain = new BigCatBrain({ now: 0, atlas: { anims: { rub_head_r_0: {} } } as unknown as AtlasJson });
  brain.rubStart(0, 'face', 'r');
  expect(brain.update(0)).toBe('rub_head_r_0');
  expect(brain.preferredRubPose).toBe('rub_face_r_0');
  brain.rubStroke(40, 'face', 'r');
  brain.rubEnd(70);
  expect(brain.update(80)).toBe('rub_head_r_0');
  expect(brain.preferredRubPose).toBe('rub_face_r_0');
  brain.update(5000);
  expect(brain.preferredRubPose).toBeNull();
});

describe('actor3d toggle and fallback behavior', () => {
  it('keeps stage pad completely unchanged when actor3d toggle is off', () => {
    const basePad: StagePad = { x: 8, top: 8, bottom: 4 };
    const offPad = computeActorStagePad(basePad, { w: 77, h: 122 }, 120, false);
    expect(offPad).toBe(basePad);
  });

  it.skipIf(!neon)('supports every sprite and puppet animation from the local neon atlas', () => {
    const anims = listAllAtlasAnims(neon!);
    expect(anims.length).toBeGreaterThanOrEqual(40);
    for (const { name } of anims) expect(isActor3dSupportedAnim(name), name).toBe(true);
  });

  it('accepts all Step 1 + Step 2 + Step 3 animations', () => {
    const supported = [
      'idle',
      'idle_blink',
      'idle_ear_twitch',
      'idle_tail_flick',
      'walk_l',
      'walk_r',
      'gaze_l',
      'gaze_r',
      'gaze_u',
      'gaze_d',
      'gaze_ul',
      'gaze_dr',
      ...ACTOR_MOVE_NAMES,
    ];
    for (const anim of supported) {
      expect(isActor3dSupportedAnim(anim), anim).toBe(true);
    }

    const fallback = ['clap', 'unknown_custom_anim'];
    for (const anim of fallback) {
      expect(isActor3dSupportedAnim(anim), anim).toBe(false);
    }
  });

  it('runtime falls back immediately on unsupported anims without triggering loader', () => {
    const runtime = new Actor3dRuntime();
    const fakeCtx = {} as CanvasRenderingContext2D;
    const align = computeActorAlignment(NEON_SIZE, NEON_BASELINE);

    const drawn = runtime.draw({
      ctx: fakeCtx,
      x: 0,
      y: 0,
      scale: 2,
      alignment: align,
      bodyDeform: { squashRows: 0, shearPerRow: 0, pivotRow: 0 },
      now: 100,
      anim: 'unknown_custom_anim',
      reducedMotion: false,
      cursor: null,
      light: OFF_LIGHT,
      bigNativeSize: NEON_SIZE,
      bigLightPad: { x: 20, top: 0 },
    });

    expect(drawn).toBe(false);
    expect(runtime.state).toBe('idle');
    expect(runtime.has(44, 100, align)).toBeNull();
  });

  it('logs an error and falls back to 2D atlas when actor.json is missing', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const runtime = new Actor3dRuntime(undefined, {
        loadActorData: async () => null,
      });
      const fakeCtx = {} as CanvasRenderingContext2D;
      const align = computeActorAlignment(NEON_SIZE, NEON_BASELINE);

      // First draw triggers async load and falls back to 2D while loading
      const firstDrawn = runtime.draw({
        ctx: fakeCtx,
        x: 0,
        y: 0,
        scale: 2,
        alignment: align,
        bodyDeform: { squashRows: 0, shearPerRow: 0, pivotRow: 0 },
        now: 100,
        anim: 'idle',
        reducedMotion: false,
        cursor: null,
        light: OFF_LIGHT,
        bigNativeSize: NEON_SIZE,
        bigLightPad: { x: 20, top: 0 },
      });
      expect(firstDrawn).toBe(false);

      const ready = await runtime.whenReady();
      expect(ready).toBe(false);
      expect(runtime.state).toBe('failed');
      expect(runtime.errorMessage).toContain('actor.json');
      expect(errSpy).toHaveBeenCalledTimes(1);
      expect(String(errSpy.mock.calls[0]?.[0] ?? '')).toContain('falling back to 2D atlas');

      // Subsequent draws keep falling back cleanly without throwing or re-logging
      const secondDrawn = runtime.draw({
        ctx: fakeCtx,
        x: 0,
        y: 0,
        scale: 2,
        alignment: align,
        bodyDeform: { squashRows: 0, shearPerRow: 0, pivotRow: 0 },
        now: 200,
        anim: 'idle',
        reducedMotion: false,
        cursor: null,
        light: OFF_LIGHT,
        bigNativeSize: NEON_SIZE,
        bigLightPad: { x: 20, top: 0 },
      });
      expect(secondDrawn).toBe(false);
      expect(runtime.has(44, 100, align)).toBeNull();
      expect(errSpy).toHaveBeenCalledTimes(1);
    } finally {
      errSpy.mockRestore();
    }
  });

  it('context menu shows 3D 实时渲染 unchecked when off and checked when on', () => {
    const offModel = buildContextMenuModel({
      visible: true,
      scale: 2,
      brainModel: BRAIN_MODEL_HYDROGEN,
      screenWatch: 'peek',
      lighting: 'time',
      soundVolume: 0.5,
      soundMuted: false,
      actor3d: false,
    });
    expect(offModel).toContainEqual(
      expect.objectContaining({
        id: 'actor3d',
        label: '3D 实时渲染',
        action: 'setActor3d:true',
        checked: false,
      }),
    );

    const onModel = buildContextMenuModel({
      visible: true,
      scale: 2,
      brainModel: BRAIN_MODEL_HYDROGEN,
      screenWatch: 'peek',
      lighting: 'time',
      soundVolume: 0.5,
      soundMuted: false,
      actor3d: true,
    });
    expect(onModel).toContainEqual(
      expect.objectContaining({
        id: 'actor3d',
        label: '3D 实时渲染',
        action: 'setActor3d:false',
        checked: true,
      }),
    );
  });
});

describe('actor3d angle and heading snapping', () => {
  it('snaps arbitrary degrees to nearest 7.5° step without -0', () => {
    expect(snapAngleDeg(0)).toBe(0);
    expect(Object.is(snapAngleDeg(-0.1), -0)).toBe(false);
    expect(snapAngleDeg(-0.1)).toBe(0);
    expect(snapAngleDeg(3.74)).toBe(0);
    expect(snapAngleDeg(3.76)).toBe(7.5);
    expect(snapAngleDeg(11)).toBe(7.5);
    expect(snapAngleDeg(12)).toBe(15);
    expect(snapAngleDeg(-29)).toBe(-30);
    expect(snapAngleDeg(90)).toBe(90);
    expect(snapAngleDeg(-90)).toBe(-90);
    expect(snapAngleDeg(Number.NaN)).toBe(0);
  });

  it('maps gaze cursor to snapped look (±38° max -> ±37.5°) and pitch (±15°)', () => {
    const left = computeActorGazeAngles({ x: -80, y: 40 }, 'gaze_l');
    expect(left.lookDeg).toBeLessThan(0);
    expect(Math.abs(left.lookDeg)).toBeLessThanOrEqual(38);
    expect(Math.abs(left.lookDeg % 7.5)).toBe(0);
    expect(left.pitchDeg).toBe(0);

    const right = computeActorGazeAngles({ x: 200, y: 40 }, 'gaze_r');
    expect(right.lookDeg).toBe(37.5);
    expect(right.pitchDeg).toBe(0);

    const upRight = computeActorGazeAngles({ x: 94, y: -30 }, 'gaze_ur');
    expect(upRight.lookDeg).toBeGreaterThan(0);
    expect(upRight.pitchDeg).toBeLessThan(0);
    expect(upRight.pitchDeg).toBeGreaterThanOrEqual(-15);

    const downLeft = computeActorGazeAngles({ x: -10, y: 120 }, 'gaze_dl');
    expect(downLeft.lookDeg).toBeLessThan(0);
    expect(downLeft.pitchDeg).toBeGreaterThan(0);
    expect(downLeft.pitchDeg).toBeLessThanOrEqual(15);

    // Null cursor falls back to anim direction
    expect(computeActorGazeAngles(null, 'gaze_l')).toEqual({ lookDeg: -30, pitchDeg: 0 });
    expect(computeActorGazeAngles(null, 'gaze_r')).toEqual({ lookDeg: 30, pitchDeg: 0 });
  });

  it('quantizes yaw and look to 7.5° steps in pose output', () => {
    const q = quantizeActorPose({
      t: 0.123,
      yawDeg: 43,
      lookDeg: -39,
      pitchDeg: 14,
      walk: 0,
      stride: 0.5,
      eye: 0,
      mood: 0,
      side: 0.2,
      back: -0.3,
      flare: 0,
      light: undefined,
    });
    expect(q.yawDeg).toBe(45);
    expect(q.lookDeg).toBe(-37.5);
    expect(q.pitchDeg).toBe(15);
    expect(q.stride).toBe(0);
    expect(q.side).toBe(0);
    expect(q.back).toBe(0);
  });
});

describe('actor3d frame-rate throttling and pose caching', () => {
  it('never redraws when quantized pose parameters stay identical', () => {
    const ctrl = new Actor3dController({ random: () => 0.99 });
    const { frame } = makeMockFrame();

    const first = ctrl.render(frame, {
      now: 0,
      anim: 'idle',
      reducedMotion: true,
      cursor: null,
      light: OFF_LIGHT,
      bigNativeSize: NEON_SIZE,
      bigLightPad: { x: 20, top: 0 },
    });
    expect(first.redrawn).toBe(true);
    expect(ctrl.totalDrawCalls).toBe(1);

    for (let t = 16; t <= 2000; t += 16) {
      const res = ctrl.render(frame, {
        now: t,
        anim: 'idle',
        reducedMotion: true,
        cursor: null,
        light: OFF_LIGHT,
        bigNativeSize: NEON_SIZE,
        bigLightPad: { x: 20, top: 0 },
      });
      expect(res.redrawn).toBe(false);
    }
    expect(ctrl.totalDrawCalls).toBe(1);
  });

  it('reuses rounded idle phases between 30 Hz opportunities', () => {
    const ctrl = new Actor3dController({ random: () => 0.99 });
    const { frame } = makeMockFrame();

    // Simulate 60fps frames for 1 second (1000 ms)
    for (let t = 0; t <= 1000; t += 16.6667) {
      ctrl.render(frame, {
        now: t,
        anim: 'idle',
        reducedMotion: false,
        cursor: null,
        light: OFF_LIGHT,
        bigNativeSize: NEON_SIZE,
        bigLightPad: { x: 20, top: 0 },
      });
    }

    expect(ctrl.totalDrawCalls).toBe(6);
  });

  it('retains both ear flicks on the quiet cycle and leaves interactions uncached', () => {
    const ctrl = new Actor3dController({random:()=>.99});
    const {frame,calls}=makeMockFrame();
    const input={anim:'idle',reducedMotion:false,cursor:null,light:OFF_LIGHT,
      bigNativeSize:NEON_SIZE,bigLightPad:{x:20,top:0}};
    for(let i=0;i<48;i++)ctrl.render(frame,{...input,now:i*1000/15});
    const phases=calls.map(c=>c.pose.t!);
    expect(phases.filter(t=>t>.56&&t<.60)).toHaveLength(1);
    expect(phases.filter(t=>t>.66&&t<.70)).toHaveLength(1);
    expect(calls[0].pose.loopKey).toBeTruthy();
    ctrl.render(frame,{...input,now:3200,anim:'walk_l',walkDeltaNative:1});
    expect(calls.at(-1)!.pose.loopKey).toBeUndefined();
  });

  it('throttles walking to 60 fps and advances stride by distance / 84 dots', () => {
    const ctrl = new Actor3dController({ random: () => 0.99 });
    const { frame, calls } = makeMockFrame();

    // First frame starts walking right at yaw = +90°
    ctrl.render(frame, {
      now: 0,
      anim: 'walk_r',
      reducedMotion: false,
      cursor: null,
      light: OFF_LIGHT,
      bigNativeSize: NEON_SIZE,
      bigLightPad: { x: 20, top: 0 },
      walkDeltaNative: 0,
    });
    expect(calls[0].pose.walk).toBe(1);
    expect(calls[0].pose.yaw).toBeCloseTo(Math.PI / 2, 5);
    expect(calls[0].pose.stride).toBe(0);

    // Advance 42 native dots (= 0.5 stride cycle) over 1000 ms at ~60fps
    const steps = 60;
    const dt = 1000 / steps;
    const deltaPerStep = (ACTOR_STRIDE_DOTS / 2) / steps;
    for (let i = 1; i <= steps; i++) {
      ctrl.render(frame, {
        now: i * dt,
        anim: 'walk_r',
        reducedMotion: false,
        cursor: null,
        light: OFF_LIGHT,
        bigNativeSize: NEON_SIZE,
        bigLightPad: { x: 20, top: 0 },
        walkDeltaNative: deltaPerStep,
      });
    }

    expect(ctrl.totalDrawCalls).toBe(61);
    expect(calls[calls.length - 1].pose.stride).toBeCloseTo(0.5, 1);
  });

  it('redraws urgent eye or gaze changes on the next active frame', () => {
    const ctrl = new Actor3dController({ random: () => 0.99 });
    const { frame, calls } = makeMockFrame();

    ctrl.render(frame, {
      now: 0,
      anim: 'idle',
      reducedMotion: false,
      cursor: null,
      light: OFF_LIGHT,
      bigNativeSize: NEON_SIZE,
      bigLightPad: { x: 20, top: 0 },
    });
    expect(calls.length).toBe(1);

    // 10 ms later: even an urgent blink waits for the next frame
    const tooEarly = ctrl.render(frame, {
      now: 10,
      anim: 'idle_blink',
      reducedMotion: false,
      cursor: null,
      light: OFF_LIGHT,
      bigNativeSize: NEON_SIZE,
      bigLightPad: { x: 20, top: 0 },
    });
    expect(tooEarly.redrawn).toBe(false);

    // After one active interval the blink redraws immediately
    const onTime = ctrl.render(frame, {
      now: ACTOR_URGENT_INTERVAL_MS + 2,
      anim: 'idle_blink',
      reducedMotion: false,
      cursor: null,
      light: OFF_LIGHT,
      bigNativeSize: NEON_SIZE,
      bigLightPad: { x: 20, top: 0 },
    });
    expect(onTime.redrawn).toBe(true);
    expect(calls[calls.length - 1].pose.eye).toBe(1);
    expect(ACTOR_WALK_INTERVAL_MS).toBe(1000/60);
    expect(ACTOR_IDLE_INTERVAL_MS).toBe(1000/30);
  });
});

describe('actor3d alignment offset calculation', () => {
  it('places old and new feet on the exact same screen row across atlases and scales', () => {
    const cases = [
      { name: 'neon (89x130, baseline 129)', w: 89, h: 130, baseline: 129, basePad: { x: 20, top: 8, bottom: 4 } },
      { name: 'classic (87x130, baseline 129)', w: 87, h: 130, baseline: 129, basePad: { x: 20, top: 8, bottom: 4 } },
      { name: 'placeholder (77x122, baseline 120)', w: 77, h: 122, baseline: 120, basePad: { x: 8, top: 8, bottom: 4 } },
    ];

    for (const c of cases) {
      const align = computeActorAlignment({ w: c.w, h: c.h }, c.baseline);
      const padOn = computeActorStagePad(c.basePad, { w: c.w, h: c.h }, c.baseline, true);

      // 128x144 canvas fits inside stage without clipping on any edge
      expect(padOn.x + align.offsetX, `${c.name} left`).toBeGreaterThanOrEqual(0);
      expect(padOn.top + align.offsetY, `${c.name} top`).toBeGreaterThanOrEqual(0);
      expect(align.offsetX + ACTOR_NATIVE_W, `${c.name} right`).toBeLessThanOrEqual(c.w + padOn.x);
      expect(align.offsetY + ACTOR_NATIVE_H, `${c.name} bottom`).toBeLessThanOrEqual(c.h + padOn.bottom);

      for (const scale of [1, 2, 3, 4] as const) {
        const stageOffsetY = 24 * scale;
        const bigDrawY = Math.round(stageOffsetY + padOn.top * scale);
        const oldFootScreenY = bigDrawY + c.baseline * scale;
        const actorTopScreenY = Math.round(bigDrawY + align.offsetY * scale);
        const newFootScreenY = actorTopScreenY + ACTOR_BASELINE * scale;
        expect(newFootScreenY, `${c.name} @ ${scale}x`).toBe(oldFootScreenY);
      }

      // Hit-test mapping aligns Big Cat foot center to Actor foot center (64, 141)
      const mappedFoot = bigNativeToActor(Math.floor(c.w / 2), c.baseline, align);
      expect(mappedFoot).toEqual({ x: ACTOR_CENTER_X, y: ACTOR_BASELINE });
    }
  });

  it('produces exact expected offsets for neon big.json (89x130, baseline 129)', () => {
    const align = computeActorAlignment(NEON_SIZE, NEON_BASELINE);
    expect(align.offsetX).toBe(-20);
    expect(align.offsetY).toBe(-12);

    const padOn = computeActorStagePad({ x: 20, top: 8, bottom: 4 }, NEON_SIZE, NEON_BASELINE, true);
    expect(padOn).toEqual({ x: 20, top: 12, bottom: 4 });
  });
});

describe('actor3d lighting mapping', () => {
  it('returns undefined when lighting is off or daytime in time mode', () => {
    expect(mapLightStateToActorLight({ mode: 'off', hour: 22 }, NEON_SIZE)).toBeUndefined();
    expect(mapLightStateToActorLight({ mode: 'time', hour: 12 }, NEON_SIZE)).toBeUndefined();
  });

  it('returns dusk and night lights in time mode', () => {
    const dusk = mapLightStateToActorLight({ mode: 'time', hour: 18 }, NEON_SIZE);
    expect(dusk).toBeDefined();
    expect(dusk!.ambient).toBeGreaterThan(0);
    expect(dusk!.key).toBeGreaterThan(0);

    const night = mapLightStateToActorLight({ mode: 'time', hour: 23 }, NEON_SIZE);
    expect(night).toBeDefined();
    expect(night!.key).toBeLessThan(dusk!.key);
  });

  it('maps mouse light direction into [right, up, towardViewer]', () => {
    const topRight = mapLightStateToActorLight(
      { mode: 'mouse', hour: 12, mouse: { x: 120, y: 10 } },
      NEON_SIZE,
      { x: 20, top: 0 },
    );
    expect(topRight).toBeDefined();
    expect(topRight!.dir[0]).toBeGreaterThan(0); // right
    expect(topRight!.dir[1]).toBeGreaterThan(0); // up (screen Y inverted)
    expect(topRight!.dir[2]).toBeGreaterThan(0); // toward viewer

    const bottomLeft = mapLightStateToActorLight(
      { mode: 'mouse', hour: 12, mouse: { x: 10, y: 130 } },
      NEON_SIZE,
      { x: 20, top: 0 },
    );
    expect(bottomLeft).toBeDefined();
    expect(bottomLeft!.dir[0]).toBeLessThan(0); // left
    expect(bottomLeft!.dir[1]).toBeLessThan(0); // down
  });
});

describe('actor3d random idle head tilt', () => {
  it('rounds tilt to whole integer degrees without -0 and flips sign when yaw is mirrored', () => {
    expect(roundTiltDeg(0)).toBe(0);
    expect(Object.is(roundTiltDeg(-0.2), -0)).toBe(false);
    expect(roundTiltDeg(-0.2)).toBe(0);
    expect(roundTiltDeg(4.4)).toBe(4);
    expect(roundTiltDeg(4.6)).toBe(5);
    expect(roundTiltDeg(-5.4)).toBe(-5);
    expect(roundTiltDeg(Number.NaN)).toBe(0);

    // Front-facing yaw keeps sign; yaw flipped across ±90° reverses roll sign
    expect(applyYawSignToTilt(5, 0)).toBe(5);
    expect(applyYawSignToTilt(-5, 45)).toBe(-5);
    expect(applyYawSignToTilt(5, 90)).toBe(5);
    expect(applyYawSignToTilt(5, 180)).toBe(-5);
    expect(applyYawSignToTilt(-5, -135)).toBe(5);
    expect(applyYawSignToTilt(0, 180)).toBe(0);
  });

  it('schedules idle tilt within 3-8s hold and 3-6° amplitude, easing over 0.3s and switching or returning straight', () => {
    // Deterministic LCG PRNG to exercise many transitions end-to-end
    let seed = 1337;
    const prng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const ctrl = new Actor3dController({ random: prng });
    const baseInput = {
      anim: 'idle',
      reducedMotion: false,
      cursor: null,
      light: OFF_LIGHT,
      bigNativeSize: NEON_SIZE,
      bigLightPad: { x: 20, top: 0 },
    };

    // Starts straight at t=0 and stays straight through the minimum 3000ms hold
    expect(ctrl.step({ ...baseInput, now: 0 }).tiltDeg).toBe(0);
    expect(ctrl.step({ ...baseInput, now: ACTOR_TILT_HOLD_MIN_MS - 100 }).tiltDeg).toBe(0);

    // Simulate 120 seconds in 50ms steps and track every settled state & transition
    let prevTilt = 0;
    let lastChangeAt = 0;
    let seenPos = false;
    let seenNeg = false;
    let seenReturnToZero = false;
    let seenMidEase = false;
    const settledMagnitudes: number[] = [];
    const holdDurations: number[] = [];

    let transitionStartAt: number | null = null;
    let prevSettledTilt = 0;
    let settledSince = 0;

    for (let now = 50; now <= 120_000; now += 50) {
      const q = ctrl.step({ ...baseInput, now });
      if(q.targetFps===30) expect(Number.isInteger(q.tiltDeg)).toBe(true);
      expect(Math.abs(q.tiltDeg)).toBeLessThanOrEqual(ACTOR_TILT_MAX_DEG);

      if (q.tiltDeg !== prevTilt) {
        if (transitionStartAt === null) {
          transitionStartAt = now;
          const holdMs = now - settledSince;
          holdDurations.push(holdMs);
        }
        lastChangeAt = now;
      } else if (transitionStartAt !== null && now - lastChangeAt >= ACTOR_TILT_EASE_MS + 100) {
        const target = q.tiltDeg;
        if (Math.abs(target - prevSettledTilt) >= 3) {
          // Verify transition spanned a smooth ease (~300ms) rather than snapping instantly
          if (lastChangeAt - transitionStartAt >= 100) {
            seenMidEase = true;
          }
        }
        if (target > 0) seenPos = true;
        if (target < 0) seenNeg = true;
        if (prevSettledTilt !== 0 && target === 0) seenReturnToZero = true;
        if (target !== 0) {
          settledMagnitudes.push(Math.abs(target));
        }
        prevSettledTilt = target;
        settledSince = transitionStartAt + ACTOR_TILT_EASE_MS;
        transitionStartAt = null;
      }
      prevTilt = q.tiltDeg;
    }

    expect(settledMagnitudes.length).toBeGreaterThanOrEqual(5);
    for (const mag of settledMagnitudes) {
      expect(mag).toBeGreaterThanOrEqual(ACTOR_TILT_MIN_DEG);
      expect(mag).toBeLessThanOrEqual(ACTOR_TILT_MAX_DEG);
    }
    expect(holdDurations.length).toBeGreaterThanOrEqual(5);
    for (const hold of holdDurations) {
      // Allow small discretization tolerance from 50ms step + ease rounding at first integer step
      expect(hold).toBeGreaterThanOrEqual(ACTOR_TILT_HOLD_MIN_MS - 150);
      expect(hold).toBeLessThanOrEqual(ACTOR_TILT_HOLD_MAX_MS + ACTOR_TILT_EASE_MS + 150);
    }
    expect(seenPos).toBe(true);
    expect(seenNeg).toBe(true);
    expect(seenReturnToZero).toBe(true);
    expect(seenMidEase).toBe(true);
  });

  it('straightens head to 0° when walking', () => {
    const seq = [0.99, 0.0, 0.9, 0.75, 0.5]; // initial hold 3000ms, +6°
    let idx = 0;
    const ctrl = new Actor3dController({ random: () => seq[idx++ % seq.length] });
    const baseInput = {
      reducedMotion: false,
      cursor: null,
      light: OFF_LIGHT,
      bigNativeSize: NEON_SIZE,
      bigLightPad: { x: 20, top: 0 },
    };

    ctrl.step({ ...baseInput, anim: 'idle', now: 0 });
    ctrl.step({ ...baseInput, anim: 'idle', now: 3000 });
    expect(ctrl.step({ ...baseInput, anim: 'idle', now: 3300 }).tiltDeg).toBe(6);

    // Start walking -> eases back to 0° and stays 0° throughout walk
    ctrl.step({ ...baseInput, anim: 'walk_r', now: 4000, walkDeltaNative: 2 });
    expect(ctrl.step({ ...baseInput, anim: 'walk_r', now: 4300, walkDeltaNative: 5 }).tiltDeg).toBe(0);
    expect(ctrl.step({ ...baseInput, anim: 'walk_r', now: 9000, walkDeltaNative: 5 }).tiltDeg).toBe(0);
  });

  it('disables head tilt completely when reducedMotion is true', () => {
    const ctrl = new Actor3dController({ random: () => 0.0 });
    for (let t = 0; t <= 20_000; t += 500) {
      const q = ctrl.step({
        now: t,
        anim: 'idle',
        reducedMotion: true,
        cursor: null,
        light: OFF_LIGHT,
        bigNativeSize: NEON_SIZE,
        bigLightPad: { x: 20, top: 0 },
      });
      expect(q.tiltDeg).toBe(0);
    }
  });

  it('composes tilt cleanly with look and pitch in buildActorPose', () => {
    const q = quantizeActorPose({
      t: 0,
      yawDeg: 0,
      lookDeg: 30,
      pitchDeg: 7.5,
      tiltDeg: -5.2,
      walk: 0,
      stride: 0,
      eye: 0,
      mood: 0,
      side: 0,
      back: 0,
      flare: 0,
      light: undefined,
    });
    expect(q.tiltDeg).toBe(-5);
    const pose = buildActorPose(q);
    expect(pose.look).toBe(30);
    expect(pose.turns).toEqual([
      ['head', 0, -5, 0, 0],
      ['head', 1, 7.5, 0, 0],
    ]);
  });

  it('renders at the active cadence during tilt ease and hits cache when quantized pose is unchanged', () => {
    const seq = [0.99, 0.0, 0.9, 0.75, 0.99]; // blink far away, initial hold 3000ms, +6°
    let idx = 0;
    const ctrl = new Actor3dController({ random: () => seq[idx++ % seq.length] });
    const { frame } = makeMockFrame();
    const baseInput = {
      anim: 'idle',
      reducedMotion: false,
      cursor: null,
      light: OFF_LIGHT,
      bigNativeSize: NEON_SIZE,
      bigLightPad: { x: 20, top: 0 },
    };

    // Prime at t=0 and jump to t=3000 where tilt ease 0 -> +6° begins
    ctrl.render(frame, { ...baseInput, now: 0 });
    ctrl.render(frame, { ...baseInput, now: 3000 });
    const drawsBeforeEase = ctrl.totalDrawCalls;

    // At 60 fps the 300 ms tilt should occupy about 18 draws.
    for (let t = 3016; t <= 3300; t += 16) {
      ctrl.render(frame, { ...baseInput, now: t });
    }
    const easeDraws = ctrl.totalDrawCalls - drawsBeforeEase;
    expect(easeDraws).toBeGreaterThanOrEqual(16);
    expect(easeDraws).toBeLessThanOrEqual(18);

    // During hold at the same timestamp / quantized pose, cache hits with 0 redraws
    const settledNow = 3500;
    ctrl.render(frame, { ...baseInput, now: settledNow });
    const drawsAtHold = ctrl.totalDrawCalls;
    for (let i = 0; i < 5; i++) {
      const res = ctrl.render(frame, { ...baseInput, now: settledNow });
      expect(res.redrawn).toBe(false);
    }
    expect(ctrl.totalDrawCalls).toBe(drawsAtHold);
  });
});

describe('actor3d Step 2 moves (moves-ext)', () => {
  it('maps every Step 2 action name to a valid 3D pose via dynamic mood lookup', () => {
    const customMoods = ['open', 'shut', 'happy', 'calm', 'sulk', 'dizzy', 'sleepy', 'cry', 'shock', 'laugh'];
    expect(resolveMoodIndex(customMoods, 'laugh')).toBe(9);
    expect(resolveMoodIndex(customMoods, 'sulk')).toBe(4);
    expect(resolveMoodIndex(customMoods, 'open')).toBe(0);
    expect(resolveMoodIndex(['open', 'shut'], 'dizzy')).toBe(0);

    for (const name of STEP2_MOVE_NAMES) {
      expect(isStep2Move(name), name).toBe(true);
      const spec = getStep2MoveSpec(name);
      expect(spec, name).not.toBeNull();

      const ctrl = new Actor3dController({ random: () => 0.25 });
      const { frame, calls } = makeMockFrame();
      const midNow = Math.round(spec!.durationMs * 0.45);
      ctrl.render(frame, {
        now: 0,
        anim: name,
        reducedMotion: false,
        cursor: null,
        light: OFF_LIGHT,
        bigNativeSize: NEON_SIZE,
        bigLightPad: { x: 20, top: 0 },
        moods: DEFAULT_ACTOR_MOODS,
        px: DEFAULT_ACTOR_PX,
      });
      ctrl.render(frame, {
        now: midNow,
        anim: name,
        reducedMotion: false,
        cursor: null,
        light: OFF_LIGHT,
        bigNativeSize: NEON_SIZE,
        bigLightPad: { x: 20, top: 0 },
        moods: DEFAULT_ACTOR_MOODS,
        px: DEFAULT_ACTOR_PX,
      });
      expect(calls.length, name).toBeGreaterThanOrEqual(1);
      const lastPose = calls[calls.length - 1].pose;
      expect(Number.isFinite(lastPose.yaw ?? 0), name).toBe(true);
      expect(lastPose.mood, name).toBeGreaterThanOrEqual(0);
      expect(lastPose.mood, name).toBeLessThan(DEFAULT_ACTOR_MOODS.length);
    }
  });

  it('fades move strength smoothly in and out for non-looping moves and holds 1 for reducedMotion', () => {
    const lookUp = getStep2MoveSpec('idle_act_look_up')!;
    expect(computeMoveStrength(lookUp, 0, false)).toBe(0);
    expect(computeMoveStrength(lookUp, lookUp.fadeInMs / 2, false)).toBeCloseTo(0.5, 2);
    expect(computeMoveStrength(lookUp, lookUp.durationMs / 2, false)).toBe(1);
    expect(computeMoveStrength(lookUp, lookUp.durationMs - lookUp.fadeOutMs / 2, false)).toBeCloseTo(0.5, 2);
    expect(computeMoveStrength(lookUp, lookUp.durationMs, false)).toBe(0);
    // reducedMotion stays static at full strength 1
    expect(computeMoveStrength(lookUp, 0, true)).toBe(1);
    expect(computeMoveStrength(lookUp, lookUp.durationMs, true)).toBe(1);

    // Looping moves fade in and stay at 1
    const cheer = getStep2MoveSpec('cheer')!;
    expect(computeMoveStrength(cheer, 0, false)).toBe(0);
    expect(computeMoveStrength(cheer, cheer.fadeInMs, false)).toBe(1);
    expect(computeMoveStrength(cheer, cheer.durationMs * 3, false)).toBe(1);
  });

  it('matches canonical durations from BigCatBrain and big.json', () => {
    const expectedDurations: Record<string, { durationMs: number; loop: boolean }> = {
      wave_oh: { durationMs: 2000, loop: true },
      sulk: { durationMs: 3000, loop: false },
      idle_act_look_back: { durationMs: 2330, loop: false },
      idle_act_look_up: { durationMs: 1596, loop: false },
      idle_act_think: { durationMs: 1400, loop: false },
      idle_act_sit: { durationMs: 3000, loop: false },
      cheer: { durationMs: 2500, loop: true },
      float_0: { durationMs: 1200, loop: true },
      fall_0: { durationMs: 530, loop: false },
      land_0: { durationMs: 870, loop: false },
      shocked: { durationMs: 1200, loop: true },
      cry: { durationMs: 1800, loop: true },
      dizzy: { durationMs: 2200, loop: true },
      listen: { durationMs: 1200, loop: true },
      think: { durationMs: 1400, loop: true },
    };
    for (const [name, exp] of Object.entries(expectedDurations)) {
      const spec = getStep2MoveSpec(name);
      expect(spec?.durationMs, `${name} durationMs`).toBe(exp.durationMs);
      expect(spec?.loop, `${name} loop`).toBe(exp.loop);
    }
  });

  it('computes sit drop height accurately and lowers hips on ground line with 30-45° yaw', () => {
    // 0.47 m / 0.010308... = 45.59 -> 46 dots seat underside
    expect(sitThighHeightDots(DEFAULT_ACTOR_PX)).toBe(Math.round(SIT_THIGH_HEIGHT_M / DEFAULT_ACTOR_PX));
    expect(sitThighHeightDots(DEFAULT_ACTOR_PX)).toBe(46);

    // Floor-seated hips drop inside 128x144 canvas: 0 at k=0, 11 dots at k=1
    expect(computeSitDropDots(0)).toBe(0);
    expect(computeSitDropDots(1)).toBe(SIT_FLOOR_DROP_DOTS);
    expect(SIT_FLOOR_DROP_DOTS).toBe(11);

    const midSit = evaluateStep2Move('idle_act_sit', {
      elapsedMs: 1500,
      idleClock: 0,
      reducedMotion: false,
      px: DEFAULT_ACTOR_PX,
    });
    expect(midSit.output.yawDeg).toBe(SIT_VIEW_YAW_DEG);
    expect(midSit.output.yawDeg).toBeGreaterThanOrEqual(30);
    expect(midSit.output.yawDeg).toBeLessThanOrEqual(45);
    const hipsTurn = midSit.output.turns.find((t) => t[0] === 'hips');
    expect(hipsTurn).toBeDefined();
    expect(Math.round((hipsTurn![3] ?? 0) / DEFAULT_ACTOR_PX)).toBe(-SIT_FLOOR_DROP_DOTS);
  });

  it('keeps Step 2 moves static with 1 cached draw call under reducedMotion', () => {
    for (const name of ['cheer', 'dizzy', 'doze', 'cry', 'idle_act_sit', 'sulk'] as const) {
      const ctrl = new Actor3dController({ random: () => 0.5 });
      const { frame } = makeMockFrame();
      for (let t = 0; t <= 2000; t += 100) {
        ctrl.render(frame, {
          now: t,
          anim: name,
          reducedMotion: true,
          cursor: null,
          light: OFF_LIGHT,
          bigNativeSize: NEON_SIZE,
          bigLightPad: { x: 20, top: 0 },
          moods: DEFAULT_ACTOR_MOODS,
          px: DEFAULT_ACTOR_PX,
        });
      }
      expect(ctrl.totalDrawCalls, `${name} reducedMotion draw calls`).toBe(1);
    }
  });
});

describe('actor3d Step 3 moves (new 8 faces and full action coverage)', () => {
  it('resolves all 8 new face mood indices dynamically by name via her.moods', () => {
    const shuffledMoods = [
      'open',
      'shut',
      'happy',
      'smug',
      'shy',
      'smile',
      'annoyed',
      'moved',
      'scheme',
      'hiss',
      'yawn',
    ];
    expect(resolveMoodIndex(shuffledMoods, 'smug')).toBe(3);
    expect(resolveMoodIndex(shuffledMoods, 'shy')).toBe(4);
    expect(resolveMoodIndex(shuffledMoods, 'smile')).toBe(5);
    expect(resolveMoodIndex(shuffledMoods, 'annoyed')).toBe(6);
    expect(resolveMoodIndex(shuffledMoods, 'moved')).toBe(7);
    expect(resolveMoodIndex(shuffledMoods, 'scheme')).toBe(8);
    expect(resolveMoodIndex(shuffledMoods, 'hiss')).toBe(9);
    expect(resolveMoodIndex(shuffledMoods, 'yawn')).toBe(10);

    // Every Batch 3 action name maps to a valid 3D move and renders using dynamic mood lookup
    for (const name of STEP3_MOVE_NAMES) {
      expect(isStep3Move(name), name).toBe(true);
      expect(isActorMove(name), name).toBe(true);
      const spec = getActorMoveSpec(name);
      expect(spec, name).not.toBeNull();

      const ctrl = new Actor3dController({ random: () => 0.3 });
      const { frame, calls } = makeMockFrame();
      const midNow = Math.round(spec!.durationMs * 0.4);
      ctrl.render(frame, {
        now: 0,
        anim: name,
        reducedMotion: false,
        cursor: null,
        light: OFF_LIGHT,
        bigNativeSize: NEON_SIZE,
        bigLightPad: { x: 20, top: 0 },
        moods: DEFAULT_ACTOR_MOODS,
        px: DEFAULT_ACTOR_PX,
      });
      ctrl.render(frame, {
        now: midNow,
        anim: name,
        reducedMotion: false,
        cursor: null,
        light: OFF_LIGHT,
        bigNativeSize: NEON_SIZE,
        bigLightPad: { x: 20, top: 0 },
        moods: DEFAULT_ACTOR_MOODS,
        px: DEFAULT_ACTOR_PX,
      });
      expect(calls.length, name).toBeGreaterThanOrEqual(1);
      const lastPose = calls[calls.length - 1].pose;
      expect(lastPose.mood, name).toBeGreaterThanOrEqual(0);
      expect(lastPose.mood, name).toBeLessThan(DEFAULT_ACTOR_MOODS.length);
    }
  });

  it('uses open-eyed smile mood for listen instead of closed-eye calm', () => {
    const res = evaluateActorMove('listen', {
      elapsedMs: 500,
      idleClock: 0.2,
      reducedMotion: false,
      px: DEFAULT_ACTOR_PX,
    });
    expect(res.output.moodName).toBe('smile');
    expect(res.output.allowBlink).toBe(true);

    const customMoods = ['open', 'shut', 'happy', 'calm', 'smile'];
    const ctrl = new Actor3dController({ random: () => 0.99 });
    const { frame, calls } = makeMockFrame();
    ctrl.render(frame, {
      now: 0,
      anim: 'listen',
      reducedMotion: true,
      cursor: null,
      light: OFF_LIGHT,
      bigNativeSize: NEON_SIZE,
      bigLightPad: { x: 20, top: 0 },
      moods: customMoods,
      px: DEFAULT_ACTOR_PX,
    });
    expect(calls[0].pose.mood).toBe(customMoods.indexOf('smile'));
  });

  it('matches canonical big.json durations and loop flags for every Batch 3 action', () => {
    const expectedDurations: Record<string, { durationMs: number; loop: boolean }> = {
      pet_enjoy: { durationMs: 1100, loop: true },
      'pet_enjoy@head': { durationMs: 1150, loop: true },
      'pet_enjoy@face': { durationMs: 960, loop: true },
      'pet_enjoy@body': { durationMs: 1100, loop: true },
      'pet_enjoy@smug': { durationMs: 1000, loop: true },
      rub_head_l_0: { durationMs: 1000, loop: true },
      rub_head_l_1: { durationMs: 1000, loop: true },
      rub_head_r_0: { durationMs: 1000, loop: true },
      rub_head_r_1: { durationMs: 1000, loop: true },
      rub_chin_0: { durationMs: 1000, loop: true },
      rub_chin_1: { durationMs: 1000, loop: true },
      rub_belly_shy_0: { durationMs: 1000, loop: true },
      rub_belly_guard_0: { durationMs: 1000, loop: true },
      pet_annoyed: { durationMs: 700, loop: true },
      hiss: { durationMs: 1750, loop: false },
      'hiss@1': { durationMs: 1650, loop: false },
      'hiss@2': { durationMs: 1750, loop: false },
      'hiss@3': { durationMs: 1650, loop: false },
      'hiss@4': { durationMs: 1700, loop: false },
      idle_act_yawn: { durationMs: 2250, loop: false },
      idle_act_scratch: { durationMs: 2400, loop: false },
      face_scheme: { durationMs: 1200, loop: true },
      face_moved: { durationMs: 1200, loop: true },
    };

    const puppetAnims = neon?.puppet?.anims ?? {};
    for (const [name, exp] of Object.entries(expectedDurations)) {
      const spec = getActorMoveSpec(name);
      expect(spec?.durationMs, `${name} durationMs`).toBe(exp.durationMs);
      expect(spec?.loop, `${name} loop`).toBe(exp.loop);
      if (puppetAnims[name]) {
        expect(spec?.durationMs, `${name} matches big.json durationMs`).toBe(puppetAnims[name].durationMs);
        expect(spec?.loop, `${name} matches big.json loop`).toBe(puppetAnims[name].loop);
      }
    }
  });

  it('matches petting hand/cursor directions and chin lift / yawn / hiss semantics', () => {
    // rub_head_l tilts top of head toward viewer's left (+X roll, negative look); rub_head_r opposite
    const headL0 = evaluateActorMove('rub_head_l_0', { elapsedMs: 300, idleClock: 0, reducedMotion: true });
    const headL1 = evaluateActorMove('rub_head_l_1', { elapsedMs: 300, idleClock: 0, reducedMotion: true });
    const headR0 = evaluateActorMove('rub_head_r_0', { elapsedMs: 300, idleClock: 0, reducedMotion: true });
    const headR1 = evaluateActorMove('rub_head_r_1', { elapsedMs: 300, idleClock: 0, reducedMotion: true });
    const roll = (turns: readonly [string, number, number, ...unknown[]][]) =>
      turns.find((t) => t[0] === 'head' && t[1] === 0)?.[2] ?? 0;

    expect(roll(headL0.output.turns)).toBeGreaterThan(0);
    expect(roll(headL1.output.turns)).toBeGreaterThan(roll(headL0.output.turns));
    expect(headL0.output.lookDeg).toBeLessThan(0);
    expect(roll(headR0.output.turns)).toBeLessThan(0);
    expect(roll(headR1.output.turns)).toBeLessThan(roll(headR0.output.turns));
    expect(headR0.output.lookDeg).toBeGreaterThan(0);
    expect(headL0.output.moodName).toBe('smug');
    expect(headR0.output.moodName).toBe('smug');

    // rub_chin raises chin (negative head pitch), deeper on _1 than _0
    const chin0 = evaluateActorMove('rub_chin_0', { elapsedMs: 300, idleClock: 0, reducedMotion: true });
    const chin1 = evaluateActorMove('rub_chin_1', { elapsedMs: 300, idleClock: 0, reducedMotion: true });
    const pitch = (turns: readonly [string, number, number, ...unknown[]][]) =>
      turns.find((t) => t[0] === 'head' && t[1] === 1)?.[2] ?? 0;
    expect(pitch(chin0.output.turns)).toBeLessThan(0);
    expect(pitch(chin1.output.turns)).toBeLessThan(pitch(chin0.output.turns));
    expect(chin1.output.moodName).toBe('smug');

    // pet_enjoy leans toward cursor; pet_annoyed dodges away from cursor
    const enjoyLeft = evaluateActorMove('pet_enjoy', { elapsedMs: 300, idleClock: 0, reducedMotion: true, cursorOffsetX: -20 });
    const enjoyRight = evaluateActorMove('pet_enjoy', { elapsedMs: 300, idleClock: 0, reducedMotion: true, cursorOffsetX: 20 });
    expect(roll(enjoyLeft.output.turns)).toBeGreaterThan(0);
    expect(roll(enjoyRight.output.turns)).toBeLessThan(0);

    const annoyedLeft = evaluateActorMove('pet_annoyed', { elapsedMs: 300, idleClock: 0, reducedMotion: true, cursorOffsetX: -20 });
    const annoyedRight = evaluateActorMove('pet_annoyed', { elapsedMs: 300, idleClock: 0, reducedMotion: true, cursorOffsetX: 20 });
    expect(annoyedLeft.output.lookDeg).toBeGreaterThan(0); // cursor left -> dodge right
    expect(annoyedRight.output.lookDeg).toBeLessThan(0); // cursor right -> dodge left
    expect(annoyedLeft.output.moodName).toBe('annoyed');

    // idle_act_yawn progresses yawn -> sleepy -> open
    expect(evaluateActorMove('idle_act_yawn', { elapsedMs: 900, idleClock: 0, reducedMotion: false }).output.moodName).toBe('yawn');
    expect(evaluateActorMove('idle_act_yawn', { elapsedMs: 1750, idleClock: 0, reducedMotion: false }).output.moodName).toBe('sleepy');
    expect(evaluateActorMove('idle_act_yawn', { elapsedMs: 2150, idleClock: 0, reducedMotion: false }).output.moodName).toBe('open');

    // hiss + variants use hiss face and fade strength in/out
    for (const h of ['hiss', 'hiss@1', 'hiss@2', 'hiss@3', 'hiss@4'] as const) {
      const spec = getActorMoveSpec(h)!;
      expect(computeMoveStrength(spec, 0, false)).toBe(0);
      expect(computeMoveStrength(spec, 400, false)).toBe(1);
      expect(computeMoveStrength(spec, spec.durationMs, false)).toBe(0);
      expect(evaluateActorMove(h, { elapsedMs: 400, idleClock: 0, reducedMotion: false }).output.moodName).toBe('hiss');
    }
  });

  it('acts out tsundere personality: half-beat delay, stubborn resist -> honest melt, random shy peek, and hmph head-toss', () => {
    // 1. Half-beat delay: does NOT jump straight into smile/smug on touch (t=80ms)
    const delay = evaluateActorMove('pet_enjoy', {
      elapsedMs: 80,
      idleClock: 0,
      reducedMotion: false,
      cursorOffsetX: 20,
      petSeed: 0.2,
    });
    expect(delay.output.moodName).toBe('open');

    // 2. Stubborn resist (0.4-0.8s window): annoyed/sulk face + head averted away from hand,
    // while honest body begins tail wagging before face melts
    const resistAnnoyed = evaluateActorMove('pet_enjoy', {
      elapsedMs: 460,
      idleClock: 0,
      reducedMotion: false,
      cursorOffsetX: 20,
      petSeed: 0.2,
    });
    expect(resistAnnoyed.output.moodName).toBe('annoyed');
    expect(resistAnnoyed.output.lookDeg).toBeLessThan(0); // hand on right -> averts left
    expect(resistAnnoyed.output.turns.some((t) => t[0] === 'tail1')).toBe(true); // honest tail already wagging!

    const resistSulk = evaluateActorMove('rub_head_l_0', {
      elapsedMs: 450,
      idleClock: 0,
      reducedMotion: false,
      petSeed: 0.7,
    });
    expect(resistSulk.output.moodName).toBe('sulk');
    expect(resistSulk.output.lookDeg).toBeGreaterThan(0); // hand on left -> averts right

    // 3. Continuous petting session across rub_head_l_0 <-> rub_head_l_1 switches melts smoothly into smug
    const ctrl = new Actor3dController({ random: () => 0.7 });
    const { frame } = makeMockFrame();
    const qStart = ctrl.step({
      now: 0,
      anim: 'rub_head_l_0',
      reducedMotion: false,
      cursor: { x: 20, y: 20 },
      light: OFF_LIGHT,
      bigNativeSize: NEON_SIZE,
      bigLightPad: { x: 20, top: 0 },
      moods: DEFAULT_ACTOR_MOODS,
    });
    expect(qStart.mood).toBe(DEFAULT_ACTOR_MOODS.indexOf('open'));

    const qResist = ctrl.step({
      now: 400,
      anim: 'rub_head_l_1', // switched pose mid-session!
      reducedMotion: false,
      cursor: { x: 20, y: 20 },
      light: OFF_LIGHT,
      bigNativeSize: NEON_SIZE,
      bigLightPad: { x: 20, top: 0 },
      moods: DEFAULT_ACTOR_MOODS,
    });
    expect([
      DEFAULT_ACTOR_MOODS.indexOf('annoyed'),
      DEFAULT_ACTOR_MOODS.indexOf('sulk'),
    ]).toContain(qResist.mood);

    const qMelted = ctrl.step({
      now: 1050,
      anim: 'rub_head_l_0', // switched again, session clock persists -> melted into smug!
      reducedMotion: false,
      cursor: { x: 20, y: 20 },
      light: OFF_LIGHT,
      bigNativeSize: NEON_SIZE,
      bigLightPad: { x: 20, top: 0 },
      moods: DEFAULT_ACTOR_MOODS,
    });
    expect(qMelted.mood).toBe(DEFAULT_ACTOR_MOODS.indexOf('smug'));
    expect(qMelted.lookDeg).toBeLessThan(0); // now leans/looks into left hand!

    // 4. Random occasional shy peek: triggers when petSeed < 0.35, NOT when petSeed >= 0.35
    const peekGlance = evaluateActorMove('pet_enjoy', {
      elapsedMs: 2200,
      idleClock: 0,
      reducedMotion: false,
      cursorOffsetX: 20,
      petSeed: 0.2,
    });
    expect(peekGlance.output.moodName).toBe('shy');
    expect(peekGlance.output.lookDeg).toBe(0); // glances straight at user

    const peekAvert = evaluateActorMove('pet_enjoy', {
      elapsedMs: 2500,
      idleClock: 0,
      reducedMotion: false,
      cursorOffsetX: 20,
      petSeed: 0.2,
    });
    expect(peekAvert.output.moodName).toBe('shy');
    expect(Math.abs(peekAvert.output.lookDeg)).toBeGreaterThanOrEqual(15); // quickly averts!

    const noPeek = evaluateActorMove('pet_enjoy', {
      elapsedMs: 2200,
      idleClock: 0,
      reducedMotion: false,
      cursorOffsetX: 20,
      petSeed: 0.7,
    });
    expect(noPeek.output.moodName).toBe('smile'); // does NOT shy-peek every time

    // 5. pet_annoyed "哼" head-toss: chin-lift wind-up -> crisp overshoot toss + hair whip impulse
    const hmphUp = evaluateActorMove('pet_annoyed', {
      elapsedMs: 85,
      idleClock: 0,
      reducedMotion: false,
      cursorOffsetX: 20,
    });
    const hmphToss = evaluateActorMove('pet_annoyed', {
      elapsedMs: 210,
      idleClock: 0,
      reducedMotion: false,
      cursorOffsetX: 20,
    });
    const pitchTurn = (turns: readonly [string, number, number, ...unknown[]][]) =>
      turns.find((t) => t[0] === 'head' && t[1] === 1)?.[2] ?? 0;
    expect(pitchTurn(hmphUp.output.turns)).toBeLessThan(0); // chin lifts for "哼"
    expect(Math.abs(hmphToss.output.lookDeg)).toBeGreaterThanOrEqual(20); // sharp toss away
    expect(Math.abs(hmphToss.output.side ?? 0)).toBeGreaterThan(5); // hair whip impulse

    // 6. rub_belly_shy turns body away with shy; rub_belly_guard blocks with annoyed
    const bellyShy = evaluateActorMove('rub_belly_shy_0', { elapsedMs: 400, idleClock: 0, reducedMotion: true });
    expect(bellyShy.output.moodName).toBe('shy');
    expect(bellyShy.output.yawDeg).toBe(-15);
    const bellyGuard = evaluateActorMove('rub_belly_guard_0', { elapsedMs: 400, idleClock: 0, reducedMotion: true });
    expect(bellyGuard.output.moodName).toBe('annoyed');
    // Angry folds both sleeves first and only then twists away from the glove.
    const angryAt = (elapsedMs: number) =>
      evaluateActorMove('rub_belly_angry_0', { elapsedMs, idleClock: 0, reducedMotion: false }).output;
    const folded = angryAt(160);
    const turned = angryAt(750);
    expect(folded.yawDeg).toBe(bellyGuard.output.yawDeg);
    expect(turned.yawDeg).toBe(-30);
    const sleeves = (pose: typeof folded) => pose.turns.filter(([bone]) => /^(arm|fore)/.test(bone));
    expect(sleeves(folded)).toEqual(sleeves(bellyGuard.output));
    expect(sleeves(turned)).toEqual(sleeves(folded));

    // 7. Airplane ears use axis-0 outward rotation (negative on earL, positive on earR) for hiss, pet_annoyed, face_scheme
    const earAxis0 = (turns: readonly [string, number, number, ...unknown[]][], bone: string) =>
      turns.find((t) => t[0] === bone && t[1] === 0)?.[2] ?? 0;
    for (const anim of ['hiss','hiss@1','hiss@2','hiss@3','hiss@4'] as const) {
      const { turns, scales } = evaluateActorMove(anim, { elapsedMs: 350, idleClock: 0, reducedMotion: false }).output;
      for (const [bone, sign] of [['earL', -1], ['earR', 1]] as const) {
        const roll = sign * earAxis0(turns, bone);
        expect(roll).toBeGreaterThanOrEqual(35);
        expect(roll).toBeLessThanOrEqual(37);
        expect(turns.find(t => t[0] === bone && t[1] === 1)?.[2]).toBe(-80);
        expect(scales?.find(([n]) => n === bone)?.[1][0]).toBe(.5);
      }
    }

    const annoyedHold = evaluateActorMove('pet_annoyed', { elapsedMs: 520, idleClock: 0, reducedMotion: false });
    expect(earAxis0(annoyedHold.output.turns, 'earL')).toBeLessThanOrEqual(-25);
    expect(earAxis0(annoyedHold.output.turns, 'earR')).toBeGreaterThanOrEqual(25);

    const schemeHold = evaluateActorMove('face_scheme', { elapsedMs: 400, idleClock: 0, reducedMotion: false });
    expect(earAxis0(schemeHold.output.turns, 'earL')).toBeLessThanOrEqual(-35);
    expect(earAxis0(schemeHold.output.turns, 'earR')).toBeGreaterThanOrEqual(35);
    expect(frame).toBeDefined();
  });

  it('keeps petting session alive across brief ear_twitch (<=2.5s grace), resets after >2.5s or negative reactions', () => {
    const baseInput = {
      reducedMotion: false,
      cursor: { x: 20, y: 20 },
      light: OFF_LIGHT,
      bigNativeSize: NEON_SIZE,
      bigLightPad: { x: 20, top: 0 },
      moods: DEFAULT_ACTOR_MOODS,
    };

    // 1. Brief idle_ear_twitch interruption (680ms <= 2500ms grace) resumes smug enjoyment without replaying resist
    const ctrl = new Actor3dController({ random: () => 0.7 });
    ctrl.step({ ...baseInput, now: 0, anim: 'rub_head_l_0' });
    const melted = ctrl.step({ ...baseInput, now: 1000, anim: 'rub_head_l_0' });
    expect(melted.mood).toBe(DEFAULT_ACTOR_MOODS.indexOf('smug'));

    // Interrupt with idle_ear_twitch for 680ms
    ctrl.step({ ...baseInput, now: 1100, anim: 'idle_ear_twitch' });
    ctrl.step({ ...baseInput, now: 1700, anim: 'idle_ear_twitch' });

    // Return to rub_head_l_0 within grace (1750 - 1000 = 750ms <= 2500ms) -> stays smug!
    const resumed = ctrl.step({ ...baseInput, now: 1750, anim: 'rub_head_l_0' });
    expect(resumed.mood).toBe(DEFAULT_ACTOR_MOODS.indexOf('smug'));

    // 2. Gap exceeding ACTOR_PET_SESSION_GRACE_MS (2500ms) resets the session -> replays delay/resist
    ctrl.step({ ...baseInput, now: 2000, anim: 'idle' });
    ctrl.step({ ...baseInput, now: 2000 + ACTOR_PET_SESSION_GRACE_MS + 100, anim: 'idle' });
    const afterTimeout = ctrl.step({
      ...baseInput,
      now: 2000 + ACTOR_PET_SESSION_GRACE_MS + 200,
      anim: 'rub_head_l_0',
    });
    expect(afterTimeout.mood).toBe(DEFAULT_ACTOR_MOODS.indexOf('open')); // fresh half-beat delay
    const afterTimeoutResist = ctrl.step({
      ...baseInput,
      now: 2000 + ACTOR_PET_SESSION_GRACE_MS + 650,
      anim: 'rub_head_l_0',
    });
    expect([
      DEFAULT_ACTOR_MOODS.indexOf('annoyed'),
      DEFAULT_ACTOR_MOODS.indexOf('sulk'),
    ]).toContain(afterTimeoutResist.mood);

    // 3. Negative reactions (pet_annoyed, hiss, sulk) reset the session IMMEDIATELY even within 100ms
    for (const negAnim of ['pet_annoyed', 'hiss', 'hiss@1', 'sulk'] as const) {
      const c2 = new Actor3dController({ random: () => 0.7 });
      c2.step({ ...baseInput, now: 0, anim: 'rub_head_l_0' });
      expect(c2.step({ ...baseInput, now: 1000, anim: 'rub_head_l_0' }).mood).toBe(
        DEFAULT_ACTOR_MOODS.indexOf('smug'),
      );
      c2.step({ ...baseInput, now: 1050, anim: negAnim });
      const back = c2.step({ ...baseInput, now: 1120, anim: 'rub_head_l_0' });
      expect(back.mood, `reset after ${negAnim}`).toBe(DEFAULT_ACTOR_MOODS.indexOf('open'));
    }
  });

  it('keeps idle_act_yawn and idle_act_scratch wrists within idle cuff outer edge + 8 dots throughout (no T-pose)', () => {
    // Exact arm-chain bone heads & rest wrist/cuff offset from actor.json (independent of gitignored asset)
    const PX = DEFAULT_ACTOR_PX;
    const TOP = 1.0400796703296704;
    const BONES = {
      hips: { parent: null, head: [0.07, 0.0, 0.1] },
      chest: { parent: 'hips', head: [0.07, 0.0, 0.22] },
      armL: { parent: 'chest', head: [0.075, 0.125, 0.335] },
      foreL: { parent: 'armL', head: [0.075, 0.27, 0.315] },
      armR: { parent: 'chest', head: [0.075, -0.125, 0.335] },
      foreR: { parent: 'armR', head: [0.075, -0.27, 0.315] },
    } as const;
    type BoneKey = keyof typeof BONES;
    const ORDER: BoneKey[] = ['hips', 'chest', 'armL', 'foreL', 'armR', 'foreR'];
    // Rest-pose cuff outer tip positions in model space (extends ~0.12m past fore head along ±Y)
    const CUFF_L_REST: [number, number, number] = [0.075, 0.39, 0.315];
    const CUFF_R_REST: [number, number, number] = [0.075, -0.39, 0.315];
    const I3 = () => [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const mul = (a: number[], b: number[]) => {
      const o = new Array<number>(9);
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[c + 3] + a[r * 3 + 2] * b[c + 6];
        }
      }
      return o;
    };
    const axis = (k: 0 | 1 | 2, d: number) => {
      const rad = (d * Math.PI) / 180;
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      return k === 0
        ? [1, 0, 0, 0, c, -s, 0, s, c]
        : k === 1
          ? [c, 0, s, 0, 1, 0, -s, 0, c]
          : [c, -s, 0, s, c, 0, 0, 0, 1];
    };
    const evalWrists = (turns: readonly [string, 0 | 1 | 2, number, number?, number?][]) => {
      const rot: Record<BoneKey, number[]> = {
        hips: I3(),
        chest: I3(),
        armL: I3(),
        foreL: I3(),
        armR: I3(),
        foreR: I3(),
      };
      const mv: Record<BoneKey, [number, number, number]> = {
        hips: [0, 0, 0],
        chest: [0, 0, 0],
        armL: [0, 0, 0],
        foreL: [0, 0, 0],
        armR: [0, 0, 0],
        foreR: [0, 0, 0],
      };
      const turn = (b: string, k: 0 | 1 | 2, d: number, z = 0, x = 0) => {
        if (!(b in rot)) return;
        const bk = b as BoneKey;
        if (d) rot[bk] = mul(axis(k, d), rot[bk]);
        mv[bk][0] += x;
        mv[bk][2] += z;
      };
      // Mirror live.js stand()
      turn('foreL', 0, -7);
      turn('armL', 0, -63);
      turn('foreR', 0, 7);
      turn('armR', 0, 63);
      turn('armL', 1, -7);
      turn('armR', 1, -7);
      for (const [b, k, d, z, x] of turns) turn(b, k, d, z ?? 0, x ?? 0);

      const M = {} as Record<BoneKey, { r: number[]; t: number[] }>;
      for (const bk of ORDER) {
        const { parent, head } = BONES[bk];
        const R = rot[bk];
        const v = mv[bk];
        let r = R;
        let t = [0, 1, 2].map((i) => head[i] + v[i] - (R[i * 3] * head[0] + R[i * 3 + 1] * head[1] + R[i * 3 + 2] * head[2]));
        if (parent) {
          const q = M[parent];
          t = [0, 1, 2].map((i) => q.r[i * 3] * t[0] + q.r[i * 3 + 1] * t[1] + q.r[i * 3 + 2] * t[2] + q.t[i]);
          r = mul(q.r, R);
        }
        M[bk] = { r, t };
      }
      const xform = (bk: BoneKey, p: readonly [number, number, number]) => {
        const m = M[bk];
        const y = m.r[3] * p[0] + m.r[4] * p[1] + m.r[5] * p[2] + m.t[1];
        const z = m.r[6] * p[0] + m.r[7] * p[1] + m.r[8] * p[2] + m.t[2];
        return { distFromMidlineDots: Math.abs(y) / PX, sy: (TOP - z) / PX + 11 };
      };
      return { left: xform('foreL', CUFF_L_REST), right: xform('foreR', CUFF_R_REST) };
    };

    // Idle cuff outer edge in actor.json mesh is maxSx=92.2 -> 28.2 dots from midline (64);
    // threshold is idle cuff outer edge + 8 dots = 36.2 dots (catches any horizontal T-pose >= ~40 dots).
    const idleWrists = evalWrists([]);
    const CUFF_HALF_WIDTH_DOTS = 7.3;
    const idleCuffOuterDots =
      Math.max(idleWrists.left.distFromMidlineDots, idleWrists.right.distFromMidlineDots) +
      CUFF_HALF_WIDTH_DOTS;
    const maxAllowedDots = idleCuffOuterDots + 8;

    for (const anim of ['idle_act_yawn', 'idle_act_scratch'] as const) {
      const spec = getActorMoveSpec(anim)!;
      for (let t = 0; t <= spec.durationMs; t += 25) {
        const { output } = evaluateActorMove(anim, {
          elapsedMs: t,
          idleClock: (t / 3200) % 1,
          reducedMotion: false,
          px: PX,
        });
        const w = evalWrists(output.turns);
        // Whenever wrist is not raised overhead (sy > 52), horizontal distance must stay <= idle cuff outer edge + 8 dots
        if (w.left.sy > 52) {
          expect(w.left.distFromMidlineDots, `${anim} L @${t}ms`).toBeLessThanOrEqual(maxAllowedDots);
        }
        if (w.right.sy > 52) {
          expect(w.right.distFromMidlineDots, `${anim} R @${t}ms`).toBeLessThanOrEqual(maxAllowedDots);
        }
      }
    }
  });

  it('layers crown pressure onto the authored reaction and keeps the same petting clock', () => {
    const ctrl = new Actor3dController({ random: () => .5 });
    const input = { reducedMotion:false, cursor:null, light:OFF_LIGHT, bigNativeSize:NEON_SIZE,
      bigLightPad:{x:0,top:0}, moods:DEFAULT_ACTOR_MOODS, px:DEFAULT_ACTOR_PX };
    let pose: ActorPose = {};
    const frame = { draw: (p: ActorPose) => { pose=p; return makeFakeImageData(); } };
    ctrl.render(frame,{...input,now:0,anim:'rub_head_l_0'});
    ctrl.render(frame,{...input,now:1000,anim:'rub_head_l_1',
      touch:{pressure:2}});
    const expected=evaluateActorMove('rub_head_l_1',{elapsedMs:0,petElapsedMs:1000,
      petSeed:.5,idleClock:0,reducedMotion:false});
    expect(pose.mood).toBe(resolveMoodIndex(DEFAULT_ACTOR_MOODS, expected.output.moodName));
    expect(pose.turns).toContainEqual(['head',0,0,-2*DEFAULT_ACTOR_PX]);
    expect(pose.turns).toContainEqual(['ahoge',0,56]);
    expect(pose.turns?.some(([n,a,d])=>n==='head' && a===0 && d!==0)).toBe(true);
  });

  it('keeps Batch 3 moves static with 1 cached draw call under reducedMotion', () => {
    for (const name of [
      'pet_enjoy',
      'pet_enjoy@smug',
      'rub_head_l_1',
      'rub_chin_1',
      'rub_belly_shy_0',
      'rub_belly_guard_0',
      'pet_annoyed',
      'hiss',
      'idle_act_yawn',
      'idle_act_scratch',
      'face_scheme',
      'face_moved',
      'listen',
    ] as const) {
      const ctrl = new Actor3dController({ random: () => 0.5 });
      const { frame } = makeMockFrame();
      for (let t = 0; t <= 2000; t += 100) {
        ctrl.render(frame, {
          now: t,
          anim: name,
          reducedMotion: true,
          cursor: null,
          light: OFF_LIGHT,
          bigNativeSize: NEON_SIZE,
          bigLightPad: { x: 20, top: 0 },
          moods: DEFAULT_ACTOR_MOODS,
          px: DEFAULT_ACTOR_PX,
        });
      }
      expect(ctrl.totalDrawCalls, `${name} reducedMotion draw calls`).toBe(1);
    }
  });
});
