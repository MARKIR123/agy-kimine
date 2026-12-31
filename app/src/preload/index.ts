import { contextBridge, ipcRenderer } from 'electron';
import type {
  BigCatStageGeometry,
  ChatEntry,
  CursorPosition,
  DndState,
  MemoryItem,
  MemoryUpdateResult,
  MenuAction,
  MenuState,
  PerformCatalog,
  PerformRequest,
  PerformResult,
  PetApi,
  PetWorkArea,
  SessionsPayload,
  Settings,
  WalkResult,
  WalkState,
} from '../shared/types.js';

const petApi: PetApi = {
  startCarry:()=>ipcRenderer.send('pet:carry'),
  miniCard:(id,automatic)=>ipcRenderer.send('pet:mini-card',id,automatic),
  onMiniAttention:cb=>{ipcRenderer.on('pet:mini-attention',(_,event)=>cb(event))},
  sleepState: (quiet,asleep)=>ipcRenderer.send('pet:sleep-state',{quiet,asleep}),
  onTurnComplete(cb){ipcRenderer.on('pet:turn-complete',(_event,{id,valid})=>cb(id,valid));},
  onSummon(cb){ipcRenderer.on('pet:summon',(_event,action)=>cb(action));},
  homeReady(){ipcRenderer.send('pet:home-ready');},
  onVisibility(cb){ipcRenderer.on('pet:visibility',(_event,visible)=>cb(visible));},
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
  onSettings(cb: (s: Settings) => void): void {
    ipcRenderer.on('pet:settings', (_event, settings: Settings) => {
      cb(settings);
    });
  },
  getSessions(): Promise<SessionsPayload> {
    return ipcRenderer.invoke('pet:get-sessions') as Promise<SessionsPayload>;
  },
  recordInteraction: text=>ipcRenderer.send('pet:interaction',text),
  activity: (mood,interacting)=>ipcRenderer.send('pet:activity',mood,interacting),
  markRead(id: string): void {
    ipcRenderer.send('pet:mark-read', id);
  },
  goLook(id: string): void {
    ipcRenderer.send('pet:go-look', id);
  },
  hide(): void {
    ipcRenderer.send('pet:hide');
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
  optionResponse:text=>ipcRenderer.send('pet:option-response',text),
  onOption(cb){ipcRenderer.on('pet:option',(_event,action,name)=>cb(action,name))},
  onPanel(cb){ipcRenderer.on('pet:panel',(_event,panel)=>cb(panel))},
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
  setPerformCatalog(catalog: PerformCatalog): void {
    ipcRenderer.send('pet:perform-catalog', catalog);
  },
  getChatHistory(legacy=false): Promise<ChatEntry[]> {
    return ipcRenderer.invoke('pet:get-chat-history',legacy) as Promise<ChatEntry[]>;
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
