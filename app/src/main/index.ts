import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, clipboard, ipcMain, screen, shell } from 'electron';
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
  HeartbeatPayload,
  MenuAction,
  PerformAction,
  PerformCatalog,
  PerformRequest,
  PerformResult,
  SessionsPayload,
  Settings,
} from '../shared/types.js';
import { AcpManager } from './acp/manager.js';
import { createBrainRunner } from './brain/heartbeat.js';
import { PERSONA } from './brain/persona.js';
import { createBrainHandlers, formatPerformAppendix, type BrainAcpClient } from './brain/tools.js';
import { ChatHistory } from './chat-history.js';
import { getMemoryStore } from './memory-instance.js';
import { MEMORY_IPC_CHANNELS, registerMemoryIpc } from './memory-ipc.js';
import { QUIT_CONFIRMED_CHANNEL } from './menu-actions.js';
import { SessionRegistry } from './registry.js';
import { disposeForegroundProbe, ScreenContext } from './screen-context.js';
import { startStateServer, type StateServerHandle } from './state-server.js';
import {
  createPetWindow,
  goLookSession,
  type PetWindowController,
} from './window.js';

const mainModuleDir = path.dirname(fileURLToPath(import.meta.url));

function resolvePetToolsPath(): string {
  const candidates = [
    path.resolve(mainModuleDir, '../../mcp/pet-tools.mjs'),
    path.resolve(app.getAppPath(), 'mcp/pet-tools.mjs'),
    path.resolve(process.cwd(), 'mcp/pet-tools.mjs'),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? candidates[0];
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  let petWindow: PetWindowController | null = null;
  let stateServer: StateServerHandle | null = null;
  let acpManager: AcpManager | null = null;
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
      petWindow?.dispose();
      if (acpManager) {
        acpManager.dispose();
        acpManager = null;
      }
      if (stateServer) {
        await stateServer.close();
        stateServer = null;
      }
    } catch (err) {
      console.error('[main] Error during shutdown cleanup:', err);
    } finally {
      cleanedUp = true;
    }
  };

  app.on('before-quit', (event) => {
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

      // 2. Lazy AcpManager — never spawns `agy acp` during pet startup.
      const getAcpManager = (): AcpManager => {
        if (!acpManager) {
          const mcpServer = stateServer
            ? {
                name: 'pet-tools',
                command: 'node',
                args: [resolvePetToolsPath()],
                env: {
                  AGY_MASCOT_PORT: String(stateServer.port),
                  AGY_MASCOT_TOKEN: stateServer.token,
                },
              }
            : undefined;
          acpManager = new AcpManager({
            registry,
            mcpServer,
            onDebugUpdate: (update) => petWindow?.send('pet:brain-log', update),
            onStderrIssue: (message) => brainRunner.reportStderrIssue(message),
          });
        }
        return acpManager;
      };

      const lazyAcpClient: BrainAcpClient = {
        send: (id, text) => getAcpManager().send(id, text),
        newHosted: (cwd, text) => getAcpManager().newHosted(cwd, text),
      };

      const screenContext = new ScreenContext();
      let lastFg: ForegroundInfo | null = null;
      let performCatalog: PerformCatalog = { faces: [], poses: [] };
      let waitingForSpeech = false;
      let nextPerformId = 0;
      const pendingPerform = new Map<number, (result: PerformResult) => void>();

      const perform = (action: PerformAction): Promise<PerformResult> => {
        const pet = petWindow;
        if (!pet || pet.window.isDestroyed()) return Promise.resolve({ ok: true });
        const request: PerformRequest = {
          id: ++nextPerformId,
          action,
          cursorX: action.kind === 'move' && action.to === 'toward_cursor'
            ? screen.getCursorScreenPoint().x
            : 0,
          dnd: action.kind === 'move' && screenContext.doNotDisturb(lastFg, pet.getSettings(), false),
          waitForSpeech: waitingForSpeech,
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

      const releasePerformances = (): void => {
        if (!waitingForSpeech) return;
        waitingForSpeech = false;
        petWindow?.send('pet:perform-release');
      };

      const memoryStore = getMemoryStore();

      // 3. Brain tool handlers + proposal queue
      const brain = createBrainHandlers({
        registry,
        acp: lazyAcpClient,
        perform,
        getPerformCatalog: () => performCatalog,
        memory: memoryStore,
        onMemoryWrite: (revision) => brainRunner.syncMemoryRevision(revision),
      });

      // 4. Local state server (guard onHook with try/catch so HTTP never crashes)
      stateServer = await startStateServer({
        onHook(event) {
          try {
            registry.applyHook(event);
          } catch (err) {
            console.error('[state-server] registry.applyHook threw:', err);
          }
        },
        brain,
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
        if (petWindow) {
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
      petWindow = createPetWindow({
        onQuit: () => {
          app.quit();
        },
        onSettingsChanged: (settings) => {
          if (acpManager) {
            void acpManager.setBrainModel(settings.brainModel);
          }
        },
      });

      const buildSessionsPayload = (): SessionsPayload => {
        const { shown, overflow } = registry.visible();
        return {
          shown,
          all: registry.listActive(),
          overflow,
          aggregate: registry.aggregate(),
        };
      };

      const pushSessions = (): void => {
        const payload = buildSessionsPayload();
        petWindow?.updateMiniCount(payload.shown.length);
        petWindow?.send('pet:sessions', payload);
      };

      registry.on('change', () => {
        pushSessions();
      });

      brain.proposals.on('change', (proposals) => {
        petWindow?.send('pet:proposals', proposals);
      });

      petWindow.window.webContents.on('did-finish-load', () => {
        pushSessions();
        petWindow?.send('pet:proposals', brain.proposals.list());
        petWindow?.send('pet:settings', petWindow.getSettings());
        petWindow?.send('pet:walk-state', petWindow.getWalkState());
        petWindow?.send('pet:work-area', petWindow.getWorkArea());
      });

      const chatHistory = new ChatHistory({
        file: path.join(os.homedir(), MASCOT_DATA_DIR, 'chat-history.jsonl'),
      });

      // Serialize brain turns so ensureBrain / askBrain / heartbeat never race.
      const brainRunner = createBrainRunner({
        getAcp: getAcpManager,
        screen: screenContext,
        getSettings: () => petWindow?.getSettings(),
        getPersona: () => {
          waitingForSpeech = true;
          return `${PERSONA}\n\n${formatPerformAppendix(performCatalog)}`;
        },
        memory: memoryStore,
        onBrainChunk: (chunk, done) => {
          petWindow?.send('pet:brain-chunk', chunk, done);
          if (chunk || done) releasePerformances();
        },
        onSpeech: (chunk, done) => {
          petWindow?.send('pet:speech', chunk, done);
          if (chunk || done) releasePerformances();
        },
        onBrainIssue: (context, message) => {
          petWindow?.send('pet:brain-issue', context, message);
          releasePerformances();
        },
        onChatEntry: async (entry) => {
          try {
            await chatHistory.append(entry);
            petWindow?.send('pet:chat-appended', entry);
          } catch (err) {
            console.error('[chat-history] append failed:', err);
          }
        },
        onError: (kind, err) => {
          releasePerformances();
          const msg = err instanceof Error ? err.message : String(err);
          console.error(
            kind === 'ask' ? '[brain] askBrain failed:' : '[brain] heartbeat failed:',
            msg,
          );
        },
      });

      ipcMain.handle('pet:get-chat-history', () => chatHistory.list());
      ipcMain.handle('pet:clear-chat-history', () => chatHistory.clear());
      registerMemoryIpc({
        ipc: ipcMain,
        store: getMemoryStore(),
        notifyChanged: () => petWindow?.send(MEMORY_IPC_CHANNELS.changed),
      });
      ipcMain.handle('pet:get-brain-debug', () => getAcpManager().getDebugInfo());
      ipcMain.handle('pet:restart-brain', () => getAcpManager().restart());
      ipcMain.handle('pet:copy-brain-logs', (_event, text: string) => clipboard.writeText(text));
      ipcMain.handle('pet:open-brain-log-dir', async () => {
        const logsDir = getAcpManager().getLogsDir();
        await fs.promises.mkdir(logsDir, { recursive: true });
        const err = await shell.openPath(logsDir);
        if (err) throw new Error(err);
      });

      ipcMain.handle('pet:get-sessions', () => buildSessionsPayload());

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

      ipcMain.on('pet:ask-brain', (_event, text: string) => {
        void brainRunner.ask(text);
      });

      ipcMain.on('pet:heartbeat', (_event, payload: HeartbeatPayload) => {
        if (!payload || typeof payload !== 'object') return;
        void brainRunner.heartbeat(payload);
      });

      ipcMain.handle('pet:send', async (_event, id: string, text: string) => {
        await getAcpManager().send(id, text);
      });

      ipcMain.on('pet:accept-proposal', (_event, id: string) => {
        brain.proposals.accept(id).catch((err) => {
          console.error('[brain] acceptProposal failed:', err);
        });
      });

      ipcMain.on('pet:reject-proposal', (_event, id: string) => {
        brain.proposals.reject(id);
      });

      ipcMain.on(
        'pet:answer-permission',
        (_event, id: string, optionId: string | null) => {
          acpManager?.answerPermission(id, optionId);
        },
      );

      ipcMain.on('pet:mark-read', (_event, id: string) => {
        registry.markRead(id);
      });

      ipcMain.on('pet:go-look', (_event, id: string) => {
        const view = registry.get(id);
        void goLookSession(id, view?.source);
      });

      ipcMain.on('pet:hide', () => {
        petWindow?.hide();
      });

      ipcMain.handle('pet:read-progress', (_event, id: string) => {
        return brain.readProgress(id);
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
        app.quit();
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
        (_event, x: number, speedPxPerSec: number) => {
          if (!petWindow) return 'cancelled' as const;
          return petWindow.walkTo(x, speedPxPerSec);
        },
      );

      ipcMain.on('pet:walk-cancel', () => {
        petWindow?.cancelWalk();
      });

      ipcMain.handle('pet:walk-state', () => petWindow?.getWalkState());
    })
    .catch((err) => {
      console.error('[main] Fatal startup error:', err);
      void cleanup().finally(() => app.exit(1));
    });
}
