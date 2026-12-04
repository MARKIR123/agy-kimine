import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import type {
  ForegroundInfo,
  ScreenWatch,
  Settings,
} from '../shared/types.js';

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

const PROBE_TIMEOUT_MS = 1500;
const DND_IDLE_THRESHOLD_SEC = 3;
const CAPTURE_MAX_SIDE_PX = 1024;
const HEARTBEAT_CAPTURE_COOLDOWN_MS = 180_000;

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

const FOREGROUND_PROBE_PS = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
public static class AgyFgProbe {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)]
  public struct MONITORINFO {
    public int cbSize;
    public RECT rcMonitor;
    public RECT rcWork;
    public uint dwFlags;
  }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int maxCount);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int maxCount);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hWnd, uint dwFlags);
  [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO info);

  public static object Query() {
    IntPtr hWnd = GetForegroundWindow();
    if (hWnd == IntPtr.Zero) return null;
    uint pid = 0;
    GetWindowThreadProcessId(hWnd, out pid);
    string app = "";
    try { app = Process.GetProcessById((int)pid).ProcessName; } catch {}
    int len = GetWindowTextLength(hWnd);
    var titleSb = new StringBuilder(Math.Max(len + 1, 1));
    if (len > 0) GetWindowText(hWnd, titleSb, titleSb.Capacity);
    var clsSb = new StringBuilder(128);
    GetClassName(hWnd, clsSb, clsSb.Capacity);
    string cls = clsSb.ToString();
    bool isShell = cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd";
    RECT wr;
    bool hasRect = GetWindowRect(hWnd, out wr);
    IntPtr hMon = MonitorFromWindow(hWnd, 2); // MONITOR_DEFAULTTONEAREST
    var mi = new MONITORINFO { cbSize = Marshal.SizeOf(typeof(MONITORINFO)) };
    bool hasMon = hMon != IntPtr.Zero && GetMonitorInfo(hMon, ref mi);
    bool fullscreen = false;
    int cx = 0, cy = 0;
    bool hasCenter = false;
    if (hasRect && hasMon) {
      cx = (wr.Left + wr.Right) / 2;
      cy = (wr.Top + wr.Bottom) / 2;
      hasCenter = true;
      int w = wr.Right - wr.Left;
      int h = wr.Bottom - wr.Top;
      fullscreen = !isShell && w > 0 && h > 0 &&
        wr.Left <= mi.rcMonitor.Left &&
        wr.Top <= mi.rcMonitor.Top &&
        wr.Right >= mi.rcMonitor.Right &&
        wr.Bottom >= mi.rcMonitor.Bottom;
    }
    return new { app = app, title = titleSb.ToString(), fullscreen = fullscreen, cx = cx, cy = cy, hasCenter = hasCenter };
  }
}
'@
$r = [AgyFgProbe]::Query()
if ($null -ne $r) { $r | ConvertTo-Json -Compress }
`;

interface RawProbeResult {
  app?: unknown;
  title?: unknown;
  fullscreen?: unknown;
  cx?: unknown;
  cy?: unknown;
  hasCenter?: unknown;
}

let lastForegroundCenter: { x: number; y: number } | null = null;

export function defaultProbe(): Promise<ForegroundInfo | null> {
  if (process.platform !== 'win32') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-Command',
        FOREGROUND_PROBE_PS,
      ],
      {
        timeout: PROBE_TIMEOUT_MS,
        windowsHide: true,
        maxBuffer: 64 * 1024,
      },
      (err, stdout) => {
        if (err) {
          resolve(null);
          return;
        }
        const trimmed = stdout.trim();
        if (!trimmed) {
          resolve(null);
          return;
        }
        try {
          const parsed = JSON.parse(trimmed) as RawProbeResult;
          if (
            typeof parsed.app !== 'string' ||
            typeof parsed.title !== 'string' ||
            typeof parsed.fullscreen !== 'boolean'
          ) {
            resolve(null);
            return;
          }
          if (
            parsed.hasCenter === true &&
            typeof parsed.cx === 'number' &&
            Number.isFinite(parsed.cx) &&
            typeof parsed.cy === 'number' &&
            Number.isFinite(parsed.cy)
          ) {
            lastForegroundCenter = { x: parsed.cx, y: parsed.cy };
          }
          resolve({
            app: parsed.app,
            title: parsed.title,
            fullscreen: parsed.fullscreen,
          });
        } catch {
          resolve(null);
        }
      },
    );
  });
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
  private lastHeartbeatCaptureAt: number | null = null;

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

  doNotDisturb(
    fg: ForegroundInfo | null,
    s: Settings,
    interacting: boolean,
  ): boolean {
    if (interacting) return true;
    if (this.deps.idleSeconds() < DND_IDLE_THRESHOLD_SEC) return true;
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

    const now = this.deps.now();
    if (
      reason === 'heartbeat' &&
      this.lastHeartbeatCaptureAt !== null &&
      now - this.lastHeartbeatCaptureAt < HEARTBEAT_CAPTURE_COOLDOWN_MS
    ) {
      return null;
    }

    try {
      const buf = await this.deps.capture(CAPTURE_MAX_SIDE_PX);
      if (!buf) return null;
      if (reason === 'heartbeat') {
        this.lastHeartbeatCaptureAt = now;
      }
      return buf;
    } catch {
      return null;
    }
  }
}
