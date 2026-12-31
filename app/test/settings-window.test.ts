import {EventEmitter} from 'node:events';
import {it,expect,vi} from 'vitest';
import {settingsBounds} from '../src/main/settings-bounds.js';
import {SettingsWindow} from '../src/main/settings-window.js';
import {MenuReaction} from '../src/renderer/stage/menu-reaction.js';
import {menuDot} from '../src/renderer/ui/context-menu.js';

const area={x:-1536,y:-120,width:1536,height:810};
const pet={x:-380,y:390,width:200,height:300};
const ipc=new EventEmitter();
class Win extends EventEmitter {
  static opened:Win[]=[];
  webContents=Object.assign(new EventEmitter(),{send:vi.fn(),setWindowOpenHandler:vi.fn()});
  focus=vi.fn();
  loadFile=vi.fn();
  show=()=>this.emit('show');
  isMinimized=()=>false;
  isDestroyed=()=>false;
  close=()=>this.emit('closed');
  constructor(public options:object){super();Win.opened.push(this)}
}
vi.mock('electron',()=>({
  get ipcMain(){return Object.assign(ipc,{handle:vi.fn()})},
  get BrowserWindow(){return Win},
  screen:{getDisplayMatching:()=>({scaleFactor:1.25,workArea:area})},
}));

it('creates a single lazy isolated window, validates senders and destroys on close',()=>{
  const ports={read:vi.fn(),save:vi.fn(),auto:vi.fn(),edit:vi.fn(),select:vi.fn(),react:vi.fn(),pet:()=>pet};
  const prefs=new SettingsWindow(ports);
  prefs.refresh();
  expect(ports.read).not.toHaveBeenCalled();
  expect(Win.opened).toHaveLength(0);
  prefs.open();
  const w=Win.opened[0];
  w.emit('ready-to-show');
  expect(w.options).toMatchObject({frame:false,show:false,webPreferences:{nodeIntegration:false,sandbox:true,contextIsolation:true}});
  expect(ports.react).toHaveBeenCalledWith('open','');
  prefs.open();
  expect(w.focus).toHaveBeenCalledOnce();
  expect(Win.opened).toHaveLength(1);
  ipc.emit('prefs:save',{sender:{}},{soundVolume:.8});
  expect(ports.save).not.toHaveBeenCalled();
  const sender=w.webContents;
  ipc.emit('prefs:save',{sender},{voice:'chime',purrVolume:8,position:{x:1,y:1}});
  expect(ports.save.mock.calls[0][0]).toMatchObject({voice:'chime'});
  expect(ports.save.mock.calls[0][0]).not.toHaveProperty('position');
  expect(ports.save.mock.calls[0][0]).not.toHaveProperty('purrVolume');
  ipc.emit('prefs:react',{sender},'click','private nickname');
  expect(ports.react).toHaveBeenCalledOnce();
  ipc.emit('prefs:close',{sender});
  expect(ports.react).toHaveBeenLastCalledWith('close','');
  prefs.open();
  expect(Win.opened).toHaveLength(2);
});

it('places the window alongside the actor and fits the menu at 100–200% DPI',()=>{
  const narrow=settingsBounds({x:0,y:0,width:700,height:900},1,{x:200,y:500,width:280,height:350});
  expect(narrow.y+narrow.height).toBeLessThan(500);
  for(const dpi of [1,1.25,1.5,1.75,2])for(const scale of [1,2,3,4]){
    for(const x of [-1520,-998,-300]){
      const r=settingsBounds(area,dpi,{...pet,x});
      expect(r.x>=area.x && r.x+r.width<=0 && r.y>=area.y && r.y+r.height<=690).toBe(true);
      expect(r.x>=x+pet.width || r.x+r.width<=x).toBe(true);
    }
    for(const size of [area,{width:960,height:510}]){
      const dot=menuDot(scale,dpi,size);
      expect(dot*dpi).toBeCloseTo(Math.round(dot*dpi));
      expect(190*dot+10*scale).toBeLessThanOrEqual(size.height);
      expect(316*dot+16*scale).toBeLessThanOrEqual(size.width);
    }
  }
});

it('waits before reacting, cancels fast passes, and clears narration during higher priority actions',()=>{
  const notify=vi.fn();
  const r=new MenuReaction(notify);
  r.event('open','',0);
  r.event('hover','chatty',1);
  r.event('leave','',100);
  expect(r.sample(260,true,false)?.face).toBeUndefined();
  for(const [name,face] of Object.entries({eyes:'shut',blind:'shut',chatHistory:'shy',remove:'sulk',quit:'sulk',
    mute:'annoyed',quiet:'annoyed',chatty:'happy'})){
    r.event('hover',name,300);
    expect(r.sample(499,true,false)?.face).toBeUndefined();
    expect(r.sample(500,true,false)?.face).toBe(face);
    expect(r.sample(501,false,false)?.face).toBeUndefined();
    expect(notify).toHaveBeenLastCalledWith('');
    r.event('leave','',502);
    expect(r.sample(503,true,false)?.face).toBeUndefined();
  }
  r.event('click','preview',600);
  expect(r.sample(720,true,false)?.speech).toBeDefined();
  expect(r.sample(2100,true,false)?.speech).toBeUndefined();
  r.event('close','',2200);
  expect(r.settings).toBe(false);
});
