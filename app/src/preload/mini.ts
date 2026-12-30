import { contextBridge, ipcRenderer } from 'electron';
import type { MiniPort } from '../shared/mini.js';

const port: MiniPort = {
  send: action => ipcRenderer.send('mini:input',action),
  onState: receive => ipcRenderer.on('mini:state',(_,state)=>receive(state)),
  progress: () => ipcRenderer.invoke('mini:progress'),
};
contextBridge.exposeInMainWorld('mini',port);
