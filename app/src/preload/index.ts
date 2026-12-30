import { contextBridge, ipcRenderer } from 'electron';
import type {
  BigCatStageGeometry,
  BrainDebugInfo,
  BrainIssueContext,
  ChatEntry,
  CursorPosition,
  DndState,
  HeartbeatPayload,
  MemoryItem,
  MemoryUpdateResult,
  MenuAction,
  MenuState,
  PerformCatalog,
  PerformRequest,
  PerformResult,
  PetApi,
  PetWorkArea,
  ProgressView,
  Proposal,
  SessionsPayload,
  Settings,
  WalkResult,
  WalkState,
} from '../shared/types.js';

const petApi: PetApi = {
  sleepState: (quiet,asleep)=>ipcRenderer.send('pet:sleep-state',{quiet,asleep}),
  onTurnComplete(cb){ipcRenderer.on('pet:turn-complete',(_event,{id,valid})=>cb(id,valid));},
  onRestPause(cb){ipcRenderer.on('pet:rest-pause',(_event,{reason,on})=>cb(reason,on));},
  loadTemper: () => ipcRenderer.invoke('pet:load-temper'),
  saveTemper: value => ipcRenderer.send('pet:save-temper', value),
  onMainBubble(cb) {
    ipcRenderer.on('pet:main-bubble', (_event, message) => cb(message));
  },
  sendMain: (id, text) => ipcRenderer.invoke('pet:send-main', id, text),
  retryMain: id => ipcRenderer.send('pet:retry-main', id),
  onSessions(cb: (v: SessionsPayload) => void): void {
    ipcRenderer.on('pet:sessions', (_event, payload: SessionsPayload) => {
      cb(payload);
    });
  },
  onProposals(cb: (p: Proposal[]) => void): void {
    ipcRenderer.on('pet:proposals', (_event, proposals: Proposal[]) => {
      cb(proposals);
    });
  },
  onBrainChunk(cb: (s: string, done: boolean) => void): void {
    ipcRenderer.on('pet:brain-chunk', (_event, chunk: string, done: boolean) => {
      cb(chunk, done);
    });
  },
  onBrainIssue(cb: (context: BrainIssueContext, message: string) => void): void {
    ipcRenderer.on('pet:brain-issue', (_event, context: BrainIssueContext, message: string) => {
      cb(context, message);
    });
  },
  onBrainLog(cb: (update: BrainDebugInfo) => void): void {
    ipcRenderer.on('pet:brain-log', (_event, update: BrainDebugInfo) => cb(update));
  },
  onSpeech(cb: (chunk: string, done: boolean) => void): void {
    ipcRenderer.on('pet:speech', (_event, chunk: string, done: boolean) => {
      cb(chunk, done);
    });
  },
  onSettings(cb: (s: Settings) => void): void {
    ipcRenderer.on('pet:settings', (_event, settings: Settings) => {
      cb(settings);
    });
  },
  getSessions(): Promise<SessionsPayload> {
    return ipcRenderer.invoke('pet:get-sessions') as Promise<SessionsPayload>;
  },
  getBrainDebug(): Promise<BrainDebugInfo> {
    return ipcRenderer.invoke('pet:get-brain-debug') as Promise<BrainDebugInfo>;
  },
  restartBrain(): Promise<void> {
    return ipcRenderer.invoke('pet:restart-brain') as Promise<void>;
  },
  copyBrainLogs(text: string): Promise<void> {
    return ipcRenderer.invoke('pet:copy-brain-logs', text) as Promise<void>;
  },
  openBrainLogDir(): Promise<void> {
    return ipcRenderer.invoke('pet:open-brain-log-dir') as Promise<void>;
  },
  askBrain(text: string): void {
    ipcRenderer.send('pet:ask-brain', text);
  },
  heartbeat(payload: HeartbeatPayload): void {
    ipcRenderer.send('pet:heartbeat', payload);
  },
  send(id: string, text: string): Promise<void> {
    return ipcRenderer.invoke('pet:send', id, text) as Promise<void>;
  },
  acceptProposal(id: string): void {
    ipcRenderer.send('pet:accept-proposal', id);
  },
  rejectProposal(id: string): void {
    ipcRenderer.send('pet:reject-proposal', id);
  },
  answerPermission(id: string, optionId: string | null): void {
    ipcRenderer.send('pet:answer-permission', id, optionId);
  },
  markRead(id: string): void {
    ipcRenderer.send('pet:mark-read', id);
  },
  goLook(id: string): void {
    ipcRenderer.send('pet:go-look', id);
  },
  hide(): void {
    ipcRenderer.send('pet:hide');
  },
  readProgress(id: string): Promise<ProgressView> {
    return ipcRenderer.invoke('pet:read-progress', id) as Promise<ProgressView>;
  },
  setInteractive(on: boolean): void {
    ipcRenderer.send('pet:set-interactive', on);
  },
  setFocusable(on: boolean): void {
    ipcRenderer.send('pet:set-focusable', on);
  },
  setStageSize(width: number, height: number, bigCat?: BigCatStageGeometry): void {
    ipcRenderer.send('pet:set-stage-size', width, height, bigCat);
  },
  openContextMenu(): void {
    ipcRenderer.send('pet:open-context-menu');
  },
  getMenuState(): Promise<MenuState> {
    return ipcRenderer.invoke('pet:get-menu-state') as Promise<MenuState>;
  },
  menuAction(action: MenuAction): void {
    ipcRenderer.send('pet:menu-action', action);
  },
  moveBy(dx: number, dy: number): void {
    ipcRenderer.send('pet:move-by', dx, dy);
  },
  moveWindowTo(x: number, y: number): void {
    ipcRenderer.send('pet:move-window-to', x, y);
  },
  dragEnd(): void {
    ipcRenderer.send('pet:drag-end');
  },
  getWorkArea(): Promise<PetWorkArea> {
    return ipcRenderer.invoke('pet:work-area') as Promise<PetWorkArea>;
  },
  onWorkArea(cb: (state: PetWorkArea) => void): void {
    ipcRenderer.on('pet:work-area', (_event, state: PetWorkArea) => cb(state));
  },
  getSettings(): Promise<Settings> {
    return ipcRenderer.invoke('pet:get-settings') as Promise<Settings>;
  },
  setSettings(s: Partial<Settings>): void {
    ipcRenderer.send('pet:set-settings', s);
  },
  onDevPreviewToggle(cb: () => void): void {
    ipcRenderer.on('pet:dev-preview-toggle', () => {
      cb();
    });
  },
  walkTo(x: number, speedPxPerSec: number, nest?: boolean): Promise<WalkResult> {
    return ipcRenderer.invoke('pet:walk-to', x, speedPxPerSec, nest) as Promise<WalkResult>;
  },
  cancelWalk(): void {
    ipcRenderer.send('pet:walk-cancel');
  },
  getWalkState(): Promise<WalkState> {
    return ipcRenderer.invoke('pet:walk-state') as Promise<WalkState>;
  },
  onWalkState(cb: (state: WalkState) => void): void {
    ipcRenderer.on('pet:walk-state', (_event, state: WalkState) => {
      cb(state);
    });
  },
  onDndState(cb: (state: DndState) => void): void {
    ipcRenderer.on('pet:dnd-state', (_event, state: DndState) => {
      cb(state);
    });
  },
  onCursor(cb: (cursor: CursorPosition) => void): void {
    ipcRenderer.on('pet:cursor', (_event, cursor: CursorPosition) => {
      cb(cursor);
    });
  },
  onPerform(cb: (request: PerformRequest) => PerformResult): void {
    ipcRenderer.on('pet:perform', (_event, request: PerformRequest) => {
      const result = cb(request);
      ipcRenderer.send('pet:perform-result', request.id, result);
    });
  },
  onPerformRelease(cb: () => void): void {
    ipcRenderer.on('pet:perform-release', () => cb());
  },
  setPerformCatalog(catalog: PerformCatalog): void {
    ipcRenderer.send('pet:perform-catalog', catalog);
  },
  getChatHistory(): Promise<ChatEntry[]> {
    return ipcRenderer.invoke('pet:get-chat-history') as Promise<ChatEntry[]>;
  },
  clearChatHistory(): Promise<void> {
    return ipcRenderer.invoke('pet:clear-chat-history') as Promise<void>;
  },
  onChatAppended(cb: (entry: ChatEntry) => void): void {
    ipcRenderer.on('pet:chat-appended', (_event, entry: ChatEntry) => {
      cb(entry);
    });
  },
  listMemories(): Promise<MemoryItem[]> {
    return ipcRenderer.invoke('pet:memory-list') as Promise<MemoryItem[]>;
  },
  updateMemory(id: string, text: string): Promise<MemoryUpdateResult> {
    return ipcRenderer.invoke('pet:memory-update', id, text) as Promise<MemoryUpdateResult>;
  },
  forgetMemory(id: string): Promise<boolean> {
    return ipcRenderer.invoke('pet:memory-forget', id) as Promise<boolean>;
  },
  clearMemories(): Promise<void> {
    return ipcRenderer.invoke('pet:memory-clear') as Promise<void>;
  },
  onMemoryChanged(cb: () => void): void {
    ipcRenderer.on('pet:memory-changed', () => {
      cb();
    });
  },
  onConfirmQuit(cb: () => void): void {
    ipcRenderer.on('pet:confirm-quit', () => {
      cb();
    });
  },
  quitConfirmed(): void {
    ipcRenderer.send('pet:quit-confirmed');
  },
};

contextBridge.exposeInMainWorld('pet', petApi);
