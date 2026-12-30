import type { ChatterMode, LightingMode, MenuAction, ScreenWatch, Settings } from '../shared/types.js';

export function isChatter(value:unknown):value is ChatterMode {
  return value==='off' || value==='low' || value==='high';
}

export function isScreenWatch(value: unknown): value is ScreenWatch {
  return (
    value === 'peek' ||
    value === 'watch' ||
    value === 'summon' ||
    value === 'off'
  );
}

export function isLightingMode(value: unknown): value is LightingMode {
  return value === 'time' || value === 'mouse' || value === 'off';
}

export function isValidSoundVolume(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

export const CONFIRM_QUIT_CHANNEL = 'pet:confirm-quit';
export const QUIT_CONFIRMED_CHANNEL = 'pet:quit-confirmed';

export interface TrayQuitTarget {
  isVisible(): boolean;
  send(channel: string, ...args: unknown[]): void;
  quit(): void;
}

export function handleTrayQuit(target: TrayQuitTarget): void {
  if (target.isVisible()) {
    target.send(CONFIRM_QUIT_CHANNEL);
  } else {
    target.quit();
  }
}

export interface MenuActionHandlers {
  bindMain?(id: string | null): void;
  hide(): void;
  toggleVisible(): void;
  updateSettings(partial: Partial<Settings>): Settings;
  quit(): void;
}

export type ParsedMenuAction =
  | { kind: 'bindMain'; id: string | null }
  | { kind: 'hide' }
  | { kind: 'toggleVisible' }
  | { kind: 'setScale'; scale: 1 | 2 | 3 | 4 }
  | { kind: 'setChatter'; mode: ChatterMode }
  | { kind: 'setScreenWatch'; mode: ScreenWatch }
  | { kind: 'setLighting'; mode: LightingMode }
  | { kind: 'setSoundMuted'; muted: boolean }
  | { kind: 'setSoundVolume'; volume: number }
  | { kind: 'setActor3d'; enabled: boolean }
  | { kind: 'quit' };

export function parseMenuAction(action: string): ParsedMenuAction | null {
  if (action.startsWith('bindMain:')) return { kind: 'bindMain', id: action.slice('bindMain:'.length) || null };
  if (action === 'hide') {
    return { kind: 'hide' };
  }
  if (action === 'toggleVisible') {
    return { kind: 'toggleVisible' };
  }
  if (action === 'quit') {
    return { kind: 'quit' };
  }
  if (action.startsWith('setScale:')) {
    const raw = Number(action.slice('setScale:'.length));
    if (raw === 1 || raw === 2 || raw === 3 || raw === 4) {
      return { kind: 'setScale', scale: raw };
    }
    return null;
  }
  if (action.startsWith('setChatter:')) {
    const mode=action.slice('setChatter:'.length);
    return isChatter(mode)?{kind:'setChatter',mode}:null;
  }
  if (action.startsWith('setScreenWatch:')) {
    const mode = action.slice('setScreenWatch:'.length);
    if (isScreenWatch(mode)) {
      return { kind: 'setScreenWatch', mode };
    }
    return null;
  }
  if (action.startsWith('setLighting:')) {
    const mode = action.slice('setLighting:'.length);
    if (isLightingMode(mode)) {
      return { kind: 'setLighting', mode };
    }
    return null;
  }
  if (action.startsWith('setSoundMuted:')) {
    const raw = action.slice('setSoundMuted:'.length);
    if (raw === 'true' || raw === 'false') {
      return { kind: 'setSoundMuted', muted: raw === 'true' };
    }
    return null;
  }
  if (action.startsWith('setSoundVolume:')) {
    const rawStr = action.slice('setSoundVolume:'.length).trim();
    if (rawStr.length === 0) return null;
    const raw = Number(rawStr);
    if (isValidSoundVolume(raw)) {
      return { kind: 'setSoundVolume', volume: raw };
    }
    return null;
  }
  if (action.startsWith('setActor3d:')) {
    const raw = action.slice('setActor3d:'.length);
    if (raw === 'true' || raw === 'false') {
      return { kind: 'setActor3d', enabled: raw === 'true' };
    }
    return null;
  }
  return null;
}

/**
 * Shared menu action dispatcher used by both the native system tray menu
 * and the renderer-drawn pixel context menu IPC channel.
 */
export function dispatchMenuAction(
  action: MenuAction | 'toggleVisible' | string,
  handlers: MenuActionHandlers,
): boolean {
  const parsed = parseMenuAction(action);
  if (!parsed) return false;

  switch (parsed.kind) {
    case 'bindMain':
      handlers.bindMain?.(parsed.id);
      return !!handlers.bindMain;
    case 'hide':
      handlers.hide();
      return true;
    case 'toggleVisible':
      handlers.toggleVisible();
      return true;
    case 'setScale':
      handlers.updateSettings({ scale: parsed.scale });
      return true;
    case 'setChatter':
      handlers.updateSettings({ chatter: parsed.mode });
      return true;
    case 'setScreenWatch':
      handlers.updateSettings({ screenWatch: parsed.mode });
      return true;
    case 'setLighting':
      handlers.updateSettings({ lighting: parsed.mode });
      return true;
    case 'setSoundMuted':
      handlers.updateSettings({ soundMuted: parsed.muted });
      return true;
    case 'setSoundVolume':
      handlers.updateSettings({ soundVolume: parsed.volume });
      return true;
    case 'setActor3d':
      handlers.updateSettings({ actor3d: parsed.enabled });
      return true;
    case 'quit':
      handlers.quit();
      return true;
  }
}
