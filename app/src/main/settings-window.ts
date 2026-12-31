import {settingsBounds} from './settings-bounds.js';
import type {Rectangle} from 'electron';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {BrowserWindow,ipcMain,screen} from 'electron';
import {optionNames,type Reaction,type Change} from '../shared/preferences.js';
import type {MenuState} from '../shared/types.js';
import {voiceSettings} from '../shared/voice.js';

type Ports={
  pet():Rectangle;
  react:Reaction;
  read():MenuState;
  save(change:Change):void;
  auto():void;
  select(id:string|null):void;
  edit(id:string,nickname?:string):void;
};

export class SettingsWindow {
  private win?:BrowserWindow;

  constructor(private ports:Ports){
    ipcMain.handle('prefs:read',event=>event.sender===this.win?.webContents?ports.read():undefined);
    ipcMain.on('prefs:react',(event,action,name)=>{
      if(event.sender===this.win?.webContents && (action==='leave' && name==='' || (action==='click'||action==='hover') && optionNames.includes(name)))
        ports.react(action,name);
    });
    ipcMain.on('prefs:close',event=>{
      if(event.sender===this.win?.webContents)this.win?.close();
    });
    ipcMain.on('prefs:save',(event,change:Change)=>{
      if(event.sender!==this.win?.webContents || !change || typeof change!=='object')return;
      const {scale,toggleShortcut,soundMuted,soundVolume,screenWatch,chatter}=change;
      ports.save({scale,toggleShortcut,soundMuted,soundVolume,screenWatch,chatter,...voiceSettings(change)});
    });
    ipcMain.on('prefs:auto',event=>{
      if(event.sender===this.win?.webContents){ports.auto();this.refresh()}
    });
    ipcMain.on('prefs:select',(event,id)=>{
      if(event.sender===this.win?.webContents && (id===null || typeof id==='string'))ports.select(id);
    });
    ipcMain.on('prefs:edit',(event,id,title)=>{
      if(event.sender===this.win?.webContents && typeof id==='string')ports.edit(id,title);
    });
  }
  response(text:string){
    if(this.win && !this.win.isDestroyed())this.win.webContents.send('prefs:reaction',text);
  }
  refresh(){
    if(this.win && !this.win.isDestroyed())this.win.webContents.send('prefs:changed',this.ports.read());
  }
  open(){
    if(this.win && !this.win.isDestroyed()){
      if(this.win.isMinimized())this.win.restore();
      this.win.focus();
      return;
    }
    const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
    const pet=this.ports.pet();
    const {scaleFactor,workArea}=screen.getDisplayMatching(pet);
    const win=this.win=new BrowserWindow({
      title:'猫猫设置',...settingsBounds(workArea,scaleFactor,pet),resizable:false,maximizable:false,
      frame:false,show:false,autoHideMenuBar:true,
      webPreferences:{preload:path.join(root,'preload/settings.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false},
    });
    win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    win.webContents.on('will-navigate',event=>event.preventDefault());
    win.on('show',()=>this.ports.react('open',''));
    win.on('restore',()=>this.ports.react('open',''));
    win.on('minimize',()=>this.ports.react('close',''));
    win.once('closed',()=>{
      if(this.win===win){this.win=undefined;this.ports.react('close','')}
    });
    win.once('ready-to-show',()=>{if(!win.isDestroyed())win.show()});
    const dev=process.env.ELECTRON_RENDERER_URL;
    if(dev)void win.loadURL(new URL('settings.html',dev).href);
    else void win.loadFile(path.join(root,'renderer/settings.html'));
  }
}
