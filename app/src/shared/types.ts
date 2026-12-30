export type HookEventName =
  | 'SessionStart'
  | 'PreToolUse'
  | 'PostToolUse'
  | 'PreInvocation'
  | 'PostInvocation'
  | 'Stop';

export interface BridgeEvent {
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

export type SessionSource = 'brain' | 'hosted' | 'external-cli' | 'desktop';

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
  commandable: boolean; // source === 'hosted'
  permission?: {
    requestId: string | number;
    toolName: string;
    summary: string;
    options: { optionId: string; kind: string; name: string }[];
  };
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

export interface Proposal {
  id: string;
  kind: 'send' | 'new';
  targetId?: string;
  cwd?: string;
  text: string;
  state: 'pending';
}

export type MemoryKind = 'about_you' | 'diary' | 'self';

export interface MemoryItem {
  id: string;
  kind: MemoryKind;
  date: string;
  text: string;
}

export interface MemoryRecallQuery {
  query?: string;
  from?: string;
  to?: string;
}

export type MemoryWriteResult = { ok: true; id: string } | { ok: false; error: string };

export interface BrainHttpHandlers {
  listSessions(): SessionView[];
  readProgress(id: string): Promise<ProgressView>;
  proposeSend(id: string, text: string): Proposal;
  proposeNewSession(cwd: string, text: string): Proposal;
  perform(action: PerformAction): PerformResult | Promise<PerformResult>;
  getPerformCatalog(): PerformCatalog;
  remember(kind: MemoryKind, text: string): Promise<MemoryWriteResult>;
  recall(opts?: MemoryRecallQuery): Promise<MemoryItem[]>;
  forget(id: string): Promise<MemoryWriteResult>;
  updateMemory(id: string, text: string): Promise<MemoryWriteResult>;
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

export type LightingMode = 'time' | 'mouse' | 'off';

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

export type HeartbeatReason = 'heartbeat' | 'summon';

export interface HeartbeatPayload {
  mood: Mood;
  moodSummary: string;
  events: string[];
  interacting: boolean;
  reason: HeartbeatReason;
}

export interface Settings {
  scale: 1 | 2 | 3 | 4;
  brainModel: string;
  reducedMotion: boolean;
  screenWatch: ScreenWatch;
  lighting: LightingMode;
  soundVolume: number;
  soundMuted: boolean;
  actor3d: boolean;
  screenBlacklist: string[];
  meetingApps: string[];
  position?: WindowPosition;
}

export interface MenuState {
  mainCandidates?: Pick<SessionView, 'id' | 'title' | 'updatedAt'>[];
  mainId?: string;
  visible: boolean;
  scale: 1 | 2 | 3 | 4;
  brainModel: string;
  screenWatch: ScreenWatch;
  lighting: LightingMode;
  soundVolume: number;
  soundMuted: boolean;
  actor3d: boolean;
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

export interface BrainRpcSummary {
  direction: 'send' | 'receive';
  method: string | null;
  id: string | number | null;
  sessionId?: string;
  error: boolean;
  errorMessage?: string;
}

export type BrainLogEntry =
  | { source: 'stdout' | 'stderr' | 'event'; text: string; rpc?: never }
  | { source: 'rpc'; text?: never; rpc: BrainRpcSummary };

export type BrainLogLine = BrainLogEntry & { seq: number; ts: number };

export interface BrainDebugInfo {
  revision: number;
  status: 'not-started' | 'running' | 'exited';
  commandLine: string;
  pid: number | null;
  startedAt: number | null;
  exitCode: number | null;
  initializeResponse: unknown;
  accountHint: string;
  lastError: string | null;
  logFile?: string;
  logs: BrainLogLine[];
}

export type BrainIssueContext = 'ask' | 'heartbeat' | 'stderr';

export type MenuAction =
  | `bindMain:${string}`
  | 'hide'
  | `setScale:${1 | 2 | 3 | 4}`
  | `setBrainModel:${string}`
  | `setScreenWatch:${ScreenWatch}`
  | `setLighting:${LightingMode}`
  | `setSoundMuted:${'true' | 'false'}`
  | `setSoundVolume:${number}`
  | `setActor3d:${'true' | 'false'}`
  | 'quit'
  /** Renderer-only panel actions. */
  | 'chatHistory'
  | 'memoryPanel'
  | 'viewBrainStatus'
  | 'restartBrain'
  /** Dev-only: handled in the renderer, never sent to main. */
  | 'devPreview'
  | 'debugRoam'
  | 'debugTalk'
  | 'debugBrainTerminal';

export interface MainState {
  bound: { conversationId: string; title: string; boundAt: number } | null;
  online: boolean;
  delivery: 'idle' | 'sending' | 'waiting-busy' | 'failed';
  failedId?: string;
}

export type MainBubble = { kind: 'reply' | 'os' | 'say' | 'notice'; text: string; face?: string; choose?: boolean; retryId?: string };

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
  sleepState?(quiet:boolean, asleep:boolean): void;
  onTurnComplete?(cb:(id:string,valid:boolean)=>void):void;
  onRestPause?(cb:(reason:string,on:boolean)=>void):void;
  loadTemper(): Promise<unknown>;
  saveTemper(value: TemperSave): void;
  onSessions(cb: (v: SessionsPayload) => void): void;
  onMainBubble(cb: (message: MainBubble) => void): void;
  sendMain(id: string, text: string): Promise<void>;
  retryMain(id: string): void;
  onProposals(cb: (p: Proposal[]) => void): void;
  onBrainChunk(cb: (s: string, done: boolean) => void): void;
  onBrainIssue(cb: (context: BrainIssueContext, message: string) => void): void;
  onBrainLog(cb: (update: BrainDebugInfo) => void): void;
  onSpeech(cb: (chunk: string, done: boolean) => void): void;
  onSettings(cb: (s: Settings) => void): void;
  getSessions(): Promise<SessionsPayload>;
  getBrainDebug(): Promise<BrainDebugInfo>;
  restartBrain(): Promise<void>;
  copyBrainLogs(text: string): Promise<void>;
  openBrainLogDir(): Promise<void>;
  askBrain(text: string): void;
  heartbeat(payload: HeartbeatPayload): void;
  send(id: string, text: string): Promise<void>;
  acceptProposal(id: string): void;
  rejectProposal(id: string): void;
  answerPermission(id: string, optionId: string | null): void;
  markRead(id: string): void;
  goLook(id: string): void;
  hide?(): void;
  readProgress?(id: string): Promise<ProgressView>;
  setInteractive(on: boolean): void;
  setFocusable(on: boolean): void;
  setStageSize(width: number, height: number, bigCat?: BigCatStageGeometry): void;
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
  onPerformRelease(cb: () => void): void;
  setPerformCatalog(catalog: PerformCatalog): void;
  getChatHistory(): Promise<ChatEntry[]>;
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
