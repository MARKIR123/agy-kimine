import { FPS, type ActorRate } from './cadence.js';
import type { ActorScale, ActorTurn } from './types.js';
import { phonePose, PHONE_END, PHONE_HOLD, type PhoneTime, type PhonePose } from './phone.js';
import { thinkPose } from './think.js';

/** Default pixel scale in meters from actor.json (used when runtime px is unavailable in tests). */
export const DEFAULT_ACTOR_PX = 0.010308477237048664;

/**
 * Seat underside height above standing soles from kit/moves.js comment (0.47 m ≈ 46 dots).
 * In a chair scene with dangling legs the seat top sits 46 dots above soles; on the desktop
 * floor/taskbar inside the 128×144 canvas, unshifted `ActorMoves.sit(1, 0)` reaches row 130
 * (vs standing baseline row 141), so lowering hips by 11 dots seats her cleanly on the ground
 * line with zero bottom clipping and matches the old 2D idle_act_sit drop (oy=11, h=119).
 */
export const SIT_THIGH_HEIGHT_M = 0.47;
export const SIT_FLOOR_DROP_DOTS = 11;
export const SIT_VIEW_YAW_DEG = 37.5; // snapped 7.5° step inside 30–45°

export type ActorMoodName =
  | 'open'
  | 'shut'
  | 'happy'
  | 'laugh'
  | 'shock'
  | 'cry'
  | 'sleepy'
  | 'dizzy'
  | 'sulk'
  | 'calm'
  | 'yawn'
  | 'hiss'
  | 'scheme'
  | 'moved'
  | 'annoyed'
  | 'smile'
  | 'shy'
  | 'smug';

export const DEFAULT_ACTOR_MOODS: readonly ActorMoodName[] = [
  'open',
  'shut',
  'happy',
  'laugh',
  'shock',
  'cry',
  'sleepy',
  'dizzy',
  'sulk',
  'calm',
  'yawn',
  'hiss',
  'scheme',
  'moved',
  'annoyed',
  'smile',
  'shy',
  'smug',
];

export const STEP2_MOVE_NAMES = [
  'wave_oh',
  'sulk',
  'idle_act_look_back',
  'idle_act_look_up',
  'idle_act_think',
  'idle_act_sit',
  'cheer',
  'float_0',
  'fall_0',
  'land_0',
  'dragged',
  'shocked',
  'cry',
  'dizzy',
  'doze',
  'listen',
  'think',
] as const;

export const STEP3_MOVE_NAMES = [
  'pet_enjoy',
  'pet_enjoy@head',
  'pet_enjoy@face',
  'pet_enjoy@body',
  'pet_enjoy@smug',
  'rub_head_l_0',
  'rub_head_l_1',
  'rub_head_r_0',
  'rub_head_r_1',
  'rub_head_m_0',
  'rub_face_l_0',
  'rub_face_l_1',
  'rub_face_r_0',
  'rub_face_r_1',
  'rub_chin_0',
  'rub_chin_1',
  'rub_ear_twitch_0',
  'rub_ear_shy_0',
  'rub_belly_shy_0',
  'rub_belly_guard_0',
  'rub_belly_angry_0',
  'pet_annoyed',
  'hiss',
  'hiss@1',
  'hiss@2',
  'hiss@3',
  'hiss@4',
  'idle_act_yawn',
  'idle_act_scratch',
  'face_scheme',
  'face_moved',
] as const;

export const ACTOR_MOVE_NAMES = [
  'idle_ear_twitch','idle_tail_flick',
  'phone',
  ...STEP2_MOVE_NAMES,
  ...STEP3_MOVE_NAMES,
] as const;

export type Step2MoveName = (typeof STEP2_MOVE_NAMES)[number];
export type Step3MoveName = (typeof STEP3_MOVE_NAMES)[number];
export type ActorMoveName = (typeof ACTOR_MOVE_NAMES)[number];

const STEP2_MOVE_SET: ReadonlySet<string> = new Set(STEP2_MOVE_NAMES);
const STEP3_MOVE_SET: ReadonlySet<string> = new Set(STEP3_MOVE_NAMES);
const ACTOR_MOVE_SET: ReadonlySet<string> = new Set(ACTOR_MOVE_NAMES);

export const TSUNDERE_DELAY_MS = 160;
export const TSUNDERE_RESIST_END_MS = 650;
export const TSUNDERE_MELT_END_MS = 900;
export const TSUNDERE_SHY_PEEK_PROB = 0.35;
export const TSUNDERE_SHY_PEEK_START_MS = 2100;
export const TSUNDERE_SHY_PEEK_GLANCE_MS = 280;
export const TSUNDERE_SHY_PEEK_AVERT_MS = 400;
export const TSUNDERE_SHY_PEEK_PERIOD_MS = 4800;

export interface ActorMoveContext {
  phoneTime?: PhoneTime;
  thinkReleaseMs?: number;
  /** Elapsed milliseconds since this move started. */
  elapsedMs: number;
  /** Smooth idle clock 0..1 (3.8s cycle). */
  idleClock: number;
  /** Whether reduced motion is active (static pose + face only, no bob/sway/hop). */
  reducedMotion: boolean;
  /** Meters per native pixel from actor.json (default DEFAULT_ACTOR_PX). */
  px?: number;
  /** Optional random seed [0, 1) sampled when this move instance began (e.g. look-back side). */
  seed?: number;
  /**
   * Optional horizontal pointer offset in Big Cat native space relative to center:
   * negative = cursor on viewer's left, positive = cursor on viewer's right, 0/undefined = centered/none.
   */
  cursorOffsetX?: number;
  /**
   * Continuous elapsed ms across an uninterrupted petting enjoyment session
   * (persists across rub_head_l_0 <-> rub_head_l_1 or rub_chin_0 <-> rub_chin_1 switches).
   * Defaults to `elapsedMs` when omitted.
   */
  petElapsedMs?: number;
  /**
   * Session-stable random seed [0, 1) for tsundere variation (resist face & occasional shy peek).
   * Defaults to `seed` when omitted.
   */
  petSeed?: number;
}

export interface ActorMoveOutput {
  phone?: PhonePose;
  downGaze?: number;
  sideGaze?: number;
  fists?: [number, number];
  ankles?: [number, number];
  /** Mood name to resolve via `her.moods.indexOf(moodName)`. */
  moodName: ActorMoodName;
  /** Explicit eye state (0 open, 1 shut, 2 happy); undefined allows natural random blinking. */
  eye?: 0 | 1 | 2;
  /** Target body yaw in degrees (0 = facing viewer, + = viewer's right). */
  yawDeg: number;
  /** Head horizontal turn in degrees (±38°). */
  lookDeg: number;
  /** Built-in wave clock 0..1 or null. */
  wave: number | null;
  /** Built-in air phase -1..1 (0 = grounded). */
  air: number;
  /** Built-in crouch 0..1. */
  crouch: number;
  /** Bone turns [bone, axis, degrees, upMeters?, forwardMeters?]. */
  turns: ActorTurn[];
  scales?: ActorScale[];
  /** Optional secondary spring impulses. */
  side?: number;
  back?: number;
  flare?: number;
  /** Approximate jump elevation in native dots (for shrinking ground shadow during hops). */
  shadowHeightDots: number;
  /** Whether natural random blinking is allowed during this move. */
  allowBlink: boolean;
}

export interface ActorMoveSpec {
  readonly name: ActorMoveName;
  /** Canonical duration in ms matching BigCatBrain / big.json. */
  readonly durationMs: number;
  /** Whether the animation loops when held beyond durationMs. */
  readonly loop: boolean;
  /** Target update cadence: all scripted moves use the active cadence. */
  readonly fps: ActorRate;
  /** Smooth strength fade-in duration in ms. */
  readonly fadeInMs: number;
  /** Smooth strength fade-out duration in ms (0 for looping/held poses). */
  readonly fadeOutMs: number;
  /** Evaluate pose for strength k ∈ [0, 1] and context. */
  evaluate(k: number, ctx: ActorMoveContext): ActorMoveOutput;
}

const ENJOY_PET_MOVE_SET: ReadonlySet<string> = new Set([
  'pet_enjoy',
  'pet_enjoy@head',
  'pet_enjoy@face',
  'pet_enjoy@body',
  'rub_head_l_0',
  'rub_head_l_1',
  'rub_head_r_0',
  'rub_head_r_1',
  'rub_head_m_0',
  'rub_face_l_0',
  'rub_face_l_1',
  'rub_face_r_0',
  'rub_face_r_1',
  'rub_chin_0',
  'rub_chin_1',
]);

export function isStep2Move(anim: string): anim is Step2MoveName {
  return STEP2_MOVE_SET.has(anim);
}

export function isStep3Move(anim: string): anim is Step3MoveName {
  return STEP3_MOVE_SET.has(anim);
}

export function isActorMove(anim: string): anim is ActorMoveName {
  return ACTOR_MOVE_SET.has(anim);
}

export function isHissMove(anim: string): boolean {
  return (anim === 'hiss' || anim.startsWith('hiss@')) && isActorMove(anim);
}

export function isEnjoyPetMove(anim: string): boolean {
  return ENJOY_PET_MOVE_SET.has(anim);
}

/** Resolve mood index dynamically from `her.moods` (never hardcoded). */
export function resolveMoodIndex(
  moods: readonly string[],
  moodName: ActorMoodName,
): number {
  if (moodName === 'open') return 0;
  const idx = moods.indexOf(moodName);
  return idx >= 0 ? idx : 0;
}

/** Convert `moves.js` seat underside height (0.47 m) into native dots. */
export function sitThighHeightDots(px = DEFAULT_ACTOR_PX): number {
  if (!Number.isFinite(px) || px <= 0) return Math.round(SIT_THIGH_HEIGHT_M / DEFAULT_ACTOR_PX);
  return Math.round(SIT_THIGH_HEIGHT_M / px);
}

/** Compute whole-dot hips drop for `idle_act_sit` at strength k ∈ [0, 1]. */
export function computeSitDropDots(k: number): number {
  return Math.round(clamp01(k) * SIT_FLOOR_DROP_DOTS);
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.min(1, Math.max(0, v));
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Compute smooth 0..1 envelope with fade-in and (for non-looping moves) fade-out. */
export function computeMoveStrength(
  spec: Pick<ActorMoveSpec, 'durationMs' | 'loop' | 'fadeInMs' | 'fadeOutMs'>,
  elapsedMs: number,
  reducedMotion = false,
): number {
  if (reducedMotion) return 1;
  const t = Math.max(0, elapsedMs);
  const fadeIn = spec.fadeInMs > 0 ? smoothstep(0, spec.fadeInMs, t) : 1;
  if (spec.loop || spec.fadeOutMs <= 0) {
    return fadeIn;
  }
  const fadeOutStart = Math.max(0, spec.durationMs - spec.fadeOutMs);
  const fadeOut = 1 - smoothstep(fadeOutStart, spec.durationMs, t);
  return Math.min(fadeIn, fadeOut);
}

/** Lead-in helper: head/ears start at delay=0, arms follow, legs last (MOVES.md). */
function staged(elapsedMs: number, delayMs: number, durMs: number, reducedMotion: boolean): number {
  if (reducedMotion) return 1;
  return smoothstep(delayMs, delayMs + durMs, elapsedMs);
}

/** Whole-dot vertical offset helper in meters (`turn(b, 0, 0, ±dots*PX)`). */
function dotsToMeters(dots: number, px: number): number {
  const whole = Math.round(dots);
  return whole === 0 ? 0 : whole * px;
}

/**
 * Compensate `live.js` built-in crouch drop (`-round(9*c)*PX` vs quadratic knee shortening)
 * so crouching soles stay planted on row 141 without clipping row 143.
 */
function crouchFloorCompDots(crouch: number): number {
  const c = clamp01(crouch);
  if (c <= 0.03) return 0;
  return Math.min(8, Math.ceil(9 * c));
}

/** Pure TS mirror of `kit/moves.js` `ActorMoves.sit` when window.ActorMoves is absent in tests. */
function evalSitTurns(k: number, idleClock: number): ActorTurn[] {
  if (typeof window !== 'undefined' && window.ActorMoves?.sit) {
    return window.ActorMoves.sit(k, idleClock);
  }
  const g = 4 * Math.sin(idleClock * 2 * Math.PI);
  const out: ActorTurn[] = [];
  for (const [q, s] of [
    ['L', 1],
    ['R', -1],
  ] as const) {
    out.push(
      [`thigh${q}`, 1, -80 * k],
      [`thigh${q}`, 0, 3 * s * k],
      [`shin${q}`, 1, (70 + g * s) * k],
      [`arm${q}`, 1, -20 * k],
      [`fore${q}`, 1, -24 * k],
    );
  }
  out.push(
    ['skirtF', 1, -56 * k],
    ['skirtL', 0, 8 * k],
    ['skirtR', 0, -8 * k],
    ['skirtB', 1, -6 * k],
  );
  return out;
}

/** Evaluate a grounded hop with pre-crouch, parabola air phase, and landing crouch (MOVES.md). */
function evalHop(
  phaseMs: number,
  crouchInMs: number,
  airMs: number,
  crouchOutMs: number,
  peakDots: number,
): { crouch: number; air: number; heightDots: number } {
  if (phaseMs < 0) return { crouch: 0, air: 0, heightDots: 0 };
  if (phaseMs < crouchInMs) {
    const u = phaseMs / crouchInMs;
    return { crouch: Math.sin((u * Math.PI) / 2), air: 0, heightDots: 0 };
  }
  const airElapsed = phaseMs - crouchInMs;
  if (airElapsed < airMs) {
    const v = airElapsed / airMs;
    const heightDots = Math.round(peakDots * 4 * v * (1 - v));
    // air: +1 rising -> 0 peak -> -1 falling
    const airVal = 1 - 2 * v;
    return { crouch: 0, air: Math.abs(airVal) < 0.05 ? 0.05 : airVal, heightDots };
  }
  const outElapsed = airElapsed - airMs;
  if (outElapsed < crouchOutMs) {
    const u = 1 - outElapsed / crouchOutMs;
    return { crouch: u * u, air: 0, heightDots: 0 };
  }
  return { crouch: 0, air: 0, heightDots: 0 };
}

function idleAccent(name:'idle_ear_twitch'|'idle_tail_flick'):ActorMoveSpec {
  const ear=name==='idle_ear_twitch',durationMs=ear?560:780;
  return {
    name,durationMs,loop:false,fps:FPS.active,fadeInMs:0,fadeOutMs:0,
    evaluate(_strength,{elapsedMs,reducedMotion,seed=.5}){
      const turns:ActorTurn[]=[];
      const t=clamp01(elapsedMs/durationMs);
      if(!reducedMotion && t<1){
        if(ear){
          // Pick once per gesture. Both ears have a slight offset.
          for(const sign of [1,-1]){
            if(seed<1/3 && sign<0 || seed>=1/3 && seed<2/3 && sign>0)continue;
            const phase=clamp01((t-(sign<0 && seed>=2/3?.07:0))/.93);
            const pulse=Math.sin(Math.PI*phase)**2;
            const side=sign>0?'earL':'earR';
            turns.push([side,0,sign*10.8*pulse],[side,1,-4*Math.sin(2*Math.PI*phase)*pulse]);
          }
        }else{
          // The ongoing slow tail wave stays in phase under the tip gesture.
          for(let i=4;i<=7;i++){
            const u=clamp01((t-.05*(i-4))/.85);
            const pulse=Math.sin(Math.PI*u)**2;
            turns.push(['tail'+i,2,(seed<.5?-1:1)*(i-3)*2.3*Math.sin(2*Math.PI*u)*pulse],
              ['tail'+i,1,(i-3)*1.45*pulse]);
          }
        }
      }
      return {moodName:'open',yawDeg:0,lookDeg:0,wave:null,air:0,crouch:0,turns,
        shadowHeightDots:0,allowBlink:true};
    }
  };
}
const MOVE_SPECS: Readonly<Record<ActorMoveName, ActorMoveSpec>> = {
  idle_ear_twitch:idleAccent('idle_ear_twitch'),
  idle_tail_flick:idleAccent('idle_tail_flick'),
  /** Waiting report: cheerful wave + happy smile + crisp little hop with crouch weight. */
  wave_oh: {
    name: 'wave_oh',
    durationMs: 2000,
    loop: true,
    fps: FPS.active,
    fadeInMs: 120,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      const px = ctx.px ?? DEFAULT_ACTOR_PX;
      if (ctx.reducedMotion) {
        return {
          moodName: 'open',
          eye: 2,
          yawDeg: 0,
          lookDeg: 0,
          wave: 0.25,
          air: 0,
          crouch: 0,
          turns: [['head', 0, -4, 0, 0]],
          shadowHeightDots: 0,
          allowBlink: false,
        };
      }
      const cycleMs = ctx.elapsedMs % 1600;
      const wave = (ctx.elapsedMs / 1100) % 1;
      // Single small joyful hop early in the wave (90ms crouch -> 380ms air -> 220ms recover)
      const hop = evalHop(cycleMs, 90, 380, 220, 5);
      const crouchAmt = hop.crouch * 0.65;
      const hipsLiftDots = hop.heightDots + crouchFloorCompDots(crouchAmt);
      const turns: ActorTurn[] = [['head', 0, -4 * k, 0, 0]];
      if (hipsLiftDots > 0) {
        turns.push(['hips', 0, 0, dotsToMeters(hipsLiftDots, px), 0]);
      }
      return {
        moodName: hop.heightDots > 0 ? 'laugh' : 'open',
        eye: hop.heightDots > 0 ? 0 : 2,
        yawDeg: 0,
        lookDeg: 0,
        wave,
        air: hop.air * 0.45,
        crouch: crouchAmt,
        turns,
        shadowHeightDots: hop.heightDots,
        allowBlink: false,
      };
    },
  },

  /** Post-hiss sulk: smoothly turns her back (yaw -> 180°), pouts, then turns back with sulk face. */
  sulk: {
    name: 'sulk',
    durationMs: 3000,
    loop: false,
    fps: FPS.active,
    fadeInMs: 180,
    fadeOutMs: 200,
    evaluate(k, ctx) {
      const px = ctx.px ?? DEFAULT_ACTOR_PX;
      if (ctx.reducedMotion) {
        return {
          moodName: 'sulk',
          eye: 0,
          yawDeg: -22.5,
          lookDeg: 15,
          wave: null,
          air: 0,
          crouch: 0,
          turns: [
            ['head', 1, 6, 0, 0],
            ['earL', 1, -8, 0, 0],
            ['earR', 1, -8, 0, 0],
          ],
          shadowHeightDots: 0,
          allowBlink: false,
        };
      }
      const t = ctx.elapsedMs;
      // 0..450ms turn away to 180°, 450..2250ms hold back turned, 2250..2850ms turn back to front showing sulk face
      const turnAway = smoothstep(0, 450, t);
      const turnBack = smoothstep(2250, 2850, t);
      const yawDeg = 180 * (turnAway - turnBack);
      // Head leads the turn back slightly so she peeks over her shoulder with sulk face
      const headLead = turnBack > 0 && turnBack < 1 ? -22.5 * Math.sin(turnBack * Math.PI) : 0;
      const huffDots = t >= 600 && t < 2200 ? (Math.sin((t / 500) * Math.PI * 2) > 0.4 ? -1 : 0) : 0;
      const earK = Math.max(0.4, k);
      const turns: ActorTurn[] = [
        ['head', 1, 7 * earK, 0, 0],
        ['earL', 1, -9 * earK, 0, 0],
        ['earR', 1, -9 * earK, 0, 0],
        ['armL', 2, -16 * earK, 0, 0],
        ['armR', 2, 16 * earK, 0, 0],
      ];
      if (huffDots !== 0) {
        turns.push(['chest', 0, 0, dotsToMeters(huffDots, px), 0]);
      }
      return {
        moodName: 'sulk',
        eye: 0,
        yawDeg,
        lookDeg: headLead,
        wave: null,
        air: 0,
        crouch: 0,
        turns,
        shadowHeightDots: 0,
        allowBlink: false,
      };
    },
  },

  /** Idle action: glances back (~135° yaw) with head leading body, pauses, then returns. */
  idle_act_look_back: {
    name: 'idle_act_look_back',
    durationMs: 2330,
    loop: false,
    fps: FPS.active,
    fadeInMs: 180,
    fadeOutMs: 220,
    evaluate(k, ctx) {
      const side = (ctx.seed ?? 0.25) < 0.5 ? 1 : -1;
      if (ctx.reducedMotion) {
        return {
          moodName: 'open',
          yawDeg: side * 135,
          lookDeg: side * 22.5,
          wave: null,
          air: 0,
          crouch: 0,
          turns: [],
          shadowHeightDots: 0,
          allowBlink: true,
        };
      }
      const t = ctx.elapsedMs;
      // Head turns first (0..320ms), body follows (180..820ms), holds, then head leads return (1480..2000ms), body follows (1620..2330ms)
      const headIn = smoothstep(0, 320, t);
      const headOut = smoothstep(1480, 2000, t);
      const bodyIn = smoothstep(180, 820, t);
      const bodyOut = smoothstep(1620, 2330, t);

      const bodyBlend = clamp01(bodyIn - bodyOut);
      const headLeadBlend = clamp01(headIn - headOut);
      const yawDeg = side * 135 * bodyBlend;
      // Extra head turn while initiating or holding glance
      const lookDeg = side * (30 * headLeadBlend);
      const turns: ActorTurn[] = [
        ['earL', 1, -6 * headLeadBlend, 0, 0],
        ['earR', 1, -6 * headLeadBlend, 0, 0],
        ['head', 0, -side * 3 * k, 0, 0],
      ];
      return {
        moodName: 'open',
        yawDeg,
        lookDeg,
        wave: null,
        air: 0,
        crouch: 0,
        turns,
        shadowHeightDots: 0,
        allowBlink: true,
      };
    },
  },

  /** Idle action: tilts head upward curiously (negative Y = look up). */
  idle_act_look_up: {
    name: 'idle_act_look_up',
    durationMs: 1596,
    loop: false,
    fps: FPS.active,
    fadeInMs: 300,
    fadeOutMs: 320,
    evaluate(k, ctx) {
      const headK = ctx.reducedMotion ? 1 : k;
      const bodyK = ctx.reducedMotion ? 1 : Math.min(k, staged(ctx.elapsedMs, 60, 260, false));
      const turns: ActorTurn[] = [
        ['head', 1, -22 * headK, 0, 0],
        ['earL', 1, -9 * headK, 0, 0],
        ['earR', 1, -9 * headK, 0, 0],
        ['ahoge', 1, -12 * headK, 0, 0],
        ['chest', 1, -7 * bodyK, 0, 0],
      ];
      return {
        moodName: 'open',
        yawDeg: 0,
        lookDeg: 0,
        wave: null,
        air: 0,
        crouch: 0,
        turns,
        shadowHeightDots: 0,
        allowBlink: true,
      };
    },
  },

  /** Done report: laugh face + both arms raised high + rhythmic small celebratory hops. */
  cheer: {
    name: 'cheer',
    durationMs: 2500,
    loop: true,
    fps: FPS.active,
    fadeInMs: 140,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      const px = ctx.px ?? DEFAULT_ACTOR_PX;
      const armK = staged(ctx.elapsedMs, 40, 140, ctx.reducedMotion) * k;
      const hopPeriodMs = 820;
      const hop = ctx.reducedMotion
        ? { crouch: 0, air: 0, heightDots: 0 }
        : evalHop(ctx.elapsedMs % hopPeriodMs, 90, 400, 220, 6);
      const armWave = ctx.reducedMotion ? 0 : 8 * Math.sin((ctx.elapsedMs / 240) * Math.PI * 2);
      const turns: ActorTurn[] = [
        ['earL', 1, -10 * k, 0, 0],
        ['earR', 1, -10 * k, 0, 0],
        ['ahoge', 0, ctx.reducedMotion ? 0 : 7 * Math.sin((ctx.elapsedMs / 200) * Math.PI * 2), 0, 0],
        ['armL', 0, (108 + armWave) * armK, 0, 0],
        ['armR', 0, -(108 - armWave) * armK, 0, 0],
        ['foreL', 0, 14 * armK, 0, 0],
        ['foreR', 0, -14 * armK, 0, 0],
        ['chest', 1, -4 * k, 0, 0],
      ];
      const crouchAmt = hop.crouch * 0.7;
      const hipsLiftDots = hop.heightDots + crouchFloorCompDots(crouchAmt);
      if (hipsLiftDots > 0) {
        turns.push(['hips', 0, 0, dotsToMeters(hipsLiftDots, px), 0]);
      }
      return {
        moodName: 'laugh',
        eye: 0,
        yawDeg: 0,
        lookDeg: 0,
        wave: null,
        air: hop.air * 0.35,
        crouch: crouchAmt,
        turns,
        shadowHeightDots: hop.heightDots,
        allowBlink: false,
      };
    },
  },

  /** Picked up / held in the air: arms raised up, legs dangling with gentle kick, shock face. */
  float_0: {
    name: 'float_0',
    durationMs: 1200,
    loop: true,
    fps: FPS.active,
    fadeInMs: 120,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      return evalDraggedPose(k, ctx, 'shock');
    },
  },

  /** Legacy/fallback dragged pose (identical dangling mechanic with sulk/shock flair). */
  dragged: {
    name: 'dragged',
    durationMs: 1200,
    loop: true,
    fps: FPS.active,
    fadeInMs: 120,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      return evalDraggedPose(k, ctx, 'sulk');
    },
  },

  /** Falling after release: built-in `air` pose sweeping upward-peak -> downward fall + shock face. */
  fall_0: {
    name: 'fall_0',
    durationMs: 530,
    loop: false,
    fps: FPS.active,
    fadeInMs: 60,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      const px = ctx.px ?? DEFAULT_ACTOR_PX;
      if (ctx.reducedMotion) {
        return {
          moodName: 'shock',
          eye: 0,
          yawDeg: 0,
          lookDeg: 0,
          wave: null,
          air: -0.7,
          crouch: 0,
          turns: [['hips', 0, 0, dotsToMeters(3, px), 0]],
          shadowHeightDots: 0,
          allowBlink: false,
        };
      }
      // Transition from mild upward/peak (+0.35) to full downward fall (-1.0), lifted +3 dots inside 128x144
      const u = clamp01(ctx.elapsedMs / 320);
      const airVal = 0.35 - 1.35 * u;
      return {
        moodName: 'shock',
        eye: 0,
        yawDeg: 0,
        lookDeg: 0,
        wave: null,
        air: Math.abs(airVal) < 0.05 ? -0.05 : airVal,
        crouch: 0,
        turns: [
          ['hips', 0, 0, dotsToMeters(3, px), 0],
          ['head', 1, 6 * k, 0, 0],
        ],
        shadowHeightDots: 0,
        allowBlink: false,
      };
    },
  },

  /** Ground landing impact & recovery: crisp crouch on impact easing smoothly back to stand. */
  land_0: {
    name: 'land_0',
    durationMs: 870,
    loop: false,
    fps: FPS.active,
    fadeInMs: 40,
    fadeOutMs: 0,
    evaluate(_k, ctx) {
      const px = ctx.px ?? DEFAULT_ACTOR_PX;
      if (ctx.reducedMotion) {
        return {
          moodName: 'open',
          eye: 1,
          yawDeg: 0,
          lookDeg: 0,
          wave: null,
          air: 0,
          crouch: 0.65,
          turns: [['hips', 0, 0, dotsToMeters(crouchFloorCompDots(0.65), px), 0]],
          shadowHeightDots: 0,
          allowBlink: false,
        };
      }
      const t = ctx.elapsedMs;
      // Fast compress in first 90ms, brief hold, smooth elastic stand-up through 870ms
      const crouch = clamp01(
        t < 90
          ? 0.65 + 0.35 * smoothstep(0, 90, t)
          : 1 - smoothstep(130, 820, t),
      );
      const wince = t < 240;
      const turns: ActorTurn[] = [
        ['armL', 0, 22 * crouch, 0, 0],
        ['armR', 0, -22 * crouch, 0, 0],
      ];
      const liftDots = crouchFloorCompDots(crouch);
      if (liftDots > 0) {
        turns.push(['hips', 0, 0, dotsToMeters(liftDots, px), 0]);
      }
      return {
        moodName: 'open',
        eye: wince ? 1 : 0,
        yawDeg: 0,
        lookDeg: 0,
        wave: null,
        air: 0,
        crouch,
        turns,
        shadowHeightDots: 0,
        allowBlink: false,
      };
    },
  },

  /** Error report phase 1: shock face + body leans back + ears perked + brief startle hop. */
  shocked: {
    name: 'shocked',
    durationMs: 1200,
    loop: true,
    fps: FPS.active,
    fadeInMs: 90,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      const px = ctx.px ?? DEFAULT_ACTOR_PX;
      const armK = staged(ctx.elapsedMs, 35, 110, ctx.reducedMotion) * k;
      const startleDots =
        !ctx.reducedMotion && ctx.elapsedMs < 200
          ? Math.round(3 * Math.sin((ctx.elapsedMs / 200) * Math.PI))
          : 0;
      const shiver = ctx.reducedMotion
        ? 0
        : Math.sin((ctx.elapsedMs / 110) * Math.PI * 2) * 2;
      const turns: ActorTurn[] = [
        ['head', 1, -6 * k, 0, 0],
        ['head', 0, shiver, 0, 0],
        ['earL', 1, -14 * k, 0, 0],
        ['earR', 1, -14 * k, 0, 0],
        ['ahoge', 1, -16 * k, 0, 0],
        ['chest', 1, -9 * k, 0, 0],
        ['armL', 0, 32 * armK, 0, 0],
        ['armR', 0, -32 * armK, 0, 0],
        ['foreL', 1, -24 * armK, 0, 0],
        ['foreR', 1, -24 * armK, 0, 0],
      ];
      if (startleDots > 0) {
        turns.push(['hips', 0, 0, dotsToMeters(startleDots, px), 0]);
      }
      return {
        moodName: 'shock',
        eye: 0,
        yawDeg: 0,
        lookDeg: 0,
        wave: null,
        air: 0,
        crouch: 0,
        turns,
        shadowHeightDots: startleDots,
        allowBlink: false,
      };
    },
  },

  /** Error report phase 2: cry face + bowed head + drooped ears + subtle whole-dot shoulder sob. */
  cry: {
    name: 'cry',
    durationMs: 1800,
    loop: true,
    fps: FPS.active,
    fadeInMs: 180,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      const px = ctx.px ?? DEFAULT_ACTOR_PX;
      const armK = staged(ctx.elapsedMs, 55, 160, ctx.reducedMotion) * k;
      // Whole-dot chest sobbing heave synced to old cry's ~440ms rhythm
      const sobPhase = (ctx.elapsedMs % 440) / 440;
      const sobDots = ctx.reducedMotion ? 0 : sobPhase < 0.35 ? 1 : 0;
      const headSob = ctx.reducedMotion ? 0 : sobPhase < 0.35 ? 2 : 0;
      const turns: ActorTurn[] = [
        ['head', 1, (14 + headSob) * k, 0, 0],
        ['earL', 0, -14 * k, 0, 0],
        ['earR', 0, 14 * k, 0, 0],
        ['chest', 1, 7 * k, dotsToMeters(sobDots, px), 0],
        ['armL', 0, 26 * armK, 0, 0],
        ['armR', 0, -26 * armK, 0, 0],
        ['armL', 2, -34 * armK, 0, 0],
        ['armR', 2, 34 * armK, 0, 0],
        ['foreL', 0, 36 * armK, 0, 0],
        ['foreR', 0, -36 * armK, 0, 0],
        ['foreL', 2, -46 * armK, 0, 0],
        ['foreR', 2, 46 * armK, 0, 0],
      ];
      return {
        moodName: 'cry',
        eye: 0,
        yawDeg: 0,
        lookDeg: 0,
        wave: null,
        air: 0,
        crouch: 0,
        turns,
        shadowHeightDots: 0,
        allowBlink: false,
      };
    },
  },

  /** Hard landing dizzy: dizzy face + circular wobble of head and upper body. */
  dizzy: {
    name: 'dizzy',
    durationMs: 2200,
    loop: true,
    fps: FPS.active,
    fadeInMs: 140,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      if (ctx.reducedMotion) {
        return {
          moodName: 'dizzy',
          eye: 0,
          yawDeg: 0,
          lookDeg: 0,
          wave: null,
          air: 0,
          crouch: 0,
          turns: [
            ['head', 0, 6, 0, 0],
            ['earL', 0, -10, 0, 0],
            ['earR', 0, 10, 0, 0],
          ],
          shadowHeightDots: 0,
          allowBlink: false,
        };
      }
      const angle = (ctx.elapsedMs / 880) * Math.PI * 2;
      const s = Math.sin(angle);
      const c = Math.cos(angle);
      const turns: ActorTurn[] = [
        ['head', 0, 9 * s * k, 0, 0],
        ['head', 1, (4 + 6 * c) * k, 0, 0],
        ['chest', 0, 4 * s * k, 0, 0],
        ['chest', 1, 3 * c * k, 0, 0],
        ['earL', 0, (-8 + 4 * c) * k, 0, 0],
        ['earR', 0, (8 + 4 * c) * k, 0, 0],
        ['armL', 0, (10 + 5 * s) * k, 0, 0],
        ['armR', 0, (-10 + 5 * s) * k, 0, 0],
      ];
      return {
        moodName: 'dizzy',
        eye: 0,
        yawDeg: 0,
        lookDeg: 7.5 * c * k,
        wave: null,
        air: 0,
        crouch: 0,
        turns,
        side: 6 * s * k,
        shadowHeightDots: 0,
        allowBlink: false,
      };
    },
  },

  /** Idle doze: sleepy -> shut eyes with slow head nod down and gentle wake-bob up. */
  doze: {
    name: 'doze',
    durationMs: 4000,
    loop: true,
    fps: FPS.active,
    fadeInMs: 400,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      if (ctx.reducedMotion) {
        return {
          moodName: 'sleepy',
          eye: 0,
          yawDeg: 0,
          lookDeg: 0,
          wave: null,
          air: 0,
          crouch: 0,
          turns: [
            ['head', 1, 10, 0, 0],
            ['head', 0, 3, 0, 0],
            ['earL', 0, -8, 0, 0],
            ['earR', 0, 8, 0, 0],
          ],
          shadowHeightDots: 0,
          allowBlink: false,
        };
      }
      // 4.0s dreamy cycle: 0..0.62 slow drift down -> 0.62..0.78 eyes shut deep nod -> 0.78..1.0 gentle lift back
      const u = (ctx.elapsedMs % 4000) / 4000;
      let nod: number;
      if (u < 0.62) {
        nod = smoothstep(0, 0.62, u);
      } else if (u < 0.78) {
        nod = 1;
      } else {
        nod = 1 - 0.78 * smoothstep(0.78, 1.0, u);
      }
      const eyesShut = u >= 0.38 && u < 0.84;
      const turns: ActorTurn[] = [
        ['head', 1, (4 + 13 * nod) * k, 0, 0],
        ['head', 0, 3 * nod * k, 0, 0],
        ['chest', 1, 4 * nod * k, 0, 0],
        ['earL', 0, (-6 - 6 * nod) * k, 0, 0],
        ['earR', 0, (6 + 6 * nod) * k, 0, 0],
      ];
      return {
        moodName: eyesShut ? 'shut' : 'sleepy',
        eye: eyesShut ? 1 : 0,
        yawDeg: 0,
        lookDeg: 0,
        wave: null,
        air: 0,
        crouch: 0,
        turns,
        shadowHeightDots: 0,
        allowBlink: false,
      };
    },
  },

  /**
   * Idle sit: ActorMoves.sit + lower onto ground line + 37.5° turn so sitting silhouette reads clearly,
   * with brief hop-in (0..440ms) and stand-up recovery (2600..3000ms).
   */
  idle_act_sit: {
    name: 'idle_act_sit',
    durationMs: 3000,
    loop: false,
    fps: FPS.active,
    fadeInMs: 440,
    fadeOutMs: 400,
    evaluate(k, ctx) {
      const px = ctx.px ?? DEFAULT_ACTOR_PX;
      if (ctx.reducedMotion) {
        const dropDots = computeSitDropDots(1);
        return {
          moodName: 'calm',
          yawDeg: SIT_VIEW_YAW_DEG,
          lookDeg: -15,
          wave: null,
          air: 0,
          crouch: 0,
          turns: [
            ...evalSitTurns(1, 0),
            ['hips', 0, 0, dotsToMeters(-dropDots, px), 0],
          ],
          shadowHeightDots: 0,
          allowBlink: false,
        };
      }

      const t = ctx.elapsedMs;
      // Entry hop (0..220ms rise +3 dots, 220..440ms settle onto ground), stand-up (2600..3000ms)
      const sitIn = smoothstep(100, 440, t);
      const sitOut = smoothstep(2600, 2960, t);
      const sitK = clamp01(sitIn - sitOut);

      const entryHopDots =
        t < 260 ? Math.round(3 * Math.sin((t / 260) * Math.PI)) : 0;
      const exitCrouch =
        t >= 2560 && t < 2760 ? 0.35 * Math.sin(((t - 2560) / 200) * Math.PI) : 0;

      const dropDots = computeSitDropDots(sitK);
      const netHipsDots = entryHopDots - dropDots;

      // Turn to 37.5° while sitting, look slightly back toward viewer (-15°)
      const yawDeg = SIT_VIEW_YAW_DEG * clamp01(smoothstep(0, 380, t) - smoothstep(2620, 3000, t));
      const lookDeg = -15 * sitK;

      const sitTurns = sitK > 0.01 ? evalSitTurns(sitK, ctx.idleClock) : [];
      const turns: ActorTurn[] = [...sitTurns];
      if (netHipsDots !== 0) {
        turns.push(['hips', 0, 0, dotsToMeters(netHipsDots, px), 0]);
      }
      if (sitK > 0.2) {
        turns.push(['head', 0, -3 * sitK, 0, 0]);
      }

      return {
        moodName: k > 0.5 ? 'calm' : 'open',
        yawDeg,
        lookDeg,
        wave: null,
        air: 0,
        crouch: exitCrouch,
        turns,
        shadowHeightDots: entryHopDots,
        allowBlink: true,
      };
    },
  },

  /** Listening (chat bubble / context menu open): open-eyed smile face + attentive tilt + slight forward lean. */
  listen: {
    name: 'listen',
    durationMs: 1200,
    loop: true,
    fps: FPS.active,
    fadeInMs: 220,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      const nod = ctx.reducedMotion ? 0 : 2.5 * Math.sin((ctx.elapsedMs / 1200) * Math.PI * 2);
      const turns: ActorTurn[] = [
        ['head', 0, 5 * k, 0, 0],
        ['head', 1, (2 + nod) * k, 0, 0],
        ['earL', 1, -6 * k, 0, 0],
        ['earR', 1, -6 * k, 0, 0],
        ['chest', 1, 3 * k, 0, 0],
      ];
      return {
        moodName: 'smile',
        yawDeg: 0,
        lookDeg: 0,
        wave: null,
        air: 0,
        crouch: 0,
        turns,
        shadowHeightDots: 0,
        allowBlink: true,
      };
    },
  },

  phone: {
    name: 'phone', durationMs: PHONE_END, loop: false, fps: FPS.active, fadeInMs: 0, fadeOutMs: 0,
    evaluate(_,ctx) {
      const time=ctx.phoneTime ?? {ms:ctx.elapsedMs,lookUp:0};
      return phonePose(ctx.reducedMotion ? {ms:PHONE_HOLD,lookUp:time.lookUp} : time,
        ctx.px ?? DEFAULT_ACTOR_PX);
    },
  },

  /** Thinking holds until the controller starts its release. */
  think: {
    name: 'think',
    durationMs: 1400,
    loop: true,
    fps: FPS.active,
    fadeInMs: 260,
    fadeOutMs: 0,
    evaluate(_, ctx) {
      return thinkPose(ctx, ctx.px ?? DEFAULT_ACTOR_PX, false);
    },
  },

  /** Idle thinking action: same chin-rest thinking pose, non-looping 1400ms matching big.json. */
  idle_act_think: {
    name: 'idle_act_think',
    durationMs: 1400,
    loop: false,
    fps: FPS.active,
    fadeInMs: 260,
    fadeOutMs: 260,
    evaluate(_, ctx) {
      return thinkPose(ctx, ctx.px ?? DEFAULT_ACTOR_PX, true);
    },
  },

  // =========================================================================
  // Batch 3 moves (new 8 faces: yawn, hiss, scheme, moved, annoyed, smile, shy, smug)
  // =========================================================================

  /** General happy petting: open-eyed smile, ears gently back, head nuzzles toward hand, slow happy tail sway. */
  pet_enjoy: {
    name: 'pet_enjoy',
    durationMs: 1100,
    loop: true,
    fps: FPS.active,
    fadeInMs: 160,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      return evalPetEnjoyPose(k, ctx, {
        moodName: 'smile',
        allowBlink: true,
        earBackDeg: -8,
        headPitchDeg: 2,
        nuzzleRollDeg: 5,
        nuzzleLookDeg: 7.5,
        chestLeanDeg: 2,
        cycleMs: 1100,
      });
    },
  },

  /** Head petting enjoyment: smug bliss, ears pressed back, head leans gently into palm, slow tail sway. */
  'pet_enjoy@head': {
    name: 'pet_enjoy@head',
    durationMs: 1150,
    loop: true,
    fps: FPS.active,
    fadeInMs: 150,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      return evalPetEnjoyPose(k, ctx, {
        moodName: 'smug',
        allowBlink: false,
        earBackDeg: -11,
        headPitchDeg: 4,
        nuzzleRollDeg: 6,
        nuzzleLookDeg: 7.5,
        chestLeanDeg: 2,
        cycleMs: 1150,
      });
    },
  },

  /** Face/cheek petting enjoyment: smug bliss, leaning cheek toward hand with gentle sway. */
  'pet_enjoy@face': {
    name: 'pet_enjoy@face',
    durationMs: 960,
    loop: true,
    fps: FPS.active,
    fadeInMs: 140,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      return evalPetEnjoyPose(k, ctx, {
        moodName: 'smug',
        allowBlink: false,
        earBackDeg: -9,
        headPitchDeg: 1,
        nuzzleRollDeg: 7,
        nuzzleLookDeg: 15,
        chestLeanDeg: 2,
        cycleMs: 960,
      });
    },
  },

  /** Body petting enjoyment: warm smile, slight lean into hand, ears softly back, slow tail sway. */
  'pet_enjoy@body': {
    name: 'pet_enjoy@body',
    durationMs: 1100,
    loop: true,
    fps: FPS.active,
    fadeInMs: 160,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      return evalPetEnjoyPose(k, ctx, {
        moodName: 'smile',
        allowBlink: true,
        earBackDeg: -8,
        headPitchDeg: 1,
        nuzzleRollDeg: 4,
        nuzzleLookDeg: 7.5,
        chestLeanDeg: 3,
        cycleMs: 1100,
      });
    },
  },

  /** Smug emote: smug closed-eye grin, slight proud chin lift, confident ears, jaunty tail sway. */
  'pet_enjoy@smug': {
    name: 'pet_enjoy@smug',
    durationMs: 1000,
    loop: true,
    fps: FPS.active,
    fadeInMs: 160,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      const px = ctx.px ?? DEFAULT_ACTOR_PX;
      const puffDots =
        !ctx.reducedMotion && Math.sin((ctx.elapsedMs / 1000) * Math.PI * 2) > 0.3 ? 1 : 0;
      const headSway = ctx.reducedMotion
        ? 0
        : 2 * Math.sin((ctx.elapsedMs / 1000) * Math.PI * 2);
      const turns: ActorTurn[] = [
        ['head', 1, -5 * k, 0, 0],
        ['head', 0, (-4 + headSway) * k, 0, 0],
        ['earL', 1, -6 * k, 0, 0],
        ['earR', 1, -6 * k, 0, 0],
        ['chest', 1, -3 * k, dotsToMeters(puffDots, px), 0],
        ['armL', 0, 6 * k, 0, 0],
        ['armR', 0, -6 * k, 0, 0],
        ...evalSlowTailTurns(k, ctx, 1000, 1.15),
      ];
      return {
        moodName: 'smug',
        eye: 0,
        yawDeg: 0,
        lookDeg: 0,
        wave: null,
        air: 0,
        crouch: 0,
        turns,
        shadowHeightDots: 0,
        allowBlink: false,
      };
    },
  },

  /** Rub head viewer's left (state 0): head rolls +7° toward viewer's left into hand, smug eyes, flat ears. */
  rub_head_l_0: {
    name: 'rub_head_l_0',
    durationMs: 1000,
    loop: true,
    fps: FPS.active,
    fadeInMs: 120,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      return evalRubHeadPose(k, ctx, 'l', 0);
    },
  },

  /** Rub head viewer's left (state 1): deeper +10° nuzzle toward viewer's left, flatter ears. */
  rub_head_l_1: {
    name: 'rub_head_l_1',
    durationMs: 1000,
    loop: true,
    fps: FPS.active,
    fadeInMs: 120,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      return evalRubHeadPose(k, ctx, 'l', 1);
    },
  },

  /** Rub head viewer's right (state 0): head rolls -7° toward viewer's right into hand, smug eyes, flat ears. */
  rub_head_r_0: {
    name: 'rub_head_r_0',
    durationMs: 1000,
    loop: true,
    fps: FPS.active,
    fadeInMs: 120,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      return evalRubHeadPose(k, ctx, 'r', 0);
    },
  },

  /** Rub head viewer's right (state 1): deeper -10° nuzzle toward viewer's right, flatter ears. */
  rub_head_r_1: {
    name: 'rub_head_r_1',
    durationMs: 1000,
    loop: true,
    fps: FPS.active,
    fadeInMs: 120,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      return evalRubHeadPose(k, ctx, 'r', 1);
    },
  },

  /** Rub head center (optional candidate in rub-anims.ts): gentle downward press + smug bliss + flat ears. */
  rub_head_m_0: {
    name: 'rub_head_m_0',
    durationMs: 1000,
    loop: true,
    fps: FPS.active,
    fadeInMs: 120,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      return evalPetEnjoyPose(k, ctx, {
        moodName: 'smug',
        allowBlink: false,
        earBackDeg: -12,
        headPitchDeg: 5,
        nuzzleRollDeg: 3,
        nuzzleLookDeg: 0,
        chestLeanDeg: 2,
        cycleMs: 1000,
      });
    },
  },

  /** Rub face viewer's left (state 0/1): leans cheek toward viewer's left. */
  rub_face_l_0: {
    name: 'rub_face_l_0',
    durationMs: 1000,
    loop: true,
    fps: FPS.active,
    fadeInMs: 120,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      return evalRubHeadPose(k, ctx, 'l', 0, true);
    },
  },
  rub_face_l_1: {
    name: 'rub_face_l_1',
    durationMs: 1000,
    loop: true,
    fps: FPS.active,
    fadeInMs: 120,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      return evalRubHeadPose(k, ctx, 'l', 1, true);
    },
  },

  /** Rub face viewer's right (state 0/1): leans cheek toward viewer's right. */
  rub_face_r_0: {
    name: 'rub_face_r_0',
    durationMs: 1000,
    loop: true,
    fps: FPS.active,
    fadeInMs: 120,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      return evalRubHeadPose(k, ctx, 'r', 0, true);
    },
  },
  rub_face_r_1: {
    name: 'rub_face_r_1',
    durationMs: 1000,
    loop: true,
    fps: FPS.active,
    fadeInMs: 120,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      return evalRubHeadPose(k, ctx, 'r', 1, true);
    },
  },

  /** Rub chin (state 0): chin tilted up (negative head pitch), smug closed-eye bliss, gentle stretch. */
  rub_chin_0: {
    name: 'rub_chin_0',
    durationMs: 1000,
    loop: true,
    fps: FPS.active,
    fadeInMs: 120,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      return evalRubChinPose(k, ctx, 0);
    },
  },

  /** Rub chin (state 1): deeper chin lift + subtle whole-dot neck stretch + smug closed-eye bliss. */
  rub_chin_1: {
    name: 'rub_chin_1',
    durationMs: 1000,
    loop: true,
    fps: FPS.active,
    fadeInMs: 120,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      return evalRubChinPose(k, ctx, 1);
    },
  },

  /** Ear twitch reaction (optional candidate in rub-anims.ts). */
  rub_ear_twitch_0: {
    name: 'rub_ear_twitch_0',
    durationMs: 680,
    loop: true,
    fps: FPS.active,
    fadeInMs: 90,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      const flick = ctx.reducedMotion
        ? -10
        : -10 - 8 * Math.max(0, Math.sin((ctx.elapsedMs / 340) * Math.PI * 2));
      return {
        moodName: 'smile',
        yawDeg: 0,
        lookDeg: 0,
        wave: null,
        air: 0,
        crouch: 0,
        turns: [
          ['earL', 1, flick * k, 0, 0],
          ['earR', 1, -8 * k, 0, 0],
          ['head', 0, 4 * k, 0, 0],
        ],
        shadowHeightDots: 0,
        allowBlink: true,
      };
    },
  },

  /** Shy ear touch reaction (optional candidate in rub-anims.ts). */
  rub_ear_shy_0: {
    name: 'rub_ear_shy_0',
    durationMs: 1000,
    loop: true,
    fps: FPS.active,
    fadeInMs: 140,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      return {
        moodName: 'shy',
        yawDeg: -7.5 * k,
        lookDeg: 7.5 * k,
        wave: null,
        air: 0,
        crouch: 0,
        turns: [
          ['head', 0, 5 * k, 0, 0],
          ['head', 1, 5 * k, 0, 0],
          ['earL', 1, -13 * k, 0, 0],
          ['earR', 1, -13 * k, 0, 0],
        ],
        shadowHeightDots: 0,
        allowBlink: true,
      };
    },
  },

  /** Rub belly (shy): shy face, forearms crossed horizontally across belly (L over R, side of sleeves facing viewer), body twisted away. */
  rub_belly_shy_0: {
    name: 'rub_belly_shy_0',
    durationMs: 1000,
    loop: true,
    fps: FPS.active,
    fadeInMs: 140,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      const headK = ctx.reducedMotion ? 1 : k;
      const fold = bellyFold(k, ctx, true);
      const fidget = ctx.reducedMotion
        ? 0
        : 2 * Math.sin((ctx.elapsedMs / 1000) * Math.PI * 2);
      const turns: ActorTurn[] = [
        ['head', 1, 5 * headK, 0, 0],
        ['head', 0, (6 + fidget * 0.5) * headK, 0, 0],
        ['earL', 0, -14 * headK, 0, 0],
        ['earR', 0, 14 * headK, 0, 0],
        ['earL', 1, -8 * headK, 0, 0],
        ['earR', 1, -8 * headK, 0, 0],
        ['chest', 1, 5 * k, 0, 0],
        ...fold.turns,
        // Slight shy tail tuck
        ['tail1', 2, (12 + fidget) * k, 0, 0],
        ['tail2', 2, (14 + fidget) * k, 0, 0],
      ];
      return {
        moodName: 'shy',
        yawDeg: -15 * k,
        lookDeg: 22.5 * headK,
        wave: null,
        air: 0,
        crouch: 0,
        turns,
        scales: fold.scales,
        shadowHeightDots: 0,
        allowBlink: true,
      };
    },
  },

  /** Rub belly (guard): annoyed face, both hands blocking lower in front of belly, upper body pulls back. */
  rub_belly_guard_0: {
    name: 'rub_belly_guard_0',
    durationMs: 1000,
    loop: true,
    fps: FPS.active,
    fadeInMs: 120,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      return evalBellyGuardPose(k, ctx, false);
    },
  },

  /** Rub belly (angry optional candidate in rub-anims.ts): sharper defensive guard. */
  rub_belly_angry_0: {
    name: 'rub_belly_angry_0',
    durationMs: 1000,
    loop: true,
    fps: FPS.active,
    fadeInMs: 100,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      return evalBellyGuardPose(k, ctx, true);
    },
  },

  /** Annoyed petting: crisp "哼" head-toss away from hand with hair whip, then huffy averted glare & fast tail whip. */
  pet_annoyed: {
    name: 'pet_annoyed',
    durationMs: 700,
    loop: true,
    fps: FPS.active,
    fadeInMs: 90,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      // Dodge away from hand: cursor on viewer's left (< -4) -> toss right (+); cursor on right or none -> toss left (-)
      const awaySign = resolveCursorSide(ctx.cursorOffsetX) === -1 ? 1 : -1;
      const t = ctx.elapsedMs;
      const headK = ctx.reducedMotion ? 1 : k;
      const armK = staged(t, 45, 110, ctx.reducedMotion) * k;
      const tailTurns = evalFastTailWhipTurns(k, ctx, 340, 17);

      // "哼!" head-toss arc:
      // 0..100ms brief wind-up (chin lifts, ears pin); 100..290ms sharp toss away (+overshoot + hair whip);
      // 290ms+ settles into huffy averted side-glare.
      let lookDeg: number;
      let yawDeg: number;
      let headRoll: number;
      let headPitch: number;
      let earPin: number;
      let sideImpulse = 0;

      if (ctx.reducedMotion) {
        yawDeg = awaySign * 15;
        lookDeg = awaySign * 22.5;
        headRoll = -awaySign * 6;
        headPitch = -2;
        earPin = -13;
      } else if (t < 100) {
        const u = smoothstep(0, 100, t);
        yawDeg = -awaySign * 3 * u;
        lookDeg = -awaySign * 7.5 * u;
        headRoll = awaySign * 3 * u;
        headPitch = -7 * u; // chin lifts for the "哼"
        earPin = -15 * u;
      } else if (t < 300) {
        const u = smoothstep(100, 260, t);
        const snap = Math.sin(u * Math.PI);
        yawDeg = awaySign * (15 * u);
        lookDeg = awaySign * (30 * u); // crisp overshoot toss
        headRoll = -awaySign * (9 * u);
        headPitch = -7 * (1 - 0.5 * u); // proud chin-up during toss
        earPin = -16;
        sideImpulse = -awaySign * 18 * snap; // whips hair & tail with the "哼"
      } else {
        const settle = smoothstep(300, 440, t);
        yawDeg = awaySign * 15;
        lookDeg = awaySign * (30 - 7.5 * settle); // settles to ±22.5° averted
        headRoll = -awaySign * (9 - 3 * settle);
        headPitch = -3.5 + 5.5 * settle; // settles to +2° huffy glare
        earPin = -16 + 3 * settle;
      }

      const px = ctx.px ?? DEFAULT_ACTOR_PX;
      const earPlane = ctx.reducedMotion ? 32 : t < 100 ? 36 * smoothstep(0, 100, t) : t < 300 ? 36 : 32;
      const turns: ActorTurn[] = [
        ['head', 0, headRoll * headK, 0, 0],
        ['head', 1, headPitch * headK, 0, 0],
        // Half airplane ears (axis 0 outward tilt + axis 1 back + -1px root seat)
        ['earL', 0, -earPlane * headK, dotsToMeters(-1 * headK, px), 0],
        ['earR', 0, earPlane * headK, dotsToMeters(-1 * headK, px), 0],
        ['earL', 1, earPin * headK, 0, 0],
        ['earR', 1, earPin * headK, 0, 0],
        ['chest', 1, -5 * k, 0, 0],
        // Defensive hands pulled slightly in near waist
        ['armL', 2, -16 * armK, 0, 0],
        ['armR', 2, 16 * armK, 0, 0],
        ['foreL', 2, -24 * armK, 0, 0],
        ['foreR', 2, 24 * armK, 0, 0],
        ...tailTurns,
      ];
      return {
        moodName: 'annoyed',
        eye: 0,
        yawDeg: yawDeg * k,
        lookDeg: lookDeg * headK,
        wave: null,
        air: 0,
        crouch: 0,
        turns,
        side: sideImpulse,
        shadowHeightDots: 0,
        allowBlink: false,
      };
    },
  },

  /** Patience-exhausted hiss (base + 4 variants matching big.json durations 1650-1750ms). */
  hiss: {
    name: 'hiss',
    durationMs: 1750,
    loop: false,
    fps: FPS.active,
    fadeInMs: 90,
    fadeOutMs: 220,
    evaluate(k, ctx) {
      return evalHissPose(k, ctx, { durationMs: 1750, yawDeg: 0, armFlare: 22, archDeg: 14 });
    },
  },
  'hiss@1': {
    name: 'hiss@1',
    durationMs: 1650,
    loop: false,
    fps: FPS.active,
    fadeInMs: 90,
    fadeOutMs: 220,
    evaluate(k, ctx) {
      return evalHissPose(k, ctx, { durationMs: 1650, yawDeg: -7.5, armFlare: 20, archDeg: 16 });
    },
  },
  'hiss@2': {
    name: 'hiss@2',
    durationMs: 1750,
    loop: false,
    fps: FPS.active,
    fadeInMs: 90,
    fadeOutMs: 220,
    evaluate(k, ctx) {
      return evalHissPose(k, ctx, { durationMs: 1750, yawDeg: 0, armFlare: 24, archDeg: 15 });
    },
  },
  'hiss@3': {
    name: 'hiss@3',
    durationMs: 1650,
    loop: false,
    fps: FPS.active,
    fadeInMs: 90,
    fadeOutMs: 220,
    evaluate(k, ctx) {
      return evalHissPose(k, ctx, { durationMs: 1650, yawDeg: 7.5, armFlare: 22, archDeg: 14 });
    },
  },
  'hiss@4': {
    name: 'hiss@4',
    durationMs: 1700,
    loop: false,
    fps: FPS.active,
    fadeInMs: 90,
    fadeOutMs: 220,
    evaluate(k, ctx) {
      return evalHissPose(k, ctx, { durationMs: 1700, yawDeg: 0, armFlare: 28, archDeg: 17 });
    },
  },

  /** Idle yawn: arms raise & lower smoothly IN FRONT of chest (no horizontal T-pose), head tilts back for prominent yawn mouth, settles to sleepy -> open. */
  idle_act_yawn: {
    name: 'idle_act_yawn',
    durationMs: 2250,
    loop: false,
    fps: FPS.active,
    fadeInMs: 320,
    fadeOutMs: 340,
    evaluate(k, ctx) {
      const px = ctx.px ?? DEFAULT_ACTOR_PX;
      if (ctx.reducedMotion) {
        return {
          moodName: 'yawn',
          eye: 0,
          yawDeg: 0,
          lookDeg: 0,
          wave: null,
          air: 0,
          crouch: 0,
          turns: [
            ['head', 1, -8, 0, 0],
            ['earL', 1, -8, 0, 0],
            ['earR', 1, -8, 0, 0],
            ['chest', 1, -4, 0, 0],
            ['armL', 0, 14, 0, 0],
            ['armL', 1, -166, 0, 0],
            ['foreL', 0, 8, 0, 0],
            ['armR', 0, -14, 0, 0],
            ['armR', 1, -166, 0, 0],
            ['foreR', 0, -8, 0, 0],
          ],
          shadowHeightDots: 0,
          allowBlink: false,
        };
      }
      const t = ctx.elapsedMs;
      // Smooth stretch curve: rises 0..520ms, peaks 520..1460ms, relaxes 1460..2150ms
      const stretchIn = smoothstep(0, 520, t);
      const stretchOut = smoothstep(1460, 2140, t);
      const stretch = clamp01(stretchIn - stretchOut);
      const armU = clamp01(smoothstep(80, 580, t) - smoothstep(1420, 2080, t));
      const midBend = Math.sin(armU * Math.PI);

      let moodName: ActorMoodName;
      let allowBlink = false;
      if (t < 1520) {
        moodName = 'yawn';
      } else if (t < 2040) {
        moodName = 'sleepy';
      } else {
        moodName = 'open';
        allowBlink = true;
      }

      const chestLiftDots = stretch > 0.55 ? 1 : 0;
      // Keep head pitch modest (-8°, chest -4°) so coral yawn mouth stays >=97% intact on every open frame
      const headPitch =
        t < 1550
          ? -8 * stretch
          : 4 * clamp01(smoothstep(1550, 1800, t) - smoothstep(1950, 2250, t));
      const turns: ActorTurn[] = [
        ['head', 1, headPitch, 0, 0],
        ['earL', 1, -8 * stretch, 0, 0],
        ['earR', 1, -8 * stretch, 0, 0],
        ['chest', 1, -4 * stretch, dotsToMeters(chestLiftDots, px), 0],
        // Front-arc raise & descent: upper arms swing forward-up via Y (-166°) with elbows bent inward through mid-arc
        // so arms NEVER extend horizontally sideways (T-pose). Max wrist horizontal offset <= ~29 dots throughout.
        ['armL', 0, 14 * armU * armU, 0, 0],
        ['armL', 1, -166 * armU, 0, 0],
        ['armL', 2, -16 * midBend, 0, 0],
        ['foreL', 0, -18 * midBend + 8 * armU * armU, 0, 0],
        ['foreL', 1, -36 * midBend, 0, 0],
        ['armR', 0, -14 * armU * armU, 0, 0],
        ['armR', 1, -166 * armU, 0, 0],
        ['armR', 2, 16 * midBend, 0, 0],
        ['foreR', 0, 18 * midBend - 8 * armU * armU, 0, 0],
        ['foreR', 1, -36 * midBend, 0, 0],
        ...evalSlowTailTurns(k, ctx, 2250, 0.7),
      ];
      return {
        moodName,
        eye: moodName === 'open' ? undefined : 0,
        yawDeg: 0,
        lookDeg: 0,
        wave: null,
        air: 0,
        crouch: 0,
        turns,
        shadowHeightDots: 0,
        allowBlink,
      };
    },
  },

  /** Idle scratch: right arm raises & lowers IN FRONT of chest (no T-pose) up beside/behind right ear and scratches rhythmically. */
  idle_act_scratch: {
    name: 'idle_act_scratch',
    durationMs: 2400,
    loop: false,
    fps: FPS.active,
    fadeInMs: 240,
    fadeOutMs: 320,
    evaluate(k, ctx) {
      if (ctx.reducedMotion) {
        return {
          moodName: 'annoyed',
          eye: 0,
          yawDeg: 0,
          lookDeg: -7.5,
          wave: null,
          air: 0,
          crouch: 0,
          turns: [
            ['head', 0, 9, 0, 0],
            ['head', 1, 4, 0, 0],
            ['earR', 0, 18, 0, 0],
            ['earR', 1, -10, 0, 0],
            ['armR', 0, -15, 0, 0],
            ['armR', 1, -160, 0, 0],
            ['armR', 2, -15, 0, 0],
            ['foreR', 0, 15, 0, 0],
          ],
          shadowHeightDots: 0,
          allowBlink: false,
        };
      }
      const t = ctx.elapsedMs;
      // Head tilts first (0..260ms), arm raises IN FRONT of body (90..480ms), scratches (480..1860ms), lowers in front (1860..2340ms)
      const headBlend = clamp01(smoothstep(0, 260, t) - smoothstep(1960, 2380, t));
      const armU = clamp01(smoothstep(90, 480, t) - smoothstep(1840, 2340, t));
      const midBend = Math.sin(armU * Math.PI);
      const scratchActive = t >= 460 && t <= 1880;
      const scratchOsc = scratchActive
        ? Math.sin(((t - 460) / 220) * Math.PI * 2)
        : 0;
      const itchMood: ActorMoodName = t >= 400 && t <= 1900 ? 'annoyed' : 'open';

      const turns: ActorTurn[] = [
        ['head', 0, (9 + 1.5 * scratchOsc) * headBlend, 0, 0],
        ['head', 1, 4 * headBlend, 0, 0],
        ['earR', 0, (18 + 6 * scratchOsc) * headBlend, 0, 0],
        ['earR', 1, -10 * headBlend, 0, 0],
        ['earL', 1, -4 * headBlend, 0, 0],
        // Front-arc raise & descent: armR swings forward-up via Y (-160°) with bent elbow through mid-arc
        // so wrist stays close to body midline (max dist <= 26 dots) and hand lands cleanly beside right ear without crossing eyes
        ['armR', 0, (-15 + 4 * scratchOsc) * armU * armU, 0, 0],
        ['armR', 1, -160 * armU, 0, 0],
        ['armR', 2, 12 * midBend - 15 * armU * armU, 0, 0],
        ['foreR', 0, 15 * armU + 12 * midBend + 10 * scratchOsc * armU * armU, 0, 0],
        ['foreR', 1, -36 * midBend + 8 * scratchOsc * armU * armU, 0, 0],
        // Slight counterweight tilt on torso
        ['chest', 0, 2 * headBlend, 0, 0],
        ...evalSlowTailTurns(k, ctx, 2400, 0.7),
      ];
      return {
        moodName: itchMood,
        eye: itchMood === 'open' ? undefined : 0,
        yawDeg: 0,
        lookDeg: -7.5 * headBlend,
        wave: null,
        air: 0,
        crouch: 0,
        turns,
        shadowHeightDots: 0,
        allowBlink: itchMood === 'open',
      };
    },
  },

  /** Scheming emote: scheme face + horizontal airplane ears + slight forward lean + natural hanging arms with subtle 0-5° motion. */
  face_scheme: {
    name: 'face_scheme',
    durationMs: 1200,
    loop: true,
    fps: FPS.active,
    fadeInMs: 180,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      const headK = ctx.reducedMotion ? 1 : k;
      const sway = ctx.reducedMotion
        ? 0
        : Math.sin((ctx.elapsedMs / 1200) * Math.PI * 2);
      const turns: ActorTurn[] = [
        ['head', 1, 5 * headK, 0, 0],
        ['head', 0, (-3 + 1.5 * sway) * headK, 0, 0],
        // Horizontal airplane ears matching legacy 2D face_scheme (same horizontal axis-0 posture as hiss, slightly smaller)
        ['earL', 0, -36 * headK, 0, 0],
        ['earR', 0, 36 * headK, 0, 0],
        ['earL', 1, -6 * headK, 0, 0],
        ['earR', 1, -6 * headK, 0, 0],
        ['chest', 1, 8 * k, 0, 0],
        // Arms hang naturally at sides (matching 2D face_scheme) with subtle 0-5° motion
        ['armL', 0, 4 * k, 0, 0],
        ['armR', 0, -4 * k, 0, 0],
        ['armL', 1, (-3 + 2 * sway) * k, 0, 0],
        ['armR', 1, (-3 - 2 * sway) * k, 0, 0],
        ...evalSlowTailTurns(k, ctx, 1200, 1.15),
      ];
      return {
        moodName: 'scheme',
        yawDeg: 0,
        lookDeg: 0,
        wave: null,
        air: 0,
        crouch: 0,
        turns,
        shadowHeightDots: 0,
        allowBlink: true,
      };
    },
  },

  /** Moved/touched emote: moved face + natural hanging arms (0-5° quiver) + whole-dot chest tremble + ear quiver. */
  face_moved: {
    name: 'face_moved',
    durationMs: 1200,
    loop: true,
    fps: FPS.active,
    fadeInMs: 180,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      const px = ctx.px ?? DEFAULT_ACTOR_PX;
      const headK = ctx.reducedMotion ? 1 : k;
      // Whole-dot gentle chest tremble synced to 400ms pulse
      const trembleDots =
        !ctx.reducedMotion && Math.sin((ctx.elapsedMs / 400) * Math.PI * 2) > 0.35 ? 1 : 0;
      const earQuiver = ctx.reducedMotion
        ? 0
        : 3 * Math.sin((ctx.elapsedMs / 600) * Math.PI * 2);
      const armQuiver = ctx.reducedMotion
        ? 0
        : 2 * Math.sin((ctx.elapsedMs / 400) * Math.PI * 2);
      const turns: ActorTurn[] = [
        ['head', 0, 4 * headK, 0, 0],
        ['head', 1, -2 * headK, 0, 0],
        ['earL', 1, (-4 + earQuiver) * headK, 0, 0],
        ['earR', 1, (-4 - earQuiver) * headK, 0, 0],
        ['chest', 1, 3 * k, dotsToMeters(trembleDots, px), 0],
        // Arms hang naturally at sides (matching 2D face_moved) with subtle 0-5° emotional quiver
        ['armL', 0, (3 + armQuiver) * k, 0, 0],
        ['armR', 0, (-3 - armQuiver) * k, 0, 0],
        ['foreL', 1, -4 * k, 0, 0],
        ['foreR', 1, -4 * k, 0, 0],
      ];
      return {
        moodName: 'moved',
        yawDeg: 0,
        lookDeg: 0,
        wave: null,
        air: 0,
        crouch: 0,
        turns,
        shadowHeightDots: 0,
        allowBlink: true,
      };
    },
  },
};

function resolveCursorSide(cursorOffsetX?: number): -1 | 0 | 1 {
  if (typeof cursorOffsetX !== 'number' || !Number.isFinite(cursorOffsetX)) {
    return 0;
  }
  if (cursorOffsetX <= -4) return -1;
  if (cursorOffsetX >= 4) return 1;
  return 0;
}

/** Gentle, slow contented tail sway for petting & relaxed expressions. */
function evalSlowTailTurns(
  k: number,
  ctx: ActorMoveContext,
  periodMs: number,
  amp = 1,
): ActorTurn[] {
  if (ctx.reducedMotion) {
    return [
      ['tail1', 1, 5 * k, 0, 0],
      ['tail2', 1, 4 * k, 0, 0],
    ];
  }
  const phase = (ctx.elapsedMs / periodMs) * Math.PI * 2;
  const out: ActorTurn[] = [
    ['tail1', 1, 6 * k, 0, 0],
    ['tail2', 1, 5 * k, 0, 0],
  ];
  for (let i = 1; i <= 7; i++) {
    const wave = Math.sin(phase - i * 0.42);
    out.push([`tail${i}`, 2, (2.2 + 0.8 * i) * amp * wave * k, 0, 0]);
  }
  return out;
}

/** Rapid annoyed tail whip traveling from base to tip. */
function evalFastTailWhipTurns(
  k: number,
  ctx: ActorMoveContext,
  periodMs: number,
  ampDeg: number,
): ActorTurn[] {
  if (ctx.reducedMotion) {
    return [
      ['tail1', 2, 12 * k, 0, 0],
      ['tail3', 2, 16 * k, 0, 0],
      ['tail5', 2, 18 * k, 0, 0],
    ];
  }
  const phase = (ctx.elapsedMs / periodMs) * Math.PI * 2;
  const out: ActorTurn[] = [];
  for (let i = 1; i <= 7; i++) {
    const w = Math.sin(phase - i * 0.55);
    out.push([`tail${i}`, 2, (ampDeg * (0.45 + 0.14 * i)) * w * k, 0, 0]);
  }
  return out;
}

interface TsunderePhase {
  /** 'delay' (half-beat hesitation) -> 'resist' (averted face, honest body) -> 'enjoy' -> optional 'shy_glance' / 'shy_avert'. */
  stage: 'delay' | 'resist' | 'enjoy' | 'shy_glance' | 'shy_avert';
  /** 0 during delay/early resist, ramps smoothly 0..1 as body melts into enjoyment. */
  melt: number;
  /** 0..1 honest-body factor (tail wag & subtle lean start BEFORE the face admits it). */
  bodyHonesty: number;
  /** Mood override during delay/resist/shy peek, or null to use the move's enjoyed mood. */
  moodOverride: ActorMoodName | null;
  /** Direction to avert head/body away from hand (-1 viewer left, +1 viewer right). */
  avertSign: -1 | 1;
  /** Extra yaw & look offset from tsundere aversion / shy peek. */
  yawDeg: number;
  lookOffsetDeg: number;
  /** Optional hair/tail spring impulse on quick shy snap-away. */
  sideImpulse: number;
}

/**
 * Evaluate Neon Cat's tsundere petting timeline:
 * - 0..160ms: half-beat delayed response (MOVES.md), slight ear twitch & gaze avert, no instant happy face.
 * - 160..650ms: "嘴硬" phase — annoyed/sulk face with head averted from hand, while tail slowly wags & head
 *   subtly leans in ("身体诚实、脸上不承认").
 * - 650..900ms: gradually melts into smug/smile enjoyment, ears pressing back and leaning toward hand.
 * - Optional occasional shy peek (petSeed < 0.35, ~35% of sessions) mid-enjoyment: quick glance at user
 *   with shy face, then rapid avert away before settling back into enjoyment.
 */
function evalTsunderePetPhase(
  ctx: ActorMoveContext,
  handSide: -1 | 0 | 1,
): TsunderePhase {
  // Default avert away from hand (hand on viewer's left -> avert right; hand on right/none -> avert left)
  const avertSign: -1 | 1 = handSide === -1 ? 1 : -1;
  if (ctx.reducedMotion) {
    return {
      stage: 'enjoy',
      melt: 1,
      bodyHonesty: 1,
      moodOverride: null,
      avertSign,
      yawDeg: 0,
      lookOffsetDeg: 0,
      sideImpulse: 0,
    };
  }

  const t = Math.max(0, ctx.petElapsedMs ?? ctx.elapsedMs);
  const seed = ctx.petSeed ?? ctx.seed ?? 0.6;
  const resistMood: ActorMoodName = seed >= 0.55 ? 'sulk' : 'annoyed';

  if (t < TSUNDERE_DELAY_MS) {
    const u = smoothstep(0, TSUNDERE_DELAY_MS, t);
    return {
      stage: 'delay',
      melt: 0,
      bodyHonesty: 0,
      moodOverride: 'open',
      avertSign,
      yawDeg: 0,
      lookOffsetDeg: avertSign * 7.5 * u,
      sideImpulse: 0,
    };
  }

  if (t < TSUNDERE_RESIST_END_MS) {
    const bodyHonesty = smoothstep(320, TSUNDERE_RESIST_END_MS, t);
    return {
      stage: 'resist',
      melt: 0,
      bodyHonesty,
      moodOverride: resistMood,
      avertSign,
      yawDeg: avertSign * 7.5,
      lookOffsetDeg: avertSign * 15,
      sideImpulse: 0,
    };
  }

  // Occasional random shy peek mid-enjoyment (never every session: gated by seed < 0.35)
  if (seed < TSUNDERE_SHY_PEEK_PROB && t >= TSUNDERE_SHY_PEEK_START_MS) {
    const cycleOffset = (t - TSUNDERE_SHY_PEEK_START_MS) % TSUNDERE_SHY_PEEK_PERIOD_MS;
    if (cycleOffset < TSUNDERE_SHY_PEEK_GLANCE_MS) {
      return {
        stage: 'shy_glance',
        melt: 1,
        bodyHonesty: 1,
        moodOverride: 'shy',
        avertSign,
        yawDeg: 0,
        lookOffsetDeg: 0,
        sideImpulse: 0,
      };
    }
    if (cycleOffset < TSUNDERE_SHY_PEEK_GLANCE_MS + TSUNDERE_SHY_PEEK_AVERT_MS) {
      const u = (cycleOffset - TSUNDERE_SHY_PEEK_GLANCE_MS) / TSUNDERE_SHY_PEEK_AVERT_MS;
      const snap = Math.sin(u * Math.PI);
      return {
        stage: 'shy_avert',
        melt: 0.75,
        bodyHonesty: 1,
        moodOverride: 'shy',
        avertSign,
        yawDeg: avertSign * 7.5,
        lookOffsetDeg: avertSign * 22.5,
        sideImpulse: -avertSign * 10 * snap,
      };
    }
  }

  const melt = smoothstep(TSUNDERE_RESIST_END_MS, TSUNDERE_MELT_END_MS, t);
  return {
    stage: 'enjoy',
    melt,
    bodyHonesty: 1,
    moodOverride: null,
    avertSign,
    yawDeg: avertSign * 7.5 * (1 - melt),
    lookOffsetDeg: avertSign * 15 * (1 - melt),
    sideImpulse: 0,
  };
}

function evalPetEnjoyPose(
  k: number,
  ctx: ActorMoveContext,
  opts: {
    moodName: ActorMoodName;
    allowBlink: boolean;
    earBackDeg: number;
    headPitchDeg: number;
    nuzzleRollDeg: number;
    nuzzleLookDeg: number;
    chestLeanDeg: number;
    cycleMs: number;
  },
): ActorMoveOutput {
  const px = ctx.px ?? DEFAULT_ACTOR_PX;
  const cursorSide = resolveCursorSide(ctx.cursorOffsetX);
  const ts = evalTsunderePetPhase(ctx, cursorSide);
  const effectiveMood = ts.moodOverride ?? opts.moodName;
  const allowBlink =
    ts.stage === 'delay' || ts.stage === 'shy_glance' || ts.stage === 'shy_avert'
      ? true
      : ts.stage === 'resist'
        ? false
        : opts.allowBlink;

  const nuzzleWave = ctx.reducedMotion
    ? 0
    : Math.sin((ctx.elapsedMs / opts.cycleMs) * Math.PI * 2);

  // Body is honest earlier than face: subtle nuzzle toward hand starts during late resist, full lean after melt
  const leanFactor = 0.35 * ts.bodyHonesty + 0.65 * ts.melt;
  const headRollTarget =
    cursorSide !== 0
      ? -cursorSide * opts.nuzzleRollDeg + nuzzleWave * 1.5
      : nuzzleWave * (opts.nuzzleRollDeg * 0.75);
  const headRoll =
    ts.stage === 'delay'
      ? -ts.avertSign * 2 * k
      : ts.stage === 'shy_avert'
        ? -ts.avertSign * 5 * k
        : headRollTarget * leanFactor * k;

  const enjoyLook = cursorSide !== 0 ? cursorSide * opts.nuzzleLookDeg : 0;
  const lookDeg =
    ts.stage === 'shy_glance'
      ? 0
      : ts.stage === 'shy_avert'
        ? ts.lookOffsetDeg * k
        : (ts.lookOffsetDeg + enjoyLook * ts.melt) * k;

  const purrDots = !ctx.reducedMotion && ts.bodyHonesty > 0.4 && nuzzleWave > 0.45 ? 1 : 0;
  const earTwitch = ctx.reducedMotion ? 0 : 1.5 * nuzzleWave;
  const earBack =
    ts.stage === 'delay'
      ? -4
      : ts.stage === 'shy_avert'
        ? -13
        : -6 + (opts.earBackDeg + 6) * leanFactor;

  const turns: ActorTurn[] = [
    ['head', 0, headRoll, 0, 0],
    ['head', 1, (ts.stage === 'resist' ? 3 : opts.headPitchDeg * leanFactor) * k, 0, 0],
    ['earL', 1, (earBack + earTwitch) * k, 0, 0],
    ['earR', 1, (earBack - earTwitch) * k, 0, 0],
    ['chest', 1, opts.chestLeanDeg * leanFactor * k, dotsToMeters(purrDots, px), 0],
    ...(ts.bodyHonesty > 0.05 ? evalSlowTailTurns(k * ts.bodyHonesty, ctx, opts.cycleMs, 1.0) : []),
  ];
  return {
    moodName: effectiveMood,
    eye: allowBlink ? undefined : 0,
    yawDeg: ts.yawDeg * k,
    lookDeg,
    wave: null,
    air: 0,
    crouch: 0,
    turns,
    side: ts.sideImpulse,
    shadowHeightDots: 0,
    allowBlink,
  };
}

function evalRubHeadPose(
  k: number,
  ctx: ActorMoveContext,
  side: 'l' | 'r',
  pose: 0 | 1,
  isFace = false,
): ActorMoveOutput {
  // 'l' = viewer's left (handSide -1) -> positive X head roll (+deg leans top of head toward viewer's left into hand)
  // 'r' = viewer's right (handSide +1) -> negative X head roll (-deg leans top of head toward viewer's right into hand)
  const handSide: -1 | 1 = side === 'l' ? -1 : 1;
  const ts = evalTsunderePetPhase(ctx, handSide);
  const rollSign = side === 'l' ? 1 : -1;
  const lookSign = side === 'l' ? -1 : 1;
  const rollDeg = pose === 1 ? 10 : 7;
  const earBackFull = pose === 1 ? -14 : -11;
  const headPitchFull = isFace ? (pose === 1 ? 2 : 0) : pose === 1 ? 4 : 2;
  const enjoyLook = isFace ? lookSign * 15 : lookSign * 7.5;
  const nuzzle = ctx.reducedMotion ? 0 : Math.sin((ctx.elapsedMs / 1000) * Math.PI * 2);

  // Honest body begins leaning slightly into hand even before face softens
  const leanFactor = 0.38 * ts.bodyHonesty + 0.62 * ts.melt;
  const headRoll =
    ts.stage === 'delay'
      ? -rollSign * 2 * k
      : ts.stage === 'shy_avert'
        ? -ts.avertSign * 5 * k
        : (rollSign * rollDeg * leanFactor + nuzzle * ts.bodyHonesty) * k;

  const lookDeg =
    ts.stage === 'shy_glance'
      ? 0
      : ts.stage === 'shy_avert'
        ? ts.lookOffsetDeg * k
        : (ts.lookOffsetDeg + enjoyLook * ts.melt) * k;

  const earBack =
    ts.stage === 'delay'
      ? -5
      : ts.stage === 'shy_avert'
        ? -13
        : -7 + (earBackFull + 7) * leanFactor;

  const effectiveMood = ts.moodOverride ?? 'smug';
  const allowBlink =
    ts.stage === 'delay' || ts.stage === 'shy_glance' || ts.stage === 'shy_avert';

  const turns: ActorTurn[] = [
    ['head', 0, headRoll, 0, 0],
    ['head', 1, (ts.stage === 'resist' ? 2 : headPitchFull * leanFactor) * k, 0, 0],
    ['earL', 1, earBack * k, 0, 0],
    ['earR', 1, earBack * k, 0, 0],
    ['chest', 0, rollSign * (pose === 1 ? 2 : 1) * leanFactor * k, 0, 0],
    ['chest', 1, 2 * leanFactor * k, 0, 0],
    ...(ts.bodyHonesty > 0.05
      ? evalSlowTailTurns(k * ts.bodyHonesty, ctx, 1000, pose === 1 ? 1.15 : 0.9)
      : []),
  ];
  return {
    moodName: effectiveMood,
    eye: allowBlink ? undefined : 0,
    yawDeg: ts.yawDeg * k,
    lookDeg,
    wave: null,
    air: 0,
    crouch: 0,
    turns,
    side: ts.sideImpulse,
    shadowHeightDots: 0,
    allowBlink,
  };
}

function evalRubChinPose(k: number, ctx: ActorMoveContext, pose: 0 | 1): ActorMoveOutput {
  const px = ctx.px ?? DEFAULT_ACTOR_PX;
  const cursorSide = resolveCursorSide(ctx.cursorOffsetX);
  const ts = evalTsunderePetPhase(ctx, cursorSide);
  const purr = ctx.reducedMotion ? 0 : Math.sin((ctx.elapsedMs / 1000) * Math.PI * 2);

  const leanFactor = 0.35 * ts.bodyHonesty + 0.65 * ts.melt;
  const pitchFull = pose === 1 ? -15 : -9;
  const chestBackFull = pose === 1 ? -5 : -3;
  const neckStretchDots = pose === 1 && ts.melt > 0.5 ? 1 : 0;
  const earBackFull = pose === 1 ? -11 : -8;
  const earBack =
    ts.stage === 'delay'
      ? -4
      : ts.stage === 'shy_avert'
        ? -13
        : -6 + (earBackFull + 6) * leanFactor;

  const effectiveMood = ts.moodOverride ?? 'smug';
  const allowBlink =
    ts.stage === 'delay' || ts.stage === 'shy_glance' || ts.stage === 'shy_avert';

  const lookDeg =
    ts.stage === 'shy_glance'
      ? 0
      : ts.lookOffsetDeg * k;

  const turns: ActorTurn[] = [
    [
      'head',
      1,
      (ts.stage === 'delay' ? -2 : pitchFull * leanFactor + purr * ts.bodyHonesty) * k,
      dotsToMeters(neckStretchDots, px),
      0,
    ],
    ['head', 0, (ts.stage === 'shy_avert' ? -ts.avertSign * 5 : 0) * k, 0, 0],
    ['earL', 1, earBack * k, 0, 0],
    ['earR', 1, earBack * k, 0, 0],
    ['chest', 1, chestBackFull * leanFactor * k, 0, 0],
    ...(ts.bodyHonesty > 0.05
      ? evalSlowTailTurns(k * ts.bodyHonesty, ctx, 1000, pose === 1 ? 1.15 : 0.95)
      : []),
  ];
  return {
    moodName: effectiveMood,
    eye: allowBlink ? undefined : 0,
    yawDeg: ts.yawDeg * k,
    lookDeg,
    wave: null,
    air: 0,
    crouch: 0,
    turns,
    side: ts.sideImpulse,
    shadowHeightDots: 0,
    allowBlink,
  };
}

// Cross low, then settle the left sleeve in front of the right palm.
// Pitch the left wrist before folding the elbow so the cuff faces inward.
function bellyFold(k: number, ctx: ActorMoveContext, shy: boolean) {
  const px = ctx.px ?? DEFAULT_ACTOR_PX;
  const fold = staged(ctx.elapsedMs, shy ? 35 : 25, shy ? 130 : 110, ctx.reducedMotion) * k;
  return guardArms(fold, px, shy);
}

// Sweep the cuffs around the torso, including on a partial reversal.
export function guardArms(fold:number, px:number, shy=false) {
  if (!fold) return { turns:[], scales:[] };
  const sweep = 4 * fold * (1 - fold);
  const up = ((shy ? fold : 0) - 3 * sweep) * px;
  const turns: ActorTurn[] = [['foreL', 1, (shy ? -60 : -65) * fold]];
  for (const front of [true, false]) {
    const arm = front ? 'armL' : 'armR';
    const fore = front ? 'foreL' : 'foreR';
    const side = front ? 1 : -1;
    const lift = front ? 35 : shy ? -9 : -15;
    const reach = front ? (shy ? 98 : 97) : (shy ? 99 : 100);
    const bend = shy ? (front ? 108 : 106) : 109;
    turns.push(
      [arm, 0, (lift + 6 * sweep) * fold, up, (front ? 6 : 2) * px * fold],
      [arm, 2, -side * reach * fold],
      [arm, 1, ((shy ? 21 : 24) + 106 * sweep) * fold],
      [fore, 0, (front ? 7 : -27) * fold],
      [fore, 2, -side * (bend + 38 * sweep) * fold],
    );
  }
  const scales: ActorScale[] = [['foreL', [1, 1.1, 1], fold]];
  return { turns, scales };
}

function evalBellyGuardPose(
  k: number,
  ctx: ActorMoveContext,
  angry: boolean,
): ActorMoveOutput {
  const headK = ctx.reducedMotion ? 1 : k;
  const fold = bellyFold(k, ctx, false);
  const twist = angry ? staged(ctx.elapsedMs, 170, 270, ctx.reducedMotion) : 0;
  const earPlane = angry ? 36 : 24;
  const turns: ActorTurn[] = [
    ['head', 1, (angry ? 6 : 4) * headK, 0, 0],
    ['head', 0, (angry ? -4 : -2) * headK, 0, 0],
    ['earL', 0, -earPlane * headK, 0, 0],
    ['earR', 0, earPlane * headK, 0, 0],
    ['earL', 1, (angry ? -8 : -6) * headK, 0, 0],
    ['earR', 1, (angry ? -8 : -6) * headK, 0, 0],
    ['chest', 1, (angry ? -8 : -6) * k, 0, 0],
    ...fold.turns,
    ...evalFastTailWhipTurns(k, ctx, angry ? 300 : 520, angry ? 15 : 8),
  ];
  return {
    moodName: 'annoyed',
    eye: 0,
    yawDeg: (7.5 - 37.5 * twist) * k,
    lookDeg: -15 * headK,
    wave: null,
    air: 0,
    crouch: 0,
    turns,
    scales: fold.scales,
    shadowHeightDots: 0,
    allowBlink: false,
  };
}

function evalHissPose(
  k: number,
  ctx: ActorMoveContext,
  opts: { durationMs: number; yawDeg: number; armFlare: number; archDeg: number },
): ActorMoveOutput {
  const px = ctx.px ?? DEFAULT_ACTOR_PX;
  const headK = ctx.reducedMotion ? 1 : k;
  const armK = staged(ctx.elapsedMs, 25, 90, ctx.reducedMotion) * k;
  const legK = staged(ctx.elapsedMs, 45, 110, ctx.reducedMotion) * k;

  // Main hiss surge peaks sharply at 150..1200ms then eases toward fade-out
  const t = ctx.elapsedMs;
  const peak = ctx.reducedMotion
    ? 1
    : clamp01(smoothstep(0, 140, t) * (1 - 0.35 * smoothstep(1150, opts.durationMs, t)));
  const shiver = ctx.reducedMotion ? 0 : Math.sin((t / 95) * Math.PI * 2);
  const fold = headK * peak;
  const crouchAmt = 0.25 * legK * peak;
  const compDots = crouchFloorCompDots(crouchAmt);
  const huffDots = !ctx.reducedMotion && t >= 180 && t < 960 && shiver > 0.35 ? 1 : 0;

  // Keep the brush tip below the flared hair, with a short upward hook.
  const tailTurns: ActorTurn[] = [
    ['tail1', 2, -23 * peak * k, 0, 0],
    ['tail1', 1, 8 * peak * k, 0, 0],
    ['tail3', 0, 2 * peak * k, 0, 0],
    ['tail4', 0, 3 * peak * k, 0, 0],
    ['tail5', 0, 5 * peak * k, 0, 0],
    ['tail6', 0, 5 * peak * k, 0, 0],
  ];
  if (!ctx.reducedMotion) {
    for (let i = 2; i <= 7; i++) {
      const sign = i % 2 === 0 ? 1 : -1;
      tailTurns.push([`tail${i}`, 2, sign * (6 + i * 1.2) * shiver * peak * k, 0, 0]);
      tailTurns.push([`tail${i}`, 0, sign * 2 * shiver * peak * k, 0, 0]);
    }
  }

  const turns: ActorTurn[] = [
    // Head glares forward while chest arches/presses forward
    ['head', 1, -8 * headK * peak, 0, 0],
    ['head', 0, (ctx.reducedMotion ? 0 : 2 * shiver) * headK, 0, 0],
    // Flatten the ears outwards, lift the bases and turn the pink lining forward.
    ['earL', 0, -36 * fold, dotsToMeters(5 * fold, px), 0],
    ['earR', 0, 36 * fold, dotsToMeters(5 * fold, px), 0],
    ['earL', 1, -80 * fold, 0, 0],
    ['earR', 1, -80 * fold, 0, 0],
    ['earL', 2, -36 * fold, 0, 0],
    ['earR', 2, 36 * fold, 0, 0],
    ['ahoge', 1, -18 * headK * peak, 0, 0],
    // Arched/pressed-forward upper body
    ['chest', 1, opts.archDeg * peak * k, dotsToMeters(huffDots, px), 0],
    // Defensive flared arms & claws-ready bent forearms
    ['armL', 0, opts.armFlare * armK * peak, 0, 0],
    ['armR', 0, -opts.armFlare * armK * peak, 0, 0],
    ['armL', 1, -18 * armK * peak, 0, 0],
    ['armR', 1, -18 * armK * peak, 0, 0],
    ['foreL', 1, -38 * armK * peak, 0, 0],
    ['foreR', 1, -38 * armK * peak, 0, 0],
    ['foreL', 0, -16 * armK * peak, 0, 0],
    ['foreR', 0, 16 * armK * peak, 0, 0],
    ...tailTurns,
  ];
  if (compDots > 0) {
    turns.push(['hips', 0, 0, dotsToMeters(compDots, px), 0]);
  }
  return {
    moodName: 'hiss',
    scales: [['earL', [.5, .93, 1.25], fold], ['earR', [.5, .93, 1.25], fold]],
    eye: 0,
    yawDeg: opts.yawDeg * peak * k,
    lookDeg: -opts.yawDeg * peak * k,
    wave: null,
    air: 0,
    crouch: crouchAmt,
    turns,
    side: ctx.reducedMotion ? 0 : 6 * shiver * peak,
    flare: 8 * peak * k,
    shadowHeightDots: 0,
    allowBlink: false,
  };
}

function evalDraggedPose(
  k: number,
  ctx: ActorMoveContext,
  moodName: 'shock' | 'sulk',
): ActorMoveOutput {
  const px = ctx.px ?? DEFAULT_ACTOR_PX;
  const armK = staged(ctx.elapsedMs, 30, 120, ctx.reducedMotion) * k;
  const legSwing = ctx.reducedMotion ? 0 : Math.sin((ctx.elapsedMs / 520) * Math.PI * 2);
  const turns: ActorTurn[] = [
    ['hips', 0, 0, dotsToMeters(3, px), 0],
    ['head', 1, 5 * k, 0, 0],
    ['earL', 1, -8 * k, 0, 0],
    ['earR', 1, -8 * k, 0, 0],
    ['armL', 0, 96 * armK, 0, 0],
    ['armR', 0, -96 * armK, 0, 0],
    ['foreL', 0, 16 * armK, 0, 0],
    ['foreR', 0, -16 * armK, 0, 0],
    // Dangling legs gently kicking
    ['thighL', 1, (-10 + 12 * legSwing) * k, 0, 0],
    ['shinL', 1, (22 + 14 * Math.max(0, legSwing)) * k, 0, 0],
    ['thighR', 1, (-10 - 12 * legSwing) * k, 0, 0],
    ['shinR', 1, (22 + 14 * Math.max(0, -legSwing)) * k, 0, 0],
    ['skirtF', 1, -8 * k, 0, 0],
    ['skirtB', 1, 8 * k, 0, 0],
  ];
  return {
    moodName,
    eye: 0,
    yawDeg: 0,
    lookDeg: 0,
    wave: null,
    air: 0,
    crouch: 0,
    turns,
    side: ctx.reducedMotion ? 0 : 5 * legSwing * k,
    shadowHeightDots: 0,
    allowBlink: false,
  };
}



export function getActorMoveSpec(anim: string): ActorMoveSpec | null {
  return isActorMove(anim) ? MOVE_SPECS[anim] : null;
}

export function evaluateActorMove(
  anim: ActorMoveName,
  ctx: ActorMoveContext,
): { spec: ActorMoveSpec; strength: number; output: ActorMoveOutput } {
  const spec = MOVE_SPECS[anim];
  const strengthElapsed =
    spec.loop && isEnjoyPetMove(anim) && ctx.petElapsedMs !== undefined
      ? ctx.petElapsedMs
      : ctx.elapsedMs;
  const strength = computeMoveStrength(spec, strengthElapsed, ctx.reducedMotion);
  const output = spec.evaluate(strength, ctx);
  return { spec, strength, output };
}

export function getStep2MoveSpec(anim: string): ActorMoveSpec | null {
  return isStep2Move(anim) ? MOVE_SPECS[anim] : null;
}

export function evaluateStep2Move(
  anim: Step2MoveName,
  ctx: ActorMoveContext,
): { spec: ActorMoveSpec; strength: number; output: ActorMoveOutput } {
  return evaluateActorMove(anim, ctx);
}
