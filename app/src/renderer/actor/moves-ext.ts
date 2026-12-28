import type { ActorScale, ActorTurn } from './types.js';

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
  | 'calm';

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

export type Step2MoveName = (typeof STEP2_MOVE_NAMES)[number];

const STEP2_MOVE_SET: ReadonlySet<string> = new Set(STEP2_MOVE_NAMES);

export interface ActorMoveContext {
  /** Elapsed milliseconds since this move started. */
  elapsedMs: number;
  /** Smooth idle clock 0..1 (~3.2s cycle). */
  idleClock: number;
  /** Whether reduced motion is active (static pose + face only, no bob/sway/hop). */
  reducedMotion: boolean;
  /** Meters per native pixel from actor.json (default DEFAULT_ACTOR_PX). */
  px?: number;
  /** Optional random seed [0, 1) sampled when this move instance began (e.g. look-back side). */
  seed?: number;
}

export interface ActorMoveOutput {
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
  readonly name: Step2MoveName;
  /** Canonical duration in ms matching BigCatBrain / big.json. */
  readonly durationMs: number;
  /** Whether the animation loops when held beyond durationMs. */
  readonly loop: boolean;
  /** Target update cadence: 8 fps calm, 16 fps active motion. */
  readonly fps: 8 | 16;
  /** Smooth strength fade-in duration in ms. */
  readonly fadeInMs: number;
  /** Smooth strength fade-out duration in ms (0 for looping/held poses). */
  readonly fadeOutMs: number;
  /** Evaluate pose for strength k ∈ [0, 1] and context. */
  evaluate(k: number, ctx: ActorMoveContext): ActorMoveOutput;
}

export function isStep2Move(anim: string): anim is Step2MoveName {
  return STEP2_MOVE_SET.has(anim);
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

const MOVE_SPECS: Readonly<Record<Step2MoveName, ActorMoveSpec>> = {
  /** Waiting report: cheerful wave + happy smile + crisp little hop with crouch weight. */
  wave_oh: {
    name: 'wave_oh',
    durationMs: 2000,
    loop: true,
    fps: 16,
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
    fps: 16,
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
    fps: 16,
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
    fps: 8,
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
    fps: 16,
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
    fps: 16,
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
    fps: 16,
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
    fps: 16,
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
    fps: 16,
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
    fps: 16,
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
    fps: 16,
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
    fps: 16,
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
    fps: 8,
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
    fps: 16,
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

  /** Listening (chat bubble / context menu open): calm face + attentive tilt + slight forward lean. */
  listen: {
    name: 'listen',
    durationMs: 1200,
    loop: true,
    fps: 8,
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
        moodName: 'calm',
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

  /** Thinking (LLM working): calm face + head tilted & glancing slightly up-aside + hand near chin. */
  think: {
    name: 'think',
    durationMs: 1400,
    loop: true,
    fps: 8,
    fadeInMs: 260,
    fadeOutMs: 0,
    evaluate(k, ctx) {
      return evalThinkPose(k, ctx);
    },
  },

  /** Idle thinking action: same chin-rest thinking pose, non-looping 1400ms matching big.json. */
  idle_act_think: {
    name: 'idle_act_think',
    durationMs: 1400,
    loop: false,
    fps: 8,
    fadeInMs: 260,
    fadeOutMs: 260,
    evaluate(k, ctx) {
      return evalThinkPose(k, ctx);
    },
  },
};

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

function evalThinkPose(k: number, ctx: ActorMoveContext): ActorMoveOutput {
  const headK = ctx.reducedMotion ? 1 : k;
  const armK = staged(ctx.elapsedMs, 50, 200, ctx.reducedMotion) * k;
  const subtleDrift = ctx.reducedMotion
    ? 0
    : 2 * Math.sin((ctx.elapsedMs / 1400) * Math.PI * 2);
  // Right arm folds forward & inward toward chin/cheek while head tilts and glances slightly up-right
  const turns: ActorTurn[] = [
    ['head', 0, -5 * headK, 0, 0],
    ['head', 1, (-11 + subtleDrift) * headK, 0, 0],
    ['earL', 1, -5 * headK, 0, 0],
    ['earR', 1, -5 * headK, 0, 0],
    ['armR', 0, -28 * armK, 0, 0],
    ['armR', 2, 58 * armK, 0, 0],
    ['foreR', 0, -68 * armK, 0, 0],
    ['foreR', 2, 62 * armK, 0, 0],
  ];
  return {
    moodName: 'open',
    yawDeg: 0,
    lookDeg: 15 * headK,
    wave: null,
    air: 0,
    crouch: 0,
    turns,
    shadowHeightDots: 0,
    allowBlink: true,
  };
}

export function getStep2MoveSpec(anim: string): ActorMoveSpec | null {
  return isStep2Move(anim) ? MOVE_SPECS[anim] : null;
}

export function evaluateStep2Move(
  anim: Step2MoveName,
  ctx: ActorMoveContext,
): { spec: ActorMoveSpec; strength: number; output: ActorMoveOutput } {
  const spec = MOVE_SPECS[anim];
  const strength = computeMoveStrength(spec, ctx.elapsedMs, ctx.reducedMotion);
  const output = spec.evaluate(strength, ctx);
  return { spec, strength, output };
}
