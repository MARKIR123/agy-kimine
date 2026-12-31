import { TOGGLE_SHORTCUT } from './config.js';

export const shortcuts=[TOGGLE_SHORTCUT,'Ctrl+Alt+H','Alt+`','off'] as const;
export type ToggleShortcut=typeof shortcuts[number];
export interface ShortcutState {
  toggleShortcut?:ToggleShortcut;
  shortcutTaken?:boolean;
}

export function isShortcut(value:unknown):value is ToggleShortcut {
  return shortcuts.some(key=>key===value);
}

export function toggleLabel(state:ShortcutState,visible=true){
  const action=visible?'隐藏基米奈':'显示基米奈';
  const key=state.toggleShortcut;
  return key && key!=='off' && !state.shortcutTaken ? action+'  '+key : action;
}

export function shortcutOptions(state:ShortcutState){
  return shortcuts.map(key=>{
    const checked=key===(state.toggleShortcut??TOGGLE_SHORTCUT);
    const label=key==='off'?'关闭':key+(checked && state.shortcutTaken?'（被占用）':'');
    return {key,label,checked,action:`setShortcut:${key}` as const};
  });
}
