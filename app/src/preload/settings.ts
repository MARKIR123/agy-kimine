import {contextBridge,ipcRenderer} from 'electron';
import type {SettingsApi} from '../shared/preferences.js';

const api:SettingsApi={
  onReaction:cb=>{ipcRenderer.on('prefs:reaction',(_,text)=>cb(text))},
  react:(action,name)=>ipcRenderer.send('prefs:react',action,name),
  read:()=>ipcRenderer.invoke('prefs:read'),
  save:change=>ipcRenderer.send('prefs:save',change),
  autoStart:()=>ipcRenderer.send('prefs:auto'),
  select:id=>ipcRenderer.send('prefs:select',id),
  edit:(id,nickname)=>ipcRenderer.send('prefs:edit',id,nickname),
  close:()=>ipcRenderer.send('prefs:close'),
  onChange:cb=>ipcRenderer.on('prefs:changed',(_,state)=>cb(state)),
};
contextBridge.exposeInMainWorld('prefs',api);
