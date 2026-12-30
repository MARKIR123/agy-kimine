import { anchorGrabResize } from './window-geometry.js';
import { walkDistance } from '../shared/walk.js';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BrowserWindow,
  Menu,
  Tray,
  app,
  clipboard,
  dialog,
  globalShortcut,
  nativeImage,
  nativeTheme,
  screen,
  shell,
  systemPreferences,
  type Display,
  type MenuItemConstructorOptions,
} from 'electron';
import {
  BRAIN_MODEL,
  BRAIN_MODEL_HYDROGEN,
  BRAIN_MODEL_NEON,
  STAGE_MARGIN_BOTTOM,
  STAGE_MARGIN_TOP,
  STAGE_MARGIN_X,
  STAGE_MINI_GAP,
  TOGGLE_SHORTCUT,
} from '../shared/config.js';
import type {
  BigCatStageGeometry,
  DisplayWorkArea,
  LightingMode,
  MenuAction,
  MenuState,
  PetWorkArea,
  Rect,
  ScreenWatch,
  SessionSource,
  Settings,
  TaskbarSide,
  WalkResult,
  WalkState,
  WindowPosition,
} from '../shared/types.js';
import { layoutMinis } from '../renderer/stage/layout.js';
import {
  dispatchMenuAction,
  handleTrayQuit,
  isLightingMode,
  isScreenWatch,
  isValidSoundVolume,
  type MenuActionHandlers,
} from './menu-actions.js';
import {
  DEFAULT_MEETING_APPS,
  DEFAULT_SCREEN_BLACKLIST,
  DEFAULT_SCREEN_WATCH,
} from './screen-context.js';
import { clampRoamTarget, clampToDisplays, cursorToBigNative, isDrag } from './window-geometry.js';

export { clampRoamTarget, clampToDisplays, isDrag };

export function getTaskbarSide(bounds: Rect, area: Rect): TaskbarSide {
  const insets = {
    bottom: bounds.y + bounds.height - area.y - area.height,
    top: area.y - bounds.y,
    left: area.x - bounds.x,
    right: bounds.x + bounds.width - area.x - area.width,
  };
  return (Object.keys(insets) as TaskbarSide[]).reduce(
    (side, edge) => insets[edge] > insets[side] ? edge : side,
    'bottom',
  );
}

export function clampPhysicsPosition(
  pos: { x: number; y: number },
  stage: { width: number; height: number },
  footOffsetY: number,
  display: DisplayWorkArea,
): { x: number; y: number } {
  return clampToDisplays(pos, { width: stage.width, height: footOffsetY }, [display]);
}

const windowModuleDir = path.dirname(fileURLToPath(import.meta.url));

const DEFAULT_BIG_NATIVE_W = 77;
const DEFAULT_BIG_NATIVE_H = 122;
const DEFAULT_MINI_NATIVE_W = 48;
const SETTINGS_FILENAME = 'settings.json';

interface StoredSettings {
  watchConfirmed?: boolean;
  scale?: 1 | 2 | 3 | 4;
  brainModel?: string;
  reducedMotion?: boolean;
  screenWatch?: ScreenWatch;
  lighting?: LightingMode;
  soundVolume?: number;
  soundMuted?: boolean;
  actor3d?: boolean;
  screenBlacklist?: string[];
  meetingApps?: string[];
  position?: WindowPosition;
}

function isValidScale(value: unknown): value is 1 | 2 | 3 | 4 {
  return value === 1 || value === 2 || value === 3 || value === 4;
}

function sanitizeStringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function isValidPosition(value: unknown): value is WindowPosition {
  if (!value || typeof value !== 'object') return false;
  const p = value as Record<string, unknown>;
  return (
    typeof p.x === 'number' &&
    Number.isFinite(p.x) &&
    typeof p.y === 'number' &&
    Number.isFinite(p.y) &&
    typeof p.displayId === 'number' &&
    Number.isFinite(p.displayId)
  );
}

function getSettingsPath(): string {
  return path.join(app.getPath('userData'), SETTINGS_FILENAME);
}

function readStoredSettings(): StoredSettings {
  try {
    const raw = fs.readFileSync(getSettingsPath(), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const obj = parsed as Record<string, unknown>;
    const out: StoredSettings = {};
    if (obj.watchConfirmed === true) out.watchConfirmed = true;
    if (isValidScale(obj.scale)) out.scale = obj.scale;
    if (typeof obj.brainModel === 'string' && obj.brainModel.trim().length > 0) {
      out.brainModel = obj.brainModel.trim();
    }
    if (typeof obj.reducedMotion === 'boolean') {
      out.reducedMotion = obj.reducedMotion;
    }
    if (isScreenWatch(obj.screenWatch)) {
      out.screenWatch = obj.screenWatch;
    }
    if (isLightingMode(obj.lighting)) {
      out.lighting = obj.lighting;
    }
    if (isValidSoundVolume(obj.soundVolume)) {
      out.soundVolume = obj.soundVolume;
    }
    if (typeof obj.soundMuted === 'boolean') {
      out.soundMuted = obj.soundMuted;
    }
    if (typeof obj.actor3d === 'boolean') {
      out.actor3d = obj.actor3d;
    }
    const blacklist = sanitizeStringList(obj.screenBlacklist);
    if (blacklist !== undefined) {
      out.screenBlacklist = blacklist;
    }
    const meetingApps = sanitizeStringList(obj.meetingApps);
    if (meetingApps !== undefined) {
      out.meetingApps = meetingApps;
    }
    if (isValidPosition(obj.position)) {
      out.position = {
        x: obj.position.x,
        y: obj.position.y,
        displayId: obj.position.displayId,
      };
    }
    return out;
  } catch {
    return {};
  }
}

function writeStoredSettings(stored: StoredSettings): void {
  try {
    const filePath = getSettingsPath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(stored, null, 2), 'utf8');
  } catch (err) {
    console.error('[window] Failed to save settings.json:', err);
  }
}

function getOrderedDisplays(): DisplayWorkArea[] {
  const primary = screen.getPrimaryDisplay();
  const all = screen.getAllDisplays();
  const ordered: Display[] = [
    primary,
    ...all.filter((d) => d.id !== primary.id),
  ];
  return ordered.map((d) => ({ id: d.id, workArea: d.workArea }));
}

export function computeStageSize(
  miniCount: number,
  scale: 1 | 2 | 3 | 4,
): { width: number; height: number } {
  const { width: catsW } = layoutMinis(
    miniCount,
    DEFAULT_BIG_NATIVE_W,
    DEFAULT_MINI_NATIVE_W,
    STAGE_MINI_GAP,
  );
  const nativeW = catsW + STAGE_MARGIN_X * 2;
  const nativeH = DEFAULT_BIG_NATIVE_H + STAGE_MARGIN_TOP + STAGE_MARGIN_BOTTOM;
  return {
    width: Math.max(1, Math.ceil(nativeW * scale)),
    height: Math.max(1, Math.ceil(nativeH * scale)),
  };
}

/**
 * Generate a crisp 16x16 pixel neon-cat tray icon (BGRA bitmap on Windows)
 * with no external asset file dependency.
 */
function createTrayIcon() {
  const w = 16;
  const h = 16;
  const buf = Buffer.alloc(w * h * 4, 0);

  const setPx = (x: number, y: number, r: number, g: number, b: number, a = 255) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const i = (y * w + x) * 4;
    // Electron nativeImage.createFromBitmap uses BGRA on Windows/Linux.
    buf[i] = b;
    buf[i + 1] = g;
    buf[i + 2] = r;
    buf[i + 3] = a;
  };

  // Cat head silhouette (purple hair / pink inner ears / heterochromia eyes)
  const hair = [148, 86, 224] as const;
  const outline = [66, 36, 108] as const;
  const face = [255, 236, 232] as const;
  const pink = [244, 132, 188] as const;
  const eyeLeft = [224, 58, 128] as const;
  const eyeRight = [238, 168, 48] as const;

  // Ears
  for (const earX of [2, 11]) {
    setPx(earX + 1, 1, ...outline);
    setPx(earX, 2, ...outline);
    setPx(earX + 1, 2, ...hair);
    setPx(earX + 2, 2, ...outline);
    setPx(earX, 3, ...hair);
    setPx(earX + 1, 3, ...pink);
    setPx(earX + 2, 3, ...hair);
  }
  // Head box
  for (let y = 4; y <= 13; y++) {
    for (let x = 2; x <= 13; x++) {
      const border = x === 2 || x === 13 || y === 4 || y === 13;
      if (border) {
        setPx(x, y, ...outline);
      } else if (y <= 6) {
        setPx(x, y, ...hair);
      } else {
        setPx(x, y, ...face);
      }
    }
  }
  // Side hair bangs
  for (let y = 7; y <= 12; y++) {
    setPx(3, y, ...hair);
    setPx(12, y, ...hair);
  }
  // Heterochromia eyes (left rose-red, right amber)
  setPx(5, 9, ...eyeLeft);
  setPx(6, 9, ...eyeLeft);
  setPx(9, 9, ...eyeRight);
  setPx(10, 9, ...eyeRight);
  // Subtle blush
  setPx(4, 11, ...pink);
  setPx(11, 11, ...pink);

  return nativeImage.createFromBitmap(buf, { width: w, height: h });
}

const ACTIVATE_ANTIGRAVITY_PS = `
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
public static class AgyWinActivate {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();

  public static bool FocusAntigravity() {
    var pids = new HashSet<uint>();
    foreach (var p in Process.GetProcesses()) {
      string name = p.ProcessName;
      if (string.Equals(name, "Antigravity", StringComparison.OrdinalIgnoreCase) ||
          string.Equals(name, "Antigravity IDE", StringComparison.OrdinalIgnoreCase)) {
        pids.Add((uint)p.Id);
      }
    }
    if (pids.Count == 0) return false;
    IntPtr target = IntPtr.Zero;
    EnumWindows((hWnd, lParam) => {
      uint pid;
      GetWindowThreadProcessId(hWnd, out pid);
      if (pids.Contains(pid) && IsWindowVisible(hWnd)) {
        target = hWnd;
        return false;
      }
      return true;
    }, IntPtr.Zero);
    if (target == IntPtr.Zero) return false;

    uint fgPid;
    IntPtr fg = GetForegroundWindow();
    uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out fgPid) : 0;
    uint curThread = GetCurrentThreadId();
    bool attached = false;
    if (fgThread != 0 && fgThread != curThread) {
      attached = AttachThreadInput(curThread, fgThread, true);
    }
    try {
      if (IsIconic(target)) {
        ShowWindow(target, 9); // SW_RESTORE
      } else {
        ShowWindow(target, 5); // SW_SHOW
      }
      SetForegroundWindow(target);
    } finally {
      if (attached) {
        AttachThreadInput(curThread, fgThread, false);
      }
    }
    return true;
  }
}
'@
if ([AgyWinActivate]::FocusAntigravity()) {
  Write-Output "FOCUSED"
} else {
  Write-Output "NOT_FOUND"
}
`;

export function bringAntigravityDesktopToFront(): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-Command',
        ACTIVATE_ANTIGRAVITY_PS,
      ],
      {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );

    let out = '';
    child.stdout?.on('data', (chunk: Buffer | string) => {
      out += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    });

    child.on('error', () => resolve(false));
    child.on('exit', (code) => {
      resolve(code === 0 && out.includes('FOCUSED'));
    });
  });
}

export async function goLookSession(
  id: string,
  source?: SessionSource,
): Promise<void> {
  if (source === 'desktop') {
    const focused = await bringAntigravityDesktopToFront();
    if (!focused) {
      // Fallback: wake Antigravity Desktop via its registered antigravity:// protocol handler
      await shell.openExternal('antigravity://').catch((err) => {
        console.warn('[goLook] Failed to open antigravity:// fallback:', err);
      });
    }
    return;
  }

  // external-cli (and fallback): copy conversation ID to clipboard (toast UI comes in Task 10)
  clipboard.writeText(id);
}

export interface PetWindowOptions {
  mainMenu?(): Pick<MenuState, 'mainId' | 'mainCandidates'>;
  bindMain?(id: string | null): void;
  onQuit(): void;
  onSettingsChanged?(settings: Settings): void;
}

export interface PetWindowController {
  refreshTrayMenu(): void;
  readonly window: BrowserWindow;
  getSettings(): Settings;
  updateSettings(partial: Partial<Settings>): Settings;
  setInteractive(on: boolean): void;
  setFocusable(on: boolean): void;
  setStageSize(width: number, height: number, bigCat?: BigCatStageGeometry): void;
  updateMiniCount(count: number): void;
  moveBy(dx: number, dy: number): void;
  moveWindowTo(x: number, y: number): void;
  dragEnd(): void;
  getWorkArea(): PetWorkArea;
  walkTo(x: number, speedPxPerSec: number, nest?:boolean): Promise<WalkResult>;
  cancelWalk(): void;
  getHome(): WindowPosition;
  setHome(pos?: { x: number; y: number; displayId?: number }): WindowPosition;
  getWalkState(): WalkState;
  openContextMenu(): void;
  getMenuState(): MenuState;
  menuAction(action: MenuAction): void;
  toggleVisible(): void;
  show(): void;
  hide(): void;
  send(channel: string, ...args: unknown[]): void;
  dispose(): void;
}

function getSystemReducedMotion(): boolean {
  try {
    return Boolean(systemPreferences.getAnimationSettings().prefersReducedMotion);
  } catch {
    return false;
  }
}

export function createPetWindow(opts: PetWindowOptions): PetWindowController {
  const stored = readStoredSettings();
  if (stored.screenWatch === 'watch' && !stored.watchConfirmed) stored.screenWatch = 'peek';
  let miniCount = 0;

  const currentSettings = (): Settings => ({
    scale: stored.scale ?? 2,
    brainModel: stored.brainModel ?? BRAIN_MODEL,
    reducedMotion: Boolean(stored.reducedMotion) || getSystemReducedMotion(),
    screenWatch: stored.screenWatch ?? DEFAULT_SCREEN_WATCH,
    lighting: stored.lighting ?? 'time',
    soundVolume: stored.soundVolume ?? 0.5,
    soundMuted: stored.soundMuted ?? false,
    actor3d: stored.actor3d ?? true,
    screenBlacklist: stored.screenBlacklist
      ? [...stored.screenBlacklist]
      : [...DEFAULT_SCREEN_BLACKLIST],
    meetingApps: stored.meetingApps
      ? [...stored.meetingApps]
      : [...DEFAULT_MEETING_APPS],
    ...(stored.position ? { position: { ...stored.position } } : {}),
  });

  let stageSize = computeStageSize(miniCount, currentSettings().scale);

  const displays = getOrderedDisplays();
  const initialPos = (() => {
    if (stored.position) {
      return clampToDisplays(stored.position, stageSize, displays);
    }
    const primaryWork = displays[0]?.workArea ?? {
      x: 0,
      y: 0,
      width: 1920,
      height: 1040,
    };
    return clampToDisplays(
      {
        x: primaryWork.x + primaryWork.width - stageSize.width - 32,
        y: primaryWork.y + primaryWork.height - stageSize.height - 16,
        displayId: displays[0]?.id,
      },
      stageSize,
      displays,
    );
  })();

  let posX = initialPos.x;
  let posY = initialPos.y;
  const initialDisplay =
    stored.position?.displayId !== undefined
      ? displays.find((d) => d.id === stored.position?.displayId) ?? displays[0]
      : displays[0];
  let homePos: WindowPosition = {
    x: Math.round(posX),
    y: Math.round(posY),
    displayId: initialDisplay?.id ?? 0,
  };
  let interactive = false;
  let visible = true;
  let rendererControlledSize = false;

  const preloadPath = path.resolve(windowModuleDir, '../preload/index.cjs');

  const win = new BrowserWindow({
    x: Math.round(posX),
    y: Math.round(posY),
    width: stageSize.width,
    height: stageSize.height,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    focusable: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    show: false,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true, { forward: true });

  win.once('ready-to-show', () => {
    if (!win.isDestroyed() && visible) {
      win.showInactive();
    }
  });

  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(path.resolve(windowModuleDir, '../renderer/index.html'));
  }

  const send = (channel: string, ...args: unknown[]): void => {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send(channel, ...args);
    }
  };

  let bigCatGeometry: BigCatStageGeometry | undefined;
  const cursorTimer = setInterval(() => {
    if (!bigCatGeometry || !visible || win.isDestroyed() || !win.isVisible()) return;
    send('pet:cursor', cursorToBigNative(
      screen.getCursorScreenPoint(),
      win.getBounds(),
      bigCatGeometry.scale,
      bigCatGeometry.pad,
    ));
  }, 100);
  win.once('closed', () => clearInterval(cursorTimer));

  const applyBounds = (nextX: number, nextY: number, width: number, height: number): void => {
    const prevW = stageSize.width;
    const prevH = stageSize.height;
    posX = nextX;
    posY = nextY;
    stageSize = { width, height };
    if (!win.isDestroyed()) {
      const sizeChanged = width !== prevW || height !== prevH;
      if (sizeChanged) {
        win.setResizable(true);
      }
      win.setBounds({
        x: Math.round(nextX),
        y: Math.round(nextY),
        width: Math.max(1, Math.round(width)),
        height: Math.max(1, Math.round(height)),
      });
      if (sizeChanged) {
        win.setResizable(false);
      }
    }
  };

  interface ActiveWalk {
    nest: boolean;
    requestedTargetX: number;
    targetX: number;
    walkY: number;
    speedPxPerSec: number;
    direction: 'l' | 'r';
    lastTickAt: number;
    lastSentX: number;
    lastSentY: number;
    timer: NodeJS.Timeout;
    resolve: (result: WalkResult) => void;
  }

  let activeWalk: ActiveWalk | null = null;

  const getCurrentDisplay = (): Display => {
    if (!win.isDestroyed()) {
      const bounds = win.getBounds();
      if (bigCatGeometry) {
        const catTop = bigCatGeometry.scale * bigCatGeometry.pad.top;
        return screen.getDisplayNearestPoint({
          x: Math.round(bounds.x + bigCatGeometry.centerOffsetX),
          y: Math.round(bounds.y + (catTop + bigCatGeometry.footOffsetY) / 2),
        });
      }
      return screen.getDisplayMatching(bounds);
    }
    return screen.getPrimaryDisplay();
  };

  const getFootOffset = (): number => bigCatGeometry?.footOffsetY ?? stageSize.height;
  const getGroundY = (workArea: Rect): number =>
    Math.max(workArea.y, workArea.y + workArea.height - getFootOffset());

  const getWorkArea = (): PetWorkArea => {
    const display = getCurrentDisplay();
    const inset = bigCatGeometry?.grabInset ?? { x:0, y:0 };
    return {
      displayId: display.id,
      workArea: { ...display.workArea },
      taskbarSide: getTaskbarSide(display.bounds, display.workArea),
      x: Math.round(posX + inset.x),
      y: Math.round(posY + inset.y),
      width: stageSize.width - inset.x - (inset.right??inset.x),
      footOffsetY: getFootOffset() - inset.y,
    };
  };

  const emitWorkArea = (): void => {
    send('pet:work-area', getWorkArea());
  };

  const getWalkState = (): WalkState => {
    const { workArea } = getCurrentDisplay();
    const inset=bigCatGeometry?.grabInset??{x:0,y:0};
    return {
      x: Math.round(posX+inset.x),
      y: Math.round(posY+inset.y),
      homeX: homePos.x,
      homeY: homePos.y,
      workArea: { ...workArea },
      winWidth: stageSize.width-inset.x-(inset.right??inset.x),
      walking: activeWalk !== null,
      direction: activeWalk?.direction ?? null,
    };
  };

  const emitWalkState = (): void => {
    send('pet:walk-state', getWalkState());
  };

  const cancelWalk = (): void => {
    if (!activeWalk) return;
    const current = activeWalk;
    activeWalk = null;
    clearInterval(current.timer);
    emitWalkState();
    current.resolve('cancelled');
  };

  const walkTo = (x: number, speedPxPerSec: number, nest=false): Promise<WalkResult> => {
    cancelWalk();
    if (
      win.isDestroyed() ||
      !Number.isFinite(x) ||
      !Number.isFinite(speedPxPerSec) ||
      speedPxPerSec <= 0
    ) {
      return Promise.resolve('cancelled');
    }

    const { workArea } = getCurrentDisplay();
    // The nest route is constrained by visible geometry, not the transparent
    // margins, the mini cats' row or the normal roaming radius.
    const targetX = nest && bigCatGeometry
      ? Math.round(Math.max(workArea.x,Math.min(x+bigCatGeometry.centerOffsetX,
          workArea.x+workArea.width))-bigCatGeometry.centerOffsetX)
      : clampRoamTarget(homePos.x, x, workArea, stageSize.width);
    const walkY = Math.round(getGroundY(workArea));

    if (Math.abs(targetX - posX) < 0.5) {
      if (Math.round(posX) !== targetX || Math.round(posY) !== walkY) {
        applyBounds(targetX, walkY, stageSize.width, stageSize.height);
      }
      emitWalkState();
      return Promise.resolve('arrived');
    }

    const direction: 'l' | 'r' = targetX < posX ? 'l' : 'r';
    const origin = posX;
    let elapsed = 0;

    return new Promise<WalkResult>((resolve) => {
      const walk: ActiveWalk = {
        nest,
        requestedTargetX: x,
        targetX,
        walkY,
        speedPxPerSec,
        direction,
        lastTickAt: Date.now(),
        lastSentX: Math.round(posX),
        lastSentY: Math.round(posY),
        resolve,
        timer: setInterval(() => {
          if (activeWalk !== walk) {
            clearInterval(walk.timer);
            return;
          }
          if (win.isDestroyed()) {
            cancelWalk();
            return;
          }

          const now = Date.now();
          const dtSec = Math.min(0.1, Math.max(0, (now - walk.lastTickAt) / 1000));
          walk.lastTickAt = now;
          elapsed += dtSec;
          const diff = walk.targetX - origin;
          const step = walkDistance(Math.abs(diff), walk.speedPxPerSec, elapsed);

          if (Math.abs(diff) <= step) {
            activeWalk = null;
            clearInterval(walk.timer);
            applyBounds(walk.targetX, walk.walkY, stageSize.width, stageSize.height);
            emitWalkState();
            walk.resolve('arrived');
            return;
          }

          const nextX = origin + (diff > 0 ? step : -step);
          const roundedX = Math.round(nextX);
          const roundedY = Math.round(walk.walkY);
          if (roundedX !== walk.lastSentX || roundedY !== walk.lastSentY) {
            walk.lastSentX = roundedX;
            walk.lastSentY = roundedY;
            applyBounds(nextX, walk.walkY, stageSize.width, stageSize.height);
          } else {
            posX = nextX;
            posY = walk.walkY;
          }
        }, 16),
      };

      activeWalk = walk;
      emitWalkState();
    });
  };

  const persistCurrentPosition = (): void => {
    if (win.isDestroyed()) return;
    const bounds = win.getBounds();
    const display = getCurrentDisplay();
    const inset=bigCatGeometry?.grabInset??{x:0,y:0};
    const clamped = clampPhysicsPosition({x:bounds.x+inset.x,y:bounds.y+inset.y},
      {...stageSize,width:stageSize.width-inset.x-(inset.right??inset.x)},getFootOffset()-inset.y,display);
    clamped.x-=inset.x;
    clamped.y-=inset.y;
    if (clamped.x !== bounds.x || clamped.y !== bounds.y) {
      applyBounds(clamped.x, clamped.y, stageSize.width, stageSize.height);
    } else {
      posX = bounds.x;
      posY = bounds.y;
    }
    homePos = {
      x: Math.round(posX+inset.x),
      y: Math.round(posY+inset.y),
      displayId: display.id,
    };
    stored.position = { ...homePos };
    writeStoredSettings(stored);
    emitWalkState();
  };

  const getHome = (): WindowPosition => ({ ...homePos });

  const setHome = (
    pos?: { x: number; y: number; displayId?: number },
  ): WindowPosition => {
    if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
      const ordered = getOrderedDisplays();
      const clamped = clampToDisplays(
        { x: pos.x, y: pos.y, displayId: pos.displayId ?? homePos.displayId },
        stageSize,
        ordered,
      );
      const matched =
        pos.displayId !== undefined
          ? ordered.find((d) => d.id === pos.displayId) ?? ordered[0]
          : ordered[0];
      homePos = {
        x: Math.round(clamped.x),
        y: Math.round(clamped.y),
        displayId: matched?.id ?? homePos.displayId,
      };
      stored.position = { ...homePos };
      writeStoredSettings(stored);
      emitWalkState();
      return getHome();
    }
    persistCurrentPosition();
    return getHome();
  };

  const reclampToVisibleDisplays = (): void => {
    if (win.isDestroyed()) return;
    const ordered = getOrderedDisplays();
    const display = getCurrentDisplay();
    const homeDisplay = ordered.find((d) => d.id === homePos.displayId) ?? ordered[0];
    const inset=bigCatGeometry?.grabInset??{x:0,y:0};
    const base={...stageSize,width:stageSize.width-inset.x-(inset.right??inset.x)};
    const foot=getFootOffset()-inset.y;
    const clampedHome = clampPhysicsPosition(homePos, base, foot, homeDisplay);
    homePos = {
      x: Math.round(clampedHome.x),
      y: Math.round(clampedHome.y),
      displayId: homeDisplay?.id ?? homePos.displayId,
    };
    const clamped = clampPhysicsPosition({ x: posX+inset.x, y: posY+inset.y }, base, foot, display);
    applyBounds(clamped.x-inset.x, clamped.y-inset.y, stageSize.width, stageSize.height);
    if (activeWalk && !activeWalk.nest) {
      const { workArea } = getCurrentDisplay();
      activeWalk.targetX = clampRoamTarget(
        homePos.x,
        activeWalk.requestedTargetX,
        workArea,
        stageSize.width,
      );
      activeWalk.walkY = Math.round(getGroundY(workArea));
    }
    emitWalkState();
    emitWorkArea();
  };

  const setStageSize = (
    width: number,
    height: number,
    oldFoot = getFootOffset(),
    display = getCurrentDisplay(),
  ): void => {
    const nextW = Math.max(1, Math.ceil(width));
    const nextH = Math.max(1, Math.ceil(height));
    const nextFoot = bigCatGeometry?.footOffsetY ?? nextH;
    if (nextW === stageSize.width && nextH === stageSize.height && oldFoot === nextFoot) return;

    const clamped = clampPhysicsPosition(
      { x: posX, y: posY + oldFoot - nextFoot },
      { width: nextW, height: nextH },
      nextFoot,
      display,
    );
    applyBounds(clamped.x, clamped.y, nextW, nextH);
    if (activeWalk && !activeWalk.nest) {
      const { workArea } = getCurrentDisplay();
      activeWalk.targetX = clampRoamTarget(
        homePos.x,
        activeWalk.requestedTargetX,
        workArea,
        stageSize.width,
      );
      activeWalk.walkY = Math.round(getGroundY(workArea));
    }
    emitWalkState();
  };

  const updateMiniCount = (count: number): void => {
    miniCount = Math.max(0, Math.floor(count));
    if (rendererControlledSize) return;
    const next = computeStageSize(miniCount, currentSettings().scale);
    setStageSize(next.width, next.height);
  };

  let tray: Tray | null = null;

  const notifySettings = (): void => {
    const snapshot = currentSettings();
    send('pet:settings', snapshot);
    opts.onSettingsChanged?.(snapshot);
    refreshTrayMenu();
  };

  const updateSettings = (partial: Partial<Settings>): Settings => {
    let scaleChanged = false;
    if (partial.scale !== undefined && isValidScale(partial.scale)) {
      if (stored.scale !== partial.scale) {
        stored.scale = partial.scale;
        scaleChanged = true;
      }
    }
    if (
      typeof partial.brainModel === 'string' &&
      partial.brainModel.trim().length > 0
    ) {
      stored.brainModel = partial.brainModel.trim();
    }
    if (typeof partial.reducedMotion === 'boolean') {
      stored.reducedMotion = partial.reducedMotion;
    }
    if (partial.screenWatch !== undefined && isScreenWatch(partial.screenWatch)) {
      if (partial.screenWatch === 'watch' && !stored.watchConfirmed) {
        const choice = dialog.showMessageBoxSync(win, {
          type: 'question', title: '允许氖猫看屏幕？',
          message: '开启围观后，氖猫可以主动截图。截图会保存在主会话记录里，并占用会话上下文。',
          buttons: ['允许', '取消'], defaultId: 1, cancelId: 1,
        });
        if (choice !== 0) {
          refreshTrayMenu();
          return currentSettings();
        }
        stored.watchConfirmed = true;
      }
      stored.screenWatch = partial.screenWatch;
    }
    if (partial.lighting !== undefined && isLightingMode(partial.lighting)) {
      stored.lighting = partial.lighting;
    }
    if (typeof partial.soundVolume === 'number' && Number.isFinite(partial.soundVolume)) {
      stored.soundVolume = Math.min(1, Math.max(0, partial.soundVolume));
    }
    if (typeof partial.soundMuted === 'boolean') {
      stored.soundMuted = partial.soundMuted;
    }
    if (typeof partial.actor3d === 'boolean') {
      stored.actor3d = partial.actor3d;
    }
    if (partial.screenBlacklist !== undefined) {
      const list = sanitizeStringList(partial.screenBlacklist);
      if (list !== undefined) {
        stored.screenBlacklist = list;
      }
    }
    if (partial.meetingApps !== undefined) {
      const list = sanitizeStringList(partial.meetingApps);
      if (list !== undefined) {
        stored.meetingApps = list;
      }
    }
    if (partial.position && isValidPosition(partial.position)) {
      stored.position = { ...partial.position };
    }

    writeStoredSettings(stored);

    if (scaleChanged) {
      const next = computeStageSize(miniCount, currentSettings().scale);
      setStageSize(next.width, next.height);
      persistCurrentPosition();
    }

    notifySettings();
    return currentSettings();
  };

  const show = (): void => {
    visible = true;
    if (!win.isDestroyed()) {
      win.showInactive();
      win.setAlwaysOnTop(true, 'screen-saver');
    }
    refreshTrayMenu();
  };

  const hide = (): void => {
    cancelWalk();
    visible = false;
    if (!win.isDestroyed()) {
      win.hide();
    }
    refreshTrayMenu();
  };

  const toggleVisible = (): void => {
    if (visible && !win.isDestroyed() && win.isVisible()) {
      hide();
    } else {
      show();
    }
  };

  const menuActionHandlers: MenuActionHandlers = {
    bindMain: opts.bindMain,
    hide,
    toggleVisible,
    updateSettings,
    quit: () =>
      handleTrayQuit({
        isVisible: () =>
          visible &&
          !win.isDestroyed() &&
          win.isVisible() &&
          !win.webContents.isDestroyed(),
        send,
        quit: () => opts.onQuit(),
      }),
  };

  const getMenuState = (): MenuState => {
    const cfg = currentSettings();
    return {
      ...opts.mainMenu?.(),
      visible,
      scale: cfg.scale,
      brainModel: cfg.brainModel,
      screenWatch: cfg.screenWatch,
      lighting: cfg.lighting,
      soundVolume: cfg.soundVolume,
      soundMuted: cfg.soundMuted,
      actor3d: cfg.actor3d,
    };
  };

  const handleMenuAction = (action: MenuAction | 'toggleVisible'): void => {
    dispatchMenuAction(action, menuActionHandlers);
  };

  const buildPetMenu = (): Menu => {
    const state = getMenuState();
    const scales: Array<1 | 2 | 3 | 4> = [1, 2, 3, 4];
    const screenWatchOptions: ReadonlyArray<{ mode: ScreenWatch; label: string }> = [
      { mode: 'peek', label: '偷瞄' },
      { mode: 'watch', label: '围观' },
      { mode: 'summon', label: '叫我才看' },
      { mode: 'off', label: '关闭' },
    ];
    const lightingOptions: ReadonlyArray<{ mode: LightingMode; label: string }> = [
      { mode: 'time', label: '按时间' },
      { mode: 'mouse', label: '跟随鼠标' },
      { mode: 'off', label: '关闭' },
    ];
    const template: MenuItemConstructorOptions[] = [
      {
        label: state.visible ? '隐藏氖猫' : '显示氖猫',
        click: () => handleMenuAction('toggleVisible'),
      },
      { type: 'separator' },
      {
        label: '主会话',
        submenu: [
          ...(state.mainCandidates ?? []).map(s => ({
            label: (s.title || s.id).replaceAll('&', '&&') + ' · ' + new Date(s.updatedAt).toLocaleString('zh-CN'),
            type: 'radio' as const, checked: s.id === state.mainId,
            click: () => handleMenuAction(`bindMain:${s.id}`),
          })),
          { label: '不绑定', type: 'radio', checked: !state.mainId, click: () => handleMenuAction('bindMain:') },
        ],
      },
      {
        label: '缩放倍数',
        submenu: scales.map((s) => ({
          label: `${s}×`,
          type: 'radio',
          checked: state.scale === s,
          click: () => {
            handleMenuAction(`setScale:${s}`);
          },
        })),
      },
      {
        label: '大脑模型',
        submenu: [
          {
            label: 'Hydrogen（快速）',
            type: 'radio',
            checked: state.brainModel === BRAIN_MODEL_HYDROGEN,
            click: () => {
              handleMenuAction(`setBrainModel:${BRAIN_MODEL_HYDROGEN}`);
            },
          },
          {
            label: 'Neon（强力）',
            type: 'radio',
            checked: state.brainModel === BRAIN_MODEL_NEON,
            click: () => {
              handleMenuAction(`setBrainModel:${BRAIN_MODEL_NEON}`);
            },
          },
        ],
      },
      {
        label: '看屏幕',
        submenu: screenWatchOptions.map(({ mode, label }) => ({
          label,
          type: 'radio',
          checked: state.screenWatch === mode,
          click: () => {
            handleMenuAction(`setScreenWatch:${mode}`);
          },
        })),
      },
      {
        label: '现在别看',
        enabled: state.screenWatch !== 'off',
        click: () => handleMenuAction('setScreenWatch:off'),
      },
      {
        label: '光照',
        submenu: lightingOptions.map(({ mode, label }) => ({
          label,
          type: 'radio',
          checked: state.lighting === mode,
          click: () => {
            handleMenuAction(`setLighting:${mode}`);
          },
        })),
      },
      {
        label: '静音',
        type: 'checkbox',
        checked: state.soundMuted,
        click: () => {
          handleMenuAction(state.soundMuted ? 'setSoundMuted:false' : 'setSoundMuted:true');
        },
      },
      {
        label: '3D 实时渲染',
        type: 'checkbox',
        checked: state.actor3d,
        click: () => {
          handleMenuAction(state.actor3d ? 'setActor3d:false' : 'setActor3d:true');
        },
      },
      { type: 'separator' },
      {
        label: '退出',
        click: () => handleMenuAction('quit'),
      },
    ];
    return Menu.buildFromTemplate(template);
  };

  const refreshTrayMenu = (): void => {
    if (tray && !tray.isDestroyed()) {
      tray.setContextMenu(buildPetMenu());
    }
  };

  try {
    tray = new Tray(createTrayIcon());
    tray.setToolTip('氖猫桌宠 (agy-mascot)');
    tray.setContextMenu(buildPetMenu());
    tray.on('click', () => toggleVisible());
  } catch (err) {
    console.warn('[window] Failed to create system tray:', err);
  }

  let shortcutRegistered = false;
  try {
    shortcutRegistered = globalShortcut.register(TOGGLE_SHORTCUT, () => {
      toggleVisible();
    });
    if (!shortcutRegistered) {
      console.warn(`[window] Global shortcut ${TOGGLE_SHORTCUT} could not be registered`);
    }
  } catch (err) {
    console.warn(`[window] Failed to register global shortcut ${TOGGLE_SHORTCUT}:`, err);
  }

  const devPreviewShortcut = 'Ctrl+Alt+P';
  let devPreviewShortcutRegistered = false;
  if (process.env.ELECTRON_RENDERER_URL) {
    try {
      devPreviewShortcutRegistered = globalShortcut.register(devPreviewShortcut, () => {
        send('pet:dev-preview-toggle');
      });
      if (!devPreviewShortcutRegistered) {
        console.warn(
          `[window] Dev shortcut ${devPreviewShortcut} is taken by another app; use the right-click menu item 开发预览 instead.`,
        );
      }
    } catch (err) {
      console.warn(`[window] Failed to register dev shortcut ${devPreviewShortcut}:`, err);
    }
  }

  const onDisplayChanged = (): void => {
    reclampToVisibleDisplays();
  };
  screen.on('display-added', onDisplayChanged);
  screen.on('display-removed', onDisplayChanged);
  screen.on('display-metrics-changed', onDisplayChanged);

  const onNativeThemeUpdated = (): void => {
    notifySettings();
  };
  nativeTheme.on('updated', onNativeThemeUpdated);

  return {
    window: win,
    getSettings: currentSettings,
    updateSettings,
    setInteractive(on: boolean): void {
      if (win.isDestroyed()) return;
      if (on === interactive) return;
      interactive = on;
      if (on) {
        win.setIgnoreMouseEvents(false);
      } else {
        win.setIgnoreMouseEvents(true, { forward: true });
      }
    },
    setFocusable(on: boolean): void {
      if (win.isDestroyed()) return;
      win.setFocusable(on);
      if (on) {
        win.focus();
      } else {
        win.blur();
      }
    },
    setStageSize(width: number, height: number, bigCat?: BigCatStageGeometry): void {
      const oldFoot = getFootOffset();
      const display = getCurrentDisplay();
      const oldInset = bigCatGeometry?.grabInset;
      bigCatGeometry = bigCat;
      rendererControlledSize = true;
      if (oldInset || bigCat?.grabInset) {
        // The transparent margin may extend beyond the display. Clamping
        // the expanded window here would pull the grab away from the mouse.
        const p = anchorGrabResize({ x:posX, y:posY },oldFoot,getFootOffset(),
          oldInset?.x,bigCat?.grabInset?.x);
        applyBounds(p.x,p.y,width,height);
        emitWalkState();
      } else {
        setStageSize(width, height, oldFoot, display);
      }
      emitWorkArea();
    },
    updateMiniCount,
    moveBy(dx: number, dy: number): void {
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
      cancelWalk();
      const displayId = getCurrentDisplay().id;
      applyBounds(posX + dx, posY + dy, stageSize.width, stageSize.height);
      if (displayId !== getCurrentDisplay().id) emitWorkArea();
    },
    moveWindowTo(x: number, y: number): void {
      if (win.isDestroyed() || !Number.isFinite(x) || !Number.isFinite(y)) return;
      cancelWalk();
      const inset = bigCatGeometry?.grabInset ?? { x:0, y:0 };
      const next = clampPhysicsPosition({ x, y }, {
        ...stageSize, width:stageSize.width-inset.x-(inset.right??inset.x),
      }, getFootOffset()-inset.y, getCurrentDisplay());
      next.x -= inset.x;
      next.y -= inset.y;
      if (next.x !== Math.round(posX) || next.y !== Math.round(posY)) {
        applyBounds(next.x, next.y, stageSize.width, stageSize.height);
      }
    },
    dragEnd(): void {
      cancelWalk();
      setHome();
    },
    walkTo,
    cancelWalk,
    getHome,
    setHome,
    getWalkState,
    getWorkArea,
    openContextMenu(): void {
      if (win.isDestroyed()) return;
      const menu = buildPetMenu();
      menu.popup({ window: win });
    },
    getMenuState,
    refreshTrayMenu,
    menuAction(action: MenuAction): void {
      handleMenuAction(action);
    },
    toggleVisible,
    show,
    hide,
    send,
    dispose(): void {
      clearInterval(cursorTimer);
      cancelWalk();
      screen.removeListener('display-added', onDisplayChanged);
      screen.removeListener('display-removed', onDisplayChanged);
      screen.removeListener('display-metrics-changed', onDisplayChanged);
      nativeTheme.removeListener('updated', onNativeThemeUpdated);
      if (shortcutRegistered) {
        try {
          globalShortcut.unregister(TOGGLE_SHORTCUT);
        } catch {
          // Ignore unregister errors on shutdown
        }
        shortcutRegistered = false;
      }
      if (devPreviewShortcutRegistered) {
        try {
          globalShortcut.unregister(devPreviewShortcut);
        } catch {
          // Ignore unregister errors on shutdown
        }
        devPreviewShortcutRegistered = false;
      }
      if (tray && !tray.isDestroyed()) {
        tray.destroy();
      }
      tray = null;
    },
  };
}
