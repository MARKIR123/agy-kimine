// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import {
  BRAIN_MODEL_HYDROGEN,
  BRAIN_MODEL_NEON,
} from '../src/shared/config.js';
import type { MenuAction, MenuState, Settings } from '../src/shared/types.js';
import {
  CONFIRM_QUIT_CHANNEL,
  dispatchMenuAction,
  handleTrayQuit,
  parseMenuAction,
  type MenuActionHandlers,
} from '../src/main/menu-actions.js';
import type { AtlasJson } from '../src/renderer/sprites/atlas.js';
import { BigCatBrain } from '../src/renderer/stage/bigcat.js';
import {
  buildContextMenuModel,
  createInitialNavState,
  PixelContextMenu,
  placeContextMenu,
  placeContextSubmenu,
  reduceContextMenuKey,
  type ContextMenuSubmenuItem,
} from '../src/renderer/ui/context-menu.js';
import {
  QUIT_PLEA_LINES,
  QuitPleaBubble,
} from '../src/renderer/ui/quit-plea.js';
import {
  fitsInBounds,
  resolveFloatingPanels,
  type StageBounds,
} from '../src/renderer/ui/layout.js';

describe('buildContextMenuModel', () => {
  const baseMenuState = (overrides: Partial<MenuState> = {}): MenuState => ({
    visible: true,
    scale: 2,
    brainModel: BRAIN_MODEL_NEON,
    screenWatch: 'peek',
    lighting: 'time',
    soundVolume: 0.5,
    soundMuted: false,
    actor3d: false,
    ...overrides,
  });

  it('brain model submenu offers reconnect and status', () => {
    const model = buildContextMenuModel(baseMenuState());
    const brain = model.find((entry) => entry.id === 'brainModel');
    expect(brain).toMatchObject({
      kind: 'submenu',
      children: expect.arrayContaining([
        expect.objectContaining({ label: '重新连接大脑', action: 'restartBrain' }),
        expect.objectContaining({ label: '查看大脑状态', action: 'viewBrainStatus' }),
      ]),
    });
  });

  it('debug brain terminal item only in dev', () => {
    const state = baseMenuState();
    expect(buildContextMenuModel(state).some((entry) => entry.id === 'debugBrainTerminal')).toBe(false);
    expect(buildContextMenuModel(state, { devPreview: true })).toContainEqual(
      expect.objectContaining({
        id: 'debugBrainTerminal', label: '调试：大脑终端', action: 'debugBrainTerminal',
      }),
    );
  });

  it('adds the dev preview item first only when devPreview is enabled', () => {
    const state = baseMenuState();
    expect(buildContextMenuModel(state).some((e) => e.id === 'devPreview')).toBe(false);
    const dev = buildContextMenuModel(state, { devPreview: true });
    expect(dev[0]).toMatchObject({ kind: 'action', id: 'devPreview', action: 'devPreview' });
  });

  it('debug roam and talk items only in dev', () => {
    const state = baseMenuState();

    const prod = buildContextMenuModel(state);
    expect(prod.some((e) => e.id === 'debugRoam')).toBe(false);
    expect(prod.some((e) => e.id === 'debugTalk')).toBe(false);
    expect(
      prod.some((e) => e.kind === 'action' && (e.label === '调试：立刻出门' || e.label === '调试：立刻说句话')),
    ).toBe(false);

    const dev = buildContextMenuModel(state, { devPreview: true });
    expect(dev).toContainEqual(
      expect.objectContaining({
        kind: 'action',
        id: 'debugRoam',
        label: '调试：立刻出门',
        action: 'debugRoam',
      }),
    );
    expect(dev).toContainEqual(
      expect.objectContaining({
        kind: 'action',
        id: 'debugTalk',
        label: '调试：立刻说句话',
        action: 'debugTalk',
      }),
    );
  });

  it('builds menu items matching the native tray menu with active checkmarks for scale and brainModel', () => {
    const state = baseMenuState({ scale: 3 });
    const model = buildContextMenuModel(state);

    expect(model.map((e) => e.id)).toEqual([
      'hide',
      'scale',
      'brainModel',
      'screenWatch',
      'screenWatchOff',
      'lighting',
      'actor3d',
      'sound',
      'chatHistory',
      'memoryPanel',
      'sep-quit',
      'quit',
    ]);

    expect(model[0]).toMatchObject({
      kind: 'action',
      label: '隐藏氖猫',
      icon: 'eyeClosed',
      action: 'hide',
    });

    const scaleItem = model[1] as ContextMenuSubmenuItem;
    expect(scaleItem.kind).toBe('submenu');
    expect(scaleItem.icon).toBe('magnifier');
    expect(scaleItem.children.map((c) => [c.label, c.action, c.checked])).toEqual([
      ['1×', 'setScale:1', false],
      ['2×', 'setScale:2', false],
      ['3×', 'setScale:3', true],
      ['4×', 'setScale:4', false],
    ]);

    const brainItem = model[2] as ContextMenuSubmenuItem;
    expect(brainItem.kind).toBe('submenu');
    expect(brainItem.icon).toBe('brain');
    expect(brainItem.children.slice(0, 2).map((c) => [c.label, c.action, c.checked])).toEqual([
      ['Hydrogen（快速）', `setBrainModel:${BRAIN_MODEL_HYDROGEN}`, false],
      ['Neon（强力）', `setBrainModel:${BRAIN_MODEL_NEON}`, true],
    ]);

    expect(model[4]).toMatchObject({
      kind: 'action',
      label: '现在别看',
      icon: 'eyeClosed',
      action: 'setScreenWatch:off',
    });

    expect(model[8]).toMatchObject({
      kind: 'action',
      label: '聊天记录',
      icon: 'chat',
      action: 'chatHistory',
    });

    expect(model[9]).toMatchObject({
      kind: 'action',
      label: '她的记忆',
      icon: 'memory',
      action: 'memoryPanel',
    });

    expect(model[10]).toMatchObject({ kind: 'separator' });
    expect(model[11]).toMatchObject({
      kind: 'action',
      label: '退出',
      icon: 'door',
      action: 'quit',
      danger: true,
    });
  });

  it('screen watch submenu shows four modes with current checked', () => {
    const modes = ['peek', 'watch', 'summon', 'off'] as const;
    for (const mode of modes) {
      const model = buildContextMenuModel(
        baseMenuState({ brainModel: BRAIN_MODEL_HYDROGEN, screenWatch: mode }),
      );

      const screenItem = model.find((e) => e.id === 'screenWatch') as ContextMenuSubmenuItem;
      expect(screenItem).toBeDefined();
      expect(screenItem.kind).toBe('submenu');
      expect(screenItem.label).toBe('看屏幕');
      expect(screenItem.icon).toBe(mode === 'off' ? 'eyeClosed' : 'eye');
      expect(screenItem.children.map((c) => [c.label, c.action, c.checked])).toEqual([
        ['偷瞄', 'setScreenWatch:peek', mode === 'peek'],
        ['围观', 'setScreenWatch:watch', mode === 'watch'],
        ['叫我才看', 'setScreenWatch:summon', mode === 'summon'],
        ['关闭', 'setScreenWatch:off', mode === 'off'],
      ]);

      const quickOff = model.find((e) => e.id === 'screenWatchOff');
      expect(quickOff).toMatchObject({
        kind: 'action',
        label: '现在别看',
        action: 'setScreenWatch:off',
        checked: mode === 'off',
      });
    }
  });

  it('lighting submenu shows three modes with current checked', () => {
    const modes = ['time', 'mouse', 'off'] as const;
    for (const mode of modes) {
      const model = buildContextMenuModel(
        baseMenuState({ brainModel: BRAIN_MODEL_HYDROGEN, lighting: mode }),
      );

      const lightingItem = model.find((e) => e.id === 'lighting') as ContextMenuSubmenuItem;
      expect(lightingItem).toBeDefined();
      expect(lightingItem.kind).toBe('submenu');
      expect(lightingItem.label).toBe('光照');
      expect(lightingItem.children.map((c) => [c.label, c.action, c.checked])).toEqual([
        ['按时间', 'setLighting:time', mode === 'time'],
        ['跟随鼠标', 'setLighting:mouse', mode === 'mouse'],
        ['关闭', 'setLighting:off', mode === 'off'],
      ]);
    }
  });

  it('sound submenu offers mute and five volume levels', () => {
    const model = buildContextMenuModel({
      visible: true,
      scale: 2,
      brainModel: BRAIN_MODEL_HYDROGEN,
      screenWatch: 'peek',
      lighting: 'time',
      soundVolume: 0.75,
      soundMuted: false,
      actor3d: false,
    });

    const soundItem = model.find((e) => e.id === 'sound') as ContextMenuSubmenuItem;
    expect(soundItem).toBeDefined();
    expect(soundItem.kind).toBe('submenu');
    expect(soundItem.label).toBe('声音');
    expect(soundItem.children.map((c) => [c.label, c.action, c.checked])).toEqual([
      ['静音', 'setSoundMuted:true', false],
      ['0%', 'setSoundVolume:0', false],
      ['25%', 'setSoundVolume:0.25', false],
      ['50%', 'setSoundVolume:0.5', false],
      ['75%', 'setSoundVolume:0.75', true],
      ['100%', 'setSoundVolume:1', false],
    ]);

    const mutedModel = buildContextMenuModel({
      visible: true,
      scale: 2,
      brainModel: BRAIN_MODEL_HYDROGEN,
      screenWatch: 'peek',
      lighting: 'time',
      soundVolume: 0.5,
      soundMuted: true,
      actor3d: false,
    });
    const mutedSound = mutedModel.find((e) => e.id === 'sound') as ContextMenuSubmenuItem;
    expect(mutedSound.children[0]).toMatchObject({
      label: '静音',
      action: 'setSoundMuted:false',
      checked: true,
    });
  });

  it('marks Hydrogen checked when brainModel is hydrogen and scale 1 checked when scale is 1', () => {
    const model = buildContextMenuModel(
      baseMenuState({ scale: 1, brainModel: BRAIN_MODEL_HYDROGEN }),
    );

    const scaleItem = model[1] as ContextMenuSubmenuItem;
    const brainItem = model[2] as ContextMenuSubmenuItem;
    expect(scaleItem.children.filter((c) => c.checked).map((c) => c.id)).toEqual([
      'scale-1',
    ]);
    expect(brainItem.children.filter((c) => c.checked).map((c) => c.id)).toEqual([
      'model-hydrogen',
    ]);
  });

  it('context menu offers 她的记忆', () => {
    const model = buildContextMenuModel(
      baseMenuState({ brainModel: BRAIN_MODEL_HYDROGEN }),
    );
    const chatIdx = model.findIndex((e) => e.id === 'chatHistory');
    const memIdx = model.findIndex((e) => e.kind === 'action' && e.label === '她的记忆');
    expect(memIdx).toBeGreaterThanOrEqual(0);
    expect(Math.abs(memIdx - chatIdx)).toBe(1);
    expect(model[memIdx]).toMatchObject({
      kind: 'action',
      label: '她的记忆',
      action: 'memoryPanel',
    });
  });
});

describe('placeContextMenu & placeContextSubmenu (positioning & edge flip)', () => {
  const bounds: StageBounds = { width: 520, height: 320, margin: 6 };

  it('opens root menu down-right from pointer when space permits', () => {
    const placed = placeContextMenu(
      { x: 100, y: 80 },
      { width: 180, height: 150 },
      bounds,
    );
    expect(placed).toEqual({
      left: 100,
      top: 80,
      width: 180,
      height: 150,
      flippedX: false,
      flippedY: false,
    });
    expect(fitsInBounds(placed, bounds)).toBe(true);
  });

  it('flips horizontally to the left near the right edge and vertically upward near the bottom edge', () => {
    const placed = placeContextMenu(
      { x: 460, y: 280 },
      { width: 180, height: 150 },
      bounds,
    );
    expect(placed.flippedX).toBe(true);
    expect(placed.flippedY).toBe(true);
    expect(placed.left).toBe(460 - 180);
    expect(placed.top).toBe(280 - 150);
    expect(fitsInBounds(placed, bounds)).toBe(true);
  });

  it('clamps cleanly inside stage margins when pointer is too tight on both sides', () => {
    const tight: StageBounds = { width: 220, height: 180, margin: 6 };
    const placed = placeContextMenu(
      { x: 140, y: 120 },
      { width: 180, height: 150 },
      tight,
    );
    expect(placed.left).toBeGreaterThanOrEqual(tight.margin);
    expect(placed.left + placed.width).toBeLessThanOrEqual(
      tight.width - tight.margin,
    );
    expect(placed.top).toBeGreaterThanOrEqual(tight.margin);
    expect(placed.top + placed.height).toBeLessThanOrEqual(
      tight.height - tight.margin,
    );
  });

  it('opens submenu on the right when space permits and flips to the left when right edge is tight', () => {
    const rightSpace = placeContextSubmenu(
      { left: 60, top: 90, width: 180, height: 32 },
      { width: 210, height: 96 },
      bounds,
      4,
      4,
    );
    expect(rightSpace.side).toBe('right');
    expect(rightSpace.left).toBe(60 + 180 + 4);
    expect(rightSpace.top).toBe(86);
    expect(fitsInBounds(rightSpace, bounds)).toBe(true);

    const tightRight = placeContextSubmenu(
      { left: 320, top: 250, width: 180, height: 32 },
      { width: 210, height: 110 },
      bounds,
      4,
      4,
    );
    expect(tightRight.side).toBe('left');
    expect(tightRight.left).toBe(320 - 210 - 4);
    expect(tightRight.top + tightRight.height).toBeLessThanOrEqual(
      bounds.height - bounds.margin,
    );
    expect(fitsInBounds(tightRight, bounds)).toBe(true);
  });
});

describe('reduceContextMenuKey (keyboard navigation reducer)', () => {
  const entries = buildContextMenuModel({
    visible: true,
    scale: 3,
    brainModel: BRAIN_MODEL_HYDROGEN,
    screenWatch: 'peek',
    lighting: 'time',
    soundVolume: 0.5,
    soundMuted: false,
    actor3d: false,
  });

  it('moves up/down skipping separators and wrapping around', () => {
    let nav = createInitialNavState(entries);
    expect(nav.activeIndex).toBe(0); // hide

    // ArrowUp from 0 wraps to quit (index 11), skipping separator (index 10)
    nav = reduceContextMenuKey(entries, nav, 'ArrowUp').state;
    expect(nav.activeIndex).toBe(11);

    // ArrowUp from quit (11) skips separator (10) and lands on memoryPanel (9)
    nav = reduceContextMenuKey(entries, nav, 'ArrowUp').state;
    expect(nav.activeIndex).toBe(9);

    // ArrowDown from memoryPanel (9) skips separator (10) and lands on quit (11)
    nav = reduceContextMenuKey(entries, nav, 'ArrowDown').state;
    expect(nav.activeIndex).toBe(11);

    // ArrowDown from quit (11) wraps back to hide (0)
    nav = reduceContextMenuKey(entries, nav, 'ArrowDown').state;
    expect(nav.activeIndex).toBe(0);
  });

  it('opens submenu with ArrowRight focusing the checked child, navigates inside, and exits with ArrowLeft', () => {
    let nav = createInitialNavState(entries);
    nav = reduceContextMenuKey(entries, nav, 'ArrowDown').state;
    expect(nav.activeIndex).toBe(1); // scale submenu

    // ArrowRight opens scale submenu with checked scale=3 (sub index 2) focused
    nav = reduceContextMenuKey(entries, nav, 'ArrowRight').state;
    expect(nav.openSubmenuIndex).toBe(1);
    expect(nav.subActiveIndex).toBe(2);

    // ArrowDown moves to 4× (sub index 3), then wraps to 1× (sub index 0)
    nav = reduceContextMenuKey(entries, nav, 'ArrowDown').state;
    expect(nav.subActiveIndex).toBe(3);
    nav = reduceContextMenuKey(entries, nav, 'ArrowDown').state;
    expect(nav.subActiveIndex).toBe(0);

    // Enter confirms setScale:1 and closes
    const confirm = reduceContextMenuKey(entries, nav, 'Enter');
    expect(confirm.triggerAction).toBe('setScale:1');
    expect(confirm.close).toBe(true);

    // ArrowLeft closes submenu and keeps focus on scale parent item
    const back = reduceContextMenuKey(entries, nav, 'ArrowLeft');
    expect(back.state).toEqual({
      activeIndex: 1,
      openSubmenuIndex: null,
      subActiveIndex: -1,
    });
  });

  it('triggers top-level actions on Enter and closes on Escape', () => {
    const initial = createInitialNavState(entries);
    const hideRes = reduceContextMenuKey(entries, initial, 'Enter');
    expect(hideRes.triggerAction).toBe('hide');
    expect(hideRes.close).toBe(true);

    const escRes = reduceContextMenuKey(entries, initial, 'Escape');
    expect(escRes.close).toBe(true);
    expect(escRes.triggerAction).toBeUndefined();
  });
});

describe('main menu-actions dispatcher', () => {
  function makeHandlers() {
    let currentSettings: Settings = {
      scale: 2,
      brainModel: BRAIN_MODEL_HYDROGEN,
      reducedMotion: false,
      screenWatch: 'peek',
      lighting: 'time',
      soundVolume: 0.5,
      soundMuted: false,
      actor3d: false,
      screenBlacklist: [],
      meetingApps: [],
    };
    const handlers: MenuActionHandlers = {
      hide: vi.fn(),
      toggleVisible: vi.fn(),
      updateSettings: vi.fn((partial: Partial<Settings>) => {
        currentSettings = { ...currentSettings, ...partial };
        return currentSettings;
      }),
      quit: vi.fn(),
    };
    return handlers;
  }

  it('dispatches hide, toggleVisible, setScale, setBrainModel, setScreenWatch, and quit via shared handlers', () => {
    const h = makeHandlers();

    expect(dispatchMenuAction('hide', h)).toBe(true);
    expect(h.hide).toHaveBeenCalledTimes(1);

    expect(dispatchMenuAction('toggleVisible', h)).toBe(true);
    expect(h.toggleVisible).toHaveBeenCalledTimes(1);

    expect(dispatchMenuAction('setScale:4', h)).toBe(true);
    expect(h.updateSettings).toHaveBeenCalledWith({ scale: 4 });

    expect(dispatchMenuAction(`setBrainModel:${BRAIN_MODEL_NEON}`, h)).toBe(true);
    expect(h.updateSettings).toHaveBeenCalledWith({
      brainModel: BRAIN_MODEL_NEON,
    });

    expect(dispatchMenuAction('setScreenWatch:watch', h)).toBe(true);
    expect(h.updateSettings).toHaveBeenCalledWith({ screenWatch: 'watch' });

    expect(dispatchMenuAction('setScreenWatch:off', h)).toBe(true);
    expect(h.updateSettings).toHaveBeenCalledWith({ screenWatch: 'off' });

    expect(dispatchMenuAction('setLighting:mouse', h)).toBe(true);
    expect(h.updateSettings).toHaveBeenCalledWith({ lighting: 'mouse' });

    expect(dispatchMenuAction('setLighting:off', h)).toBe(true);
    expect(h.updateSettings).toHaveBeenCalledWith({ lighting: 'off' });

    expect(dispatchMenuAction('setLighting:time', h)).toBe(true);
    expect(h.updateSettings).toHaveBeenCalledWith({ lighting: 'time' });

    expect(dispatchMenuAction('setSoundMuted:true', h)).toBe(true);
    expect(h.updateSettings).toHaveBeenCalledWith({ soundMuted: true });

    expect(dispatchMenuAction('setSoundMuted:false', h)).toBe(true);
    expect(h.updateSettings).toHaveBeenCalledWith({ soundMuted: false });

    expect(dispatchMenuAction('setSoundVolume:0.75', h)).toBe(true);
    expect(h.updateSettings).toHaveBeenCalledWith({ soundVolume: 0.75 });

    expect(dispatchMenuAction('setActor3d:true', h)).toBe(true);
    expect(h.updateSettings).toHaveBeenCalledWith({ actor3d: true });

    expect(dispatchMenuAction('setActor3d:false', h)).toBe(true);
    expect(h.updateSettings).toHaveBeenCalledWith({ actor3d: false });

    expect(dispatchMenuAction('quit', h)).toBe(true);
    expect(h.quit).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed or unknown menu actions without invoking handlers', () => {
    const h = makeHandlers();
    expect(parseMenuAction('setScale:5')).toBeNull();
    expect(parseMenuAction('setScale:0')).toBeNull();
    expect(parseMenuAction('setBrainModel:   ')).toBeNull();
    expect(parseMenuAction('setScreenWatch:invalid')).toBeNull();
    expect(parseMenuAction('setLighting:invalid')).toBeNull();
    expect(parseMenuAction('setSoundMuted:maybe')).toBeNull();
    expect(parseMenuAction('setSoundVolume:1.5')).toBeNull();
    expect(parseMenuAction('setSoundVolume:-0.1')).toBeNull();
    expect(parseMenuAction('setSoundVolume:')).toBeNull();
    expect(parseMenuAction('setActor3d:yes')).toBeNull();
    expect(dispatchMenuAction('unknown', h)).toBe(false);
    expect(dispatchMenuAction('setScale:99', h)).toBe(false);
    expect(dispatchMenuAction('setScreenWatch:always', h)).toBe(false);
    expect(dispatchMenuAction('setLighting:noon', h)).toBe(false);
    expect(h.hide).not.toHaveBeenCalled();
    expect(h.updateSettings).not.toHaveBeenCalled();
    expect(h.quit).not.toHaveBeenCalled();
  });
});

describe('floating panel mutual exclusion with context menu', () => {
  it('hides input, tray, proposals, and status cards whenever contextMenuOpen is true', () => {
    expect(
      resolveFloatingPanels({
        inputOpen: true,
        trayOpen: true,
        hasProposals: true,
        candidateCardId: 'mini-1',
        contextMenuOpen: true,
      }),
    ).toEqual({
      showInput: false,
      showTray: false,
      showProposal: false,
      activeCardId: null,
    });
  });
});

describe('BigCatBrain.setMenuOpen reaction', () => {
  it('plays listen when context menu opens from idle/doze and returns to idle on close', () => {
    const brain = new BigCatBrain({ now: 0, random: () => 0.99 });
    expect(brain.update(0)).toBe('idle');

    brain.setMenuOpen(true, 100);
    expect(brain.update(100)).toBe('listen');

    brain.setMenuOpen(false, 500);
    expect(brain.update(500)).toBe('idle');

    // Wakes from doze to listen when menu opens
    expect(brain.update(700_000)).toBe('doze');
    brain.setMenuOpen(true, 700_100);
    expect(brain.update(700_100)).toBe('listen');
    brain.setMenuOpen(false, 700_500);
    expect(brain.update(700_500)).toBe('idle');
  });

  it('does not interrupt petting, hissing, sulking, or active reports when menu opens', () => {
    const brain = new BigCatBrain({ now: 0, random: () => 0.99 });

    // During pet_enjoy
    brain.rubStart(100, 'head_m');
    brain.rubStroke(100, 'head_m');
    brain.rubEnd(100);
    expect(brain.update(100)).toBe('pet_enjoy');
    brain.setMenuOpen(true, 200);
    expect(brain.update(200)).toBe('pet_enjoy');
    // Once pet_enjoy finishes while menu is still open, transitions smoothly to listen
    expect(brain.update(1400)).toBe('listen');
    brain.setMenuOpen(false, 1500);

    // During hiss & sulk
    brain.rubStart(2000, 'tail');
    for (let i = 0; i < 7; i++) {
      brain.rubStroke(2000 + i * 100, 'tail');
    }
    expect(brain.update(2600)).toBe('hiss');
    brain.setMenuOpen(true, 2700);
    expect(brain.update(2700)).toBe('hiss');
    expect(brain.update(3500)).toBe('sulk');
    brain.setMenuOpen(false, 3600);

    // During active report
    brain.report('done', 10_000);
    expect(brain.update(10_000)).toBe('cheer');
    brain.setMenuOpen(true, 10_100);
    expect(brain.update(10_100)).toBe('cheer');
    brain.setMenuOpen(false, 10_200);
  });
});

describe('PixelContextMenu DOM interactions', () => {
  it('renders icons and checkmarks, supports hover & keyboard submenus, and closes cleanly', () => {
    document.documentElement.dataset.reducedMotion = 'true';
    const actions: MenuAction[] = [];
    const openChanges: boolean[] = [];

    const menu = new PixelContextMenu({
      onAction: (action) => actions.push(action),
      onOpenChange: (open) => openChanges.push(open),
      onLayoutChange: vi.fn(),
    });
    document.body.appendChild(menu.element);

    menu.open(
      {
        visible: true,
        scale: 2,
        brainModel: BRAIN_MODEL_HYDROGEN,
        screenWatch: 'peek',
        lighting: 'time',
        soundVolume: 0.5,
        soundMuted: false,
        actor3d: false,
      },
      { x: 60, y: 40 },
    );
    menu.updateLayout(
      { x: 60, y: 40 },
      { width: 520, height: 320, margin: 6 },
      2,
    );

    expect(menu.isOpen).toBe(true);
    expect(openChanges).toEqual([true]);
    expect(menu.menuEl.querySelectorAll('.px-icon--menu').length).toBe(11);
    expect(menu.menuEl.querySelectorAll('.px-menu-sep').length).toBe(1);

    // Keyboard: ArrowDown -> scale -> ArrowRight -> ArrowDown -> Enter (setScale:3)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(menu.submenuEl.hidden).toBe(false);
    expect(
      menu.submenuEl.querySelector('[data-menu-id="scale-2"]')?.getAttribute('aria-checked'),
    ).toBe('true');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    expect(actions).toEqual(['setScale:3']);
    expect(menu.isOpen).toBe(false);
    expect(menu.element.hidden).toBe(true);
    expect(openChanges).toEqual([true, false]);

    menu.dispose();
    menu.element.remove();
    delete document.documentElement.dataset.reducedMotion;
  });

  function makeQuitAtlas(animNames: string[]): AtlasJson {
    const anims: AtlasJson['anims'] = {};
    for (const name of animNames) {
      anims[name] = { frames: ['f0'], ms: 100, loop: true };
    }
    return {
      image: 'big.png',
      nativeSize: { w: 77, h: 122 },
      baseline: 110,
      frames: { f0: { x: 0, y: 0, w: 10, h: 10 } },
      anims,
    };
  }

  it('quit opens the plea instead of quitting', () => {
    const atlas = makeQuitAtlas(['idle', 'cry', 'sulk', 'pet_enjoy']);
    const brain = new BigCatBrain({ now: 0, atlas, random: () => 0.99 });
    const onQuit = vi.fn();
    let now = 100;

    const plea = new QuitPleaBubble({
      onQuit,
      onLayoutChange: vi.fn(),
      bigCat: brain,
      atlas,
      now: () => now,
      random: () => 0,
    });
    const menu = new PixelContextMenu({
      onAction: (action) => {
        if (action === 'quit') plea.requestQuit();
      },
      onOpenChange: (open) => brain.setMenuOpen(open, now),
      onLayoutChange: vi.fn(),
    });
    document.body.append(menu.element, plea.element);

    menu.open(
      {
        visible: true,
        scale: 2,
        brainModel: BRAIN_MODEL_HYDROGEN,
        screenWatch: 'peek',
        lighting: 'time',
        soundVolume: 0.5,
        soundMuted: false,
        actor3d: false,
      },
      { x: 60, y: 40 },
    );
    const quitBtn = menu.menuEl.querySelector('[data-menu-id="quit"]') as HTMLButtonElement;
    expect(quitBtn).not.toBeNull();
    quitBtn.click();

    expect(menu.isOpen).toBe(false);
    expect(onQuit).not.toHaveBeenCalled();
    expect(plea.isVisible).toBe(true);
    expect(plea.isPleading).toBe(true);
    expect(QUIT_PLEA_LINES).toContain(plea.textEl.textContent);
    const buttons = Array.from(plea.element.querySelectorAll('button')).map((b) => b.textContent);
    expect(buttons).toEqual(['真的要走', '再陪陪你']);
    expect(brain.update(now)).toBe('cry');

    plea.dispose();
    menu.dispose();
    plea.element.remove();
    menu.element.remove();
  });

  it('second quit click while pleading quits immediately', () => {
    const atlas = makeQuitAtlas(['idle', 'cry']);
    const brain = new BigCatBrain({ now: 0, atlas, random: () => 0.99 });
    const onQuit = vi.fn();
    const plea = new QuitPleaBubble({
      onQuit,
      onLayoutChange: vi.fn(),
      bigCat: brain,
      atlas,
      now: () => 100,
    });
    const menu = new PixelContextMenu({
      onAction: (action) => {
        if (action === 'quit') plea.requestQuit();
      },
      onOpenChange: (open) => brain.setMenuOpen(open, 100),
      onLayoutChange: vi.fn(),
    });
    document.body.append(menu.element, plea.element);

    const state: MenuState = {
      visible: true,
      scale: 2,
      brainModel: BRAIN_MODEL_HYDROGEN,
      screenWatch: 'peek',
      lighting: 'time',
      soundVolume: 0.5,
      soundMuted: false,
      actor3d: false,
    };
    menu.open(state, { x: 60, y: 40 });
    (menu.menuEl.querySelector('[data-menu-id="quit"]') as HTMLButtonElement).click();
    expect(plea.isPleading).toBe(true);
    expect(onQuit).not.toHaveBeenCalled();

    // Open menu again while pleading and click quit a second time -> exits immediately
    menu.open(state, { x: 60, y: 40 });
    (menu.menuEl.querySelector('[data-menu-id="quit"]') as HTMLButtonElement).click();
    expect(onQuit).toHaveBeenCalledTimes(1);
    expect(plea.isVisible).toBe(false);

    plea.dispose();
    menu.dispose();
    plea.element.remove();
    menu.element.remove();
  });
});

describe('tray quit confirmation', () => {
  it('tray quit asks the renderer when the pet is visible', () => {
    const send = vi.fn();
    const quit = vi.fn();

    handleTrayQuit({
      isVisible: () => true,
      send,
      quit,
    });

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(CONFIRM_QUIT_CHANNEL);
    expect(CONFIRM_QUIT_CHANNEL).toBe('pet:confirm-quit');
    expect(quit).not.toHaveBeenCalled();
  });

  it('tray quit exits directly when the pet is hidden', () => {
    const send = vi.fn();
    const quit = vi.fn();

    handleTrayQuit({
      isVisible: () => false,
      send,
      quit,
    });

    expect(quit).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
  });
});
