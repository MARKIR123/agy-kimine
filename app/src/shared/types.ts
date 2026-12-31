import type { VoiceSettings } from './voice.js';
export type HookEventName =
  | 'SessionStart'
  | 'PreToolUse'
  | 'PostToolUse'
  | 'PreInvocation'
  | 'PostInvocation'
  | 'Stop';

export interface BridgeEvent {
  bindCall?: { nickname?: string };
  memoryCall?: {name:string;args:Record<string,unknown>};
  rootConversationId?: string;
  invocationNum?: number;
  ev: HookEventName;
  conversationId: string;
  t: number; // t = Date.now() at bridge
  store: 'desktop' | 'cli' | 'unknown'; // from artifactDirectoryPath
  transcriptPath?: string;
  lastUserInput?: string; // lastUserInput 截断到 200 字
  tool?: { id: string; name: string; label: string }; // label 由 toolLabel() 生成，≤ 60 字
  error?: string;
  terminationReason?: string;
  fullyIdle?: boolean;
}

export type SessionSource = 'external-cli' | 'desktop';

export type SessionStatus =
  | 'thinking'
  | 'working'
  | 'maybe-waiting'
  | 'waiting'
  | 'done'
  | 'error'
  | 'idle';

export interface SessionView {
  parentId?: string;
  id: string;
  source: SessionSource;
  title: string;
  status: SessionStatus;
  label: string;
  startedAt: number;
  updatedAt: number;
  unread: boolean;
}

export interface ServerInfo {
  port: number;
  token: string;
  pid: number;
}

export interface ProgressView {
  id: string;
  title: string;
  status: SessionStatus;
  recent: { role: 'user' | 'agent' | 'tool'; text: string }[];
}

export type MemoryKind = 'about_you' | 'diary' | 'self';

export interface MemoryItem {
  id: string;
  kind: MemoryKind;
  date: string;
  text: string;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayWorkArea {
  id: number;
  workArea: Rect;
}

export interface WindowPosition {
  x: number;
  y: number;
  displayId: number;
}

export type ScreenWatch = 'peek' | 'watch' | 'summon' | 'off';


export interface ForegroundInfo {
  app: string;
  title: string;
  fullscreen: boolean;
}

export type MoodKey = 'boredom' | 'curiosity' | 'energy' | 'affection';

export type Mood = Record<MoodKey, number>;

export type BondSource = 'chat' | 'pet' | 'sleep' | 'makeup' | 'visit';

export interface BondSave {
  points: number;
  day: string;
  dayGain: number;
  sources: Record<BondSource, number>; // Number of awards, not points.
  lastPetAt: number | null;
  grudgeSince: number | null;
  lastSeenDay: string;
}

export interface TemperSave {
  version: 1;
  bond?: BondSave;
  savedAt: number;
  mood: Mood;
  grudge: number;
  woken: { date: string; count: number };
  lastWokeAt: number | null;
}

export type PerformAction =
  | { kind: 'emote'; face: string }
  | { kind: 'pose'; name: string; ms?: number }
  | { kind: 'move'; to: 'home' | 'left' | 'right' | 'toward_cursor' }
  | { kind: 'set_mood'; delta: Partial<Mood> };

export type PerformResult = { ok: true } | { ok: false; error: string };

export interface PerformCatalog {
  faces: string[];
  poses: string[];
}

export interface PerformRequest {
  id: number;
  action: PerformAction;
  cursorX: number;
  dnd: boolean;
  waitForSpeech: boolean;
}

import type { ShortcutState } from './toggle-shortcut.js';

export interface Settings extends ShortcutState, VoiceSettings {
  scale: 1 | 2 | 3 | 4;
  chatter: ChatterMode;
  reducedMotion: boolean;
  screenWatch: ScreenWatch;
  soundVolume: number;
  soundMuted: boolean;
  screenBlacklist: string[];
  meetingApps: string[];
  position?: WindowPosition;
}

export const NICKNAME_MAX = 24;
export interface MenuState extends ShortcutState, Partial<VoiceSettings> {
  reducedMotion?:boolean;
  activity?:string;
  autoStart?: boolean;
  mainCandidates?: Pick<SessionView, 'id' | 'title' | 'updatedAt'>[];
  mainId?: string;
  visible: boolean;
  scale: 1 | 2 | 3 | 4;
  chatter: ChatterMode;
  screenWatch: ScreenWatch;
  soundVolume: number;
  soundMuted: boolean;
}

export type ChatEntryRole = 'user' | 'cat';

export type ChatterMode = 'off' | 'low' | 'high';
export type ChatEntryKind = 'chat' | 'os' | 'say' | 'heartbeat' | 'summon';

export type ChatEntry = {
  ts: number;
  role: ChatEntryRole;
  kind: ChatEntryKind;
  text: string;
};

export type MemoryUpdateRejectReason = 'sensitive' | 'empty' | 'not_found';
export type MemoryUpdateResult = MemoryItem | { rejected: MemoryUpdateRejectReason };

export type MenuAction =
  | `bindMain:${string}`
  | 'openSettings'
  | 'toggleEyes'
  | 'toggleVisible'
  | 'toggleAutoStart'
  | 'hide'
  | `setSoundMuted:${'true' | 'false'}`
  | 'quit'
  /** Panel actions from the renderer or tray. */
  | 'chatHistory'
  | 'memoryPanel'
  /** Dev-only: handled in the renderer, never sent to main. */
  | 'devPreview'
  | 'debugRoam';

export interface MainState {
  /** Increases only for new, explicit input in the bound desktop conversation. */
  userInputSeq?: number;
  bound: { conversationId: string; title: string; boundAt: number } | null;
  online: boolean;
  delivery: 'idle' | 'sending' | 'waiting-busy' | 'failed';
  failedId?: string;
}

export type MainBubble = { unread?: boolean; kind: 'reply' | 'os' | 'say' | 'notice'; text: string; face?: string; choose?: boolean; retryId?: string };

export interface SessionsPayload {
  main?: MainState;
  shown: SessionView[];
  all?: SessionView[];
  overflow: number;
  aggregate: SessionStatus;
}

export type WalkResult = 'arrived' | 'cancelled';

export interface WalkState {
  x: number;
  y: number;
  homeX: number;
  homeY: number;
  workArea: Rect;
  winWidth: number;
  walking: boolean;
  direction: 'l' | 'r' | null;
}

export interface DndState {
  dnd: boolean;
  busy: boolean;
}

export type TaskbarSide = 'bottom' | 'top' | 'left' | 'right';

export interface PetWorkArea {
  displayId: number;
  workArea: Rect;
  taskbarSide: TaskbarSide;
  x: number;
  y: number;
  width: number;
  footOffsetY: number;
}

export interface CursorPosition {
  x: number;
  y: number;
}

export interface BigCatStageGeometry {
  /** Temporary transparent grab margin in DIPs, excluded from throw physics. */
  grabInset?: { x: number; right?: number; y: number };
  scale: Settings['scale'];
  /** Canvas offset from the window origin in native pixels, including space for UI above the cat. */
  pad: { x: number; top: number };
  /** Big cat center X and bottom edge of the foot row, relative to the window in DIPs. */
  centerOffsetX: number;
  footOffsetY: number;
}

export interface PetApi {
  startCarry?():void;
  miniCard?(id:string|null,automatic?:boolean):void;
  onMiniAttention?(cb:(event:import('./mini.js').MiniAttention)=>void):void;
  sleepState?(quiet:boolean, asleep:boolean): void;
  onTurnComplete?(cb:(id:string,valid:boolean)=>void):void;
  onSummon?(cb:(action:'ping'|'dismiss'|'host-closed'|'keep')=>void):void;
  stayed?():void;
  onVisibility?(cb:(visible:boolean)=>void):void;
  onRestPause?(cb:(reason:string,on:boolean)=>void):void;
  loadTemper(): Promise<unknown>;
  saveTemper(value: TemperSave): void;
  onSessions(cb: (v: SessionsPayload) => void): void;
  onMainBubble(cb: (message: MainBubble) => void): void;
  sendMain(id: string, text: string): Promise<void>;
  retryMain(id: string): void;
  onSettings(cb: (s: Settings) => void): void;
  getSessions(): Promise<SessionsPayload>;
  recordInteraction(text:string): void;
  activity(mood:string,interacting:boolean): void;
  markRead(id: string): void;
  goLook(id: string): void;
  hide?(): void;
  setInteractive(on: boolean): void;
  setFocusable(on: boolean): void;
  setStageSize(width: number, height: number, bigCat?: BigCatStageGeometry): void;
  optionResponse?(text:string):void;
  onOption?(cb:import('./preferences.js').Reaction):void;
  onPanel?(cb:(panel:'chatHistory'|'memoryPanel')=>void):void;
  openContextMenu(): void;
  getMenuState(): Promise<MenuState>;
  menuAction(action: MenuAction): void;
  moveBy(dx: number, dy: number): void;
  moveWindowTo(x: number, y: number): void;
  dragEnd(): void;
  getWorkArea(): Promise<PetWorkArea>;
  onWorkArea(cb: (state: PetWorkArea) => void): void;
  getSettings(): Promise<Settings>;
  setSettings(s: Partial<Settings>): void;
  onDevPreviewToggle?(cb: () => void): void;
  walkTo?(x: number, speedPxPerSec: number, nest?: boolean): Promise<WalkResult>;
  cancelWalk?(): void;
  getWalkState?(): Promise<WalkState>;
  onWalkState?(cb: (state: WalkState) => void): void;
  onDndState?(cb: (state: DndState) => void): void;
  onCursor?(cb: (cursor: CursorPosition) => void): void;
  onPerform(cb: (request: PerformRequest) => PerformResult): void;
  setPerformCatalog(catalog: PerformCatalog): void;
  getChatHistory(legacy?:boolean): Promise<ChatEntry[]>;
  clearChatHistory(): Promise<void>;
  onChatAppended(cb: (entry: ChatEntry) => void): void;
  listMemories(): Promise<MemoryItem[]>;
  updateMemory(id: string, text: string): Promise<MemoryUpdateResult>;
  forgetMemory(id: string): Promise<boolean>;
  clearMemories(): Promise<void>;
  onMemoryChanged(cb: () => void): void;
  onConfirmQuit(cb: () => void): void;
  quitConfirmed(): void;
}
