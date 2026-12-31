import os from 'node:os';
import path from 'node:path';
import { app, ipcMain, powerMonitor, screen } from 'electron';
import {
  APPROVAL_TOOLS,
  MASCOT_DATA_DIR,
  MAX_MINIS,
  MAYBE_WAITING_MS,
  MINI_RETIRE_MS,
  STALE_MS,
} from '../shared/config.js';
import type {
  BigCatStageGeometry,
  ForegroundInfo,
  MainBubble,
  MenuAction,
  PerformAction,
  PerformCatalog,
  PerformRequest,
  PerformResult,
  SessionsPayload,
  Settings,
  TemperSave,
} from '../shared/types.js';
import { MemoryTools } from './main-session/memory-tools.js';
import { readTranscriptTail } from './transcript.js';
import { ChatHistory } from './chat-history.js';
import { MainSessionController } from './main-session/controller.js';
import { createLook } from './main-session/look.js';
import { petState } from './main-session/pet-state.js';
import { parseTemper } from '../renderer/stage/temper.js';
import { getMemoryStore } from './memory-instance.js';
import { MEMORY_IPC_CHANNELS, registerMemoryIpc } from './memory-ipc.js';
import { QUIT_CONFIRMED_CHANNEL } from './menu-actions.js';
import { SessionRegistry } from './registry.js';
import { disposeForegroundProbe, ScreenContext } from './screen-context.js';
import { rmSync, mkdirSync } from 'node:fs';
import { writeRecord } from './server-info.js';
import { AutoStart } from './auto-start.js';
import { Companion } from './companion.js';
import { SettingsWindow } from './settings-window.js';
import { BindTool } from './main-session/bind-tool.js';
import { PetControls } from './pet-controls.js';
import { startStateServer, type StateServerHandle } from './state-server.js';
import { characterTrayIcon } from './tray-icon.js';
import { TemperStore } from './temper-store.js';
import {
  createPetWindow,
  goLookSession,
  type PetWindowController,
} from './window.js';

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  const dir = path.join(os.homedir(), MASCOT_DATA_DIR);
  const autoStart=new AutoStart(dir);
  let controls:PetControls|undefined;
  const companion=new Companion({leave:()=>void controls?.leave('host-closed'),back:()=>controls?.keep()});
  const clearFailures=()=>{
    try {rmSync(path.join(dir,'start-failures.json'),{force:true});} catch { /* best effort */ }
  };
  const temperStore = new TemperStore(dir);
  let petWindow: PetWindowController | null = null;
  let stateServer: StateServerHandle | null = null;
  let tickTimer: NodeJS.Timeout | null = null;
  let cleaningUp = false;
  let cleanedUp = false;

  app.on('second-instance', () => {
    petWindow?.show();
  });

  const cleanup = async (): Promise<void> => {
    if (cleaningUp || cleanedUp) return;
    cleaningUp = true;
    try {
      if (tickTimer) {
        clearInterval(tickTimer);
        tickTimer = null;
      }
      disposeForegroundProbe();
      // Late renderer messages must not access a destroyed BrowserWindow.
      const closing = petWindow;
      petWindow = null;
      closing?.dispose();
      if (stateServer) {
        await stateServer.close();
        stateServer = null;
      }
    } catch (err) {
      console.error('[main] Error during shutdown cleanup:', err);
    } finally {
      temperStore.flush();
      cleanedUp = true;
    }
  };

  app.on('before-quit', (event) => {
    // Leaving with Antigravity is not a dismissal: she returns when it does.
    if(!companion.left)try{autoStart.quit();}catch{console.warn('[main] 无法保存回窝时间');}
    clearFailures();
    if (!cleanedUp) {
      event.preventDefault();
      void cleanup().finally(() => {
        app.exit(0);
      });
    }
  });

  app.on('window-all-closed', () => {
    // Keep app running until explicitly quit via tray/context menu.
  });

  process.once('exit', disposeForegroundProbe);
  process.once('SIGINT', () => {
    void cleanup().finally(() => app.exit(0));
  });
  process.once('SIGTERM', () => {
    void cleanup().finally(() => app.exit(0));
  });

  app
    .whenReady()
    .then(async () => {
      // 1. SessionRegistry (maybeWaiting default on, thresholds from config;
      //    desktopStopFallbackMs stays off per hook-facts.md).
      const registry = new SessionRegistry({
        maybeWaiting: true,
        maybeWaitingMs: MAYBE_WAITING_MS,
        miniRetireMs: MINI_RETIRE_MS,
        staleMs: STALE_MS,
        maxMinis: MAX_MINIS,
        approvalTools: APPROVAL_TOOLS,
      });

      const screenContext = new ScreenContext();
      let lastFg: ForegroundInfo | null = null;
      let performCatalog: PerformCatalog = { faces: [], poses: [] };
      let nextPerformId = 0;
      const pendingPerform = new Map<number, (result: PerformResult) => void>();

      const perform = (action: PerformAction): Promise<PerformResult> => {
        const pet = petWindow;
        if (!pet || pet.isHidden() || pet.window.isDestroyed()) return Promise.resolve({ ok: true });
        const request: PerformRequest = {
          id: ++nextPerformId,
          action,
          cursorX: action.kind === 'move' && action.to === 'toward_cursor'
            ? screen.getCursorScreenPoint().x
            : 0,
          dnd: action.kind === 'move' && screenContext.doNotDisturb(lastFg, pet.getSettings(), false),
          waitForSpeech: false,
        };
        return new Promise((resolve) => {
          const settle = (result: PerformResult) => {
            clearTimeout(timer);
            pendingPerform.delete(request.id);
            resolve(result);
          };
          const timer = setTimeout(() => settle({ ok: true }), 1_000);
          pendingPerform.set(request.id, settle);
          pet.send('pet:perform', request);
        });
      };

      const memoryStore = getMemoryStore();

      const legacyHistory = new ChatHistory({ file: path.join(dir, 'chat-history.jsonl') });
      const chatHistory = new ChatHistory({ file: path.join(dir, 'main-chat.jsonl') });
      const unread: MainBubble[] = [];
      let loaded = false;
      const flushUnread=()=>{
        if(!loaded || !petWindow || petWindow.isHidden())return;
        for(const message of unread.splice(0))petWindow.send('pet:main-bubble',{...message,unread:true});
      };
      let quiet=false, asleep=false;
      const look = createLook({
        screen: screenContext, getSettings: () => petWindow!.getSettings(),
        askedByUser: (): boolean => main.askedByUser(),
        hidden: () => !!petWindow?.isHidden(),
        resting: () => quiet,
        onLook: () => { void perform({ kind: 'pose', name: performCatalog.poses.includes('look_up') ? 'look_up' : 'listen' }); },
      });
      ipcMain.on('pet:option-response',(event,text)=>{
        if(event.sender===petWindow?.window.webContents && typeof text==='string')prefs.response(text);
      });
      const prefs=new SettingsWindow({
        pet:()=>petWindow!.anchor(),
        react:(action,name)=>petWindow?.send('pet:option',action,name),
        read:()=>petWindow!.getMenuState(),
        save:change=>petWindow!.updateSettings(change),
        auto:()=>petWindow!.menuAction('toggleAutoStart'),
        select:id=>main.select(id),
        edit:(id,title)=>main.editSaved(id,title),
      });
      const main: MainSessionController = new MainSessionController({
        dir, registry,
        connection:up=>companion.connection(up),
        look,
        completed: (id,valid) => petWindow?.send('pet:turn-complete',{id,valid}),
        faces: () => performCatalog.faces,
        petState() {
          const now = Date.now();
          return petState(parseTemper(temperStore.load(), now), now, asleep);
        },
        changed: () => pushSessions(),
        savedChanged:()=>{prefs.refresh();petWindow?.refreshTrayMenu()},
        foreground: async () => {
          if(petWindow?.isHidden())return false;
          const fg=await screenContext.foreground();
          return !petWindow?.isHidden() && /antigravity/i.test(fg?.app ?? '');
        },
        bubble(message) {
          if (!loaded || !petWindow || petWindow.isHidden()){
            unread.push(message);
            return;
          }
          if (message.face) void perform({ kind: 'emote', face: message.face });
          petWindow.send('pet:main-bubble', message);
        },
        chat(role, text, kind) {
          const entry = { ts: Date.now(), role, text, kind: kind ?? 'chat' as const };
          void chatHistory.append(entry).then(() => petWindow?.send('pet:chat-appended', entry))
            .catch(() => console.error('[chat-history] 主会话记录写入失败'));
        },
      });

      let lastFgProbeAt = 0;
      let fgProbeInFlight = false;
      const FG_PROBE_INTERVAL_MS = 5_000;

      // 5. 1-second registry tick & DND state push
      tickTimer = setInterval(() => {
        const now = Date.now();
        try {
          registry.tick(now);
        } catch (err) {
          console.error('[registry] tick error:', err);
        }
        if (petWindow && !petWindow.isHidden()) {
          if (!fgProbeInFlight && now - lastFgProbeAt >= FG_PROBE_INTERVAL_MS) {
            fgProbeInFlight = true;
            lastFgProbeAt = now;
            void screenContext
              .foreground()
              .then((fg) => {
                lastFg = fg;
              })
              .finally(() => {
                fgProbeInFlight = false;
              });
          }
          const dnd = screenContext.doNotDisturb(
            lastFg,
            petWindow.getSettings(),
            false,
          );
          const busy = screenContext.userBusy();
          petWindow.send('pet:dnd-state', { dnd, busy });
        }
      }, 1000);

      // 6. Create transparent click-through pet window + tray
      const readProgress = async (id:string) => {
        const view=registry.get(id);
        if (!view) throw new Error('找不到会话');
        const file=registry.getTranscriptPath(id);
        return {id,title:view.title,status:view.status,recent:file?await readTranscriptTail(file):[]};
      };
      petWindow = createPetWindow({
        trayIcon:characterTrayIcon(),
        openSettings:()=>prefs.open(),
        settingsChanged:()=>prefs.refresh(),
        readProgress, markRead:id=>registry.markRead(id),
        toggleAutoStart:()=>{
          try{autoStart.toggle();}catch{console.warn('[main] 无法保存自动启动设置');}
        },
        mainMenu: () => ({ autoStart:autoStart.enabled, mainId: main.state().bound?.conversationId, mainCandidates: main.candidates() }),
        bindMain: id => main.select(id),
        onQuit: () => {
          app.quit();
        },
      });

      const buildSessionsPayload = (): SessionsPayload => {
        const { shown, overflow } = registry.visible();
        return {
          shown,
          all: registry.listActive(),
          overflow,
          aggregate: registry.aggregate(),
          main: main.state(),
        };
      };

      const pushSessions = (): void => {
        const payload = buildSessionsPayload();
        petWindow?.syncMinis(payload.shown);
        petWindow?.send('pet:sessions', payload);
      };

      registry.on('change', () => {
        pushSessions();
        petWindow?.refreshTrayMenu();
      });

      petWindow.window.on('show',flushUnread);
      petWindow.window.webContents.on('did-finish-load', () => {
        pushSessions();
        petWindow?.send('pet:settings', petWindow.getSettings());
        petWindow?.send('pet:walk-state', petWindow.getWalkState());
        petWindow?.send('pet:work-area', petWindow.getWorkArea());
      });

      ipcMain.on('pet:sleep-state',(event, state)=>{
        if(event.sender!==petWindow?.window.webContents)return;
        asleep=state?.asleep===true;
        quiet=asleep || state?.quiet===true;
      });
      const paused=new Set<string>();
      const pause=(reason:string,on:boolean)=>{
        if(on)paused.add(reason); else paused.delete(reason);
        petWindow?.send('pet:rest-pause',{reason,on});
      };
      powerMonitor.on('lock-screen',()=>pause('lock',true));
      powerMonitor.on('unlock-screen',()=>pause('lock',false));
      powerMonitor.on('suspend',()=>pause('system',true));
      powerMonitor.on('resume',()=>pause('system',false));
      ipcMain.handle('pet:load-temper', () => temperStore.load());
      ipcMain.on('pet:save-temper', (_event, value: TemperSave) => temperStore.save(value));
      ipcMain.handle('pet:get-chat-history', (_event,legacy:boolean) => legacy ? legacyHistory.list() : chatHistory.list());
      ipcMain.handle('pet:clear-chat-history', () => chatHistory.clear());
      registerMemoryIpc({
        ipc: ipcMain,
        store: getMemoryStore(),
        notifyChanged: () => petWindow?.send(MEMORY_IPC_CHANNELS.changed),
      });
      ipcMain.handle('pet:get-sessions', () => {
        // 渲染进程加载完图集、注册气泡监听之后才请求初始列表。
        if(!loaded){
          // Publishing the launch record is also the renderer-ready signal.
          loaded = true;
          try {
            mkdirSync(dir,{recursive:true});
            const exe=process.execPath,appDir=app.getAppPath(),version=app.getVersion();
            const development=exe===path.join(appDir,'node_modules/electron/dist/electron.exe');
            if(development)writeRecord(path.join(dir,'development.json'),{appDir});
            writeRecord(path.join(dir,'launch.json'),{layout:development?'development':'installed',version,exe,appDir});
          }catch{console.warn('[main] 无法记录桌宠启动位置');}
          setTimeout(clearFailures,30_000).unref();
        }
        if(petWindow?.isHidden())petWindow.send('pet:visibility',false);
        flushUnread();
        return buildSessionsPayload();
      });

      ipcMain.on('pet:perform-catalog', (event, catalog: PerformCatalog) => {
        if (event.sender === petWindow?.window.webContents) performCatalog = catalog;
      });

      ipcMain.on('pet:perform-result', (event, id: number, result: PerformResult) => {
        if (event.sender === petWindow?.window.webContents) pendingPerform.get(id)?.(result);
      });

      ipcMain.handle('pet:get-settings', () => petWindow?.getSettings());

      ipcMain.on('pet:set-settings', (_event, partial: Partial<Settings>) => {
        petWindow?.updateSettings(partial);
      });

      ipcMain.handle('pet:send-main', (event, id: string, text: string) => {
        if (event.sender !== petWindow?.window.webContents || !id || main.state().bound?.conversationId !== id) {
          throw new Error('主会话已切换');
        }
        main.send(text);
      });
      ipcMain.on('pet:retry-main', (event, id: string) => {
        if (event.sender === petWindow?.window.webContents) main.retry(id);
      });
      ipcMain.on('pet:interaction',(event,text:string)=>{
        if(event.sender===petWindow?.window.webContents)main.remember(text);
      });
      ipcMain.on('pet:activity',(event,mood:string,interacting:boolean)=>{
        if(event.sender!==petWindow?.window.webContents || typeof mood!=='string' || !loaded ||
          !petWindow.window.isVisible() || fgProbeInFlight || !lastFgProbeAt)return;
        const settings=petWindow.getSettings();
        main.pulse({mode:settings.chatter,quiet:quiet || paused.size>0,interacting:!!interacting,
          fullscreen:!!lastFg?.fullscreen,idle:powerMonitor.getSystemIdleTime(),mood:mood.slice(0,200),
          dnd:screenContext.doNotDisturb(lastFg,settings,false)});
      });

      ipcMain.on('pet:mark-read', (_event, id: string) => {
        registry.markRead(id);
      });

      ipcMain.on('pet:go-look', (_event, id: string) => {
        const view = registry.get(id);
        void goLookSession(id, id === main.state().bound?.conversationId ? 'desktop' : view?.source);
      });

      ipcMain.on('pet:hide', () => {
        petWindow?.hide();
      });

      ipcMain.on('pet:set-interactive', (_event, on: boolean) => {
        petWindow?.setInteractive(Boolean(on));
      });

      ipcMain.on('pet:set-focusable', (_event, on: boolean) => {
        petWindow?.setFocusable(Boolean(on));
      });

      ipcMain.on(
        'pet:set-stage-size',
        (_event, width: number, height: number, bigCat?: BigCatStageGeometry) => {
          petWindow?.setStageSize(width, height, bigCat);
        },
      );

      ipcMain.on('pet:open-context-menu', () => {
        petWindow?.openContextMenu();
      });

      ipcMain.handle('pet:get-menu-state', () => petWindow?.getMenuState());

      ipcMain.on('pet:menu-action', (_event, action: MenuAction) => {
        if (typeof action === 'string') {
          petWindow?.menuAction(action);
        }
      });

      ipcMain.on(QUIT_CONFIRMED_CHANNEL, () => {
        if(!controls?.gone())app.quit();
      });

      ipcMain.on('pet:move-by', (_event, dx: number, dy: number) => {
        petWindow?.moveBy(dx, dy);
      });

      ipcMain.on('pet:move-window-to', (_event, x: number, y: number) => {
        petWindow?.moveWindowTo(x, y);
      });

      ipcMain.handle('pet:work-area', () => petWindow?.getWorkArea());

      ipcMain.on('pet:drag-end', () => {
        petWindow?.dragEnd();
      });

      ipcMain.handle(
        'pet:walk-to',
        (_event, x: number, speedPxPerSec: number, nest?:boolean) => {
          if (!petWindow) return 'cancelled' as const;
          return petWindow.walkTo(x, speedPxPerSec, nest);
        },
      );

      ipcMain.on('pet:walk-cancel', () => {
        petWindow?.cancelWalk();
      });

      ipcMain.handle('pet:walk-state', () => petWindow?.getWalkState());

      const pet=controls=new PetControls({
        state:()=>!loaded?'starting':petWindow?.window.isVisible()?'running':'hidden',
        show:()=>petWindow?.show(),
        hide:()=>petWindow?.hide(),
        send:action=>petWindow?.send('pet:summon',action),
        say:text=>petWindow?.send('pet:main-bubble',{kind:'say',text}),
        quit:()=>app.quit(),
      });
      // The boss key pauses rendering. Leave now instead of waiting for the timeout.
      petWindow.window.on('hide',()=>pet.gone());
      ipcMain.on('pet:stayed',event=>{
        if(event.sender!==petWindow?.window.webContents)return;
        companion.stay();
        pet.stayed();
      });
      stateServer = await startStateServer({
        controls:pet,
        binding:new BindTool((id,nickname)=>{
          const view=registry.get(id);
          if(!view || view.parentId || view.source!=='desktop')return false;
          main.bind(id,nickname);
          return main.state().bound?.conversationId===id;
        }),
        main, memory:new MemoryTools(memoryStore,()=>main.state().bound,()=>petWindow?.send(MEMORY_IPC_CHANNELS.changed)),
        onHook(event) {
          registry.applyHook(event);
          void main.onHook(event).catch(() => console.error('[main-session] 读取回复失败'));
        },
      });
    })
    .catch((err) => {
      console.error('[main] Fatal startup error:', err);
      void cleanup().finally(() => app.exit(1));
    });
}
