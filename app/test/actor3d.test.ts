// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import {
  ACTOR_BASELINE,
  ACTOR_CENTER_X,
  ACTOR_IDLE_INTERVAL_MS,
  ACTOR_NATIVE_H,
  ACTOR_NATIVE_W,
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
  computeMoveStrength,
  computeSitDropDots,
  DEFAULT_ACTOR_MOODS,
  DEFAULT_ACTOR_PX,
  evaluateStep2Move,
  getStep2MoveSpec,
  isStep2Move,
  resolveMoodIndex,
  SIT_FLOOR_DROP_DOTS,
  SIT_THIGH_HEIGHT_M,
  SIT_VIEW_YAW_DEG,
  sitThighHeightDots,
  STEP2_MOVE_NAMES,
} from '../src/renderer/actor/moves-ext.js';
import { Actor3dRuntime } from '../src/renderer/actor/runtime.js';
import type { ActorFrameInstance, ActorLight, ActorPose } from '../src/renderer/actor/types.js';
import type { LightState } from '../src/renderer/pixelfx/lighting.js';
import type { StagePad } from '../src/renderer/stage/layout.js';
import { buildContextMenuModel } from '../src/renderer/ui/context-menu.js';
import { BRAIN_MODEL_HYDROGEN } from '../src/shared/config.js';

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

describe('actor3d toggle and fallback behavior', () => {
  it('keeps stage pad completely unchanged when actor3d toggle is off', () => {
    const basePad: StagePad = { x: 8, top: 8, bottom: 4 };
    const offPad = computeActorStagePad(basePad, { w: 77, h: 122 }, 120, false);
    expect(offPad).toBe(basePad);
  });

  it('only accepts Step 1 + Step 2 supported animations and falls back for deferred/unknown ones', () => {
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
      ...STEP2_MOVE_NAMES,
    ];
    for (const anim of supported) {
      expect(isActor3dSupportedAnim(anim), anim).toBe(true);
    }

    const fallback = [
      'idle_act_yawn',
      'idle_act_scratch',
      'rub_head_m_0',
      'rub_chin_1',
      'pet_enjoy',
      'pet_enjoy@head',
      'pet_annoyed',
      'hiss',
      'hiss@1',
      'face_scheme',
      'face_moved',
      'clap',
      'unknown_custom_anim',
    ];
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
      anim: 'pet_enjoy',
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

  it('context menu shows 3D 实时渲染（试验） unchecked when off and checked when on', () => {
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
        label: '3D 实时渲染（试验）',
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
        label: '3D 实时渲染（试验）',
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

  it('throttles idle redraws to 8 fps (125 ms)', () => {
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

    // 1 initial draw + at most floor(1000 / 125) = 8 draws -> 8 or 9 total, never 60
    expect(ctrl.totalDrawCalls).toBeGreaterThanOrEqual(7);
    expect(ctrl.totalDrawCalls).toBeLessThanOrEqual(9);
  });

  it('throttles walking to 16 fps (62.5 ms) and advances stride by distance / 84 dots', () => {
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

    // At 16 fps over 1000 ms, expect ~15-17 draws (strictly > idle 8 fps, far below 60 fps)
    expect(ctrl.totalDrawCalls).toBeGreaterThanOrEqual(12);
    expect(ctrl.totalDrawCalls).toBeLessThanOrEqual(18);
    expect(calls[calls.length - 1].pose.stride).toBeCloseTo(0.5, 1);
  });

  it('redraws promptly (>= 28 ms) on urgent eye blink or gaze changes instead of waiting 125 ms', () => {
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

    // 10 ms later: even an urgent blink waits until 28 ms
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

    // At 30 ms (< 125 ms idle interval, >= 28 ms urgent interval): blink redraws immediately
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
    expect(ACTOR_WALK_INTERVAL_MS).toBe(62.5);
    expect(ACTOR_IDLE_INTERVAL_MS).toBe(125);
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
      expect(Number.isInteger(q.tiltDeg)).toBe(true);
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

  it('respects 8fps idle throttle during tilt ease and hits cache when quantized pose is unchanged', () => {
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

    // Step at 60fps across the 300ms ease: tiltDeg changes 0->1->2->3->4->5->6,
    // but must obey 8fps (125ms) idle throttle (<= 3 redraws in 300ms, NOT 10 redraws at 28ms).
    for (let t = 3016; t <= 3300; t += 16) {
      ctrl.render(frame, { ...baseInput, now: t });
    }
    const easeDraws = ctrl.totalDrawCalls - drawsBeforeEase;
    expect(easeDraws).toBeGreaterThanOrEqual(2);
    expect(easeDraws).toBeLessThanOrEqual(3);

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
