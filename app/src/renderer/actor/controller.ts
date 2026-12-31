import { motionWrists } from './wrist-pose.js';
import { Cadence, FPS, type ActorRate } from './cadence.js';
import { PetMotion } from './petting-pose.js';
import type { Sleep } from '../stage/sleep.js';
import { smooth, type Petting } from '../stage/petting.js';
import { BristleResponse } from './bristle-response.js';
import { applySpeech, speechFor, type SpeechFrame } from './speech.js';
import { blendFromPose, handoffDuration } from './think-transition.js';
import { paintCry } from './cry-art.js';
import { touchPose, type Touch } from './hands.js';
import { moveAccents } from './accents.js';
import { BoneSprings } from './physics.js';
import { gait } from './gait.js';
import { STRIDE, WALK_RAMP } from '../../shared/walk.js';
import type { ActorMoveOutput } from './moves-ext.js';
import type { CursorPosition } from '../../shared/types.js';
import type { LightState } from '../pixelfx/lighting.js';
import type { StagePad } from '../stage/layout.js';
import {
  DEFAULT_ACTOR_MOODS,
  DEFAULT_ACTOR_PX,
  evaluateActorMove,
  isActorMove,
  isEnjoyPetMove,
  isHissMove,
  resolveMoodIndex,
} from './moves-ext.js';
import type { ActorFrameInstance, ActorLight, ActorPose, ActorScale, ActorTurn } from './types.js';

export const ACTOR_NATIVE_W = 128;
export const ACTOR_NATIVE_H = 144;
export const ACTOR_BASELINE = 141;
export const ACTOR_CENTER_X = 64;

export const ACTOR_IDLE_FPS = FPS.quiet;
export const ACTOR_WALK_FPS = FPS.active;
export const ACTOR_IDLE_INTERVAL_MS = 1000 / ACTOR_IDLE_FPS;
export const ACTOR_WALK_INTERVAL_MS = 1000 / ACTOR_WALK_FPS;
export const ACTOR_URGENT_INTERVAL_MS = ACTOR_WALK_INTERVAL_MS;

export const ACTOR_ANGLE_STEP_DEG = 7.5;
export const ACTOR_MAX_LOOK_DEG = 38;
export const ACTOR_MAX_PITCH_DEG = 15;
export const ACTOR_STRIDE_DOTS = STRIDE;
export const ACTOR_IDLE_CYCLE_SEC = 3.8;
const QUIET_PHASES=32;

// Raise the brooch with the chest. Counter the inherited pitch and lift at
// the neck instead of stretching the head, arms and ears with a scale.
function breathe(q:QuantizedActorFrame,px:number){
  const f=q.t<.42 ? q.t/.42 : (1-q.t)/.58;
  const amount=.5-.5*Math.cos(Math.PI*f);
  const up=.84*amount*px;
  const reach=19.402*px;
  const open=amount*Math.PI/180;
  q.extraTurns.push(['chest',1,-amount,up],['armL',0,2.1*amount],['armR',0,-2.1*amount],
    ['head',1,amount,reach*(Math.cos(open)-1)-up*Math.cos(open),(reach-up)*Math.sin(open)]);
}

export const ACTOR_BLINK_MIN_MS = 2000;
export const ACTOR_BLINK_MAX_MS = 6000;
export const ACTOR_BLINK_DURATION_MS = 130;

export const ACTOR_TILT_MIN_DEG = 3;
export const ACTOR_TILT_MAX_DEG = 6;
export const ACTOR_TILT_EASE_MS = 300;
export const ACTOR_TILT_HOLD_MIN_MS = 3000;
export const ACTOR_TILT_HOLD_MAX_MS = 8000;
/** Grace window (ms) to keep continuous petting session alive across brief interruptions like idle_ear_twitch. */
export const ACTOR_PET_SESSION_GRACE_MS = 2500;

const HEAD_CENTER = { x: 44, y: 40 };
const GAZE_DEPTH_NATIVE = 90;
const GAZE_PITCH_DEPTH_NATIVE = 120;
const YAW_EASE_SEC = 0.09;

export interface ActorAlignment {
  actorW: number;
  actorH: number;
  actorBaseline: number;
  /** Offset from Big Cat native origin (0, 0) to 3D actor canvas top-left, in native pixels. */
  offsetX: number;
  offsetY: number;
  /** Minimum stage padding needed around Big Cat nativeSize so 128x144 never clips. */
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
}

export interface QuantizedActorFrame {
  t: number;
  yawDeg: number;
  lookDeg: number;
  pitchDeg: number;
  /** Integer head roll in degrees (axis 0): + tilts top of head toward viewer's left, - toward viewer's right. */
  tiltDeg: number;
  walk: 0 | 1;
  stride: number;
  wave: number | null;
  air: number;
  crouch: number;
  extraTurns: ActorTurn[];
  scales?: ActorScale[];
  ankles?: [number,number];
  seated?: ActorPose['seated'];
  phone?: ActorPose['phone'];
  yawn?: ActorPose['yawn'];
  cry?: ActorMoveOutput['cry'];
  fists?: [number,number];
  wrists?: ActorPose['wrists'];
  downGaze?: number;
  sideGaze?: number;
  bristle?: number;
  tailBristle?: number;
  eye: 0 | 1 | 2;
  mood: number;
  side: number;
  back: number;
  flare: number;
  light: ActorLight | undefined;
  shadowHeightDots: number;
  targetFps: ActorRate;
  /** Full cache key: if identical to last rendered frame, skip her.draw(). */
  key: string;
  /** Urgent key (look, pitch, walk, eye, mood, light): triggers faster 28ms redraw. */
  urgentKey: string;
}

export interface Actor3dFrameInput {
  yawnVariant?: 'a' | 'b';
  phoneTime?: import('./phone.js').PhoneTime;
  speech?: SpeechFrame;
  previewSpeech?: SpeechFrame;
  menuFace?: 'shut'|'shy'|'sulk'|'happy'|'annoyed';
  sleep?: Sleep;
  pet?: Petting;
  restSide?: number;
  touch?: Touch;
  impatience?: number;
  now: number;
  anim: string;
  reducedMotion: boolean;
  cursor: CursorPosition | null;
  light: LightState;
  bigNativeSize: { w: number; h: number };
  bigLightPad: { x: number; top: number };
  /** Horizontal distance walked in native pixels since last frame. */
  walkDeltaNative?: number;
  windowPosition?: [number, number];
  bodyShear?: number;
  /** Runtime mood table from `her.moods` (defaults to DEFAULT_ACTOR_MOODS). */
  moods?: readonly string[];
  /** Meters per native pixel from actor.json (defaults to DEFAULT_ACTOR_PX). */
  px?: number;
  /** Force restarting the current move clock (e.g. repeated brain performance cue). */
  restart?: boolean;
}

export interface Actor3dControllerOptions {
  petAngleStep?: number;
  random?: () => number;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

function roundTo(v: number, decimals: number): number {
  const f = 10 ** decimals;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

function isNegativePetAnim(anim: string): boolean {
  return (
    anim === 'pet_annoyed' ||
    anim === 'sulk' ||
    isHissMove(anim) ||
    anim === 'rub_belly_angry_0'
  );
}

/**
 * Supported animations for the 3D live actor (Step 1 + Step 2 + Step 3).
 * Covers all animations in neon `big.json` so no action falls back to the 2D atlas when 3D is on.
 */
export function isActor3dSupportedAnim(anim: string): boolean {
  return (
    anim === 'idle' ||
    anim === 'idle_blink' ||
    anim === 'walk_l' ||
    anim === 'walk_r' ||
    anim.startsWith('gaze_') ||
    isActorMove(anim)
  );
}

/** Snap an angle in degrees to the nearest step (default 7.5°). */
export function snapAngleDeg(deg: number, stepDeg = ACTOR_ANGLE_STEP_DEG): number {
  if (!Number.isFinite(deg) || !Number.isFinite(stepDeg) || stepDeg <= 0) return 0;
  const snapped = Math.round(deg / stepDeg) * stepDeg;
  return Object.is(snapped, -0) ? 0 : snapped;
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/** Round head tilt angle to whole integer degrees (normalizing -0 to 0). */
export function roundTiltDeg(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const rounded = Math.round(deg);
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Adjust head roll sign when body yaw is flipped across ±90° (mirrored / facing away)
 * so screen-space left/right tilt direction stays consistent.
 */
export function applyYawSignToTilt(tiltDeg: number, yawDeg: number, moving=false): number {
  const clean = moving ? tiltDeg : roundTiltDeg(tiltDeg);
  if (clean === 0) return 0;
  const wrapped = ((((yawDeg % 360) + 540) % 360) - 180);
  const flipped = Math.abs(wrapped) > 90;
  const out = flipped ? -clean : clean;
  return Object.is(out, -0) ? 0 : out;
}

/**
 * Compute integer native-pixel offsets that align the 3D actor (128x144, feet on row 141)
 * onto the existing Big Cat native coordinate frame so feet sit on the exact same screen row
 * and body center aligns over the ground shadow.
 */
export function computeActorAlignment(
  bigNativeSize: { w: number; h: number },
  bigBaseline: number,
  actorW = ACTOR_NATIVE_W,
  actorH = ACTOR_NATIVE_H,
  actorBaseline = ACTOR_BASELINE,
): ActorAlignment {
  const offsetX = Math.floor(bigNativeSize.w / 2) - Math.floor(actorW / 2);
  const offsetY = bigBaseline - actorBaseline;
  return {
    actorW,
    actorH,
    actorBaseline,
    offsetX,
    offsetY,
    padLeft: Math.max(0, -offsetX),
    padRight: Math.max(0, offsetX + actorW - bigNativeSize.w),
    padTop: Math.max(0, -offsetY),
    padBottom: Math.max(0, offsetY + actorH - bigNativeSize.h),
  };
}

/**
 * Compute stage padding. Returns `basePad` untouched when 3D mode is off;
 * expands just enough to contain the 128x144 actor canvas without clipping when on.
 */
export function computeActorStagePad(
  basePad: StagePad,
  bigNativeSize: { w: number; h: number },
  bigBaseline: number,
  actor3dEnabled: boolean,
): StagePad {
  if (!actor3dEnabled) {
    return basePad;
  }
  const align = computeActorAlignment(bigNativeSize, bigBaseline);
  return {
    x: Math.max(basePad.x, align.padLeft, align.padRight),
    top: Math.max(basePad.top, align.padTop),
    bottom: Math.max(basePad.bottom, align.padBottom),
  };
}

/** Convert Big Cat native coordinates to 3D actor canvas coordinates (for `her.has(x, y)`). */
export function bigNativeToActor(
  bigNativeX: number,
  bigNativeY: number,
  alignment: ActorAlignment,
): { x: number; y: number } {
  return {
    x: Math.floor(bigNativeX) - alignment.offsetX,
    y: Math.floor(bigNativeY) - alignment.offsetY,
  };
}

const FALLBACK_GAZE_ANGLES: Readonly<Record<string, { lookDeg: number; pitchDeg: number }>> = {
  gaze_l: { lookDeg: -30, pitchDeg: 0 },
  gaze_ul: { lookDeg: -22.5, pitchDeg: -7.5 },
  gaze_u: { lookDeg: 0, pitchDeg: -15 },
  gaze_ur: { lookDeg: 22.5, pitchDeg: -7.5 },
  gaze_r: { lookDeg: 30, pitchDeg: 0 },
  gaze_dr: { lookDeg: 22.5, pitchDeg: 7.5 },
  gaze_d: { lookDeg: 0, pitchDeg: 15 },
  gaze_dl: { lookDeg: -22.5, pitchDeg: 7.5 },
};

/**
 * Derive snapped horizontal (`look`, ±38°) and vertical (`head` pitch, ±15°) angles
 * from `gazeCursor` (in Big Cat native coordinates), falling back to gaze anim direction.
 */
export function computeActorGazeAngles(
  cursor: CursorPosition | null,
  anim: string,
  headCenter: { x: number; y: number } = HEAD_CENTER,
  continuous=false,
): { lookDeg: number; pitchDeg: number } {
  if (cursor && Number.isFinite(cursor.x) && Number.isFinite(cursor.y)) {
    const dx = cursor.x - headCenter.x;
    const dy = cursor.y - headCenter.y;
    const rawLook = clamp(
      (Math.atan2(dx, GAZE_DEPTH_NATIVE) * 180) / Math.PI,
      -ACTOR_MAX_LOOK_DEG,
      ACTOR_MAX_LOOK_DEG,
    );
    const rawPitch = clamp(
      (Math.atan2(dy, GAZE_PITCH_DEPTH_NATIVE) * 180) / Math.PI,
      -ACTOR_MAX_PITCH_DEG,
      ACTOR_MAX_PITCH_DEG,
    );
    if (continuous) return {lookDeg:rawLook,pitchDeg:rawPitch};
    const lookSnapped = clamp(
      snapAngleDeg(rawLook),
      -ACTOR_MAX_LOOK_DEG,
      ACTOR_MAX_LOOK_DEG,
    );
    // Keep snapped value strictly within ±ACTOR_MAX_LOOK_DEG (37.5° max at 7.5° steps)
    const lookDeg =
      Math.abs(lookSnapped) > ACTOR_MAX_LOOK_DEG
        ? Math.sign(lookSnapped) *
          Math.floor(ACTOR_MAX_LOOK_DEG / ACTOR_ANGLE_STEP_DEG) *
          ACTOR_ANGLE_STEP_DEG
        : lookSnapped;
    const pitchDeg = clamp(
      snapAngleDeg(rawPitch),
      -ACTOR_MAX_PITCH_DEG,
      ACTOR_MAX_PITCH_DEG,
    );
    return {
      lookDeg: Object.is(lookDeg, -0) ? 0 : lookDeg,
      pitchDeg: Object.is(pitchDeg, -0) ? 0 : pitchDeg,
    };
  }

  return FALLBACK_GAZE_ANGLES[anim] ?? { lookDeg: 0, pitchDeg: 0 };
}

/**
 * Map existing LightState to ActorFrame's `light` argument (`{ ambient, key, dir: [right, up, towardViewer] }`).
 * Returns `undefined` when lighting is off or inactive (daytime in 'time' mode).
 */
export function mapLightStateToActorLight(
  light: LightState,
  bigNativeSize: { w: number; h: number },
  bigLightPad: { x: number; top: number } = { x: 0, top: 0 },
): ActorLight | undefined {
  if (light.mode === 'off') {
    return undefined;
  }

  if (light.mode === 'time') {
    if (light.hour >= 6 && light.hour < 17) {
      return undefined;
    }
    if (light.hour >= 17 && light.hour < 19) {
      // Dusk: warm low side key from viewer's right-above-front
      return { ambient: 0.6, key: 0.9, dir: [0.84, 0.28, 0.46] };
    }
    // Night: cooler dim moonlight from above-right
    return { ambient: 0.72, key: 0.35, dir: [0.28, 0.78, 0.56] };
  }

  if (!light.mouse || !Number.isFinite(light.mouse.x) || !Number.isFinite(light.mouse.y)) {
    return undefined;
  }

  const mouseBigX = light.mouse.x - bigLightPad.x;
  const mouseBigY = light.mouse.y - bigLightPad.top;
  const cx = bigNativeSize.w * 0.5;
  const cy = bigNativeSize.h * 0.45;
  const dx = mouseBigX - cx;
  const dy = -(mouseBigY - cy); // screen +Y is down; actor dir[1] is +up
  const dz = 55;
  const len = Math.hypot(dx, dy, dz) || 1;
  return {
    ambient: 0.6,
    key: 0.9,
    dir: [roundTo(dx / len, 2), roundTo(dy / len, 2), roundTo(dz / len, 2)],
  };
}

function quantizeTurns(
  turns: readonly ActorTurn[] | undefined,
  yawDeg: number,
  px: number,
  moving = false,
): { turns: ActorTurn[]; key: string } {
  if (!turns || turns.length === 0) {
    return { turns: [], key: '' };
  }
  const safePx = Number.isFinite(px) && px > 0 ? px : DEFAULT_ACTOR_PX;
  const out: ActorTurn[] = [];
  const parts: string[] = [];
  for (const [bone, axis, rawDeg, rawUp, rawFwd] of turns) {
    if (moving) {
      const angle=bone==='head' && axis===0 ? applyYawSignToTilt(rawDeg,yawDeg,true) : rawDeg;
      if (angle || rawUp || rawFwd) {
        out.push([bone,axis,angle,rawUp??0,rawFwd??0]);
        parts.push([bone,axis,angle,rawUp,rawFwd].join(':'));
      }
      continue;
    }
    const deg =
      bone === 'head' && axis === 0
        ? applyYawSignToTilt(rawDeg, yawDeg)
        : roundTiltDeg(rawDeg);
    const upDots = rawUp ? Math.round(rawUp / safePx) : 0;
    const fwdDots = rawFwd ? Math.round(rawFwd / safePx) : 0;
    if (deg === 0 && upDots === 0 && fwdDots === 0) continue;
    const up = upDots === 0 ? 0 : upDots * safePx;
    const fwd = fwdDots === 0 ? 0 : fwdDots * safePx;
    out.push([bone, axis, deg, up, fwd]);
    parts.push(`${bone}:${axis}:${deg}:${upDots}:${fwdDots}`);
  }
  return { turns: out, key: parts.join(',') };
}

export function quantizeActorPose(params: {
  angleStep?:number;
  t: number;
  yawDeg: number;
  lookDeg: number;
  pitchDeg: number;
  tiltDeg?: number;
  walk: 0 | 1;
  stride: number;
  wave?: number | null;
  air?: number;
  crouch?: number;
  extraTurns?: readonly ActorTurn[];
  px?: number;
  eye: 0 | 1 | 2;
  mood: number;
  side: number;
  back: number;
  flare: number;
  light: ActorLight | undefined;
  shadowHeightDots?: number;
  targetFps?: ActorRate;
}): QuantizedActorFrame {
  const tWrapped = ((params.t % 1) + 1) % 1;
  const moving = params.targetFps===FPS.active;
  const t = tWrapped;
  const step = params.angleStep ?? ACTOR_ANGLE_STEP_DEG;
  const snap = (v:number)=>moving ? v : snapAngleDeg(v,step);
  const yawDeg = snap(params.yawDeg);
  const maxSnappedLook = moving ? ACTOR_MAX_LOOK_DEG : Math.floor(ACTOR_MAX_LOOK_DEG / step) * step;
  const lookDeg = clamp(snap(params.lookDeg), -maxSnappedLook, maxSnappedLook);
  const pitchDeg = clamp(snap(params.pitchDeg), -ACTOR_MAX_PITCH_DEG, ACTOR_MAX_PITCH_DEG);
  const tiltDeg = moving ? params.tiltDeg??0 : roundTiltDeg(params.tiltDeg ?? 0);
  const walk: 0 | 1 = params.walk ? 1 : 0;
  const strideWrapped = ((params.stride % 1) + 1) % 1;
  const stride = walk ? strideWrapped : 0;
  const wave =
    params.wave !== undefined && params.wave !== null && Number.isFinite(params.wave)
      ? ((params.wave % 1) + 1) % 1
      : null;
  const rawAir = params.air ?? 0;
  const air = clamp(rawAir,-1,1);
  const rawCrouch = params.crouch ?? 0;
  const crouch = clamp(rawCrouch,0,1);
  const qTurns = quantizeTurns(params.extraTurns, yawDeg, params.px ?? DEFAULT_ACTOR_PX,moving);
  const side = Math.abs(params.side) < 0.75 ? 0 : Math.round(clamp(params.side, -26, 26));
  const back = Math.abs(params.back) < 0.75 ? 0 : Math.round(clamp(params.back, -20, 20));
  const flare = Math.abs(params.flare) < 0.75 ? 0 : Math.round(clamp(params.flare, -16, 16));
  const shadowHeightDots = Math.max(0, Math.round(params.shadowHeightDots ?? 0));
  const targetFps = params.targetFps ?? (walk ? FPS.active : FPS.quiet);

  const lightStr = params.light
    ? `${roundTo(params.light.ambient, 2)},${roundTo(params.light.key, 2)},${roundTo(params.light.dir[0], 2)},${roundTo(params.light.dir[1], 2)},${roundTo(params.light.dir[2], 2)}`
    : 'none';

  // Keep tiltDeg & smooth motion channels out of urgentKey so easing obeys the motion cadence (no outline boil).
  const urgentKey = `${lookDeg}|${pitchDeg}|${walk}|${params.eye}|${params.mood}|${lightStr}`;
  const key = `${urgentKey}|${yawDeg}|${t}|${stride}|${wave ?? 'n'}|${air}|${crouch}|${tiltDeg}|${qTurns.key}|${side}|${back}|${flare}`;

  return {
    t,
    yawDeg: Object.is(yawDeg, -0) ? 0 : yawDeg,
    lookDeg: Object.is(lookDeg, -0) ? 0 : lookDeg,
    pitchDeg: Object.is(pitchDeg, -0) ? 0 : pitchDeg,
    tiltDeg,
    walk,
    stride,
    wave,
    air,
    crouch,
    extraTurns: qTurns.turns,
    eye: params.eye,
    mood: params.mood,
    side,
    back,
    flare,
    light: params.light,
    shadowHeightDots,
    targetFps,
    key,
    urgentKey,
  };
}

export function buildActorPose(q: QuantizedActorFrame): ActorPose {
  const pose: ActorPose = {
    t: q.t,
    yaw: degToRad(q.yawDeg),
    look: q.lookDeg,
    walk: q.walk,
    stride: q.stride,
    eye: q.eye,
    mood: q.mood,
  };
  if (q.scales?.length) pose.scales = q.scales;
  if (q.seated) pose.seated = q.seated;
  if (q.ankles) pose.ankles = q.ankles;
  if (q.yawn!==undefined) pose.yawn = q.yawn;
  if (q.phone) pose.phone = q.phone;
  if (q.fists) {
    pose.fists = q.fists;
    pose.chinRest = q.downGaze !== undefined || !!q.cry || (q.yawn!==undefined && q.fists[0]>0);
    pose.downGaze = q.downGaze;
    pose.sideGaze = q.sideGaze;
  }
  if (q.bristle !== undefined) {
    pose.bristle = q.bristle;
    pose.tailBristle = q.tailBristle;
  }
  if (q.cry) pose.tailBristle=.32;
  if (q.wave !== null) pose.wave = q.wave;
  if (q.air !== 0) pose.air = q.air;
  if (q.crouch !== 0) pose.crouch = q.crouch;
  if (q.side !== 0) pose.side = q.side;
  if (q.back !== 0) pose.back = q.back;
  if (q.flare !== 0) pose.flare = q.flare;
  const turns: ActorTurn[] = [];
  // Keep the arm rotations in the displayed pose so an interruption or
  // pickup can interpolate them too. First undo the resting left arm.
  if (q.wave !== null) {
    turns.push(['armL',1,7],['armL',0,63+14],['armL',2,-22],
      ['foreL',0,7+46+16*Math.sin(q.wave*4*Math.PI)]);
  }
  if (q.air) {
    const lift=38*Math.min(1,Math.abs(q.air)*2+.35);
    turns.push(['armL',0,lift],['armR',0,-lift]);
  }
  if (q.tiltDeg !== 0) {
    turns.push(['head', 0, applyYawSignToTilt(q.tiltDeg, q.yawDeg,true), 0, 0]);
  }
  if (q.pitchDeg !== 0) {
    turns.push(['head', 1, q.pitchDeg, 0, 0]);
  }
  if (q.extraTurns.length > 0) {
    turns.push(...q.extraTurns);
  }
  if (turns.length > 0) pose.turns = turns;
  return pose;
}

/**
 * Stateful motion + throttle + pose-cache controller for the 3D live actor.
 * Updates smooth internal clocks/springs every frame, while throttling `her.draw()`
 * to the active or quiet cadence
 * and skipping redraws entirely whenever quantized pose parameters are unchanged.
 */
export class Actor3dController {
  private readonly random: () => number;

  private lastStepAt: number | null = null;
  private idleClock = 0;
  private stride = 0;
  private walkBlend = 0;
  private yawDeg = 0;
  private targetYawDeg = 0;

  private petMotion = new PetMotion();
  private readonly petAngleStep: number;
  private pet?: Petting;
  private resting = false;
  private petWalk = false;
  private turnUntil = 0;
  private fur = new BristleResponse();
  private readonly springs = new BoneSprings();
  private lastPosition?: [number, number];
  private lastHeight = 0;

  private nextBlinkAt: number | null = null;
  private blinkUntil = 0;

  private tiltDeg = 0;
  private tiltFromDeg = 0;
  private tiltTargetDeg = 0;
  private tiltEaseStartAt: number | null = null;
  private nextTiltAt: number | null = null;

  private activeMoveAnim: string | null = null;
  private thinkRelease?: { start: number; age: number };
  private departing?: { start:number; from:ActorPose; toPhone:boolean };
  private thinking?: ActorPose;
  private walkingPose?: ActorPose;
  private displayed?: {pose:ActorPose;cry?:ActorMoveOutput['cry'];raised:boolean;anim:string|null};
  private cryBlend?: {start:number;pose:ActorPose;cry?:ActorMoveOutput['cry'];enter:boolean};
  get pickupPose() {
    return this.displayed?.raised || this.displayed?.anim==='tidy-nest' || this.displayed?.pose.seated ? this.displayed.pose : this.thinking ?? this.walkingPose;
  }
  private moveStartedAt = 0;
  private moveSeed = 0.25;
  private petSessionStartedAt: number | null = null;
  private petSessionLastSeenAt: number | null = null;
  private petSessionSeed = 0.6;

  readonly cadence = new Cadence();
  private lastPoseKey: string | null = null;
  private lastUrgentKey: string | null = null;
  private lastQuantized: QuantizedActorFrame | null = null;
  private cachedImage: ImageData | null = null;
  private drawCalls = 0;

  constructor(opts: Actor3dControllerOptions = {}) {
    this.random = opts.random ?? Math.random;
    this.petAngleStep = opts.petAngleStep ?? 2;
  }

  get totalDrawCalls(): number {
    return this.drawCalls;
  }

  get currentImage(): ImageData | null {
    return this.cachedImage;
  }

  get fxState() {
    return { pet:this.pet, anim:this.activeMoveAnim??'idle', started:this.moveStartedAt, seed:this.moveSeed,
      petStart:this.petSessionStartedAt??undefined, petSeed:this.petSessionSeed };
  }

  get currentQuantized(): QuantizedActorFrame | null {
    return this.lastQuantized;
  }

  invalidateCache(): void {
    this.lastPoseKey = null;
    this.lastUrgentKey = null;
    this.cadence.reset();
    this.cachedImage = null;
  }

  reset(fur = new BristleResponse()): void {
    this.fur = fur;
    this.petMotion = new PetMotion();
    this.resting = this.petWalk = false;
    this.turnUntil = 0;
    this.pet = undefined;
    this.lastStepAt = null;
    this.idleClock = 0;
    this.stride = 0;
    this.walkBlend = 0;
    this.yawDeg = 0;
    this.targetYawDeg = 0;
    this.springs.reset();
    this.lastPosition = undefined;
    this.lastHeight = 0;
    this.nextBlinkAt = null;
    this.blinkUntil = 0;
    this.tiltDeg = 0;
    this.tiltFromDeg = 0;
    this.tiltTargetDeg = 0;
    this.tiltEaseStartAt = null;
    this.nextTiltAt = null;
    this.activeMoveAnim = null;
    this.thinkRelease = undefined;
    this.thinking = this.walkingPose = this.departing = undefined;
    this.displayed=this.cryBlend=undefined;
    this.moveStartedAt = 0;
    this.moveSeed = 0.25;
    this.petSessionStartedAt = null;
    this.petSessionLastSeenAt = null;
    this.petSessionSeed = 0.6;
    this.invalidateCache();
  }

  /** Advance smooth internal state and compute quantized pose for this frame. */
  step(input: Actor3dFrameInput): QuantizedActorFrame {
    const { now, reducedMotion, pet } = input;
    this.pet = pet;
    const contact = pet && pet.phase!=='hiss' && pet.phase!=='idle';
    const rest = !contact && !pet && !!input.restSide;
    // The atlas may flip A/B many times per second. Its names never enter
    // the live pose clock or the move evaluator during actual petting.
    const anim = contact || rest ? 'idle' : input.anim;
    if (rest!==this.resting || (isHissMove(this.activeMoveAnim??'') && !isHissMove(anim))) {
      this.turnUntil = now+850;
      this.resting = rest;
    }
    const moods = input.moods ?? DEFAULT_ACTOR_MOODS;
    const px = input.px ?? DEFAULT_ACTOR_PX;
    const isMove = isActorMove(anim);
    const walking = anim === 'walk_l' || anim === 'walk_r';

    const isEnjoyPet = isEnjoyPetMove(anim);
    if (isNegativePetAnim(anim)) {
      // Negative reactions (pet_annoyed, hiss, sulk) reset the petting session immediately
      this.petSessionStartedAt = null;
      this.petSessionLastSeenAt = null;
    } else if (isEnjoyPet) {
      const withinGrace =
        this.petSessionStartedAt !== null &&
        this.petSessionLastSeenAt !== null &&
        !input.restart &&
        now >= this.petSessionStartedAt &&
        now - this.petSessionLastSeenAt <= ACTOR_PET_SESSION_GRACE_MS;
      if (!withinGrace) {
        this.petSessionStartedAt = now;
        this.petSessionSeed = clamp(this.random(), 0, 0.999999);
      }
      this.petSessionLastSeenAt = now;
    } else if (
      this.petSessionLastSeenAt !== null &&
      now - this.petSessionLastSeenAt > ACTOR_PET_SESSION_GRACE_MS
    ) {
      this.petSessionStartedAt = null;
      this.petSessionLastSeenAt = null;
    }

    // Let a return to rest finish the gesture. Direct interactions preempt it.
    if (reducedMotion || rest || contact || !/^(idle|idle_blink|gaze_.*)$/.test(anim)) {
      this.thinkRelease = undefined;
    } else if (this.activeMoveAnim === 'think') {
      this.thinkRelease = { start: now, age: now - this.moveStartedAt };
    } else if (this.thinkRelease && now - this.thinkRelease.start >= 500) {
      this.thinkRelease = undefined;
    }
    if (anim !== this.activeMoveAnim || input.restart) {
      this.activeMoveAnim = anim;
      this.moveStartedAt = now;
      if (isMove) {
        this.moveSeed = clamp(this.random(), 0, 0.999999);
      }
    }

    const firstStep = this.lastStepAt === null;
    const elapsed = firstStep ? 0 : Math.max(0, now - this.lastStepAt!);
    const dtMs = Math.min(125, elapsed);
    const dtSec = dtMs / 1000;
    this.lastStepAt = now;
    this.walkBlend = reducedMotion || isMove || contact ? 0 :
      clamp(this.walkBlend + (walking ? 1 : -1)*dtSec/WALK_RAMP,0,1);

    if (reducedMotion) {
      this.idleClock = 0;
      this.stride = 0;
      this.springs.reset();
      this.lastPosition = undefined;
      this.lastHeight = 0;
      this.blinkUntil = 0;
      this.nextBlinkAt = null;
      this.tiltDeg = 0;
      this.tiltFromDeg = 0;
      this.tiltTargetDeg = 0;
      this.tiltEaseStartAt = null;
      this.nextTiltAt = null;
    } else {
      if (dtSec > 0) {
        this.idleClock = (this.idleClock + dtSec / ACTOR_IDLE_CYCLE_SEC) % 1;
      }

      if (this.nextBlinkAt === null) {
        this.nextBlinkAt = now + this.nextBlinkDelayMs();
      } else if (now >= this.nextBlinkAt) {
        this.blinkUntil = now + ACTOR_BLINK_DURATION_MS;
        this.nextBlinkAt = this.blinkUntil + this.nextBlinkDelayMs();
      }
    }

    const light = mapLightStateToActorLight(
      input.light,
      input.bigNativeSize,
      input.bigLightPad,
    );

    const gazeAngles = anim.startsWith('gaze_')
      ? computeActorGazeAngles(input.cursor, anim,HEAD_CENTER,true)
      : { lookDeg: 0, pitchDeg: 0 };

    const before = this.lastQuantized;
    const motion = this.petMotion.step(pet,now,dtSec,px,reducedMotion,contact && before
      ? before : {yawDeg:0,...gazeAngles,tiltDeg:0});
    if (contact && motion) {
      this.yawDeg = this.targetYawDeg = motion.yawDeg;
      const q = quantizeActorPose({
        ...motion, angleStep:this.petAngleStep, t:this.idleClock, walk:0, stride:0,
        extraTurns:motion.turns, px, eye:0, mood:resolveMoodIndex(moods,motion.face),
        side:0,back:0,flare:0,light,targetFps:motion.moving ? FPS.active : FPS.quiet,
      });
      this.applyDynamics(q,{...input,anim},elapsed/1000,undefined,motion.brush);
      // Keep gesture and blink samples on the same clock.
      q.urgentKey = 'pet';
      this.lastQuantized = q;
      return q;
    }

    const move = this.thinkRelease ? 'think' : anim;
    if (isActorMove(move)) {
      const elapsedMs = Math.max(0, this.thinkRelease?.age ?? now - this.moveStartedAt);
      const petElapsedMs =
        isEnjoyPet && this.petSessionStartedAt !== null
          ? Math.max(0, now - this.petSessionStartedAt)
          : elapsedMs;
      const cursorOffsetX =
        input.cursor && Number.isFinite(input.cursor.x)
          ? input.cursor.x - input.bigNativeSize.w * 0.5
          : undefined;
      const { spec, output } = evaluateActorMove(move, {
        phoneTime: input.phoneTime,
        thinkReleaseMs: this.thinkRelease && now - this.thinkRelease.start,
        elapsedMs,
        idleClock: this.idleClock,
        reducedMotion,
        px,
        seed: move==='idle_act_yawn' && input.yawnVariant ? (input.yawnVariant==='a'?0:1) : this.moveSeed,
        cursorOffsetX,
        petElapsedMs,
        petSeed: isEnjoyPet ? this.petSessionSeed : this.moveSeed,
      });

      if (motion && pet?.phase==='hiss') {
        output.turns = [...motion.turns,...output.turns];
        output.lookDeg += motion.lookDeg;
        output.yawDeg += motion.yawDeg;
      }
      this.targetYawDeg = output.yawDeg;
      this.yawDeg = output.yawDeg;

      if (!reducedMotion) {
        this.updateTilt(now, true);
      }

      const eye: 0 | 1 | 2 =
        output.eye !== undefined
          ? output.eye
          : output.allowBlink && !reducedMotion && now < this.blinkUntil
            ? 1
            : 0;
      const mood = resolveMoodIndex(moods, output.moodName);

      const quantized = quantizeActorPose({
        t: output.cry ? .2 : this.idleClock,
        yawDeg: this.yawDeg,
        lookDeg: output.lookDeg,
        pitchDeg: 0,
        tiltDeg: 0,
        walk: 0,
        stride: 0,
        wave: output.wave,
        air: output.air,
        crouch: output.crouch,
        extraTurns: output.turns,
        px,
        eye,
        mood,
        side: 0, back: 0, flare: 0,
        light,
        shadowHeightDots: output.shadowHeightDots,
        targetFps: spec.fps,
      });

      quantized.seated=output.seated;
      if (output.yawn!==undefined) {
        quantized.yawn=output.yawn;
        quantized.wrists=output.wrists;
        quantized.key+='|yawn'+output.yawn;
      }
      if (output.cry) {
        quantized.cry=output.cry;
        quantized.key+='|cry'+output.cry.ms;
      }
      if (output.phone) {
        quantized.phone=output.phone;
        quantized.key+='|phone'+JSON.stringify(output.phone);
      }
      if (output.fists || output.ankles) {
        quantized.fists = output.fists;
        quantized.downGaze = output.downGaze;
        quantized.sideGaze = output.sideGaze;
        quantized.ankles = output.ankles;
        quantized.key += '|hands' + output.fists + '|feet' + output.ankles + '|eyes' + output.downGaze + ',' + output.sideGaze;
      }
      this.applyDynamics(quantized, input, elapsed / 1000, output);
      if(!reducedMotion && (move==='idle_act_stretch'||move==='idle_ear_twitch'||move==='idle_tail_flick'||move==='idle_act_yawn'))breathe(quantized,px);
      this.lastQuantized = quantized;
      return quantized;
    }

    if (walking && (motion || now<this.turnUntil)) this.petWalk = true;
    if (!walking && this.petWalk) {
      this.turnUntil = now+850;
      this.petWalk = false;
    }
    const turning = rest || now<this.turnUntil;
    const nextTargetYaw = rest ? input.restSide!*126 : anim === 'walk_r' ? 90 : anim === 'walk_l' ? -90 : 0;
    this.targetYawDeg = nextTargetYaw;

    if (reducedMotion) {
      this.yawDeg = nextTargetYaw;
    } else {
      if (firstStep || dtSec <= 0) {
        this.yawDeg = nextTargetYaw;
      } else {
        const ease = 1 - Math.exp(-dtSec / (turning ? .16 : YAW_EASE_SEC));
        const limit = (turning || motion ? 245 : walking || this.walkBlend ? 460 : 1200)*dtSec;
        this.yawDeg += clamp((nextTargetYaw - this.yawDeg) * ease,-limit,limit);
        if (Math.abs(nextTargetYaw - this.yawDeg) < 0.25) {
          this.yawDeg = nextTargetYaw;
        }
      }

      const walkDelta = walking ? Math.abs(input.walkDeltaNative ?? 0) : 0;
      if (walking && walkDelta > 0) {
        this.stride = (this.stride + walkDelta / ACTOR_STRIDE_DOTS) % 1;
      }

      this.updateTilt(now, walking);
    }

    const eye: 0 | 1 =
      !reducedMotion && (anim === 'idle_blink' || now < this.blinkUntil) ? 1 : 0;

    const active = walking || this.walkBlend || motion || turning || this.tiltEaseStartAt!==null || anim.startsWith('gaze_') ||
      Math.abs(this.yawDeg-nextTargetYaw)>.01;
    // The quiet cache covers a single breath. Gestures use continuous time.
    const idle = !active && anim==='idle' && !input.touch;
    const quantized = quantizeActorPose({
      t: walking ? 0 : idle ? Math.round(this.idleClock*QUIET_PHASES)/QUIET_PHASES : this.idleClock,
      yawDeg: this.yawDeg,
      angleStep:motion || turning || walking || this.walkBlend ? this.petAngleStep : undefined,
      lookDeg: motion?.lookDeg ?? gazeAngles.lookDeg,
      pitchDeg: motion?.pitchDeg ?? gazeAngles.pitchDeg,
      tiltDeg: motion?.tiltDeg ?? this.tiltDeg,
      extraTurns:motion?.turns,
      walk: walking ? 1 : 0,
      stride: this.stride,
      px,
      eye,
      mood: motion ? resolveMoodIndex(moods,motion.face) : input.menuFace ? resolveMoodIndex(moods,input.menuFace) : 0,
      side: 0, back: 0, flare: 0,
      light,
      shadowHeightDots: 0,
      targetFps: active ? FPS.active : FPS.quiet,
    });

    let walkHeight=0;
    if(walking || this.walkBlend){
      const legs=gait(this.stride,smooth(this.walkBlend),px);
      walkHeight=legs.height;
      quantized.extraTurns.push(...legs.turns);
      quantized.ankles=legs.ankles;
      quantized.key+='|gait'+this.stride+','+this.walkBlend;
    }
    this.applyDynamics(quantized, rest ? {...input,anim} : input, elapsed / 1000,undefined,undefined,walkHeight);
    if(!reducedMotion && !rest && !motion && !turning && !this.walkBlend &&
      (anim==='idle'||anim==='idle_blink'||anim.startsWith('gaze_')))breathe(quantized,px);
    if (motion || turning) quantized.urgentKey = 'pet';
    this.lastQuantized = quantized;
    return quantized;
  }

  private applyDynamics(q: QuantizedActorFrame, input: Actor3dFrameInput, dt: number,
    move?: ActorMoveOutput, brush?: {left:number;right:number;tuft:number}, walkHeight=0): void {
    const age = input.now - this.moveStartedAt;
    const pressure = input.pet ? smooth((input.pet.warning-.55)/.45) : input.impatience ?? 0;
    const fur = this.fur.step(input.now, input.anim, age, input.reducedMotion, pressure);
    if (fur.bristle || fur.tailBristle) {
      Object.assign(q, fur);
      q.key += '|fur' + fur.bristle + ',' + fur.tailBristle;
      if (!input.reducedMotion && isHissMove(input.anim)) {
        if (age < 125) q.targetFps = FPS.active;
        const tremor = (Math.floor(age/125)%2 ? -1 : 1)*Math.round(fur.bristle*6);
        q.extraTurns.push(['ahoge', 0, tremor]);
        q.key += '|tuft' + tremor;
      }
    }
    if (input.reducedMotion) {
      if (move?.scales?.length) {
        q.scales = move.scales;
        q.key += '|scale' + JSON.stringify(q.scales);
      }
      return;
    }
    const px = input.px ?? DEFAULT_ACTOR_PX;
    const accents = moveAccents(input.anim, input.now - this.moveStartedAt, px,
      move?.crouch ?? 0, move?.air ?? 0, move?.shadowHeightDots);
    const scales = [...(move?.scales ?? []), ...accents.scales];
    if (scales.length) {
      q.scales = scales;
      q.key += '|scale' + JSON.stringify(scales);
    }

    const pos = input.windowPosition;
    const prev = this.lastPosition;
    const height = walkHeight + (move?.rise ?? move?.cry?.rise ?? 0) + (move?.shadowHeightDots ?? 0) - (move?.crouch ?? 0) * 6;
    const walk = (input.anim === 'walk_l' ? -1 : 1) * Math.abs(input.walkDeltaNative ?? 0);
    let roll = q.tiltDeg + Math.atan(input.bodyShear ?? 0) * 180 / Math.PI;
    let pitch = q.pitchDeg, look=q.lookDeg;
    for (const [name, axis, degrees] of q.extraTurns) {
      if (name !== 'head' && name !== 'chest' && name !== 'hips') continue;
      if (axis === 0) roll += degrees;
      if (axis === 1) pitch += degrees;
      if (axis === 2) look += degrees;
    }
    const springTurns = this.springs.step(dt, {
      ...fur, brush, continuous:q.targetFps===FPS.active,
      walkWeight:smooth(this.walkBlend),
      strideRoll:q.extraTurns.find(([name,axis])=>name==='hips' && axis===0)?.[2],
      strideHeight:walkHeight,
      x: pos && prev ? pos[0] - prev[0] : q.walk ? walk : 0,
      up: (pos && prev ? prev[1] - pos[1] : 0) + height - this.lastHeight,
      yaw: this.yawDeg,
      roll, pitch, look:look*(1-smooth(this.walkBlend)),
      side: move?.side, back: move?.back, flare: move?.flare,
    });
    this.lastPosition = pos;
    this.lastHeight = height;
    const extra = quantizeTurns([...accents.turns, ...springTurns], q.yawDeg, px,q.targetFps===FPS.active);
    if (extra.turns.length) {
      q.extraTurns.push(...extra.turns);
      q.key += '|dynamics' + extra.key;
    }
    // A resting head tilt keeps the quiet cadence.
    if (springTurns.length && !this.tiltDeg && !brush) q.targetFps = FPS.active;
  }

  /** Decide whether `her.draw()` should run on this tick given throttle & pose cache. */
  shouldRedraw(now: number, q: QuantizedActorFrame): boolean {
    if (this.cachedImage === null || this.lastPoseKey === null) {
      return true;
    }
    if (q.key === this.lastPoseKey) {
      return false;
    }
    return this.cadence.due(now,q.urgentKey!==this.lastUrgentKey ? FPS.active : q.targetFps);
  }

  /**
   * Step internal motion and redraw `frame` only when needed.
   * Returns `{ image, redrawn, quantized }`.
   */
  render(
    frame: Pick<ActorFrameInstance, 'draw'> & Partial<Pick<ActorFrameInstance,'LM'>>,
    input: Actor3dFrameInput,
  ): { image: ImageData; redrawn: boolean; quantized: QuantizedActorFrame } {
    if(!this.displayed)frame.LM?.resetCuffs?.();
    const q = this.step(input);
    if(frame.LM?.clothMoving){
      q.key+='|cloth'+input.now;
      q.targetFps=FPS.active;
    }
    // Keep the actual last pose for the chin-to-pocket handoff and interruptions.
    const toPhone=!!q.phone;
    const toYawn=q.yawn!==undefined;
    const toCry=!!q.cry;
    if (input.reducedMotion) this.cryBlend=undefined;
    else if (this.displayed && toCry!==(this.cryBlend?.enter ?? !!this.displayed.cry)) {
      this.cryBlend={start:input.now,...this.displayed,enter:toCry};
      this.departing=this.thinking=this.walkingPose=undefined;
    }
    const cryAge=this.cryBlend ? input.now-this.cryBlend.start : Infinity;
    if (cryAge>=240) this.cryBlend=undefined;
    if (this.cryBlend) {
      q.targetFps=FPS.active;
      q.key+='|cryBlend'+cryAge;
    }
    const changed=this.displayed && (this.displayed.anim!==this.activeMoveAnim || input.restart);
    if (input.reducedMotion || changed || (this.departing && this.departing.toPhone!==toPhone)) this.departing=undefined;
    if (!input.reducedMotion && !this.departing && !this.cryBlend && !toCry) {
      if (changed && this.displayed && (this.displayed.raised || this.displayed.anim==='tidy-nest' || this.displayed.pose.seated || q.wave!==null) && !this.thinkRelease) {
        this.departing={start:input.now,from:this.displayed.pose,toPhone};
      } else if (this.thinking && (this.thinking.yawn!==undefined ? !toYawn : q.downGaze===undefined || !!this.thinking.phone!==toPhone)) {
        this.departing={start:input.now,from:this.thinking,toPhone};
      } else if (this.walkingPose?.walk && !q.walk && !this.walkBlend &&
          (q.downGaze===undefined || toPhone)) {
        // A click or the phone can replace the gait before its normal ramp.
        this.departing={start:input.now,from:this.walkingPose,toPhone};
      }
    }
    if (this.departing) {
      const age=input.now-this.departing.start;
      if (age>=handoffDuration(this.departing.from)) {
        this.departing=this.thinking=undefined;
      } else {
        q.key+='|leave'+age;
        q.targetFps=FPS.active;
      }
    }
    const speech = speechFor(input.speech??input.previewSpeech,q,input.moods ?? DEFAULT_ACTOR_MOODS);
    if (speech) {
      q.key += speech.key;
      q.urgentKey += speech.key;
    }
    if (input.touch) {
      const key = JSON.stringify(input.touch);
      q.key += key;
      q.urgentKey += key;
    }
    if (this.shouldRedraw(input.now, q)) {
      const pose = buildActorPose(q);
      if (this.raisedMove() && pose.fists?.some(v=>v>0)) pose.raisedSleeves=true;
      if (this.activeMoveAnim==='tidy-nest') pose.tidying=true;
      if (this.activeMoveAnim==='idle_act_stretch' && pose.raisedSleeves) pose.stretch=true;
      pose.wrists=q.wrists ?? motionWrists(this.activeMoveAnim,pose,(input.now-this.moveStartedAt)*.024);
      if (this.cryBlend) {
        const from=this.cryBlend.pose;
        blendFromPose(from,pose,cryAge/240*handoffDuration(from));
        if(toCry && cryAge<180)pose.mood=from.mood;
        pose.tailBristle=(from.tailBristle??0)*(1-cryAge/240)+(pose.tailBristle??0)*cryAge/240;
      }
      if (this.departing) blendFromPose(this.departing.from,pose,input.now-this.departing.start);
      this.walkingPose=!input.reducedMotion && (q.walk || this.walkBlend || this.departing && !this.departing.from.chinRest) ? pose : undefined;
      this.thinking=!this.cryBlend && !toCry && (toYawn && q.mood!==0 || pose.chinRest && pose.fists?.some(v=>v>.01)) ? pose : undefined;
      pose.collision={now:input.now};
      pose.noPhysics=input.reducedMotion;
      if (input.anim==='idle' && !input.touch && !input.pet && !input.restSide &&
          !input.reducedMotion && q.targetFps===FPS.quiet && !q.eye) pose.loopKey=q.key;
      if (input.touch) touchPose(pose,input.touch,input.px??DEFAULT_ACTOR_PX);
      if (speech) applySpeech(pose,speech);
      const image = frame.draw(pose, q.light);
      const raised=!!(frame.LM?.sleevesRaised || pose.raisedSleeves || pose.wave!=null);
      this.displayed={pose,cry:q.cry,raised,anim:this.activeMoveAnim};
      if (q.cry && cryAge>=180) paintCry(image,q.cry,cryAge>=225 && !q.cry.parted);
      if (this.cryBlend?.cry && !toCry && cryAge<55) paintCry(image,this.cryBlend.cry,cryAge<25 && !this.cryBlend.cry.parted);
      this.cachedImage = image;
      this.lastPoseKey = q.key;
      this.cadence.mark(input.now,q.urgentKey!==this.lastUrgentKey ? FPS.active : q.targetFps);
      this.lastUrgentKey = q.urgentKey;
      this.drawCalls += 1;
      return { image, redrawn: true, quantized: q };
    }
    return { image: this.cachedImage!, redrawn: false, quantized: q };
  }

  private raisedMove() {
    return this.activeMoveAnim==='idle_act_stretch' || this.activeMoveAnim==='cheer' || this.activeMoveAnim==='cheer@big';
  }

  private nextBlinkDelayMs(): number {
    const r = clamp(this.random(), 0, 1);
    return ACTOR_BLINK_MIN_MS + r * (ACTOR_BLINK_MAX_MS - ACTOR_BLINK_MIN_MS);
  }

  private nextTiltHoldMs(): number {
    const r = clamp(this.random(), 0, 1);
    return ACTOR_TILT_HOLD_MIN_MS + r * (ACTOR_TILT_HOLD_MAX_MS - ACTOR_TILT_HOLD_MIN_MS);
  }

  private pickTiltMagnitude(): number {
    const r = clamp(this.random(), 0, 0.999999);
    const span = ACTOR_TILT_MAX_DEG - ACTOR_TILT_MIN_DEG + 1;
    return ACTOR_TILT_MIN_DEG + Math.floor(r * span);
  }

  private startTiltTransition(now: number, targetDeg: number): void {
    this.tiltFromDeg = this.tiltDeg;
    this.tiltTargetDeg = targetDeg;
    this.tiltEaseStartAt = now;
  }

  private updateTilt(now: number, walking: boolean): void {
    if (walking) {
      this.nextTiltAt = null;
      if (this.tiltTargetDeg !== 0) {
        this.startTiltTransition(now, 0);
      }
    } else if (this.nextTiltAt === null) {
      this.nextTiltAt = now + this.nextTiltHoldMs();
    } else if (now >= this.nextTiltAt) {
      let nextTarget: number;
      if (this.tiltTargetDeg === 0) {
        const sign = this.random() < 0.5 ? -1 : 1;
        nextTarget = sign * this.pickTiltMagnitude();
      } else if (this.random() < 0.5) {
        nextTarget = 0;
      } else {
        nextTarget = -Math.sign(this.tiltTargetDeg) * this.pickTiltMagnitude();
      }
      this.startTiltTransition(now, nextTarget);
      this.nextTiltAt = now + ACTOR_TILT_EASE_MS + this.nextTiltHoldMs();
    }

    if (this.tiltEaseStartAt !== null) {
      const elapsed = now - this.tiltEaseStartAt;
      if (elapsed >= ACTOR_TILT_EASE_MS) {
        this.tiltDeg = this.tiltTargetDeg;
        this.tiltEaseStartAt = null;
      } else if (elapsed > 0) {
        const u = clamp(elapsed / ACTOR_TILT_EASE_MS, 0, 1);
        const eased = u * u * (3 - 2 * u);
        this.tiltDeg = this.tiltFromDeg + (this.tiltTargetDeg - this.tiltFromDeg) * eased;
      }
    }
  }
}
