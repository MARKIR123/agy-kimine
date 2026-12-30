import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import type { BrowserWindow } from 'electron';
import { MiniWindows } from '../src/main/mini-windows.js';
import { MAX_MINIS } from '../src/shared/config.js';

const windows = new Set<FakeWindow>();
class FakeWindow extends EventEmitter {
  webContents = { ipc:Object.assign(new EventEmitter(),{handle:vi.fn()}), send:vi.fn() };
  visible=false;
  bounds={x:0,y:0,width:0,height:0};
  setAlwaysOnTop=vi.fn();
  setIgnoreMouseEvents=vi.fn();
  getBounds=()=>this.bounds;
  setBounds=(b:typeof this.bounds)=>{this.bounds=b};
  loadFile=async()=>{};
  isDestroyed=()=>!windows.has(this);
  showInactive=()=>{this.visible=true};
  isVisible=()=>this.visible;
  hide=()=>{this.visible=false};
  moveTop=vi.fn();
  destroy(){windows.delete(this);this.emit('closed')}
  input(action:string){this.webContents.ipc.emit('mini:input',{},action)}
  constructor(){super();windows.add(this)}
}

vi.mock('electron',async()=>{
  const {EventEmitter}=await import('node:events');
  return {
    get BrowserWindow(){return FakeWindow},
    screen:Object.assign(new EventEmitter(),{
      getDisplayNearestPoint:({x,y}:{x:number;y:number})=>({workArea:{
        x:x<0?-1600:0,y:y<0?-800:0,width:1600,height:x<0?900:800,
      }}),
    }),
  };
});

const views=Array.from({length:10},(_,i)=>({
  id:'sub-'+i,parentId:'main',source:'desktop' as const,title:'test',status:'working' as const,
  label:'',startedAt:0,updatedAt:0,unread:false,
}));
let manager: MiniWindows;
function setup(){
  vi.useFakeTimers();
  const owner=new FakeWindow();
  owner.showInactive();
  const anchor={x:400,y:800,scale:2,reduced:false};
  const cursor={x:552,y:720};
  const read=vi.fn(async()=>null);
  const mark=vi.fn();
  manager=new MiniWindows({owner:owner as unknown as BrowserWindow,root:'fake',anchor:()=>({...anchor}),
    cursor:()=>cursor,read,mark,look:vi.fn()});
  const children=()=>[...windows].filter(w=>w!==owner);
  return {owner,anchor,children,mark,read,cursor};
}
afterEach(()=>{manager.dispose();windows.clear();vi.useRealTimers()});

it('caps the pool through replacement, reuses IDs and disposes after goodbye',()=>{
  const {children,owner}=setup();
  manager.sync(views);
  const before=children();
  expect(before).toHaveLength(MAX_MINIS);
  for(const w of before)w.input('ready');
  manager.sync(views.slice(1));
  expect(children()).toHaveLength(MAX_MINIS);
  before[0].input('left');
  expect(children()).toHaveLength(MAX_MINIS);
  expect(children()[0]).toBe(before[1]);
  manager.sync([]);
  vi.advanceTimersByTime(1500);
  expect(children()).toHaveLength(0);
  expect(owner.isDestroyed()).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});

it('freezes visible windows while carrying, then settles across displays without an idle timer',()=>{
  const {children,owner,anchor}=setup();
  manager.sync(views.slice(0,2));
  const cats=children();
  for(const w of cats)w.input('ready');
  const start=cats.map(w=>w.bounds);
  owner.webContents.ipc.emit('pet:carry',{});
  anchor.x=-600;
  anchor.y=900;
  owner.emit('move');
  vi.advanceTimersByTime(1000);
  expect(cats.map(w=>w.bounds)).toEqual(start);
  expect(cats.every(w=>w.visible)).toBe(true);
  manager.carry(false);
  vi.advanceTimersByTime(8000);
  expect(cats.every(w=>w.bounds.x<0 && w.bounds.y+w.bounds.height===900)).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
  owner.emit('hide');
  expect(cats.every(w=>!w.visible)).toBe(true);
  owner.emit('show');
  expect(cats.every(w=>w.visible)).toBe(true);
  manager.dispose();
  expect(children()).toHaveLength(0);
});

it('routes input and card progress by the sending window, and closes passive reports',async()=>{
  const {owner,children,mark,read}=setup();
  manager.sync(views.slice(0,2));
  const [first,second]=children();
  for(const w of children())w.input('ready');
  second.input('over');
  expect(second.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false);
  second.input('out');
  expect(second.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true,{forward:true});
  expect(first.setIgnoreMouseEvents).toHaveBeenCalledTimes(1);
  owner.webContents.ipc.emit('pet:mini-card',{},views[0].id,true);
  expect(first.bounds.width).toBeGreaterThan(second.bounds.width);
  expect(mark).not.toHaveBeenCalled();
  vi.advanceTimersByTime(5000);
  expect(first.bounds.width).toBe(second.bounds.width);
  second.input('open');
  expect(mark).toHaveBeenCalledWith(views[1].id);
  const handler=second.webContents.ipc.handle.mock.calls[0][1];
  await handler({},views[0].id);
  expect(read).toHaveBeenCalledWith(views[1].id);
});

function dropFromAir(){
  const {cursor,children,anchor}=setup();
  manager.sync(views.slice(0,1));
  const [w]=children();
  w.input('ready');
  const start=w.bounds;
  w.input('press');
  w.input('hold');
  cursor.x+=250;
  cursor.y-=450;
  w.input('move');
  w.input('drop');
  const state=()=>w.webContents.send.mock.calls.at(-1)![1];
  return {w,start,state,anchor,cursor};
}

it('accelerates vertically, rests on the floor, then walks home',()=>{
  const {w,start,state}=dropFromAir();
  const air=w.bounds;
  expect(state()).toMatchObject({drop:'fall',walking:0});
  vi.advanceTimersByTime(165);
  const first=w.bounds;
  vi.advanceTimersByTime(165);
  expect(w.bounds.x).toBe(air.x);
  expect(w.bounds.y-first.y).toBeGreaterThan(first.y-air.y);
  expect(first.y).toBeGreaterThan(air.y);
  vi.advanceTimersByTime(264);
  expect(state()).toMatchObject({drop:'land',walking:0});
  expect(w.bounds).toEqual({...air,y:start.y});
  vi.advanceTimersByTime(66);
  expect(w.bounds.x).toBe(air.x);
  vi.advanceTimersByTime(100);
  expect(state().walking).toBe(-1);
  expect(w.bounds.x).toBeLessThan(air.x);
  expect(w.bounds.y).toBe(start.y);
  vi.advanceTimersByTime(2000);
  expect(w.bounds).toEqual(start);
  expect(vi.getTimerCount()).toBe(0);
});

it('can catch a falling mini, freeze while the owner is carried, and skip motion on request',()=>{
  const {w,start,state,anchor,cursor}=dropFromAir();
  vi.advanceTimersByTime(264);
  w.input('press');
  w.input('hold');
  const caught=w.bounds;
  vi.advanceTimersByTime(1000);
  expect(w.bounds).toEqual(caught);
  cursor.x+=70;
  w.input('move');
  w.input('drop');
  vi.advanceTimersByTime(66);
  expect(w.bounds.x).toBe(caught.x+70);
  expect(w.bounds.y-caught.y).toBeLessThan(10);
  manager.carry(true);
  const frozen=w.bounds;
  vi.advanceTimersByTime(1000);
  expect(w.bounds).toEqual(frozen);
  anchor.reduced=true;
  manager.carry(false);
  expect(w.bounds).toEqual(start);
  expect(state().drop).toBeUndefined();
  expect(vi.getTimerCount()).toBe(0);
});

it('can rejoin an owner on the display directly above',()=>{
  const {anchor,children}=setup();
  manager.sync(views.slice(0,1));
  const [w]=children();
  anchor.y=0;
  manager.reflow();
  vi.advanceTimersByTime(8000);
  expect(w.bounds.y+w.bounds.height).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});
