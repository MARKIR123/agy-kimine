// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import {
  ACTOR_BASELINE,
  ACTOR_CENTER_X,
  ACTOR_IDLE_INTERVAL_MS,
  ACTOR_NATIVE_H,
  ACTOR_NATIVE_W,
  ACTOR_STRIDE_DOTS,
  ACTOR_URGENT_INTERVAL_MS,
  ACTOR_WALK_INTERVAL_MS,
  Actor3dController,
  bigNativeToActor,
  computeActorAlignment,
  computeActorGazeAngles,
  computeActorStagePad,
  isActor3dSupportedAnim,
  mapLightStateToActorLight,
  quantizeActorPose,
  snapAngleDeg,
} from '../src/renderer/actor/controller.js';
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

  it('only accepts Step 1 supported animations and falls back for all others', () => {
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
    ];
    for (const anim of supported) {
      expect(isActor3dSupportedAnim(anim), anim).toBe(true);
    }

    const fallback = [
      'idle_act_sit',
      'idle_act_look_back',
      'idle_act_yawn',
      'rub_head_m_0',
      'rub_chin_1',
      'pet_enjoy',
      'pet_enjoy@head',
      'pet_annoyed',
      'hiss',
      'hiss@1',
      'sulk',
      'dragged',
      'float_0',
      'fall_0',
      'land_0',
      'dizzy',
      'doze',
      'wave_oh',
      'cheer',
      'shocked',
      'cry',
      'listen',
      'think',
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
      anim: 'idle_act_sit',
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
