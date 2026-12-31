import { DEFAULT_VOICE } from '../src/shared/voice.js';
// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import {trayTemplate} from '../src/main/tray-menu.js';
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
    chatter: 'high',
    screenWatch: 'peek',
    soundVolume: 0.5,
    soundMuted: false,
    ...overrides,
  });

  it.each(['low','high','off'] as const)('keeps the selector first and matches tray chatter (%s)',chatter=>{
    const state=baseMenuState({chatter});
    const action=vi.fn();
    const tray=trayTemplate(state,action);
    const menu=buildContextMenuModel(state,{devPreview:true});
    expect(menu[0].id).toBe('mainSession');
    expect(tray[0].label).toBe('主会话');
    expect(menu.map(t=>t.id)).toContain('debugRoam');
    const pixel=menu.find(t=>t.id==='chatter') as ContextMenuSubmenuItem;
    expect(pixel.children.find(t=>t.checked)?.action).toBe('setChatter:'+chatter);
    const items=tray.find(t=>t.label==='碎碎念')!.submenu;
    if(!Array.isArray(items))throw Error('missing chatter controls');
    expect(items.map(t=>[t.label,t.checked])).toEqual(pixel.children.map(t=>[t.label,t.checked]));
    expect((menu.find(t=>t.id==='scale') as ContextMenuSubmenuItem).children.find(t=>t.checked)?.action).toBe('setScale:2');
  });

  it('exposes the saved chat wake switch as a checkable action',()=>{
    const item=buildContextMenuModel(baseMenuState({autoStart:false})).find(i=>i.id==='autoStart');
    expect(item).toMatchObject({label:'聊天时自动出来',checked:false,action:'toggleAutoStart'});
    const toggleAutoStart=vi.fn();
    dispatchMenuAction('toggleAutoStart',{toggleAutoStart,hide:vi.fn(),toggleVisible:vi.fn(),updateSettings:vi.fn(),quit:vi.fn()});
    expect(toggleAutoStart).toHaveBeenCalledOnce();
  });

  it('screen watch submenu shows four modes with current checked', () => {
    const modes = ['peek', 'watch', 'summon', 'off'] as const;
    for (const mode of modes) {
      const model = buildContextMenuModel(
        baseMenuState({ chatter: 'low', screenWatch: mode }),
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

  it('keeps actor and lighting preferences out of both menus', () => {
    const state = baseMenuState({});
    for (const entries of [buildContextMenuModel(state), trayTemplate(state, vi.fn())]) {
      expect(JSON.stringify(entries)).not.toMatch(/光照|3D 实时渲染/);
    }
  });
  it('sound submenu offers mute and five volume levels', () => {
    const model = buildContextMenuModel({
      visible: true,
      scale: 2,
      chatter: 'low',
      screenWatch: 'peek',
      soundVolume: 0.75,
      soundMuted: false,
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
      chatter: 'low',
      screenWatch: 'peek',
      soundVolume: 0.5,
      soundMuted: true,
    });
    const mutedSound = mutedModel.find((e) => e.id === 'sound') as ContextMenuSubmenuItem;
    expect(mutedSound.children[0]).toMatchObject({
      label: '静音',
      action: 'setSoundMuted:false',
      checked: true,
    });
  });

  it('context menu offers 她的记忆', () => {
    const model = buildContextMenuModel(
      baseMenuState({ chatter: 'low' }),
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

  it('respects preferredSide=left for root menu and submenu, and respects shifted screen minX/minY bounds (Req 2)', () => {
    const placeMenuAny = placeContextMenu as unknown as (
      pointer: { x: number; y: number },
      menuSize: { width: number; height: number },
      bounds: StageBounds & { minX?: number; minY?: number },
      opts?: { preferredSide?: 'right' | 'left' },
    ) => ReturnType<typeof placeContextMenu>;
    const placeSubAny = placeContextSubmenu as unknown as (
      parentItemRect: { left: number; top: number; width: number; height: number },
      submenuSize: { width: number; height: number },
      bounds: StageBounds & { minX?: number; minY?: number },
      gapPx?: number,
      topOffsetPx?: number,
      opts?: { preferredSide?: 'right' | 'left' },
    ) => ReturnType<typeof placeContextSubmenu>;

    // Even when there is room on the right, preferredSide='left' opens the root menu leftward from pointer.x.
    const leftMenu = placeMenuAny(
      { x: 300, y: 80 },
      { width: 160, height: 120 },
      { width: 700, height: 400, margin: 6 },
      { preferredSide: 'left' },
    );
    expect(leftMenu.flippedX).toBe(true);
    expect(leftMenu.left).toBe(300 - 160);

    // Submenu also honors preferredSide='left' to cascade outward away from the cat.
    const leftSub = placeSubAny(
      { left: 260, top: 80, width: 160, height: 32 },
      { width: 180, height: 96 },
      { width: 700, height: 400, margin: 6 },
      2,
      0,
      { preferredSide: 'left' },
    );
    expect(leftSub.side).toBe('left');
    expect(leftSub.left).toBe(260 - 180 - 2);

    // Shifted visible screen rect inside a wider transparent window (e.g. negative monitor mapped into stage space).
    const shiftedMenu = placeMenuAny(
      { x: 180, y: 80 },
      { width: 180, height: 120 },
      { minX: 120, minY: 20, width: 320, height: 300, margin: 6 },
      { preferredSide: 'left' },
    );
    expect(shiftedMenu.left).toBeGreaterThanOrEqual(126);
    expect(shiftedMenu.left + shiftedMenu.width).toBeLessThanOrEqual(314);
  });
});

describe('reduceContextMenuKey (keyboard navigation reducer)', () => {
  const entries = buildContextMenuModel({
    visible: true,
    scale: 3,
    chatter: 'low',
    screenWatch: 'peek',
    soundVolume: 0.5,
    soundMuted: false,
  });

  it('moves up/down skipping separators and wrapping around', () => {
    let nav = createInitialNavState(entries);
    expect(entries[nav.activeIndex].id).toBe('mainSession');
    nav = reduceContextMenuKey(entries, nav, 'ArrowUp').state;
    expect(entries[nav.activeIndex].id).toBe('quit');
    nav = reduceContextMenuKey(entries, nav, 'ArrowUp').state;
    expect(entries[nav.activeIndex].id).toBe('memoryPanel');
    nav = reduceContextMenuKey(entries, nav, 'ArrowDown').state;
    expect(entries[nav.activeIndex].id).toBe('quit');
    nav = reduceContextMenuKey(entries, nav, 'ArrowDown').state;
    expect(nav.activeIndex).toBe(0);
  });

  it('opens submenu with ArrowRight focusing the checked child, navigates inside, and exits with ArrowLeft', () => {
    let nav = createInitialNavState(entries);
    nav = reduceContextMenuKey(entries, nav, 'ArrowDown').state;
    nav = reduceContextMenuKey(entries, nav, 'ArrowDown').state;
    expect(nav.activeIndex).toBe(2);

    // ArrowRight opens scale submenu with checked scale=3 (sub index 2) focused
    nav = reduceContextMenuKey(entries, nav, 'ArrowRight').state;
    expect(nav.openSubmenuIndex).toBe(2);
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
      activeIndex: 2,
      openSubmenuIndex: null,
      subActiveIndex: -1,
    });
  });

  it('triggers top-level actions on Enter and closes on Escape', () => {
    const initial = createInitialNavState(entries);
    const hideRes=reduceContextMenuKey(entries,{...initial,activeIndex:1},'Enter');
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
      chatter: 'low',
      reducedMotion: false,
      screenWatch: 'peek',
      soundVolume: 0.5,
      soundMuted: false,
      ...DEFAULT_VOICE,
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

  it('dispatches hide, toggleVisible, setScale, setChatter, setScreenWatch, and quit via shared handlers', () => {
    const h = makeHandlers();

    expect(dispatchMenuAction('hide', h)).toBe(true);
    expect(h.hide).toHaveBeenCalledTimes(1);

    expect(dispatchMenuAction('toggleVisible', h)).toBe(true);
    expect(h.toggleVisible).toHaveBeenCalledTimes(1);

    expect(dispatchMenuAction('setScale:4', h)).toBe(true);
    expect(h.updateSettings).toHaveBeenCalledWith({ scale: 4 });

    expect(dispatchMenuAction('setChatter:high', h)).toBe(true);
    expect(h.updateSettings).toHaveBeenCalledWith({
      chatter: 'high',
    });

    expect(dispatchMenuAction('setScreenWatch:watch', h)).toBe(true);
    expect(h.updateSettings).toHaveBeenCalledWith({ screenWatch: 'watch' });

    expect(dispatchMenuAction('setScreenWatch:off', h)).toBe(true);
    expect(h.updateSettings).toHaveBeenCalledWith({ screenWatch: 'off' });

    expect(dispatchMenuAction('setLighting:time', h)).toBe(false);

    expect(dispatchMenuAction('setSoundMuted:true', h)).toBe(true);
    expect(h.updateSettings).toHaveBeenCalledWith({ soundMuted: true });

    expect(dispatchMenuAction('setSoundMuted:false', h)).toBe(true);
    expect(h.updateSettings).toHaveBeenCalledWith({ soundMuted: false });

    expect(dispatchMenuAction('setSoundVolume:0.75', h)).toBe(true);
    expect(h.updateSettings).toHaveBeenCalledWith({ soundVolume: 0.75 });

    expect(dispatchMenuAction('setActor3d:true', h)).toBe(false);
    expect(dispatchMenuAction('setActor3d:false', h)).toBe(false);
    expect(dispatchMenuAction('quit', h)).toBe(true);
    expect(h.quit).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed or unknown menu actions without invoking handlers', () => {
    const h = makeHandlers();
    expect(parseMenuAction('setScale:5')).toBeNull();
    expect(parseMenuAction('setScale:0')).toBeNull();
    expect(parseMenuAction('setChatter:   ')).toBeNull();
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
  it('hides input, tray and status cards whenever contextMenuOpen is true', () => {
    expect(
      resolveFloatingPanels({
        inputOpen: true,
        trayOpen: true,
        candidateCardId: 'mini-1',
        contextMenuOpen: true,
      }),
    ).toEqual({
      showInput: false,
      showTray: false,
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

    brain.setDozing(true);
    expect(brain.update(700_000)).toBe('doze');
    brain.setDozing(false);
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
    expect(brain.update(1600)).toBe('listen');
    brain.setMenuOpen(false, 1700);

    brain.rubStart(2000, 'tail');
    for (let t=2000;t<=13100;t+=100) brain.rubStroke(t,'tail');
    expect(brain.update(13100)).toBe('hiss');
    brain.setMenuOpen(true, 13200);
    expect(brain.update(13200)).toBe('hiss');
    expect(brain.update(14900)).toBe('sulk');
    brain.setMenuOpen(false, 15000);

    brain.report('done', 16000);
    expect(brain.update(16000)).toBe('cheer');
    brain.setMenuOpen(true, 16100);
    expect(brain.update(16100)).toBe('cheer');
    brain.setMenuOpen(false, 16200);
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
        chatter: 'low',
        screenWatch: 'peek',
        soundVolume: 0.5,
        soundMuted: false,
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
    expect(menu.menuEl.querySelectorAll('.px-icon--menu').length).toBe(12);
    expect(menu.menuEl.querySelector('[data-menu-id="autoStart"]')?.getAttribute('aria-checked')).toBe('true');
    expect(menu.menuEl.querySelectorAll('.px-menu-sep').length).toBe(1);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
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
        chatter: 'low',
        screenWatch: 'peek',
        soundVolume: 0.5,
        soundMuted: false,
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
      chatter: 'low',
      screenWatch: 'peek',
      soundVolume: 0.5,
      soundMuted: false,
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
