import { orderProbe } from './z-order.js';
import { spawn } from 'node:child_process';
import { createInterface, type Interface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import type { ForegroundInfo } from '../shared/types.js';

const PROBE_TIMEOUT_MS = 800;
const MAX_CONSECUTIVE_TIMEOUTS = 3;
const INITIAL_RESTART_DELAY_MS = 1_000;
const MAX_RESTART_DELAY_MS = 30_000;

const FOREGROUND_PROBE_PS = `
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8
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

  ${orderProbe}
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
while ($null -ne ($command = [Console]::ReadLine())) {
  if ($command -ne 'q') {
    try { [Console]::WriteLine([AgyFgProbe]::Stack($command)) }
    catch { [Console]::WriteLine('failed') }
    continue
  }
  $reply = 'null'
  try {
    $result = [AgyFgProbe]::Query()
    if ($null -ne $result) { $reply = ConvertTo-Json -InputObject $result -Compress }
  } catch {}
  [Console]::WriteLine($reply)
}
`;

interface ProbeResult extends ForegroundInfo {
  cx?: unknown;
  cy?: unknown;
  hasCenter?: unknown;
}

interface Query {
  command: string;
  resolve: (line: string | null) => void;
}

interface ProbeChild {
  stdin: Writable;
  stdout: Readable;
  on(event: 'error', listener: (error: Error) => void): void;
  once(event: 'exit', listener: () => void): void;
  kill(): void;
}

interface Request extends Query {
  timer: NodeJS.Timeout;
}

interface Connection {
  child: ProbeChild;
  lines: Interface;
  pending?: Request;
}

function spawnForegroundProbe(): ProbeChild {
  return spawn(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(FOREGROUND_PROBE_PS, 'utf16le').toString('base64'),
    ],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
  );
}

function parseReply(line: string): ProbeResult | null {
  try {
    const result = JSON.parse(line) as ProbeResult | null;
    if (
      typeof result?.app === 'string' &&
      typeof result.title === 'string' &&
      typeof result.fullscreen === 'boolean'
    ) {
      return result;
    }
  } catch {
    // Ignore malformed replies.
  }
  return null;
}

export class ForegroundProbeProcess {
  private connection?: Connection;
  private readonly queue: Query[] = [];
  private active?: Request;
  private consecutiveTimeouts = 0;
  private restartDelayMs = INITIAL_RESTART_DELAY_MS;
  private restartTimer?: NodeJS.Timeout;
  private disposed = false;

  constructor(private readonly spawnProbe: () => ProbeChild = spawnForegroundProbe) {}

  async probe(): Promise<ProbeResult | null> {
    const line=await this.request('q');
    return line ? parseReply(line) : null;
  }

  order(handles:string[],repair:boolean): Promise<string|null> {
    if(process.platform!=='win32' || !handles.length)return Promise.resolve(null);
    return this.request([repair?'raise':'check',process.pid,...handles].join(' '));
  }

  private request(command:string):Promise<string|null> {
    if (this.disposed || this.restartTimer) return Promise.resolve(null);
    const connection = this.connection ?? this.start();
    if (!connection) return Promise.resolve(null);

    return new Promise((resolve) => {
      this.queue.push({command,resolve});
      this.runNext(connection);
    });
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.restartTimer);
    this.restartTimer = undefined;
    this.disconnect();
  }

  private start(): Connection | undefined {
    let child: ProbeChild;
    try {
      child = this.spawnProbe();
    } catch {
      this.scheduleRestart();
      return;
    }

    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    const connection: Connection = { child, lines };
    this.connection = connection;
    this.consecutiveTimeouts = 0;

    const restart = (exited = false) => {
      if (this.connection !== connection) return;
      this.disconnect(exited);
      this.scheduleRestart();
    };
    child.once('exit', () => restart(true));
    child.on('error', () => restart());
    child.stdin.on('error', () => restart());
    lines.on('error', () => restart());
    lines.once('close', () => restart());
    lines.on('line', (line) => {
      if (this.connection !== connection || !connection.pending) return;
      const pending = connection.pending;
      connection.pending = undefined;
      if (this.active === pending) {
        this.consecutiveTimeouts = 0;
        this.restartDelayMs = INITIAL_RESTART_DELAY_MS;
        this.finishActive(line);
        this.runNext(connection);
      } else {
        // A timed-out query still owns this reply. Only now can the next query be sent.
        this.sendActive(connection);
      }
    });
    return connection;
  }

  private runNext(connection: Connection): void {
    if (this.active) return;
    const query = this.queue.shift();
    if (!query) return;

    const timer = setTimeout(() => {
      this.finishActive(null);
      this.consecutiveTimeouts += 1;
      if (this.consecutiveTimeouts >= MAX_CONSECUTIVE_TIMEOUTS) {
        this.disconnect();
        this.scheduleRestart();
      } else {
        this.runNext(connection);
      }
    }, PROBE_TIMEOUT_MS);
    this.active = { ...query, timer };
    this.sendActive(connection);
  }

  private sendActive(connection: Connection): void {
    if (!this.active || connection.pending) return;
    connection.pending = this.active;
    connection.child.stdin.write(this.active.command+'\n');
  }

  private finishActive(result: string | null): void {
    if (!this.active) return;
    const { timer, resolve } = this.active;
    this.active = undefined;
    clearTimeout(timer);
    resolve(result);
  }

  private disconnect(exited = false): void {
    const connection = this.connection;
    this.connection = undefined;
    this.finishActive(null);
    for (const {resolve} of this.queue.splice(0)) resolve(null);
    connection?.lines.close();
    if (!exited) connection?.child.kill();
  }

  private scheduleRestart(): void {
    if (this.disposed) return;
    this.restartTimer = setTimeout(() => {
      this.restartTimer = undefined;
      this.start();
    }, this.restartDelayMs);
    this.restartTimer.unref();
    this.restartDelayMs = Math.min(this.restartDelayMs * 2, MAX_RESTART_DELAY_MS);
  }
}
