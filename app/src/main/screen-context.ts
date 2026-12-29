import { createRequire } from 'node:module';
import type {
  ForegroundInfo,
  ScreenWatch,
  Settings,
} from '../shared/types.js';
import { ForegroundProbeProcess } from './foreground-probe-process.js';

export type { ForegroundInfo, ScreenWatch };

export const DEFAULT_SCREEN_WATCH: ScreenWatch = 'peek';

export const DEFAULT_SCREEN_BLACKLIST: readonly string[] = [
  '1Password',
  'Bitwarden',
  'KeePass',
  '银行',
  'Bank',
  '隐私',
  'InPrivate',
  '无痕',
  'Incognito',
];

export const DEFAULT_MEETING_APPS: readonly string[] = [
  'Zoom',
  'Teams',
  '腾讯会议',
  'wemeetapp',
  '飞书会议',
];

const USER_BUSY_IDLE_THRESHOLD_SEC = 3;
const CAPTURE_MAX_SIDE_PX = 1024;
const CAPTURE_COOLDOWN_MS = 180_000;

export interface ScreenContextDeps {
  probe(): Promise<ForegroundInfo | null>;
  idleSeconds(): number;
  capture(maxSide: number): Promise<Buffer | null>;
  now(): number;
}

let cachedElectron: typeof import('electron') | null | undefined;

function getElectron(): typeof import('electron') | null {
  if (cachedElectron !== undefined) return cachedElectron;
  try {
    const req = createRequire(import.meta.url);
    const mod = req('electron') as unknown;
    // Outside Electron runtime (e.g. Node/vitest), require('electron') resolves to a string path.
    if (mod && typeof mod === 'object') {
      cachedElectron = mod as typeof import('electron');
      return cachedElectron;
    }
  } catch {
    // Ignore when not running inside Electron
  }
  cachedElectron = null;
  return null;
}

const foregroundProbe = new ForegroundProbeProcess();
let lastForegroundCenter: { x: number; y: number } | null = null;

export function disposeForegroundProbe(): void {
  foregroundProbe.dispose();
}

export async function defaultProbe(): Promise<ForegroundInfo | null> {
  if (process.platform !== 'win32') return null;
  const result = await foregroundProbe.probe();
  if (!result) return null;
  if (
    result.hasCenter === true &&
    typeof result.cx === 'number' &&
    Number.isFinite(result.cx) &&
    typeof result.cy === 'number' &&
    Number.isFinite(result.cy)
  ) {
    lastForegroundCenter = { x: result.cx, y: result.cy };
  }
  return { app: result.app, title: result.title, fullscreen: result.fullscreen };
}

export function defaultIdleSeconds(): number {
  const electron = getElectron();
  if (!electron?.powerMonitor) return 0;
  try {
    return electron.powerMonitor.getSystemIdleTime();
  } catch {
    return 0;
  }
}

export async function defaultCapture(maxSide: number): Promise<Buffer | null> {
  const electron = getElectron();
  if (!electron?.desktopCapturer || !electron?.screen) return null;
  try {
    const { desktopCapturer, screen } = electron;
    let targetDisplay = screen.getPrimaryDisplay();
    if (lastForegroundCenter) {
      try {
        const dip = screen.screenToDipPoint(lastForegroundCenter);
        targetDisplay = screen.getDisplayNearestPoint(dip);
      } catch {
        targetDisplay = screen.getDisplayNearestPoint(lastForegroundCenter);
      }
    } else {
      try {
        targetDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      } catch {
        // Fallback to primary display
      }
    }

    const physW = Math.max(1, Math.round(targetDisplay.size.width * targetDisplay.scaleFactor));
    const physH = Math.max(1, Math.round(targetDisplay.size.height * targetDisplay.scaleFactor));
    const clampedMax = Math.max(1, Math.round(maxSide));
    const scale = Math.min(1, clampedMax / Math.max(physW, physH));
    const thumbW = Math.max(1, Math.round(physW * scale));
    const thumbH = Math.max(1, Math.round(physH * scale));

    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: thumbW, height: thumbH },
    });
    if (sources.length === 0) return null;

    const targetId = String(targetDisplay.id);
    const source = sources.find((s) => s.display_id === targetId) ?? sources[0];
    if (!source || source.thumbnail.isEmpty()) return null;

    const png = source.thumbnail.toPNG();
    return png.length > 0 ? png : null;
  } catch {
    return null;
  }
}

function matchesAnyKeyword(
  fg: ForegroundInfo | null,
  keywords: readonly string[],
): boolean {
  if (!fg || keywords.length === 0) return false;
  const appLower = fg.app.toLowerCase();
  const titleLower = fg.title.toLowerCase();
  for (const raw of keywords) {
    const needle = raw.trim().toLowerCase();
    if (!needle) continue;
    if (appLower.includes(needle) || titleLower.includes(needle)) {
      return true;
    }
  }
  return false;
}

export class ScreenContext {
  private readonly deps: ScreenContextDeps;
  private lastCaptureAt: number | null = null;
  private captureInProgress = false;

  constructor(deps: Partial<ScreenContextDeps> = {}) {
    this.deps = {
      probe: deps.probe ?? defaultProbe,
      idleSeconds: deps.idleSeconds ?? defaultIdleSeconds,
      capture: deps.capture ?? defaultCapture,
      now: deps.now ?? (() => Date.now()),
    };
  }

  async foreground(): Promise<ForegroundInfo | null> {
    try {
      const info = await this.deps.probe();
      return info ?? null;
    } catch {
      return null;
    }
  }

  isBlocked(fg: ForegroundInfo | null, s: Settings): boolean {
    return matchesAnyKeyword(fg, s.screenBlacklist);
  }

  isMeeting(fg: ForegroundInfo | null, s: Settings): boolean {
    return matchesAnyKeyword(fg, s.meetingApps);
  }

  userBusy(): boolean {
    return this.deps.idleSeconds() < USER_BUSY_IDLE_THRESHOLD_SEC;
  }

  doNotDisturb(
    fg: ForegroundInfo | null,
    s: Settings,
    interacting: boolean,
  ): boolean {
    if (interacting) return true;
    if (fg?.fullscreen) return true;
    if (this.isMeeting(fg, s)) return true;
    return false;
  }

  async maybeCapture(
    s: Settings,
    reason: 'heartbeat' | 'summon',
    fg?: ForegroundInfo | null,
  ): Promise<Buffer | null> {
    const allowed =
      (s.screenWatch === 'watch' && reason === 'heartbeat') ||
      (s.screenWatch === 'summon' && reason === 'summon');
    if (!allowed) return null;

    const currentFg = fg === undefined ? await this.foreground() : fg;
    if (this.isBlocked(currentFg, s)) return null;

    return this.captureForLook(false, () => {});
  }

  coolingDown(): boolean {
    return this.lastCaptureAt !== null && this.deps.now() - this.lastCaptureAt < CAPTURE_COOLDOWN_MS;
  }

  async captureForLook(asked: boolean, onLook: () => void): Promise<Buffer | null> {
    if (this.captureInProgress || (!asked && this.coolingDown())) return null;

    this.captureInProgress = true;
    try {
      onLook();
      const buf = await this.deps.capture(CAPTURE_MAX_SIDE_PX);
      if (!buf?.length) return null;
      this.lastCaptureAt = this.deps.now();
      return buf;
    } catch {
      return null;
    } finally {
      this.captureInProgress = false;
    }
  }
}
