export type ActorTurn = [
  bone: string,
  axis: 0 | 1 | 2,
  degrees: number,
  up?: number,
  forward?: number,
];

/** Local scale factors along X/Y/Z and optional 0..1 layer weight. */
export type ActorScale = [bone: string, factors: [number, number, number], weight?: number];

export interface WristPose {
  /** The waving mitten faces the viewer. The covering palm follows the cheek. */
  shape: 'fist' | 'open' | 'wave';
  /** Uniform size during the handoff to or from the resting hand. */
  size?: number;
  /** Degrees in mirrored wrist space. */
  twist?: number;
  bend?: number;
  side?: number;
}

export interface ActorPose {
  speech?: import('./speech.js').SpeechFrame;
  /** Logical animation time and support in native dots, before canvas padding. */
  collision?: { now:number; floating?:boolean; floor?:number;
    nest?: { x:number; z:number; height:number } };
  noPhysics?:boolean;
  /** Reusable unlit sample of an undisturbed sleep or idle cycle. */
  loopKey?:string;
  /** Curl left/right palms into fists without stretching them along with the sleeves. */
  fists?: [number, number];
  /** Keep the lining and compact palms visible when the sleeves turn up. */
  raisedSleeves?: boolean;
  stretch?: boolean;
  tidying?: boolean;
  /** Posed hands, in foreL / foreR order. */
  wrists?: [WristPose | null, WristPose | null];
  /** Source frame for unfolding the planted legs during an interruption. */
  seated?: {frame:number; px:number};
  /** Shoe pitch relative to each shin, in degrees. */
  ankles?: [number, number];
  /** Turn the skirt ornament axes with a side-lying body. */
  sideStars?: boolean;
  hanging?: boolean;
  /** Use the chin-rest hand shape and roll the face with the head. */
  chinRest?: boolean;
  yawn?: import('./yawn-face.js').YawnFace;
  phone?: import('./phone.js').PhonePose;
  /** Lower the pupils within the thinking expression, 0..1. */
  downGaze?: number;
  sideGaze?: number;
  /** Fur shape key, with a separate tail weight while settling. */
  bristle?: number;
  tailBristle?: number;
  scales?: ActorScale[];
  /** Radial multiplier per tail section, independent of chain length. */
  tailWidth?: number;
  /** Idle clock 0..1 (~3.2s per cycle: breath, ear twitch, tail & hair sway). */
  t?: number;
  /** Step cycle phase 0..1, driven by native distance covered. */
  stride?: number;
  /** Walk blend 0..1. */
  walk?: number;
  /** Run blend 0..1. */
  run?: number;
  /** Wave clock or null. */
  wave?: number | null;
  /** Jump vertical phase -1..1. */
  air?: number;
  /** Pre/post jump crouch 0..1. */
  crouch?: number;
  /** Head turn left/right in degrees (up to ±38°; positive turns toward viewer's right). */
  look?: number;
  /** Secondary motion springs in degrees. */
  side?: number;
  back?: number;
  flare?: number;
  /** External bone turns: [bone, axis (0=x front, 1=y her left, 2=z up), degrees, up?, forward?]. */
  turns?: ActorTurn[];
  /** Body heading in radians (0 = facing viewer, positive = toward viewer's right). */
  yaw?: number;
  /** Eye state: 0 open, 1 shut (blink), 2 happy. */
  eye?: 0 | 1 | 2;
  /** Mood index in ActorFrameInstance.moods. */
  mood?: number;
}

export interface ActorLight {
  ambient: number;
  key: number;
  /** Light direction [right, up, towardViewer]. */
  dir: [number, number, number];
}

export interface ActorData {
  name: string;
  width?: number;
  px: number;
  top: number;
  names: string[];
  heads: number[][];
  parents: number[];
  hex: string[];
  tones: number[][][];
  face?: {
    moods?: string[];
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface LiveModelInstance {
  readonly clothMoving?:boolean;
  readonly sleevesRaised?:boolean;
  resetCuffs?():void;
  collision?: { reset():void };
  CW: number;
  bone?: Float32Array;
  MOODS: string[];
  render(pose: ActorPose, view: number): void;
  poll(): void;
  hits(u: number, v: number): boolean;
  B: { o: { f: WebGLFramebuffer | null } };
}

export interface ActorMesh {
  raw: ArrayBuffer;
  morph: Int16Array | null;
}

export interface ActorFrameInstance {
  dispose?(): void;
  readonly yaw?: number;
  readonly W: number;
  readonly H: number;
  readonly moods: readonly string[];
  readonly names: readonly string[];
  readonly LM: LiveModelInstance;
  draw(pose: ActorPose, light?: ActorLight): ImageData;
  /** One outstanding unlit frame. Present commits pixels and picking data together. */
  queue?(pose: ActorPose): void;
  present?(): ImageData;
  has(x: number, y: number): boolean;
  sample?(x: number, y: number): { part: number; depth: number; yaw: number } | null;
}

export interface ActorMovesMap {
  sit(k?: number, t?: number): ActorTurn[];
}

declare global {
  interface Window {
    LiveModel?: (
      gl: WebGL2RenderingContext,
      data: { live: ActorData },
      prog: unknown,
      tex: unknown,
    ) => Promise<LiveModelInstance>;
    ActorFrame?: (actor: ActorData, size?: { width: number; height: number },
      options?: {signal: AbortSignal; mesh?: ActorMesh}) => Promise<ActorFrameInstance>;
    ActorMoves?: ActorMovesMap;
  }
}
