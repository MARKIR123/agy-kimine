import { Cadence, FPS } from './cadence.js';
import { applySpeech, speechFor, type SpeechFrame } from './speech.js';
import { blendFromPose } from './think-transition.js';
import { BristleResponse } from './bristle-response.js';
import type { ActorData, ActorFrameInstance, ActorLight, ActorPose, ActorScale, ActorTurn } from './types.js';
import { Pendulum, SWING, type Point } from './pendulum.js';
import { BoneSprings } from './physics.js';
import { slideMs } from './hands.js';
import { stretch } from './accents.js';
import { fistPoint, GRAB_SIZE, isLift, liftPoint, project, type Anchor, type GrabKind } from './pickup.js';

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
function ease(x: number) {
  const t = clamp01(x);
  return t*t*(3-2*t);
}
const pulse = (t: number, start: number, width: number) =>
  Math.sin(Math.PI*clamp01((t-start)/width)) ** 2;
const wave = (t: number) => Math.sin(2*Math.PI*t);

// Each beat draws up the knee, then the lower leg swings through a little later.
// Long gaps leave the boots dangling at different heights even with a still mouse.
function legBeat(kind: GrabKind, sameSide: boolean, t: number) {
  if (kind === 'head') return sameSide ? 0 : pulse(t,.10,.55);
  if (kind.startsWith('ear')) return pulse(t,sameSide ? .1 : .89,.78);
  if (kind.startsWith('hand')) return pulse(t,sameSide ? .75 : .02,.98)
    + (sameSide ? 0 : pulse(t,1.51,.83));
  if (isLift(kind)) {
    return sameSide ? pulse(t,.2,.37) : pulse(t,0,.35)+pulse(t,.43,.39);
  }
  // Scramble, catch her breath, then make a second shorter attempt.
  const u = t - (sameSide ? .18 : 0);
  return pulse(u,0,.35)+pulse(u,.42,.32)+pulse(u,.78,.4)+pulse(u,1.52,.38)+pulse(u,1.95,.32);
}

// Local choreography. All signs are the cat's own left (+Y) and right (-Y).
// The hands reach deliberately. Physics only adds bounded secondary rotations.
export function performancePose(kind: GrabKind, seconds: number, pause: number, relaxed: boolean, weight = 1, px=.01) {
  const turns: ActorTurn[] = [];
  const scales: ActorScale[] = [];
  const intro = ease(seconds/.42);
  const flinch = pulse(seconds,0,.42);
  // Vary the hold after each phrase. The seed is stable for this grab.
  const elapsed = Math.max(0,seconds-.42);
  const cycle = 2.7+pause;
  const phase = Math.floor(elapsed/cycle);
  const t = (elapsed % cycle) * (1 + .12*Math.sin(phase*7.31+pause));
  const peek = relaxed ? pulse(t,1.2,.75) : 0;
  const energy = relaxed ? .25 : 1;
  const beat = pulse(t,.15,.6) + pulse(t,1.45,.38);
  const flick = pulse(t,.07,.34) - .7*pulse(t,.38,.43) + pulse(t,1.6,.37);
  let look = 0, mood = 'sulk', pitch = 0, tilt = 0;
  const ear = kind === 'earL' || kind === 'earR';
  const hand = kind === 'handL' || kind === 'handR';
  const waist = isLift(kind);
  const settled = waist ? ease((seconds-3.65)/.45) : 0;
  const shoulder = ease(seconds/.22);
  // Bring the cuffs up before the gloves arrive. Hold the startled V,
  // then tuck the elbows out to the sides through the two kicking phrases.
  const raised = ease(seconds/.09);
  const startle = 1-ease((seconds-.33)/.27);
  const glance = settled*pulse((seconds-4)%4.6,1.35,.94);
  const side = kind.endsWith('L') ? 1 : -1;
  const reach = intro*(.62+.38*beat);
  if (kind === 'head') {
    look = -26*intro + 12*beat*energy;
    tilt = 5*intro - 4*flick*energy;
  } else if (kind === 'ahoge') {
    scales.push(['ahoge',[1,1,1.48],ease(seconds/.28)]);
    mood = seconds < 1.15 ? 'shock' : 'annoyed';
    pitch = -9*reach;
    look = 15*flick*energy;
  } else if (ear) {
    scales.push([kind,[1,1,1.35],ease(seconds/.3)]);
    mood = 'annoyed';
    tilt = -side*(12*intro+4*flick*energy);
    look = side*(19*intro-26*beat*energy);
  } else if (hand) {
    mood = seconds < .75 ? 'shock' : 'shy';
    look = -side*(24*ease((seconds-.4)/.35)-18*beat*energy);
    tilt = side*12*intro;
  } else if (waist) {
    mood = seconds < .5 ? 'shock' : seconds < 4 ? 'shy' : 'annoyed';
    pitch = 5*intro - 3*glance;
    look = -26*ease((seconds-.45)/.36)*(1-glance);
    tilt = 4*intro-3*glance;
    scales.push(['chest',stretch(1.12),shoulder],['head',stretch(1/1.12),shoulder]);
  } else {
    mood = 'hiss';
    look = 22*flick*energy;
    turns.push(['chest',1,12*intro]);
  }
  if (relaxed && !waist) look = (kind.endsWith('L') ? -1 : 1)*(22-22*peek);
  turns.push(['head',0,tilt],['head',1,pitch-5*peek]);
  for (const s of [1,-1]) {
    const suffix = s>0 ? 'L' : 'R';
    let lift = 0, forward = 0, lower = 0, elbow = 0, bend = 0, up = 0;
    if (kind === 'head') {
      // Cross low, then lift the stacked sleeves. Follow the same arc in
      // reverse on release (the player multiplies every angle by weight).
      const fold = 4*intro*(1-intro*weight);
      lift = (44 + 14*s)*intro + 6*s*fold;
      forward = 95*intro;
      elbow = (17 - 10*s)*intro;
      lower = 54*fold;
      bend = 98*intro + 38*fold;
    } else if (kind === 'ahoge' || (ear && side === s)) {
      lift = (91 + 5*energy*beat)*intro;
      elbow = (49+7*energy*flick)*intro + 45*flinch;
      forward = 8*intro + 43*flinch;
      bend = 28*flinch;
      up = 5*px*intro;
    } else if (hand && side === s) {
      // The body rolls away under the grip. Leave room outside the ear
      // and align the forearm with the upper arm at full extension.
      lift = 103*intro;
      elbow = -3*intro;
      up = 5*px*intro;
    } else if (waist) {
      const brace = (1-startle)*(1-settled)*pulse(elapsed%2.72,s>0 ? .035 : .22,.51);
      lift = raised*(78+24*startle+4*brace+10*settled);
      forward = 12*raised;
      elbow = raised*(31-2*startle+5*brace-61*settled)
        + settled*(2*wave(.54*seconds+.12*s)+3*glance);
      turns.push(['arm'+suffix,0,0,.023*shoulder]);
    } else if (kind === 'tail') {
      const protest = s*wave(2.3*t)*energy*(.2+.8*pulse(t,0,2.4));
      lift = (67+39*protest)*intro;
      elbow = 21-23*protest;
      forward = 24*intro;
    } else {
      lift = (22+35*beat*energy)*intro;
      elbow = 26*beat*energy;
      forward = 17*intro;
    }
    const sameSide = s === side;
    const kickTime = waist ? elapsed%2.72 : t;
    const effort = waist ? 1-settled : energy;
    const knee = effort*legBeat(kind,sameSide,kickTime);
    const tuck = effort*legBeat(kind,sameSide,kickTime-.07);
    const thigh = sameSide ? 20 : 10;
    const shin = (sameSide ? 74 : 33) + s*settled*7*wave(seconds*.64);
    const twist = ear ? 10*energy*flick : 0;
    turns.push(['arm'+suffix,0,s*lift,up],['arm'+suffix,2,-s*forward],['arm'+suffix,1,lower],
      ['fore'+suffix,0,s*elbow],['fore'+suffix,2,-s*bend],
      ['thigh'+suffix,0,(s*(sameSide ? 6 : 2)+twist+6*s*knee)*intro],
      ['thigh'+suffix,1,-(thigh+(38-thigh)*knee)*intro],
      ['shin'+suffix,2,-s*(11+6*tuck)*intro],
      ['shin'+suffix,1,(shin+(110-shin)*tuck)*intro+22*flinch],
      ['skirt'+suffix,0,3*s*intro]);
  }
  turns.push(['skirtF',1,-12*intro],['skirtB',1,4*intro]);
  for (let i=1; i<=7; i++) {
    const swish = pulse(t,.2+i*.05,.5)-pulse(t,.67+i*.05,.52);
    const wag = 5*wave(.48*seconds-.048*i);
    turns.push(['tail'+i,2,(kind==='head' ? 7 : 4)*swish*energy*(1-settled)+settled*wag]);
  }
  const grip=ease(seconds*1000/slideMs)*weight;
  const fists:[number,number]|undefined=hand ? (side===1 ? [grip,0] : [0,grip]) : undefined;
  return { turns, scales, look, mood, fists };
}

export interface GrabImage {
  contacts: Point[];
  image: ImageData;
  dx: number;
  dy: number;
  redrawn: boolean;
  pose: ActorPose;
  bounds: { x: number; y: number; w: number; h: number };
}

// Offset relative to the original 128x144 cell. Translation stays outside
// WebGL so pointer following never waits for a new quantized animation frame.
export function pin(anchor: Point, screen: Point) {
  return { dx: anchor.x-screen.x, dy: anchor.y-screen.y };
}

export function liftOffset(anchor: Anchor, center: Point, seconds: number, reduced: boolean) {
  const k = reduced ? 1 : ease(seconds/.15);
  const x = (128-GRAB_SIZE.width)/2 + (anchor.origin?.x ?? 0);
  const y = (144-GRAB_SIZE.height)/2 + (anchor.origin?.y ?? 0);
  return {dx:x+(anchor.x-center.x-x)*k,dy:y+(anchor.y-center.y-y)*k};
}

export class GrabPlayer {
  pickupPose?: ActorPose;
  readonly cadence = new Cadence();
  readonly origin: Point;
  readonly swing: Pendulum;
  readonly fur = new BristleResponse();
  private springs = new BoneSprings();
  private lastAt: number;
  private lastPoint: Point;
  private releaseAt?: number;
  private lastOverride?: number;
  private previousDraw = -Infinity;
  private key = '';
  private cached?: GrabImage;
  private releaseOffset?: Point;
  constructor(readonly data: ActorData, readonly anchor: Anchor, readonly start: number,
    point: Point, private pause = Math.random()*.95) {
    this.origin = { ...point };
    this.swing = new Pendulum(anchor.rest,point,isLift(anchor.kind));
    this.lastAt = start;
    this.lastPoint = point;
  }

  get released() { return this.releaseAt !== undefined; }
  release(now: number) {
    if (this.released) return { x:0,y:0 };
    this.releaseAt = now;
    this.swing.release();
    if (!this.cached) return { x:0,y:0 };
    // Transfer the current hip offset to the falling window. Otherwise a
    // raised hand would lift the body a second time as the arm comes down.
    const center = {x:(128-this.cached.image.width)/2, y:(144-this.cached.image.height)/2};
    const shift = {x:this.cached.dx-center.x,y:this.cached.dy-center.y};
    this.cached.dx = center.x;
    this.cached.dy = center.y;
    this.releaseOffset = center;
    this.key = '';
    this.previousDraw = -Infinity;
    this.cadence.reset();
    return shift;
  }

  render(frame: ActorFrameInstance, now: number, point: Point, reduced = false,
    light?: ActorLight, bristleOverride?: number, sleeping?: ActorPose, speech?: SpeechFrame): GrabImage {
    const age = Math.max(0,(now-this.start)/1000);
    const dt = Math.max(0,(now-this.lastAt)/1000);
    this.lastAt = now;
    const m = this.swing;
    if (!reduced) m.advance(age,this.released ? this.lastPoint : point);
    const heldSide = this.anchor.kind==='handL' ? 1 : this.anchor.kind==='handR' ? -1 : 0;
    // A hard reverse swing can otherwise carry the elbow above the grip.
    const roll = reduced ? this.anchor.rest : heldSide*m.angle<0 && !sleeping
      ? 18*Math.tanh(m.angle/18) : m.angle;
    const follow = reduced ? 0 : m.follow;
    const reaction = this.released ? 'fall_0' : this.anchor.kind === 'tail' ? 'grabTail' : 'dragged';
    const fur = this.fur.step(now, reaction, now-this.start, reduced);
    if (bristleOverride !== undefined) fur.bristle = fur.tailBristle = bristleOverride;
    const secondary = reduced || sleeping ? [] : this.springs.step(dt,{
      ...fur, continuous:true, yaw:0, roll, bodyRoll:roll,
      x:this.released ? 0 : point.x-this.lastPoint.x,
      up:this.released ? 0 : this.lastPoint.y-point.y,
      side: follow*1.7,
    });
    if (!this.released) this.lastPoint = point;
    const lifting = isLift(this.anchor.kind);
    const sliding = lifting && !reduced && !this.released && this.previousDraw-this.start < 150;
    const changedFur = bristleOverride !== this.lastOverride;
    this.lastOverride = bristleOverride;
    if (!changedFur && this.cached && !this.cadence.due(now,FPS.active)) return { ...this.cached, redrawn:false };
    const fall = reduced || this.releaseAt === undefined ? 0 : ease((now-this.releaseAt)/310);
    const act = performancePose(this.anchor.kind,reduced ? .46 : age,this.pause,m.quiet>SWING.quietSeconds,1-fall,this.data.px);
    const turns: ActorTurn[] = [['hips',0,roll],['head',0,follow*.65]];
    for (const [bone,axis,d,up] of act.turns) turns.push([bone,axis,d*(1-fall),up && up*(1-fall)]);
    for (const suffix of ['L','R']) {
      for (const [bone,k] of [['arm',.75],['fore',.45],['thigh',.55],['shin',.5]] as const) {
        if(this.anchor.kind==='hand'+suffix && (bone==='arm' || bone==='fore'))continue;
        turns.push([bone+suffix,0,follow*k]);
      }
    }
    for (const [bone,axis,d] of secondary) {
      // Modest hem motion keeps the skirt over the thighs even at max roll.
      turns.push([bone,axis,bone.startsWith('skirt') ? d*.27 : d]);
    }
    const mood = m.dizzy ? 'dizzy' : act.mood;
    const pose: ActorPose = sleeping ? {
      ...sleeping,
      turns: [...(sleeping.turns ?? []), ['hips',0,roll], ['head',0,follow*.65]],
    } : {
      hanging:true, t:0, yaw:0, look:act.look*(1-fall),fists:act.fists,
      mood:Math.max(0,frame.moods.indexOf(mood)),
      turns:turns.filter(t=>t[2] || t[3]),
      scales:act.scales.map(([n,f,w])=>[n,f,(w??1)*(1-fall)]),
      ...fur,
    };
    if (heldSide && !sleeping && act.fists) {
      const grip=Math.max(...act.fists);
      if(grip>.22){
        const hand={shape:'fist' as const,size:.88+.12*Math.min(grip,age/.26)};
        pose.wrists=heldSide===1?[hand,null]:[null,hand];
      }
    }
    if (this.pickupPose && !sleeping && !reduced) blendFromPose(this.pickupPose,pose,now-this.start);
    const voice = speechFor(speech,pose,frame.moods);
    if (voice) applySpeech(pose,voice);
    const key = JSON.stringify([pose,light,fall]);
    if (!sliding && !frame.LM.clothMoving && this.cached && key===this.key) return { ...this.cached, redrawn:false };
    pose.collision = { now, floating:true };
    pose.noPhysics = reduced || sleeping?.noPhysics;
    const image = frame.draw(pose,light);
    const offset = lifting
      ? liftOffset(this.anchor,liftPoint(this.data,frame),age,reduced)
      : pin(this.anchor,project(this.data,frame,this.anchor));
    if (heldSide && !sleeping && !this.released) {
      // Transfer a cuff or fingertip click to the fist as the glove closes.
      const k=reduced ? 1 : ease(age*1000/slideMs);
      const grip=pin(this.anchor,fistPoint(this.data,frame,this.anchor));
      offset.dx+=(grip.dx-offset.dx)*k;
      offset.dy+=(grip.dy-offset.dy)*k;
    }
    if (this.releaseOffset) {
      offset.dx = this.releaseOffset.x;
      offset.dy = this.releaseOffset.y;
    }
    const contacts = lifting ? [-1,1].map(side=>{
      const p = liftPoint(this.data,frame,side);
      return {x:p.x+offset.dx,y:p.y+offset.dy};
    }) : [{x:this.anchor.x,y:this.anchor.y}];
    let x0=frame.W,y0=frame.H,x1=0,y1=0;
    for (let i=3; i<image.data.length; i+=4) if (image.data[i]) {
      const x = (i>>2)%frame.W, y = Math.floor((i>>2)/frame.W);
      x0=Math.min(x0,x); x1=Math.max(x1,x); y0=Math.min(y0,y); y1=Math.max(y1,y);
    }
    this.cadence.mark(now,FPS.active);
    this.previousDraw=now;
    this.key=key;
    return this.cached = { image,contacts,...offset,pose,redrawn:true,
      bounds:{ x:x0+offset.dx,y:y0+offset.dy,w:x1-x0+1,h:y1-y0+1 } };
  }
}
