import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BigCatStageGeometry, DisplayWorkArea } from '../src/shared/types.js';

const { mockState, FakeWindow } = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { EventEmitter: EE } = require('node:events') as typeof import('node:events');
  const state = {
    displays: [
      { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
      { id: 2, bounds: { x: -1920, y: 0, width: 1920, height: 1080 }, workArea: { x: -1920, y: 0, width: 1920, height: 1040 } },
    ],
    cursor: { x: 100, y: 100 },
    storedSettings: '{}',
    createdWindows: [] as FakeWin[],
  };
  class FakeWin extends EE {
    bounds = { x: 0, y: 0, width: 200, height: 200 };
    visible = false;
    webContents = Object.assign(new EE(), {
      ipc: Object.assign(new EE(), { handle: vi.fn() }),
      setAudioMuted:vi.fn(),
      send: vi.fn(),
      isDestroyed: () => false,
    });
    setAlwaysOnTop = vi.fn();
    setIgnoreMouseEvents = vi.fn();
    setResizable = vi.fn();
    setFocusable = vi.fn();
    focus = vi.fn();
    blur = vi.fn();
    moveTop = vi.fn();
    loadFile = vi.fn(async () => {});
    loadURL = vi.fn(async () => {});
    isDestroyed = () => false;
    isVisible = () => this.visible;
    showInactive = () => {
      this.visible = true;
      this.emit('show');
    };
    hide = () => {
      this.visible = false;
      this.emit('hide');
    };
    getNativeWindowHandle=()=>Buffer.alloc(8);
    getBounds = () => ({ ...this.bounds });
    setBounds = (b: { x: number; y: number; width: number; height: number }) => {
      this.bounds = { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) };
      this.emit('move');
    };
    destroy = () => {
      this.emit('closed');
    };
    constructor(opts: { x?: number; y?: number; width?: number; height?: number }) {
      super();
      this.bounds = {
        x: opts.x ?? 0,
        y: opts.y ?? 0,
        width: opts.width ?? 200,
        height: opts.height ?? 200,
      };
      state.createdWindows.push(this);
    }
  }
  return { mockState: state, FakeWindow: FakeWin };
});

function findDisplay(x: number, y: number) {
  return (
    mockState.displays.find(
      (d) => x >= d.bounds.x && x < d.bounds.x + d.bounds.width && y >= d.bounds.y && y < d.bounds.y + d.bounds.height,
    ) ?? mockState.displays[0]
  );
}

vi.mock('node:fs', async () => {
  const actual = await vi.importActual<typeof import('node:fs')>('node:fs');
  return {
    ...actual,
    default: {
      ...actual,
      readFileSync: () => mockState.storedSettings,
      writeFileSync: (_p: string, content: string) => {
        mockState.storedSettings = content;
      },
      mkdirSync: () => {},
    },
  };
});

vi.mock('electron', async () => {
  const { EventEmitter: EE } = await import('node:events');
  const screenEmitter = Object.assign(new EE(), {
    getPrimaryDisplay: () => mockState.displays[0],
    getAllDisplays: () => mockState.displays,
    getDisplayMatching: (r: { x: number; y: number; width: number; height: number }) =>
      findDisplay(r.x + r.width / 2, r.y + r.height / 2),
    getDisplayNearestPoint: (p: { x: number; y: number }) => findDisplay(p.x, p.y),
    getCursorScreenPoint: () => mockState.cursor,
  });
  return {
    BrowserWindow: FakeWindow,
    Menu: { buildFromTemplate: () => ({ popup: vi.fn(), items: [] }) },
    Tray: class {
      setToolTip = vi.fn();
      setContextMenu = vi.fn();
      on = vi.fn();
      isDestroyed = () => false;
      destroy = vi.fn();
    },
    app: { getPath: () => '/tmp/agy-mascot-test' },
    clipboard: { writeText: vi.fn() },
    dialog: { showMessageBoxSync: vi.fn(() => 1) },
    globalShortcut: { isRegistered:vi.fn(()=>false), register: vi.fn(() => true), unregister: vi.fn() },
    nativeImage: { createFromBitmap: () => ({}) },
    powerMonitor:new EE(),
    nativeTheme: Object.assign(new EE(), { shouldUseDarkColors: false }),
    screen: screenEmitter,
    shell: { openExternal: vi.fn(async () => {}) },
    systemPreferences: { getAnimationSettings: () => ({ prefersReducedMotion: true }) },
  };
});

vi.mock('../src/main/foreground-probe-process.js',()=>({
  ForegroundProbeProcess:class {async order(){return 'clear'}}
}));

import { createPetWindow } from '../src/main/window.js';

const activeControllers: ReturnType<typeof createPetWindow>[] = [];

function createAt(pos: { x: number; y: number; displayId: number }, scale: 1 | 2 | 3 | 4 = 2) {
  mockState.createdWindows = [];
  mockState.storedSettings = JSON.stringify({ scale, position: pos, reducedMotion: true });
  const ctrl = createPetWindow({
    readProgress: async () => null,
    markRead: () => {},
    onQuit: () => {},
  });
  activeControllers.push(ctrl);
  return ctrl;
}

function catScreenFoot(ctrl: ReturnType<typeof createPetWindow>, geo: BigCatStageGeometry) {
  const b = ctrl.window.getBounds();
  return { x: Math.round(b.x + geo.centerOffsetX), y: Math.round(b.y + geo.footOffsetY) };
}

afterEach(() => {
  while (activeControllers.length) {
    activeControllers.pop()!.dispose();
  }
});

describe('window resize anchor invariance (Req 1A, 1B, 2, 3)', () => {
  it('only repeats a stationary cursor for live hit testing or a fresh renderer', () => {
    vi.useFakeTimers();
    const original = mockState.cursor;
    try {
      const ctrl = createAt({ x: 300, y: 400, displayId: 1 });
      const win = mockState.createdWindows[0];
      const geo: BigCatStageGeometry = { scale: 2, pad: { x: 26, top: 12 }, centerOffsetX: 129, footOffsetY: 266 };
      ctrl.setStageSize(258, 304, geo);
      win.emit('ready-to-show');
      const sent = () => win.webContents.send.mock.calls.filter(([name]) => name === 'pet:cursor');
      vi.advanceTimersByTime(500);
      expect(sent()).toHaveLength(1);
      ctrl.moveBy(8, 0);
      vi.advanceTimersByTime(200);
      expect(sent()).toHaveLength(2);
      expect(sent()[1][1].x).toBe(sent()[0][1].x - 4);
      win.webContents.emit('did-finish-load');
      vi.advanceTimersByTime(200);
      expect(sent()).toHaveLength(3);
      ctrl.hide();
      vi.advanceTimersByTime(200);
      expect(sent()).toHaveLength(3);
      ctrl.show();
      vi.advanceTimersByTime(200);
      expect(sent()).toHaveLength(4);
      ctrl.setStageSize(338, 304, { ...geo, grabInset: { x: 40, y: 0 }, centerOffsetX: 169 });
      mockState.cursor = { x: win.bounds.x + 100, y: win.bounds.y + 200 };
      vi.advanceTimersByTime(300);
      expect(sent()).toHaveLength(7);
      mockState.cursor = original;
      vi.advanceTimersByTime(300);
      expect(sent()).toHaveLength(8);
    } finally {
      mockState.cursor = original;
      vi.useRealTimers();
    }
  });

  it('keeps the anchor on show and clamps to a remaining display when unplugged',async()=>{
    const ctrl=createAt({x:-1140,y:480,displayId:2});
    const before=ctrl.getWorkArea();
    ctrl.hide();
    ctrl.moveBy(500,30);
    await expect(ctrl.walkTo(90,80)).resolves.toBe('cancelled');
    ctrl.show();
    expect(ctrl.getWorkArea()).toEqual(before);
    ctrl.hide();
    const removed=mockState.displays.pop()!;
    try{
      ctrl.show();
      const {x,y,workArea,width,footOffsetY}=ctrl.getWorkArea();
      expect(x).toBeGreaterThanOrEqual(workArea.x);
      expect(x+width).toBeLessThanOrEqual(workArea.x+workArea.width);
      expect(y+footOffsetY).toBeLessThanOrEqual(workArea.y+workArea.height);
      expect(ctrl.window.focus).not.toHaveBeenCalled();
    }finally{mockState.displays.push(removed)}
  });
  const cases: Array<{ name: string; display: DisplayWorkArea; winX: number; winY: number }> = [
    {
      name: 'primary right edge',
      display: mockState.displays[0],
      winX: 1920 - 258,
      winY: 1040 - 294,
    },
    {
      name: 'primary left edge',
      display: mockState.displays[0],
      winX: 0,
      winY: 1040 - 294,
    },
    {
      name: 'negative monitor right edge (workArea.x = -1920)',
      display: mockState.displays[1],
      winX: -258,
      winY: 1040 - 294,
    },
    {
      name: 'negative monitor left edge (workArea.x = -1920)',
      display: mockState.displays[1],
      winX: -1920,
      winY: 1040 - 294,
    },
  ];

  it.each(cases)(
    'does not push the cat when widening right for contextMenu/rightPanel at $name',
    ({ display, winX, winY }) => {
      const ctrl = createAt({ x: winX, y: winY, displayId: display.id }, 2);
      const baseGeo: BigCatStageGeometry = {
        scale: 2,
        pad: { x: 26, top: 12 },
        centerOffsetX: (26 + 77 / 2) * 2,
        footOffsetY: (12 + 121) * 2,
      };
      ctrl.setStageSize(258, 304, baseGeo);
      const before = catScreenFoot(ctrl, baseGeo);

      // Expand stage width on the right by 420px (e.g., contextMenu + submenu / inputBubble / sessionTray)
      const wideGeo: BigCatStageGeometry = {
        scale: 2,
        pad: { x: 26, top: 12 },
        centerOffsetX: (26 + 77 / 2) * 2,
        footOffsetY: (12 + 121) * 2,
      };
      ctrl.setStageSize(258 + 420, 304, wideGeo);
      const after = catScreenFoot(ctrl, wideGeo);

      expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);
    },
  );

  it.each(cases)(
    'does not push the cat when expanding LEFT (e.g., left-opening contextMenu) at $name',
    ({ display, winX, winY }) => {
      const ctrl = createAt({ x: winX, y: winY, displayId: display.id }, 2);
      const baseGeo: BigCatStageGeometry = {
        scale: 2,
        pad: { x: 26, top: 12 },
        centerOffsetX: (26 + 77 / 2) * 2,
        footOffsetY: (12 + 121) * 2,
      };
      ctrl.setStageSize(258, 304, baseGeo);
      const before = catScreenFoot(ctrl, baseGeo);

      // Expand stage on the LEFT by 360px (pad.x shifts by +180 native = +360px)
      const leftPadNative = 180;
      const expandedGeo: BigCatStageGeometry = {
        scale: 2,
        pad: { x: 26 + leftPadNative, top: 12 },
        centerOffsetX: (26 + leftPadNative + 77 / 2) * 2,
        footOffsetY: (12 + 121) * 2,
      };
      ctrl.setStageSize(258 + leftPadNative * 2, 304, expandedGeo);
      const after = catScreenFoot(ctrl, expandedGeo);

      expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);
    },
  );

  it('keeps MiniWindows screen positions fixed when widening owner window near right edge (Req 3)', () => {
    const ctrl = createAt({ x: 1920 - 258, y: 1040 - 294, displayId: 1 }, 2);
    const baseGeo: BigCatStageGeometry = {
      scale: 2,
      pad: { x: 26, top: 12 },
      centerOffsetX: (26 + 77 / 2) * 2,
      footOffsetY: (12 + 121) * 2,
    };
    ctrl.setStageSize(258, 304, baseGeo);
    ctrl.syncMinis([
      {
        id: 'm1',
        parentId: 'main',
        source: 'desktop',
        title: 'child',
        status: 'working',
        label: '',
        startedAt: 0,
        updatedAt: 0,
        unread: false,
      },
    ]);
    const miniWin = mockState.createdWindows.find((w) => w !== (ctrl.window as unknown))!;
    expect(miniWin).toBeDefined();
    const miniBefore = miniWin.getBounds();

    // Widen owner on right by 400px (e.g. context menu / panel)
    ctrl.setStageSize(258 + 400, 304, baseGeo);
    const miniAfter = miniWin.getBounds();

    expect(Math.abs(miniAfter.x - miniBefore.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(miniAfter.y - miniBefore.y)).toBeLessThanOrEqual(1);
  });

  it('does not snap cat back after dragEnd with inputBubble open and grab margins active (Req 1A)', () => {
    const ctrl = createAt({ x: 1600, y: 1040 - 294, displayId: 1 }, 2);
    const baseGeo: BigCatStageGeometry = {
      scale: 2,
      pad: { x: 26, top: 12 },
      centerOffsetX: (26 + 77 / 2) * 2,
      footOffsetY: (12 + 121) * 2,
    };
    ctrl.setStageSize(258, 304, baseGeo);

    // Simulate inputBubble + grab active (inset excludes ALL extra transparent margins so logical width stays 258px)
    const grabGeo: BigCatStageGeometry = {
      scale: 2,
      grabInset: { x: 288, right: 288, y: 256 },
      pad: { x: 26 + 144, top: 12 + 128 },
      centerOffsetX: 288 + (26 + 77 / 2) * 2,
      footOffsetY: 256 + (12 + 121) * 2,
    };
    ctrl.setStageSize(258 + 576, 304 + 512, grabGeo);
    const duringGrab = catScreenFoot(ctrl, grabGeo);

    ctrl.dragEnd();
    const afterDragEnd = catScreenFoot(ctrl, grabGeo);

    // End grab, keeping inputBubble open (small overhang included in grabInset)
    const bubbleOnlyGeo: BigCatStageGeometry = {
      scale: 2,
      grabInset: { x: 52, right: 52, y: 164 },
      pad: { x: 26 + 26, top: 12 + 82 },
      centerOffsetX: 52 + (26 + 77 / 2) * 2,
      footOffsetY: 164 + (12 + 121) * 2,
    };
    ctrl.setStageSize(258 + 104, 304 + 164, bubbleOnlyGeo);
    const afterCloseGrab = catScreenFoot(ctrl, bubbleOnlyGeo);

    expect(Math.abs(afterDragEnd.x - duringGrab.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterDragEnd.y - duringGrab.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterCloseGrab.x - duringGrab.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterCloseGrab.y - duringGrab.y)).toBeLessThanOrEqual(1);
  });
});
