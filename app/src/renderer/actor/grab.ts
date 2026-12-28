import type { ActorData, ActorFrameInstance, ActorLight, ActorPose, ActorScale, ActorTurn } from './types.js';
import { Pendulum, SWING, type Point } from './pendulum.js';
import { BoneSprings } from './physics.js';
import { project, type Anchor, type GrabKind } from './pickup.js';

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
function ease(x: number) {
  const t = clamp01(x);
  return t*t*(3-2*t);
}
const pulse = (t: number, start: number, width: number) =>
  Math.sin(Math.PI*clamp01((t-start)/width)) ** 2;
const wave = (t: number) => Math.sin(2*Math.PI*t);

// Local choreography. All signs are the cat's own left (+Y) and right (-Y).
// The hands reach deliberately. Physics only adds bounded secondary rotations.
export function performancePose(kind: GrabKind, seconds: number, pause: number, relaxed: boolean) {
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
  let look = 0, mood = 'sulk', pitch = 0, tilt = 0, tailWidth = 1;
  const ear = kind === 'earL' || kind === 'earR';
  const hand = kind === 'handL' || kind === 'handR';
  const waist = kind === 'waist' || kind === 'leg';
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
    tilt = side*5*intro;
  } else if (waist) {
    mood = kind === 'leg' ? 'shock' : 'shy';
    pitch = 7*intro;
    look = -23*ease((t-1.6)/.42)*intro;
    turns.push(['chest',1,9*intro]);
  } else {
    mood = 'hiss';
    look = 22*flick*energy;
    tailWidth += .4*ease(seconds/.22);
    turns.push(['chest',1,12*intro]);
  }
  if (relaxed) look = (kind.endsWith('L') ? -1 : 1)*(22-22*peek);
  turns.push(['head',0,tilt],['head',1,pitch-5*peek]);
  for (const s of [1,-1]) {
    const suffix = s>0 ? 'L' : 'R';
    const kick = pulse(t,s>0 ? .25 : .56,.32) + pulse(t,s>0 ? 1.48 : 1.77,.31);
    const pedals = energy*(kick+.7*pulse(t,s>0 ? .85 : 1.1,.27));
    let lift = 0, forward = 0, elbow = 0, bend = 0, thigh = -8, shin = 17;
    if (kind === 'head') {
      // Snap knees in, then fold both sleeves across the chest.
      lift = 34*intro + 21*flinch;
      forward = 65*intro;
      elbow = 15*intro;
      bend = 92*intro;
      shin += 26*flinch + 38*kick*energy;
      thigh -= 8*kick*energy;
    } else if (kind === 'ahoge' || (ear && side === s)) {
      // Chibi proportions: extend the reaching sleeve above the cheek.
      scales.push(['arm'+suffix,[1,ear ? 1.35 : 1.53,1],intro]);
      lift = (107 + 13*energy*beat)*intro;
      elbow = (28+12*energy*flick)*intro;
      forward = 20*intro;
      shin += 34*pedals;
      thigh -= 10*pedals;
    } else if (hand && side === s) {
      scales.push(['arm'+suffix,[1,1.78,1],intro]);
      lift = 134*intro;
      elbow = 10*intro;
    } else if (waist) {
      const push = energy*(pulse(t,.04,.93)+pulse(t,1.36,.51));
      lift = 30*intro+19*push;
      forward = 55*intro+12*push;
      elbow = 22*intro-16*push;
      bend = 31*intro-16*push;
      shin += 29*pedals+4*wave(t*1.5);
      thigh -= 9*pedals;
    } else if (kind === 'tail') {
      const protest = s*wave(2.3*t)*energy*(.2+.8*pulse(t,0,2.4));
      lift = (67+39*protest)*intro;
      elbow = 21-23*protest;
      forward = 24*intro;
      thigh -= 10*pedals;
      shin += 32*pedals;
    } else {
      lift = (22+35*beat*energy)*intro;
      elbow = 26*beat*energy;
      forward = 17*intro;
    }
    if (hand || ear) {
      thigh -= 9*pedals;
      shin += 21*pedals;
    }
    const toe = (waist ? 3 : 7)*pedals;
    turns.push(['thigh'+suffix,0,s*toe],['arm'+suffix,0,s*lift],['arm'+suffix,2,-s*forward],
      ['fore'+suffix,0,s*elbow],['fore'+suffix,2,-s*bend],
      ['thigh'+suffix,1,thigh*intro],['shin'+suffix,1,shin*intro],
      ['skirt'+suffix,0,2*s*intro]);
  }
  turns.push(['skirtF',1,-9*intro],['skirtB',1,4*intro]);
  for (let i=1; i<=7; i++) {
    const swish = pulse(t,.2+i*.05,.5)-pulse(t,.67+i*.05,.52);
    turns.push(['tail'+i,2,(kind==='head' ? 7 : 4)*swish*energy]);
  }
  return { turns, scales, look, mood, tailWidth };
}

export interface GrabImage {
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
  return { dx: Math.round(anchor.x-screen.x), dy: Math.round(anchor.y-screen.y) };
}

export class GrabPlayer {
  readonly swing: Pendulum;
  private springs = new BoneSprings();
  private lastAt: number;
  private lastPoint: Point;
  private releaseAt?: number;
  private previousDraw = -Infinity;
  private key = '';
  private cached?: GrabImage;
  private releaseOffset?: Point;
  constructor(readonly data: ActorData, readonly anchor: Anchor, readonly start: number,
    point: Point, private pause = Math.random()*.95) {
    this.swing = new Pendulum(anchor.rest,point);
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
    return shift;
  }

  render(frame: ActorFrameInstance, now: number, point: Point, reduced = false,
    light?: ActorLight): GrabImage {
    const age = Math.max(0,(now-this.start)/1000);
    const dt = Math.max(0,(now-this.lastAt)/1000);
    this.lastAt = now;
    const m = this.swing;
    if (!reduced) m.advance(age,this.released ? this.lastPoint : point);
    const roll = reduced ? this.anchor.rest : m.angle;
    const follow = reduced ? 0 : m.follow;
    const secondary = reduced ? [] : this.springs.step(dt,{
      yaw:0, roll, bodyRoll:roll,
      x:this.released ? 0 : point.x-this.lastPoint.x,
      up:this.released ? 0 : this.lastPoint.y-point.y,
      side: follow*1.7,
    });
    if (!this.released) this.lastPoint = point;
    if (this.cached && now-this.previousDraw < 62.5-1e-6) return { ...this.cached, redrawn:false };
    const fall = reduced || this.releaseAt === undefined ? 0 : ease((now-this.releaseAt)/310);
    const act = performancePose(this.anchor.kind,reduced ? .46 : age,this.pause,m.quiet>SWING.quietSeconds);
    const turns: ActorTurn[] = [['hips',0,roll],['head',0,follow*.65]];
    for (const [bone,axis,d] of act.turns) turns.push([bone,axis,d*(1-fall)]);
    for (const suffix of ['L','R']) {
      for (const [bone,k] of [['arm',.75],['fore',.45],['thigh',.55],['shin',.5]] as const) {
        turns.push([bone+suffix,0,follow*k]);
      }
    }
    for (const [bone,axis,d] of secondary) {
      // Modest hem motion keeps the skirt over the thighs even at max roll.
      turns.push([bone,axis,bone.startsWith('skirt') ? d*.27 : d]);
    }
    const mood = m.dizzy ? 'dizzy' : act.mood;
    const pose: ActorPose = {
      hanging:true, t:0, yaw:0, look:Math.round(act.look*(1-fall)),
      mood:Math.max(0,frame.moods.indexOf(mood)),
      turns:turns.map(([name,axis,d]):ActorTurn=>[name,axis,Math.round(d)]).filter(t=>t[2]),
      scales:act.scales.map(([n,f,w])=>[n,f,Math.round((w??1)*(1-fall)*50)/50]),
      tailWidth:1+Math.round((act.tailWidth-1)*(1-fall)*50)/50,
    };
    const key = JSON.stringify([pose,light,fall]);
    if (this.cached && key===this.key) return { ...this.cached, redrawn:false };
    const image = frame.draw(pose,light);
    const offset = pin(this.anchor,project(this.data,frame,this.anchor));
    if (this.releaseOffset) {
      offset.dx = this.releaseOffset.x;
      offset.dy = this.releaseOffset.y;
    }
    let x0=frame.W,y0=frame.H,x1=0,y1=0;
    for (let i=3; i<image.data.length; i+=4) if (image.data[i]) {
      const x = (i>>2)%frame.W, y = Math.floor((i>>2)/frame.W);
      x0=Math.min(x0,x); x1=Math.max(x1,x); y0=Math.min(y0,y); y1=Math.max(y1,y);
    }
    this.previousDraw=now;
    this.key=key;
    return this.cached = { image,...offset,pose,redrawn:true,
      bounds:{ x:x0+offset.dx,y:y0+offset.dy,w:x1-x0+1,h:y1-y0+1 } };
  }
}
