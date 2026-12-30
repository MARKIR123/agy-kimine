import { SLEEP, type Sleep, type SleepPose } from '../stage/sleep.js';
import { smooth } from '../stage/petting.js';
import type { ActorData, ActorPose, ActorScale, ActorTurn } from './types.js';

import { motion, rollMotion } from './library.js';
import { sampleClip, durationMs, type MotionClip } from './clip.js';
import { PoseTransition } from './transition.js';
import { react, riseFrom, wakeReach } from './sleep-reaction.js';

type Rotation = [axis: 0 | 1 | 2, angle: number];
const x = (a: number): Rotation => [0, a];
const y = (a: number): Rotation => [1, a];
const z = (a: number): Rotation => [2, a];
const step = (t: number, a: number, b: number) => smooth((t-a)/(b-a));
const hold = (t: number, a: number, b: number, c: number, d: number) =>
  step(t,a,b) * (1-step(t,c,d));
const wave = (t: number) => Math.sin(t * Math.PI * 2);
const mix = (a: number, b: number, u: number) => a + (b-a)*u;

export interface SleepFrame {
  pose: ActorPose;
  mood: string;
  x: number;
  y: number;
  nest: { x: number; y: number; open: number; squash: number; grip:number; reveal:number; palm?:'L'|'R' } | null;
  side: number;
  prone: number;
  breath: number;
  seated: boolean;
  entering: boolean;
  outside: boolean;
  beforeContact?:boolean;
}

// Motion channels are additive, so a stroke or ear twitch never replaces breathing.
function channels() {
  return { side:0, prone:0, seat:0, turn:0, lean:0, nod:0, tip:0, breath:0, twitch:0,
    sweep:0, swish:0, wrap:0, reach:0, pushL:0, pushR:0, stretch:0, step:0, brace:0,
    dx:0, dy:0, open:0, bed:0, squash:0, look:0, mood:'open', lifted:0, outside:false,
    grip:0, reveal:1, tug:0, press:0, pat:0, wake:0, tuck:0, settling:0, rolling:0, sulk:0 };
}
type Motion = ReturnType<typeof channels>;

function choreography(s: Sleep, now: number, reduced: boolean, freeHand: 'L'|'R') {
  const a = channels();
  const t = reduced ? 0 : (now-s.since)/1000;
  const { phase } = s;
  if (reduced) {
    if (s.inNest) { a.open = 1; a[s.pose==='curl'?'side':s.pose] = 1; a.mood = 'shut'; }
    else if (phase === 'drowsy') { a.nod = 8; a.mood = 'sleepy'; }
    return a;
  }
  if (phase === 'drowsy') {
    const u = (t + 2) % 6;
    const dip = hold(u,0,.38,.46,.68) + hold(u,.72,1.07,1.16,1.4);
    const snap = hold(u,1.18,1.42,1.54,1.92);
    a.nod = 5 + 12*dip - 11*snap + 3*wave(t/3);
    a.lean = 2*wave(t/5);
    a.dy = 3*dip;
    a.twitch = 9*snap;
    a.mood = dip > .67 ? 'shut' : snap > .6 ? 'open' : 'sleepy';
    return a;
  }
  if (!s.inNest && !s.held) return a;
  a.open = 1;
  a.mood = 'shut';
  a.breath = wave((now-s.since)/SLEEP.breath);

  if (phase === 'nesting') {
    // Two pulls with a pause for the weight to catch up, then step over the rim.
    const reach = hold(t,0,.47,1.76,2.16);
    const tug = hold(t,.46,.84,.94,1.22) + hold(t,1.14,1.47,1.62,1.96);
    a.reveal = step(t,.06,.48);
    a.open = mix(1/3,1,step(t,1.78,2.09));
    a.grip = hold(t,.12,.48,1.77,1.98);
    a.tug = tug;
    a.outside = t < 2.06;
    a.bed = mix(-48,46,a.reveal) - 22*step(t,.64,1) - 24*step(t,1.27,1.77);
    a.dx = -24*step(t,0,.46) - 23*step(t,.56,1) - 11*step(t,1.33,1.7) + 58*step(t,1.8,2.73);
    a.dy = -11*hold(t,1.72,2.12,2.28,2.65) + 4*tug;
    a.lean = -18*reach + 31*tug;
    a.reach = reach;
    a.step = -hold(t,.2,.55,.66,1) + hold(t,1.59,1.94,2.08,2.36) - .55*hold(t,2.05,2.29,2.31,2.52);
    a.turn = 31*hold(t,1.6,2.14,2.24,2.64) - 32*hold(t,2.26,2.66,2.79,3.45)
      + 23*hold(t,0,.32,.44,.88);
    a.seat = hold(t,2.33,2.81,2.89,3.93);
    a.side = step(t,2.72,3.89);
    a.squash = -3*hold(t,1.98,2.09,2.12,2.31) + 3*hold(t,2.51,2.79,2.85,3.08)
      + 4*hold(t,3.5,3.8,3.82,4);
    a.tuck = hold(t,2.55,3.25,3.5,4);
    a.settling = hold(t,2.14,2.69,3.18,3.98);
    a.wrap = -a.tuck;
    a.nod = 5 + 8*reach - 5*step(t,2.45,3.4);
    a.mood = t < 2.74 ? 'sleepy' : 'shut';
  } else if (phase === 'packing' && s.leaveNest) {
    // Step over the front rim instead of folding it away. The real walk
    // starts from this same centre and carries her to the right of the bed.
    a.seat=1-step(t,0,.78);
    a.outside=t>=.91;
    a.step=hold(t,.42,.76,.94,1.23);
    a.dy=-14*hold(t,.58,.84,1.09,1.48);
    a.mood=t<1.6?'calm':'open';
  } else if (phase === 'packing') {
    a.outside = t >= .91;
    a.seat = 1-step(t,0,.78);
    a.step = -hold(t,.42,.76,.94,1.23);
    a.dx = -39*hold(t,.55,1.15,1.47,2.05);
    a.dy = -14*hold(t,.58,.84,1.09,1.48) + 5*hold(t,1.16,1.45,1.56,1.8);
    a.reach = hold(t,.74,1.12,1.59,1.95);
    a.lean = -16*a.reach;
    a.turn = 27*hold(t,1.42,1.78,1.91,2.14);
    a.tug = 3.1*hold(t,.91,1.15,1.19,1.55);
    a.press = hold(t,1.15,1.52,1.61,1.84);
    a.bed = -48*step(t,1.56,1.97);
    a.open = mix(1,1/3,step(t,1.15,1.53));
    a.reveal = 1-step(t,1.54,1.96);
    a.pat = hold(t,1.92,2.1,2.12,2.25)+hold(t,2.23,2.35,2.37,2.5);
    a.nod = 8*a.pat;
    a.mood = t < 1.93 ? 'calm' : 'open';
  } else if (phase === 'asleep') {
    const r = (now-s.rolledAt)/1000;
    const roll = !rollMotion(s.rolledFrom,s.pose) && r < SLEEP.rollDuration/1000;
    const curl = roll ? hold(r,0,.96,1.43,1.94) : 0;
    const rollUp = roll ? hold(r,1.32,2.13,2.18,3.08) : 0;
    const prone = roll ? step(r,1.67,2.67) : 1;
    a.prone = (s.pose === 'prone' ? prone : s.rolledFrom==='prone' ? 1-prone : 0)*(1-.89*rollUp);
    a.side = 1-.89*rollUp-a.prone;
    a.seat = rollUp;
    a.rolling = roll ? hold(r,1.14,1.52,3.4,3.83) : 0;
    a.turn = roll ? 31*wave((r-1.6)/1.65)*rollUp : 0;
    a.wrap = roll ? hold(r,1.54,2.45,2.83,3.63) : 0;
    a.swish = roll ? hold(r,2.53,3.17,3.25,3.91) : 0;
    a.squash = roll ? 5*hold(r,2.56,2.99,3.06,3.38) - 2*hold(r,3.06,3.38,3.41,3.7) : 0;
    a.nod = 8*curl + 11*rollUp;
    a.dy = 3*curl + a.squash;
    a.brace = rollUp;
    if (s.roused) { a.mood = 'sleepy'; a.dy -= 3; a.nod -= 5; }
    const last = s.last;
    if (last) {
      const u = (now-last.at)/1000 / (1+.23*s.depth);
      const strength = 1 - .36*s.depth + .26*s.pokes/s.pokesNeeded;
      const hand = last.side === 1 ? 'pushL' : 'pushR';
      if (last.kind === 'nuzzle') {
        const rub = 1-step(u,.24,.94);
        a.tip = 8*last.side*rub;
        a.dx += 3*last.side*rub;
        a.breath *= 1+rub;
      } else {
        a.twitch = strength*(15*hold(u,.05,.18,.21,.4)-6*hold(u,.25,.42,.48,.64));
        if (last.kind === 'swat' || last.kind === 'push') {
          const p = u + (last.kind === 'push' ? .52 : 0);
          a.sweep = last.side*strength*hold(u,.13,.7,1,1.75);
          // A leftward sweep travels low across the near rim, below the chin.
          a.swish += strength*((last.side<0 ? .12 : 1)*hold(u,.18,.56,.75,1.45)+hold(u,1.79,2.56,2.85,3.6));
          a[hand] = strength*(.64*hold(p,.75,1.4,2.44,2.98) +
            .36*hold(p,1.09,1.39,1.5,1.87) + .36*hold(p,1.83,2.16,2.26,2.55));
          a.nod += 5*a[hand];
        }
        if (last.kind === 'glare') {
          a.mood = u > .12 && u < 1.46 ? 'sleepy' : 'shut';
          a.look = 12*last.side*hold(u,.02,.49,1.44,1.95);
          a.swish += hold(u,.12,.55,.63,1.15);
        }
      }
    }
  } else {
    const mad = phase === 'grumpy';
    const level = s.grumpyMs > 30_000 ? 2 : s.grumpyMs > 4_000 ? 1 : 0;
    const up = mad ? step(t,2.29,3.39) : step(t,1.86,2.96);
    a[s.pose==='curl'?'side':s.pose] = 1-up;
    a.seat = up;
    a.brace = mad ? hold(t,1.94,2.51,3.51,4.1) : hold(t,1.75,2.43,2.63,3.26);
    a.twitch = 13*hold(t,0,.27,1.14,2.37);
    if (mad) {
      // Slide the tuft around the outside of the paws during the first
      // weight shift, then return it to its resting arc for the long sulk.
      a.sulk = up*(1-step(t,4.5,6.5));
      const peek = hold((t-4.6)%8.2,3.3,3.96,4.55,5.22);
      const avert = step(t,level ? 4.3 : 3.53,level ? 5.1 : 3.99)*(1-peek);
      a.swish = hold(t,.2,.7,.91,1.57) + up*hold(t%3.8,.1,.61,.79,1.32);
      a.nod = 14*hold(t,1.59,2.68,2.92,3.59) + 4*peek;
      a.look = -(15+level*10)*avert + 10*peek;
      a.turn = -(5+level*12)*avert;
      a.tip = -5*avert + 2*wave(t/4);
      a.mood = t < .28 || (t > 1 && t < 1.76) ? 'shut' : t < 3 ? 'sleepy'
        : peek > .6 ? 'annoyed' : 'sulk';
    } else {
      a.stretch = hold(t,2.65,3.65,4.67,5.74);
      a.wake = step(t,.05,.56);
      a.tip = -(16*a.prone+46*a.side)*a.wake;
      a.look = -(3*a.prone+4*a.side)*step(t,.08,.7);
      a.swish = hold(t,.07,.64,.86,1.61) + .35*a.stretch;
      a.nod = -10*a.stretch - 5*hold(t,.23,.58,1.61,2.45);
      a.dy = -3*hold(t,.15,.55,1.74,2.39);
      a.mood = t < .31 || (t > 1 && t < 1.22) || (t > 1.55 && t < 1.79) ? 'shut'
        : t < 2.85 ? 'smile' : t < 4.91 ? 'yawn' : 'calm';
    }
  }
  if (s.held) {
    const held = (now-s.liftedAt)/1000;
    if (!s.inNest) a.open=0;
    a.side = a.prone = a.seat = a.brace = a.sweep = a.swish = 0;
    a.lifted = 1;
    a.tip = 14;
    a.nod = 11;
    a.pushL = a.pushR = 0;
    a[freeHand === 'L' ? 'pushL' : 'pushR'] =
      .9*hold(held,.12,.65,.8,1.24) + .95*hold(held,1.3,1.8,1.91,2.55);
    a.mood = s.sleeping ? 'shut' : 'sulk';
  }
  return a;
}

// Each Sleep has its own animation history. Never interpolate from a canned
// beginning after a mid-motion event. Time reversal starts a new preview take.
interface History { at: number; frame: SleepFrame; faceAt: number; goal: string; opening: boolean }
const history = new WeakMap<Sleep, History>();

function rig(data: ActorData, a: Motion, prev?: SleepFrame, frames = Infinity): ActorPose {
  const turns: ActorTurn[] = [];
  const scales: ActorScale[] = [];
  const fists: [number,number] = [0,0];
  const { side, prone, seat, stretch, breath, lean, nod, brace } = a;
  const flat = side + prone;
  const upright = 1-flat;
  const bound = (from: number, to: number, limit: number) =>
    from + Math.max(-limit*frames, Math.min(limit*frames, to-from));
  // Constrain camera-space targets first, then undo their actual parent turns.
  // The eye line stays stable even when a hand reaches across a rolling chest.
  function turn(bone: string, ...rotation: Rotation[]) {
    for (const [axis, target] of rotation) {
      const old = prev?.pose.turns?.[turns.length]?.[2] ?? target;
      const limit = axis === 0 && ['head','chest','hips'].includes(bone) ? 5 : 8;
      turns.push([bone, axis, bound(old, target, limit)]);
    }
    return turns.slice(-rotation.length).map(([,axis,d]): Rotation => [axis,d]);
  }
  function aim(bone: string, parent: Rotation[], ...target: Rotation[]) {
    const result = turn(bone, ...target);
    for (const [axis,d] of [...parent].reverse()) turns.push([bone,axis,-d]);
    return result;
  }
  function offset(bone: string, up: number, forward: number) {
    const old = prev?.pose.turns?.[turns.length];
    turns.push([bone,0,0,bound(old?.[3] ?? up,up,data.px*2),bound(old?.[4] ?? forward,forward,data.px*2)]);
  }
  function scale(bone: string, factors: [number,number,number]) {
    const before = prev?.pose.scales?.[scales.length]?.[1];
    scales.push([bone, factors.map((f,i)=>bound(before?.[i] ?? f,f,.065)) as typeof factors]);
  }
  // Lead the prone-to-seated turn with the pelvis (at most nine degrees).
  const lead = 36*prone*a.sulk;
  const hips = turn('hips',x(91*side + lean*.36),y(97*prone-lead),z(26*side-46*prone+a.turn-lead));
  const chest = aim('chest',hips,x(83*side+lean),y(84*prone+nod*.29-3*stretch),
    z(30*side-31*prone+a.turn));
  offset('chest',data.px*breath*.84,0);
  const head = aim('head',chest,z(4*side+3*prone+a.turn*.45+a.look),
    y(3*flat+nod),x(51*side+18*prone+lean+a.tip+breath*.9));
  // Clear the supporting shoulder before straightening the neck. The
  // authored eye direction and the timing of the stretch stay unchanged.
  offset('head',9*side*a.wake*data.px,0);
  for (const s of [1,-1]) {
    const k = s === 1 ? 'L' : 'R';
    turn('ear'+k,x(((-14*flat+(s < 0 ? 8*side : 0))+a.twitch+.95*breath)*s),y(-6*flat+a.twitch*.35));
    const knee = Math.max(0,s*a.step);
    const fold = (s>0 ? 5 : -10)*a.rolling;
    // Bring the trailing knee in before lowering the pelvis over the rim.
    const inward = s<0 ? a.settling : 0;
    turn('thigh'+k,y(-33*side-14*prone-87*seat+20*a.tuck-44*knee+fold-(18+4*s)*a.lifted),
      x(s*(13*seat+4*a.lifted-18*inward)));
    turn('shin'+k,y(107*side+37*prone+6*seat+28*a.tuck+65*knee+(29+12*s)*a.lifted),
      x(-s*(85*seat-20*a.tuck)+40*inward));
    turn('lock'+k,x(9*s*flat));
    // Cancel default sleeve pose before aiming the upper arm and forearm.
    turn('arm'+k,y(7),x(63*s));
    turn('fore'+k,x(7*s));
  }
  // The left lock slides behind the shoulder as the prone head lifts.
  offset('hairL1',0,-7*prone*a.wake*data.px);
  turn('hairL1',x(-16*side+(8+20*a.wake)*prone),y(21*side+83*prone+40*a.settling));
  turn('hairL2',x(18*side+29*prone),y(42*side+26*prone));
  offset('hairR1',0,((-12-Math.abs(a.sweep))*side-18*prone)*data.px);
  const curl = aim('hairR1',head,x(18*flat+lean),y(-134*side-100*prone),z(-8*flat+a.turn*.3));
  aim('hairR2',curl,z(49*side+45*prone),x(-18*side-9*prone+lean),y(-39*flat),z(12*flat));
  turn('hairC1',x(15*side-9*prone),y(55*flat));
  turn('skirtL',y(-15*side),x(-23*side+8*seat));
  turn('skirtB',y(3*side-6*seat));
  turn('skirtR',y(-6*side),x(-8*seat));
  turn('skirtF',y(-15*side-2*prone-30*seat-14*Math.abs(a.step)-6*a.lifted));
  scale('skirtF',[1,1,1+.15*side+.26*seat]);

  for (const s of [1,-1]) {
    const left = s > 0, k = left ? 'L' : 'R';
    // In the side curl the lower sleeve is under her cheek. The upper
    // sleeve crosses her body to reach the left instead of pushing through it.
    const across = left ? a.pushR*side : 0;
    const push = left ? a.pushL : a.pushR*(1-side);
    const reach = left ? a.reach : 0;
    const hand = left ? 0 : 1;
    const curlHand = step(Math.max(push,across,stretch,reach,seat),0,.35);
    fists[hand] = bound(prev?.pose.fists?.[hand] ?? curlHand,curlHand,.33);
    const arm = left ? -32*side-18*prone : -8*side+34*prone;
    const fore = left ? -37*side+28*prone : 6*side+20*prone;
    const rise = stretch*111 + reach*(8-lean+13*a.tug-14*a.press)-12*a.grip*reach;
    const cross = 61*seat + 16*brace - 57*stretch;
    // Open the elbow before the palm turns toward the viewer.
    const outward = left ? 0 : step(push,0,.35)*prone;
    const target = aim('arm'+k,chest,
      x(mix(arm+s*(-63*upright+rise+14*seat)+lean+9*across, s*(9+53*a.lifted),push)-20*outward),
      z(mix(left ? -72*side-54*prone-cross-15*reach-41*across : 70*side+59*prone+cross,-s*37,push)-s*24*a.pat-38*outward));
    const folded = left ? -135*side-217*prone : 24*side+164*prone;
    aim('fore'+k,target,
      x(mix(fore+s*(-70*upright+117*stretch+reach*(29-lean+5*a.tug-18*a.press-15*a.grip)+25*seat)+lean+66*across, s*(43+52*a.lifted),push)+s*18*a.pat),
      z(mix(folded-s*(88*seat-72*stretch-21*brace)+11*across,-s*(a.lifted ? 37 : left ? 26 : 18),push)-s*106*a.pat+(left?0:30*a.rolling)));
  }

  // Each target is a world-space tangent. Sweep the base first and let
  // the tuft follow on its own arc, without summing seven yaw rotations.
  const sideways = [[153,13],[117,11],[75,-5],[35,-24],[-9,-36],[-50,-48],[-80,-38]];
  const belly = [[139,58],[99,38],[67,10],[46,-20],[19,-38],[-22,-60],[-64,-55]];
  let parent = hips;
  const deg = 180/Math.PI;
  for (let i = 0; i < 7; i++) {
    const name = 'tail'+(i+1);
    const h = data.heads[data.names.indexOf(name)];
    const next = data.heads[data.names.indexOf('tail'+(i+2))];
    const [u,v,w] = next && h ? next.map((n,j)=>n-h[j]) : [-1,1,8];
    const az = Math.atan2(v,u)*deg, el = Math.atan2(w, Math.hypot(u,v))*deg;
    const heading = az*upright + sideways[i][0]*side + belly[i][0]*prone + ([163,142,107,68,42,48,82][i]-az)*seat
      - (i>=3?21*a.sulk:0);
    const pitch = el*upright + sideways[i][1]*side + belly[i][1]*prone + ((i===0?-14:20)-el)*seat;
    const tip = i/6;
    parent = aim(name,parent,z(-az),
      y(el-pitch - a.swish*(29+24*tip-22*a.sulk) - breath*tip*4 - seat*(16-24*tip)
        + Math.max(0,-a.sweep)*(45-79*tip)*step(i,0,2)),
      z(heading + a.sweep*(a.sweep < 0 ? 103-58*tip : 43+28*tip)*step(i,0,2)+a.wrap*32+breath*tip*3+58*a.reach));
  }
  return { hanging:true, turns, scales, fists, tailWidth:1+.13*flat, t:0 };
}

export function sleepPose(data: ActorData, kind: SleepPose): ActorPose {
  const a = channels();
  if(kind==='curl' && motion('nest')) {
    const clip=motion('nest')!;
    return authored(data,clip,durationMs(clip),0).pose;
  }
  a[kind==='curl'?'side':kind] = 1;
  return { ...rig(data,a), eye:1 };
}

function fallbackFrame(data: ActorData, sleep: Sleep, now: number, reduced: boolean,
  freeHand: 'L'|'R' = 'L'): SleepFrame {
  const a = choreography(sleep,now,reduced,freeHand);
  const prior = history.get(sleep);
  const old = !reduced && prior && now >= prior.at ? prior : undefined;
  const frames = old ? (now-old.at)*.016 : Infinity;
  const pose = rig(data,a,old?.frame,frames);
  pose.sideStars = a.side > .58;
  const goal = a.mood;
  let mood = goal;
  let faceAt = old?.faceAt ?? -Infinity;
  let opening = old?.opening ?? false;
  if (old && old.goal !== goal) {
    faceAt = now;
    opening = old.frame.mood === 'shut' || old.frame.mood === 'sleepy';
  }
  const elapsed = now-faceAt;
  if (elapsed < 70 || (opening && elapsed < 110 && goal !== 'shut')) mood = 'sleepy';
  else if (!opening && goal !== 'sleepy' && elapsed < 145) mood = 'shut';
  else if (!opening && elapsed < 215 && goal !== 'shut') mood = 'sleepy';
  pose.eye = mood === 'shut' ? 1 : 0;
  const pos = (target: number, previous = target) =>
    previous + Math.max(-8*frames,Math.min(8*frames,target-previous));
  const frame = {
    pose, mood, side:a.side, prone:a.prone, breath:a.breath, outside:a.outside,
    seated:a.seat>.45, entering:sleep.phase==='nesting' && !a.outside,
    x:pos(a.dx+20*a.side+14*a.prone,old?.frame.x),
    y:pos(a.dy+a.side+2*a.prone+18*a.seat,old?.frame.y),
    nest:a.open > 0 && a.reveal > 0
      ? { x:a.bed, y:0, open:a.open, squash:a.squash, grip:a.grip, reveal:a.reveal } : null,
  };
  if (reduced) history.delete(sleep);
  else history.set(sleep,{at:now,frame,goal,faceAt,opening});
  return frame;
}

const players = new WeakMap<Sleep,PoseTransition>();
const cancel:ActorTurn[] = [['armL',1,7],['armL',0,63],['foreL',0,7],
  ['armR',1,7],['armR',0,-63],['foreR',0,-7]];

function authored(data:ActorData,clip:MotionClip,age:number,wave:number,
  f=sampleClip(clip,age),curl=clip.start==='curl'||clip.end==='curl'):SleepFrame {
  const breath = wave*f.breath;
  const turns:ActorTurn[] = [...cancel,...f.turns,['chest',0,0,data.px*.84*breath],
    ['head',0,.9*breath],['earL',0,.95*breath],['earR',0,-.95*breath]];
  const flat=1-(curl?f.seated:0);
  const fist=curl?0:f.seated;
  turns.push(['hairR1',0,0,0,(-12*f.side-18*f.prone)*flat*data.px]);
  const entering = clip.start==='stand' && f.seated<.35;
  const entry = clip.events.find(([,name])=>name==='enter')?.[0];
  const step = clip.events.find(([n,name])=>name==='step' && n>=(entry??0))?.[0];
  const frame=age*clip.fps/1000;
  const outside = entering && frame<(entry??step??0);
  const beforeContact = entering && frame<(step??entry??0);
  return {x:f.x,y:-f.z,mood:f.mood,side:f.side,prone:f.prone,seated:f.seated>.35,breath,entering,outside,beforeContact,
    pose:{turns,scales:f.scales.filter(([bone])=>!/^(arm|fore)/.test(bone)),sideStars:f.side*flat>.58,tailWidth:1+.13*flat*Math.min(1,f.side+f.prone),
      fists:[Math.max(fist,f.gripL),Math.max(fist,f.gripR)],t:0,hanging:true,eye:f.mood==='shut'?1:0},
    nest:f.bedVisible ? {x:f.bedX,y:0,open:1,squash:0,reveal:f.bedVisible,
      grip:Math.max(f.gripL,f.gripR),palm:f.gripR>f.gripL?'R':'L'} : null};
}

export function sleepFrame(data:ActorData,s:Sleep,now:number,reduced:boolean,freeHand:'L'|'R'='L'):SleepFrame {
  const nest = motion('nest');
  const age = now-s.since;
  const breathing = reduced ? 0 : wave(age/SLEEP.breath);
  let key = s.held && nest ? 'held' : 'fallback';
  let goal:SleepFrame|undefined;
  const restKey='rest-'+s.pose;
  let directFrom:string|undefined;
  function play(c:MotionClip,t:number) {
    key=c.name+'-'+Math.round(now-t);
    goal=authored(data,c,t,breathing);
  }
  if (!s.held && !reduced) {
    if (s.phase==='nesting' && nest) {
      if(!s.compact)play(nest,age);
      else {
        // No room for the pull. Fade in at her feet and play just the step-in.
        const entry=1000*(nest.events.find(e=>e[1]==='enter')?.[0]??0)/nest.fps;
        const t=age<entry?0:age;
        const pose=sampleClip(nest,t);
        pose.bedX=0;
        pose.bedVisible=step(age,entry-650,entry);
        pose.x*=step(age,entry,entry+950);
        goal=authored(data,nest,t,breathing,pose);
        key=t===0?'compact-wait':'compact';
      }
    }
    if (s.phase==='waking' || s.phase==='grumpy') {
      const c=motion(s.phase==='waking'?'wake':'grumpy');
      if(c && age<durationMs(c)) {
        const curl=s.pose==='curl';
        const rest=curl?nest:s.pose==='side'?rollMotion('side','curl'):undefined;
        key=c.name+'-'+s.since;
        const f=rest ? riseFrom(sampleClip(rest,curl?durationMs(rest):0),c,age) : sampleClip(c,age);
        if (s.phase==='waking') wakeReach(f,age);
        goal=authored(data,c,age,breathing,f,curl);
        if (rest) {
          // The rim and fist have different timing during a sideways rise.
          const k=step(1-f.side,0,.35);
          goal.pose.fists=[k,k];
        }
      }
    }
    if(s.sleeping) {
      const last = s.last;
      const roll = rollMotion(s.rolledFrom,s.pose);
      const swat = motion('swat');
      if (roll && now-s.rolledAt<durationMs(roll) && (!last || last.at<=s.rolledAt)) {
        play(roll,now-s.rolledAt);
      } else if (swat) {
        const rest=s.pose==='curl'?nest:s.pose==='prone'?swat:rollMotion('side','curl');
        if (rest) {
          const t=s.pose==='curl'?durationMs(rest):0;
          const f=sampleClip(rest,t);
          key=restKey;
          let fists;
          if (s.roused || (last && last.kind!=='roll' && now-last.at<Math.max(2000,durationMs(swat)))) {
            fists=react(f,swat,s,now,data.px);
            key=restKey+'-'+last?.at+'-'+s.roused;
            directFrom=restKey;
          }
          goal=authored(data,rest,t,breathing,f,s.pose==='curl');
          if(fists)goal.pose.fists=fists;
        }
      }
    }
  }
  if (!goal && s.sleeping && !s.held && s.pose==='curl' && nest) {
    // Keep the authored end pose alive, including breathing, until the next reaction.
    const last = s.last;
    const reacting = last && last.kind!=='roll' && now-last.at<3600 &&
      !(last.kind==='swat' && motion('swat'));
    if (reduced || (!reacting && !s.roused && (rollMotion(s.rolledFrom,s.pose) || now-s.rolledAt>=SLEEP.rollDuration))) {
      goal=authored(data,nest,durationMs(nest),breathing);
      key='curl';
    }
  }
  if (goal) history.delete(s);
  else goal=fallbackFrame(data,s,now,reduced,freeHand);
  if (reduced) { players.delete(s); return goal; }
  let player=players.get(s);
  if (!player) players.set(s,player=new PoseTransition());
  // The forearms still point at the camera when packing begins. Keep the
  // waking fists through that turn, tapering down to the resting hands.
  const lowering=s.phase==='packing' && age<480 && player.lastWrists;
  if (!s.held && (lowering || (s.phase==='waking' && age>=1800))) {
    const size=lowering ? 1.08-.28*age/500 : 1.08;
    const hand={shape:'fist' as const,twist:8,size};
    // On her side or stomach the far hand starts partly behind the rim.
    const far=lowering || s.pose==='curl' ? hand : {...hand,size:.91+.17*step(age,1800,2210)};
    goal.pose.wrists=[hand,far];
  }
  return player.step(now,key,goal,directFrom);
}
