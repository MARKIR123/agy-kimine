import {shortcutOptions,toggleLabel} from '../../shared/toggle-shortcut.js';
import {chatterOptions} from '../../shared/chatter.js';
import type { MenuAction, MenuState, ScreenWatch } from '../../shared/types.js';
import { createPixelIcon, type PixelIconName } from './icons.js';
import type { BoxSize, StageBounds } from './layout.js';

type ContextMenuAction = MenuAction;

export interface ContextMenuLeafItem {
  kind: 'action';
  id: string;
  label: string;
  icon?: PixelIconName;
  action: ContextMenuAction;
  checked?: boolean;
  danger?: boolean;
}

export interface ContextMenuSubmenuItem {
  kind: 'submenu';
  id: string;
  label: string;
  icon?: PixelIconName;
  children: ContextMenuLeafItem[];
}

export interface ContextMenuSeparator {
  kind: 'separator';
  id: string;
}

export type ContextMenuEntry =
  | ContextMenuLeafItem
  | ContextMenuSubmenuItem
  | ContextMenuSeparator;

export interface Point2D {
  x: number;
  y: number;
}

export interface ContextMenuPlacedRect {
  left: number;
  top: number;
  width: number;
  height: number;
  flippedX: boolean;
  flippedY: boolean;
}

export interface SubmenuPlacedRect {
  left: number;
  top: number;
  width: number;
  height: number;
  side: 'right' | 'left';
}

export interface ContextMenuNavState {
  activeIndex: number;
  openSubmenuIndex: number | null;
  subActiveIndex: number;
}

export interface ContextMenuNavResult {
  state: ContextMenuNavState;
  close?: boolean;
  triggerAction?: ContextMenuAction;
  handled: boolean;
}

export interface PixelContextMenuCallbacks {
  onAction(action: MenuAction): void;
  onOpenChange(open: boolean): void;
  onLayoutChange(): void;
}

const SCALES: ReadonlyArray<1 | 2 | 3 | 4> = [1, 2, 3, 4];
const SCREEN_WATCH_OPTIONS: ReadonlyArray<{ mode: ScreenWatch; label: string }> = [
  { mode: 'peek', label: '偷瞄' },
  { mode: 'watch', label: '围观' },
  { mode: 'summon', label: '叫我才看' },
  { mode: 'off', label: '关闭' },
];
const SOUND_VOLUME_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 0, label: '0%' },
  { value: 0.25, label: '25%' },
  { value: 0.5, label: '50%' },
  { value: 0.75, label: '75%' },
  { value: 1, label: '100%' },
];
const POP_OUT_MS = 70;

/**
 * Pure menu model builder matching the native tray menu options and current state.
 */
export function buildContextMenuModel(
  state: MenuState,
  opts: { devPreview?: boolean } = {},
): ContextMenuEntry[] {
  const devEntries: ContextMenuEntry[] = opts.devPreview
    ? [
        {
          kind: 'action',
          id: 'devPreview',
          label: '开发预览',
          icon: 'magnifier',
          action: 'devPreview',
        },
        {
          kind: 'action',
          id: 'debugRoam',
          label: '调试：立刻出门',
          icon: 'star',
          action: 'debugRoam',
        },
      ]
    : [];
  return [
    {
      kind: 'submenu', id: 'mainSession', label: '主会话', icon: 'chat',
      children: [
        ...(state.mainCandidates??[]).map(s => ({
          kind: 'action' as const, id: 'main-' + s.id, checked: s.id === state.mainId,
          label: (s.title || s.id).slice(0, 14) + ' · ' + new Date(s.updatedAt).toLocaleString('zh-CN',
            { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
          action: `bindMain:${s.id}` as const,
        })),
        { kind: 'action', id: 'main-off', label: '不绑定', action: 'bindMain:', checked: !state.mainId },
      ],
    },
    ...devEntries,
    {
      kind: 'action',
      id: 'hide',
      label: toggleLabel(state),
      icon: 'eyeClosed',
      action: 'hide',
    },
    {
      kind:'submenu',
      id: 'scale',
      label: '缩放倍数',
      icon: 'magnifier',
      children: SCALES.map((s) => ({
        kind: 'action' as const,
        id: `scale-${s}`,
        label: `${s}×`,
        action: `setScale:${s}` as MenuAction,
        checked: state.scale === s,
      })),
    },
    {
      kind: 'submenu',
      id:'shortcut',icon:'keyboard',label:state.shortcutTaken?'快捷键（被占用）':'快捷键',
      children:shortcutOptions(state).map(({key,label,checked,action})=>({
        kind:'action',id:'shortcut-'+key,label,checked,action,
      })),
    },
    {
      kind: 'submenu',
      id: 'chatter', label: '碎碎念', icon: 'chat',
      children: chatterOptions.map(({mode,label})=>({
        kind:'action' as const, id:'chatter-'+mode,checked:state.chatter===mode,
        label,
        action:`setChatter:${mode}` as const,
      })),
    },
    {
      kind: 'submenu',
      id: 'screenWatch',
      label: '看屏幕',
      icon: state.screenWatch === 'off' ? 'eyeClosed' : 'eye',
      children: SCREEN_WATCH_OPTIONS.map(({ mode, label }) => ({
        kind: 'action' as const,
        id: `screenWatch-${mode}`,
        label,
        action: `setScreenWatch:${mode}` as MenuAction,
        checked: state.screenWatch === mode,
      })),
    },
    {
      kind: 'action',
      id: 'screenWatchOff',
      label: '现在别看',
      icon: 'eyeClosed',
      action: 'setScreenWatch:off',
      checked: state.screenWatch === 'off',
    },
    {
      kind: 'submenu',
      id: 'sound',
      label: '声音',
      icon: state.soundMuted || state.soundVolume === 0 ? 'soundMuted' : 'sound',
      children: [
        {
          kind: 'action',
          id: 'sound-muted',
          label: '静音',
          action: state.soundMuted ? 'setSoundMuted:false' : 'setSoundMuted:true',
          checked: state.soundMuted,
        },
        ...SOUND_VOLUME_OPTIONS.map(({ value, label }) => ({
          kind: 'action' as const,
          id: `sound-volume-${Math.round(value * 100)}`,
          label,
          action: `setSoundVolume:${value}` as MenuAction,
          checked: Math.abs(state.soundVolume - value) < 0.01,
        })),
      ],
    },
    {
      kind:'action',id:'autoStart',label:'聊天时自动出来',
      icon:state.autoStart!==false?'check':'chat',checked:state.autoStart!==false,action:'toggleAutoStart',
    },
    {
      kind: 'action',
      id: 'chatHistory',
      label: '聊天记录',
      icon: 'chat',
      action: 'chatHistory',
    },
    {
      kind: 'action',
      id: 'memoryPanel',
      label: '她的记忆',
      icon: 'memory',
      action: 'memoryPanel',
    },
    {
      kind: 'separator',
      id: 'sep-quit',
    },
    {
      kind: 'action',
      id: 'quit',
      label: '退出',
      icon: 'door',
      action: 'quit',
      danger: true,
    },
  ];
}

function clampInt(val: number, min: number, max: number): number {
  if (max < min) return Math.round(min);
  return Math.round(Math.min(max, Math.max(min, val)));
}

export interface ContextMenuBounds extends StageBounds {
  /** Optional left/top origin when clamping to a sub-rect (e.g. screen workArea mapped into stage space). */
  minX?: number;
  minY?: number;
}

export interface ContextMenuPlacementOptions {
  preferredSide?: 'right' | 'left';
}

/**
 * Place the root context menu at `pointer`, preferring `opts.preferredSide`
 * (default `'right'`), flipping horizontally or vertically when near an edge
 * of `bounds`, and clamping cleanly inside `bounds`.
 */
export function placeContextMenu(
  pointer: Point2D,
  menuSize: BoxSize,
  bounds: ContextMenuBounds,
  opts?: ContextMenuPlacementOptions,
): ContextMenuPlacedRect {
  const originX = bounds.minX ?? 0;
  const originY = bounds.minY ?? 0;
  const minX = originX + bounds.margin;
  const minY = originY + bounds.margin;
  const maxX = bounds.width - bounds.margin - menuSize.width;
  const maxY = bounds.height - bounds.margin - menuSize.height;
  const preferredSide = opts?.preferredSide ?? 'right';

  let left: number;
  let flippedX = false;
  if (preferredSide === 'left') {
    if (pointer.x - menuSize.width >= minX) {
      left = clampInt(pointer.x - menuSize.width, minX, maxX);
      flippedX = true;
    } else if (pointer.x + menuSize.width <= bounds.width - bounds.margin) {
      left = clampInt(pointer.x, minX, maxX);
      flippedX = false;
    } else {
      const midX = (originX + bounds.width) / 2;
      flippedX = pointer.x > midX;
      left = clampInt(flippedX ? pointer.x - menuSize.width : pointer.x, minX, maxX);
    }
  } else if (pointer.x + menuSize.width <= bounds.width - bounds.margin) {
    left = clampInt(pointer.x, minX, maxX);
  } else if (pointer.x - menuSize.width >= minX) {
    left = Math.round(pointer.x - menuSize.width);
    flippedX = true;
  } else {
    const midX = (originX + bounds.width) / 2;
    flippedX = pointer.x > midX;
    left = clampInt(
      flippedX ? pointer.x - menuSize.width : pointer.x,
      minX,
      maxX,
    );
  }

  let top: number;
  let flippedY = false;
  if (pointer.y + menuSize.height <= bounds.height - bounds.margin) {
    top = clampInt(pointer.y, minY, maxY);
  } else if (pointer.y - menuSize.height >= minY) {
    top = Math.round(pointer.y - menuSize.height);
    flippedY = true;
  } else {
    const midY = (originY + bounds.height) / 2;
    flippedY = pointer.y > midY;
    top = clampInt(
      flippedY ? pointer.y - menuSize.height : pointer.y,
      minY,
      maxY,
    );
  }

  return {
    left,
    top,
    width: menuSize.width,
    height: menuSize.height,
    flippedX,
    flippedY,
  };
}

/**
 * Place an expanded submenu beside its parent menu item, preferring
 * `opts.preferredSide` (default `'right'`) and automatically flipping when
 * space is tight.
 */
export function placeContextSubmenu(
  parentItemRect: { left: number; top: number; width: number; height: number },
  submenuSize: BoxSize,
  bounds: ContextMenuBounds,
  gapPx = 2,
  topOffsetPx = 0,
  opts?: ContextMenuPlacementOptions,
): SubmenuPlacedRect {
  const originX = bounds.minX ?? 0;
  const originY = bounds.minY ?? 0;
  const minX = originX + bounds.margin;
  const minY = originY + bounds.margin;
  const maxX = bounds.width - bounds.margin - submenuSize.width;
  const maxY = bounds.height - bounds.margin - submenuSize.height;
  const preferredSide = opts?.preferredSide ?? 'right';

  const rightLeft = Math.round(
    parentItemRect.left + parentItemRect.width + gapPx,
  );
  const leftLeft = Math.round(parentItemRect.left - submenuSize.width - gapPx);

  const rightFits = rightLeft + submenuSize.width <= bounds.width - bounds.margin;
  const leftFits = leftLeft >= minX;

  let side: 'right' | 'left';
  let left: number;
  if (preferredSide === 'left') {
    if (leftFits) {
      side = 'left';
      left = clampInt(leftLeft, minX, maxX);
    } else if (rightFits) {
      side = 'right';
      left = clampInt(rightLeft, minX, maxX);
    } else {
      const spaceRight = bounds.width - (parentItemRect.left + parentItemRect.width);
      const spaceLeft = parentItemRect.left - originX;
      side = spaceLeft >= spaceRight ? 'left' : 'right';
      left = clampInt(side === 'left' ? leftLeft : rightLeft, minX, maxX);
    }
  } else if (rightFits) {
    side = 'right';
    left = clampInt(rightLeft, minX, maxX);
  } else if (leftFits) {
    side = 'left';
    left = clampInt(leftLeft, minX, maxX);
  } else {
    const spaceRight = bounds.width - (parentItemRect.left + parentItemRect.width);
    const spaceLeft = parentItemRect.left - originX;
    side = spaceLeft > spaceRight ? 'left' : 'right';
    left = clampInt(side === 'left' ? leftLeft : rightLeft, minX, maxX);
  }

  const top = clampInt(parentItemRect.top - topOffsetPx, minY, maxY);

  return {
    left,
    top,
    width: submenuSize.width,
    height: submenuSize.height,
    side,
  };
}

function findNextSelectableIndex(
  entries: readonly ContextMenuEntry[],
  from: number,
  step: 1 | -1,
): number {
  const len = entries.length;
  if (len === 0) return -1;
  const start = from < 0 || from >= len ? (step === 1 ? -1 : 0) : from;
  for (let offset = 1; offset <= len; offset++) {
    const idx = (start + step * offset + len * 2) % len;
    if (entries[idx].kind !== 'separator') {
      return idx;
    }
  }
  return -1;
}

function defaultSubIndex(item: ContextMenuSubmenuItem): number {
  if (item.children.length === 0) return -1;
  const checkedIdx = item.children.findIndex((c) => c.checked);
  return checkedIdx >= 0 ? checkedIdx : 0;
}

export function createInitialNavState(
  entries: readonly ContextMenuEntry[],
): ContextMenuNavState {
  return {
    activeIndex: findNextSelectableIndex(entries, -1, 1),
    openSubmenuIndex: null,
    subActiveIndex: -1,
  };
}

/**
 * Pure keyboard navigation reducer for the pixel context menu.
 * Supports ArrowUp/ArrowDown (skipping separators & wrapping), ArrowRight
 * (enter submenu), ArrowLeft (exit submenu), Enter/Space (confirm or open
 * submenu), and Escape (close).
 */
export function reduceContextMenuKey(
  entries: readonly ContextMenuEntry[],
  state: ContextMenuNavState,
  key: string,
): ContextMenuNavResult {
  if (key === 'Escape') {
    return {
      state: { ...state, openSubmenuIndex: null, subActiveIndex: -1 },
      close: true,
      handled: true,
    };
  }

  const inSubmenu =
    state.openSubmenuIndex !== null &&
    state.subActiveIndex >= 0 &&
    entries[state.openSubmenuIndex]?.kind === 'submenu';

  if (key === 'ArrowDown' || key === 'ArrowUp') {
    const step: 1 | -1 = key === 'ArrowDown' ? 1 : -1;
    if (inSubmenu) {
      const parent = entries[state.openSubmenuIndex!] as ContextMenuSubmenuItem;
      const count = parent.children.length;
      if (count === 0) {
        return { state, handled: true };
      }
      const nextSub = (state.subActiveIndex + step + count) % count;
      return {
        state: {
          activeIndex: state.openSubmenuIndex!,
          openSubmenuIndex: state.openSubmenuIndex,
          subActiveIndex: nextSub,
        },
        handled: true,
      };
    }

    const nextIdx = findNextSelectableIndex(entries, state.activeIndex, step);
    return {
      state: {
        activeIndex: nextIdx,
        openSubmenuIndex:
          state.openSubmenuIndex === nextIdx ? state.openSubmenuIndex : null,
        subActiveIndex: -1,
      },
      handled: true,
    };
  }

  if (key === 'ArrowRight') {
    if (inSubmenu) {
      return { state, handled: true };
    }
    const current = entries[state.activeIndex];
    if (current?.kind === 'submenu' && current.children.length > 0) {
      return {
        state: {
          activeIndex: state.activeIndex,
          openSubmenuIndex: state.activeIndex,
          subActiveIndex: defaultSubIndex(current),
        },
        handled: true,
      };
    }
    return { state, handled: true };
  }

  if (key === 'ArrowLeft') {
    if (state.openSubmenuIndex !== null) {
      return {
        state: {
          activeIndex: state.openSubmenuIndex,
          openSubmenuIndex: null,
          subActiveIndex: -1,
        },
        handled: true,
      };
    }
    return { state, handled: true };
  }

  if (key === 'Enter' || key === ' ') {
    if (inSubmenu) {
      const parent = entries[state.openSubmenuIndex!] as ContextMenuSubmenuItem;
      const child = parent.children[state.subActiveIndex];
      if (child) {
        return {
          state,
          triggerAction: child.action,
          close: true,
          handled: true,
        };
      }
      return { state, handled: true };
    }

    const current = entries[state.activeIndex];
    if (!current || current.kind === 'separator') {
      return { state, handled: true };
    }
    if (current.kind === 'submenu') {
      if (current.children.length === 0) {
        return { state, handled: true };
      }
      return {
        state: {
          activeIndex: state.activeIndex,
          openSubmenuIndex: state.activeIndex,
          subActiveIndex: defaultSubIndex(current),
        },
        handled: true,
      };
    }
    return {
      state,
      triggerAction: current.action,
      close: true,
      handled: true,
    };
  }

  return { state, handled: false };
}

/**
 * Self-drawn purple pixel-art context menu with hover/keyboard submenus,
 * automatic edge flip/clamping, and 2-frame pixel pop animation.
 */
export class PixelContextMenu {
  readonly element: HTMLDivElement;
  readonly menuEl: HTMLDivElement;
  readonly submenuEl: HTMLDivElement;

  private readonly callbacks: PixelContextMenuCallbacks;
  private entries: ContextMenuEntry[] = [];
  private nav: ContextMenuNavState = {
    activeIndex: -1,
    openSubmenuIndex: null,
    subActiveIndex: -1,
  };
  private itemButtons = new Map<number, HTMLButtonElement>();
  private subItemButtons: HTMLButtonElement[] = [];

  private _open = false;
  private _closing = false;
  private closeTimer: number | null = null;
  private lastBounds: ContextMenuBounds | null = null;
  private lastPointer: Point2D = { x: 0, y: 0 };
  private lastScale = 2;
  private lastPreferredSide: 'right' | 'left' = 'right';

  private readonly devPreview: boolean;

  constructor(callbacks: PixelContextMenuCallbacks, opts: { devPreview?: boolean } = {}) {
    this.callbacks = callbacks;
    this.devPreview = opts.devPreview ?? false;

    this.element = document.createElement('div');
    this.element.className = 'px-context-menu-layer';
    this.element.hidden = true;

    this.menuEl = document.createElement('div');
    this.menuEl.className = 'px-window px-context-menu px-interactive px-pop';
    this.menuEl.setAttribute('role', 'menu');
    this.menuEl.setAttribute('aria-label', '基米奈右键菜单');
    this.menuEl.tabIndex = -1;

    this.submenuEl = document.createElement('div');
    this.submenuEl.className =
      'px-window px-context-menu px-context-submenu px-interactive px-pop';
    this.submenuEl.setAttribute('role', 'menu');
    this.submenuEl.hidden = true;

    this.element.append(this.menuEl, this.submenuEl);

    window.addEventListener('keydown', this.handleWindowKeyDown, true);
  }

  get isOpen(): boolean {
    return this._open;
  }

  get isVisible(): boolean {
    return this._open || this._closing;
  }

  get currentEntries(): readonly ContextMenuEntry[] {
    return this.entries;
  }

  get navState(): Readonly<ContextMenuNavState> {
    return this.nav;
  }

  open(state: MenuState, pointer: Point2D): void {
    this.cancelCloseTimer();
    const wasOpen = this._open;
    this._open = true;
    this._closing = false;
    this.lastPointer = { x: pointer.x, y: pointer.y };
    this.entries = buildContextMenuModel(state, { devPreview: this.devPreview });
    this.nav = createInitialNavState(this.entries);

    this.element.hidden = false;
    this.menuEl.classList.remove('px-pop-out');
    this.submenuEl.classList.remove('px-pop-out');
    this.submenuEl.hidden = true;

    this.renderMainMenu();
    this.restartPopAnimation(this.menuEl);

    if (!wasOpen) {
      this.callbacks.onOpenChange(true);
    }
    this.callbacks.onLayoutChange();

    try {
      this.menuEl.focus({ preventScroll: true });
    } catch {
      // Ignore focus failures in headless/jsdom environments
    }
  }

  close(opts?: { immediate?: boolean }): void {
    if (!this._open && !this._closing) return;

    const wasOpen = this._open;
    this._open = false;
    this.nav = { activeIndex: -1, openSubmenuIndex: null, subActiveIndex: -1 };

    const reducedMotion =
      typeof document !== 'undefined' &&
      document.documentElement.dataset.reducedMotion === 'true';
    const immediate = Boolean(opts?.immediate) || reducedMotion;

    if (wasOpen) {
      this.callbacks.onOpenChange(false);
    }

    this.cancelCloseTimer();
    if (immediate) {
      this._closing = false;
      this.menuEl.classList.remove('px-pop-out');
      this.submenuEl.classList.remove('px-pop-out');
      this.submenuEl.hidden = true;
      this.element.hidden = true;
      this.callbacks.onLayoutChange();
      return;
    }

    this._closing = true;
    this.menuEl.classList.remove('px-pop');
    this.menuEl.classList.add('px-pop-out');
    if (!this.submenuEl.hidden) {
      this.submenuEl.classList.remove('px-pop');
      this.submenuEl.classList.add('px-pop-out');
    }

    this.closeTimer = window.setTimeout(() => {
      this.closeTimer = null;
      this._closing = false;
      this.menuEl.classList.remove('px-pop-out');
      this.submenuEl.classList.remove('px-pop-out');
      this.submenuEl.hidden = true;
      this.element.hidden = true;
      this.callbacks.onLayoutChange();
    }, POP_OUT_MS);
  }

  /**
   * Measure current rendered sizes (with sensible native-pixel fallbacks for jsdom).
   */
  measureSizes(scale: number): { main: BoxSize; maxSubmenu: BoxSize } {
    const mainW = this.menuEl.offsetWidth || 92 * scale;
    const mainH = this.menuEl.offsetHeight || 78 * scale;
    const subW =
      !this.submenuEl.hidden && this.submenuEl.offsetWidth > 0
        ? this.submenuEl.offsetWidth
        : 118 * scale;
    const subH =
      !this.submenuEl.hidden && this.submenuEl.offsetHeight > 0
        ? this.submenuEl.offsetHeight
        : 72 * scale;
    return {
      main: { width: mainW, height: mainH },
      maxSubmenu: { width: subW, height: subH },
    };
  }

  /**
   * Position the root menu (and any open submenu) inside `bounds` at `pointer`.
   */
  updateLayout(
    pointer: Point2D,
    bounds: ContextMenuBounds,
    scale: number,
    preferredSide: 'right' | 'left' = 'right',
  ): void {
    if (!this.isVisible) return;
    this.lastPointer = { x: pointer.x, y: pointer.y };
    this.lastBounds = bounds;
    this.lastScale = scale;
    this.lastPreferredSide = preferredSide;

    const { main } = this.measureSizes(scale);
    const placedMain = placeContextMenu(pointer, main, bounds, { preferredSide });
    this.menuEl.style.left = `${placedMain.left}px`;
    this.menuEl.style.top = `${placedMain.top}px`;
    this.menuEl.dataset.flippedX = String(placedMain.flippedX);
    this.menuEl.dataset.flippedY = String(placedMain.flippedY);

    if (this.nav.openSubmenuIndex !== null && !this.submenuEl.hidden) {
      this.positionSubmenu(placedMain, bounds, scale, placedMain.flippedX ? 'left' : 'right');
    }
  }

  /**
   * Programmatically open a submenu by top-level item id (useful for testing & verification).
   */
  openSubmenuById(id: string): boolean {
    if (!this._open) return false;
    const idx = this.entries.findIndex(
      (e) => e.kind === 'submenu' && e.id === id,
    );
    if (idx < 0) return false;
    const entry = this.entries[idx] as ContextMenuSubmenuItem;
    this.nav = {
      activeIndex: idx,
      openSubmenuIndex: idx,
      subActiveIndex: defaultSubIndex(entry),
    };
    this.syncSelectionDom();
    this.renderSubmenu(entry);
    if (this.lastBounds) {
      this.updateLayout(this.lastPointer, this.lastBounds, this.lastScale, this.lastPreferredSide);
    }
    return true;
  }

  dispose(): void {
    this.cancelCloseTimer();
    window.removeEventListener('keydown', this.handleWindowKeyDown, true);
  }

  private cancelCloseTimer(): void {
    if (this.closeTimer !== null) {
      window.clearTimeout(this.closeTimer);
      this.closeTimer = null;
    }
  }

  private restartPopAnimation(el: HTMLElement): void {
    el.classList.remove('px-pop');
    void el.offsetWidth;
    el.classList.add('px-pop');
  }

  private renderMainMenu(): void {
    this.menuEl.replaceChildren();
    this.itemButtons.clear();

    this.entries.forEach((entry, idx) => {
      if (entry.kind === 'separator') {
        const sep = document.createElement('div');
        sep.className = 'px-menu-sep';
        sep.setAttribute('role', 'separator');
        this.menuEl.appendChild(sep);
        return;
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'px-menu-item';
      btn.dataset.menuId = entry.id;
      btn.setAttribute('role', 'menuitem');

      if(entry.kind==='action' && entry.action==='toggleAutoStart'){
        btn.setAttribute('role','menuitemcheckbox');
        btn.setAttribute('aria-checked',String(entry.checked));
      }
      if (entry.kind === 'action' && entry.danger) {
        btn.classList.add('px-menu-item--danger');
      }
      if (entry.kind === 'submenu') {
        btn.setAttribute('aria-haspopup', 'menu');
        btn.setAttribute('aria-expanded', 'false');
      }

      if (entry.icon) {
        btn.appendChild(createPixelIcon(entry.icon, 'px-icon px-icon--menu'));
      }

      const label = document.createElement('span');
      label.className = 'px-menu-label';
      label.textContent = entry.label;
      btn.appendChild(label);

      if (entry.kind === 'submenu') {
        const arrow = createPixelIcon('chevronRight', 'px-icon px-icon--xs px-menu-arrow');
        btn.appendChild(arrow);
      }

      btn.addEventListener('pointerenter', () => {
        if (!this._open) return;
        if (entry.kind === 'submenu') {
          const changedSub = this.nav.openSubmenuIndex !== idx;
          this.nav = {
            activeIndex: idx,
            openSubmenuIndex: idx,
            subActiveIndex: -1,
          };
          this.syncSelectionDom();
          if (changedSub) {
            this.renderSubmenu(entry);
            if (this.lastBounds) {
              this.updateLayout(this.lastPointer, this.lastBounds, this.lastScale, this.lastPreferredSide);
            }
          }
        } else {
          this.nav = {
            activeIndex: idx,
            openSubmenuIndex: null,
            subActiveIndex: -1,
          };
          this.hideSubmenu();
          this.syncSelectionDom();
        }
      });

      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!this._open) return;
        if (entry.kind === 'submenu') {
          this.nav = {
            activeIndex: idx,
            openSubmenuIndex: idx,
            subActiveIndex: defaultSubIndex(entry),
          };
          this.renderSubmenu(entry);
          this.syncSelectionDom();
          if (this.lastBounds) {
            this.updateLayout(this.lastPointer, this.lastBounds, this.lastScale, this.lastPreferredSide);
          }
        } else {
          this.triggerAction(entry.action);
        }
      });

      this.itemButtons.set(idx, btn);
      this.menuEl.appendChild(btn);
    });

    this.syncSelectionDom();
  }

  private renderSubmenu(parent: ContextMenuSubmenuItem): void {
    this.submenuEl.style.maxHeight = parent.id === 'mainSession' ? '60vh' : '';
    this.submenuEl.style.overflowY = parent.id === 'mainSession' ? 'auto' : '';
    this.submenuEl.replaceChildren();
    this.subItemButtons = [];
    this.submenuEl.dataset.parentId = parent.id;
    this.submenuEl.setAttribute('aria-label', parent.label);

    if(parent.id==='mainSession' && parent.children.length===1){
      const hint=document.createElement('div');
      hint.className='px-menu-item';
      hint.textContent='先在桌面端会话里说句话';
      this.submenuEl.append(hint);
    }
    parent.children.forEach((child, subIdx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'px-menu-item px-menu-item--sub';
      btn.dataset.menuId = child.id;
      btn.dataset.checked = String(Boolean(child.checked));
      btn.setAttribute('role', 'menuitemradio');
      btn.setAttribute('aria-checked', String(Boolean(child.checked)));

      const checkSlot = document.createElement('span');
      checkSlot.className = 'px-menu-check';
      if (child.checked) {
        checkSlot.appendChild(createPixelIcon('check', 'px-icon px-icon--xs'));
      }
      btn.appendChild(checkSlot);

      const label = document.createElement('span');
      label.className = 'px-menu-label';
      label.textContent = child.label;
      btn.appendChild(label);

      btn.addEventListener('pointerenter', () => {
        if (!this._open) return;
        this.nav = {
          activeIndex: this.nav.openSubmenuIndex ?? this.nav.activeIndex,
          openSubmenuIndex: this.nav.openSubmenuIndex,
          subActiveIndex: subIdx,
        };
        this.syncSelectionDom();
      });

      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!this._open) return;
        this.triggerAction(child.action);
      });

      this.subItemButtons.push(btn);
      this.submenuEl.appendChild(btn);
    });

    this.submenuEl.hidden = false;
    this.restartPopAnimation(this.submenuEl);
    this.syncSelectionDom();
    // The selected submenu can be wider than the initial size estimate.
    this.callbacks.onLayoutChange();
  }

  private hideSubmenu(): void {
    this.submenuEl.hidden = true;
    this.submenuEl.replaceChildren();
    this.subItemButtons = [];
  }

  private positionSubmenu(
    placedMain: ContextMenuPlacedRect,
    bounds: ContextMenuBounds,
    scale: number,
    preferredSide: 'right' | 'left' = 'right',
  ): void {
    const idx = this.nav.openSubmenuIndex;
    if (idx === null) return;
    const parentBtn = this.itemButtons.get(idx);
    const itemTopOffset = parentBtn ? parentBtn.offsetTop : 2 * scale;
    const itemHeight = parentBtn ? parentBtn.offsetHeight : 16 * scale;

    const parentItemRect = {
      left: placedMain.left,
      top: placedMain.top + itemTopOffset,
      width: placedMain.width,
      height: itemHeight,
    };
    const submenuSize: BoxSize = {
      width: this.submenuEl.offsetWidth || 100 * scale,
      height: this.submenuEl.offsetHeight || 60 * scale,
    };

    const placedSub = placeContextSubmenu(
      parentItemRect,
      submenuSize,
      bounds,
      3 * scale,
      2 * scale,
      { preferredSide },
    );
    this.submenuEl.style.left = `${placedSub.left}px`;
    this.submenuEl.style.top = `${placedSub.top}px`;
    this.submenuEl.dataset.side = placedSub.side;
  }

  private syncSelectionDom(): void {
    for (const [idx, btn] of this.itemButtons.entries()) {
      const isActive = idx === this.nav.activeIndex;
      const isExpanded = idx === this.nav.openSubmenuIndex;
      btn.classList.toggle('px-menu-item--active', isActive);
      btn.classList.toggle('px-menu-item--expanded', isExpanded);
      if (btn.hasAttribute('aria-expanded')) {
        btn.setAttribute('aria-expanded', String(isExpanded));
      }
    }

    this.subItemButtons.forEach((btn, subIdx) => {
      btn.classList.toggle(
        'px-menu-item--active',
        subIdx === this.nav.subActiveIndex,
      );
    });
  }

  private triggerAction(action: ContextMenuAction): void {
    const immediate = action === 'hide' || action === 'quit';
    this.close({ immediate });
    this.callbacks.onAction(action);
  }

  private readonly handleWindowKeyDown = (e: KeyboardEvent): void => {
    if (!this._open) return;

    const prevSubIdx = this.nav.openSubmenuIndex;
    const res = reduceContextMenuKey(this.entries, this.nav, e.key);
    if (!res.handled) return;

    e.preventDefault();
    e.stopPropagation();

    if (res.triggerAction) {
      this.triggerAction(res.triggerAction);
      return;
    }
    if (res.close) {
      this.close();
      return;
    }

    this.nav = res.state;
    if (this.nav.openSubmenuIndex !== prevSubIdx) {
      if (this.nav.openSubmenuIndex === null) {
        this.hideSubmenu();
      } else {
        const entry = this.entries[this.nav.openSubmenuIndex];
        if (entry?.kind === 'submenu') {
          this.renderSubmenu(entry);
          if (this.lastBounds) {
            this.updateLayout(this.lastPointer, this.lastBounds, this.lastScale);
          }
        }
      }
    }
    this.syncSelectionDom();
  };
}
