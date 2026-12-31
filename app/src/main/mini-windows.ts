import { BrowserWindow, screen } from 'electron';
import path from 'node:path';
import { MAX_MINIS } from '../shared/config.js';
import type { MiniInput, MiniState, MiniAttention } from '../shared/mini.js';
import type { CursorPosition as Point, SessionView, ProgressView } from '../shared/types.js';
import { miniBounds, miniSlots, stepMini } from './mini-layout.js';

interface Options {
  owner: BrowserWindow;
  root: string;
  anchor(): Point & {scale:number; reduced:boolean};
  read(id:string): Promise<ProgressView|null>;
  mark(id:string): void;
  look(view:SessionView): void;
  devUrl?:string;
  cursor?():Point;
}
interface Child {
  win:BrowserWindow;
  view:SessionView;
  slot:number;
  pos:Point;
  target:Point;
  ready:boolean;
  card:boolean;
  pressed:boolean;
  offset?:Point;
  drop?:{speed:number; settle?:number};
  retiring?:NodeJS.Timeout;
  autoClose?:NodeJS.Timeout;
  last?:string;
}

export class MiniWindows {
  private children = new Map<string,Child>();
  private shown: SessionView[] = [];
  private carried = false;
  private timer?:NodeJS.Timeout;
  private lastTick=0;
  private quiet=true;
  private suspended=false;
  private anchor?:ReturnType<Options['anchor']>;
  private readonly cursor:()=>Point;

  constructor(private opts:Options) {
    const {owner}=opts;
    this.cursor=opts.cursor ?? (()=>screen.getCursorScreenPoint());
    owner.on('move',this.reflow);
    owner.on('show',this.show);
    owner.on('hide',this.hide);
    owner.on('closed',this.dispose);
    owner.webContents.ipc.on('pet:carry',()=>this.carry(true));
    owner.webContents.ipc.on('pet:mini-card',(_,id:string|null,automatic?:boolean)=>{
      for (const c of this.children.values()) this.card(c,c.view.id===id,automatic);
    });
    screen.on('display-added',this.reflow);
    screen.on('display-removed',this.reflow);
    screen.on('display-metrics-changed',this.reflow);
  }

  visibleWindows(){
    return [...this.children.values()].map(c=>c.win).filter(w=>!w.isDestroyed() && w.isVisible());
  }

  private show=()=>{
    this.suspended=false;
    this.reflow();
    for(const c of this.children.values()) if(c.ready)c.win.showInactive();
  };
  private hide=()=>{
    this.suspended=true;
    this.carried=false;
    clearInterval(this.timer);
    this.timer=undefined;
    for(const c of this.children.values()){
      c.pressed=c.card=false;
      c.drop=c.offset=undefined;
      clearTimeout(c.autoClose);
      c.win.hide();
      this.ignore(c,true);
    }
    this.attention();
  };

  carry(active:boolean) {
    if(this.suspended)return;
    this.carried=active;
    if(active){
      for(const c of this.children.values()) this.card(c,false);
      this.stop();
    } else this.reflow();
  }

  sync(views:SessionView[]) {
    this.shown=views.slice(0,MAX_MINIS);
    for (const [id,c] of this.children) {
      const next=this.shown.find(v=>v.id===id);
      if(next){
        c.view=next;
        clearTimeout(c.retiring);
        c.retiring=undefined;
      }else if(!c.retiring){
        c.pressed=c.card=false;
        c.offset=undefined;
        this.ignore(c,true);
        clearTimeout(c.autoClose);
        c.retiring=setTimeout(()=>this.remove(c),1400);
        this.paint(c);
      }
    }
    this.attention();
    this.reflow();
  }

  reflow=()=>{
    if(this.suspended || this.opts.owner.isDestroyed() || (!this.shown.length && !this.children.size))return;
    if(!this.carried || !this.anchor)this.anchor=this.opts.anchor();
    const a=this.anchor;
    const area=screen.getDisplayNearestPoint({x:Math.round(a.x),y:Math.round(a.y-1)}).workArea;
    const targets=miniSlots(a.x,area,a.scale,this.shown.length);
    this.shown.forEach((view,i)=>{
      let c=this.children.get(view.id);
      if(!c && this.children.size<MAX_MINIS)c=this.create(view,i+1,targets[i]);
      if(!c)return;
      c.slot=i+1;
      c.target=targets[i];
      if(!c.pressed && !this.carried && a.reduced){
        c.drop=undefined;
        c.pos={...c.target};
      }
      this.paint(c);
    });
    this.start();
  };

  private create(view:SessionView,slot:number,target:Point):Child {
    const win=new BrowserWindow({show:false,frame:false,transparent:true,hasShadow:false,
      skipTaskbar:true,focusable:false,resizable:false,alwaysOnTop:true,backgroundColor:'#00000000',
      webPreferences:{contextIsolation:true,sandbox:true,nodeIntegration:false,
        preload:path.join(this.opts.root,'preload/mini.cjs')}});
    const c:Child={win,view,slot,pos:{...target},target,card:false,pressed:false,ready:false};
    this.children.set(view.id,c);
    win.setAlwaysOnTop(true,'screen-saver');
    this.ignore(c,true);
    // A mini never supplies a session ID or accesses the main preload.
    win.webContents.ipc.on('mini:input',(_,action:MiniInput)=>this.input(c,action));
    win.webContents.ipc.handle('mini:progress',()=>c.retiring?null:this.opts.read(c.view.id));
    win.on('closed',()=>{
      clearTimeout(c.retiring);
      clearTimeout(c.autoClose);
      this.children.delete(view.id);
      this.attention();
      if(c.retiring)this.reflow();
    });
    const load=this.opts.devUrl ? win.loadURL(new URL('mini.html',this.opts.devUrl).href)
      : win.loadFile(path.join(this.opts.root,'renderer/mini.html'));
    void load.catch(error=>{
      if(!win.isDestroyed()){
        console.error('[mini] renderer unavailable',error);
        win.destroy();
      }
    });
    return c;
  }

  private remove(c:Child) {
    if(c.retiring && !c.win.isDestroyed())c.win.destroy();
  }

  private ignore(c:Child,on:boolean) {
    if(on)c.win.setIgnoreMouseEvents(true,{forward:true});
    else c.win.setIgnoreMouseEvents(false);
  }

  private attention(change:Partial<MiniAttention>={}) {
    if(this.opts.owner.isDestroyed())return;
    const busy=[...this.children.values()].some(c=>c.pressed||c.card);
    if(this.quiet===!busy && !change.look && !change.rubbed)return;
    this.quiet=!busy;
    this.opts.owner.webContents.send('pet:mini-attention',{busy,...change});
  }

  private card(c:Child,open:boolean,automatic=false) {
    if(this.suspended || c.retiring)return;
    clearTimeout(c.autoClose);
    if(c.card===open)return;
    if(open){
      for(const other of this.children.values())if(other!==c)this.card(other,false);
      if(automatic)c.autoClose=setTimeout(()=>this.card(c,false),5000);
      else this.opts.mark(c.view.id);
      if(c.win.isVisible())c.win.moveTop();
    }
    c.card=open;
    this.paint(c);
    this.attention();
    if(!open)this.start();
  }

  private input(c:Child,action:MiniInput) {
    if(action==='ready'){
      c.ready=true;
      this.paint(c);
      if(this.opts.owner.isVisible())c.win.showInactive();
      return;
    }
    if(this.suspended)return;
    if(c.retiring){
      if(action==='left')this.remove(c);
      return;
    }
    switch(action){
      case 'over': this.ignore(c,false); break;
      case 'out': if(!c.pressed)this.ignore(c,true); break;
      case 'press': {
        c.pressed=true;
        this.ignore(c,false);
        this.attention();
        break;
      }
      case 'hold': {
        c.drop=undefined;
        this.card(c,false);
        const p=this.cursor();
        c.offset={x:c.pos.x-p.x,y:c.pos.y-p.y};
        this.attention({look:p,lifted:true});
        break;
      }
      case 'move': {
        if(!c.offset)return;
        const p=this.cursor();
        c.pos={x:p.x+c.offset.x,y:p.y+c.offset.y};
        this.paint(c);
        this.attention({look:p});
        break;
      }
      case 'rub': this.attention({rubbed:true}); break;
      case 'release':
      case 'drop':
        if(action==='drop' && c.offset && this.anchor){
          // Start at the visible feet, even when the cursor travelled past an edge.
          const {bounds}=miniBounds(c.pos,this.areaAt(c.pos),this.anchor.scale,false);
          c.pos={x:bounds.x+bounds.width/2,y:bounds.y+bounds.height};
          c.drop={speed:0};
        }
        c.pressed=false;
        c.offset=undefined;
        this.attention();
        this.reflow();
        break;
      case 'open': this.card(c,true); break;
      case 'close': this.card(c,false); break;
      case 'read': clearTimeout(c.autoClose); this.opts.mark(c.view.id); break;
      case 'look': this.card(c,false); this.opts.look(c.view); break;
    }
  }

  private areaAt(pos:Point){
    return screen.getDisplayNearestPoint({x:Math.round(pos.x),y:Math.round(pos.y-1)}).workArea;
  }

  private moving(c:Child){
    return !this.carried && !c.retiring && !c.pressed && !c.card &&
      (!!c.drop || c.pos.x!==c.target.x || c.pos.y!==c.target.y);
  }

  private paint(c:Child) {
    if(c.win.isDestroyed() || !this.anchor)return;
    const {scale,reduced}=this.anchor;
    const area=this.areaAt(c.pos);
    const {bounds,left,top}=miniBounds(c.pos,area,scale,c.card);
    const b=c.win.getBounds();
    if(b.x!==bounds.x || b.y!==bounds.y || b.width!==bounds.width || b.height!==bounds.height)c.win.setBounds(bounds);
    if(!c.ready)return;
    const state:MiniState={view:c.view,slot:c.slot,scale,reduced,left,top,card:c.card,leaving:!!c.retiring,
      drop:c.drop && (c.drop.settle===undefined?'fall':'land'),
      walking:!c.drop && this.moving(c)?(c.target.x<c.pos.x?-1:1):0};
    const key=JSON.stringify(state);
    if(c.last===key)return;
    c.last=key;
    c.win.webContents.send('mini:state',state);
  }

  private advance(c:Child,dt:number){
    const scale=this.anchor!.scale;
    if(c.drop){
      if(c.drop.settle!==undefined){
        c.drop.settle-=dt;
        if(c.drop.settle<=0)c.drop=undefined;
        return;
      }
      const area=this.areaAt(c.pos);
      const floor=area.y+area.height;
      const acceleration=1450*scale;
      c.pos.y=Math.min(floor,c.pos.y+(c.drop.speed+acceleration*dt/2)*dt);
      c.drop.speed+=acceleration*dt;
      if(c.pos.y===floor)c.drop.settle=.12;
      return;
    }
    // Walk on the local floor across side-by-side displays. Stacked displays
    // still need vertical travel to cross their shared horizontal edge.
    const dest=this.areaAt(c.target), here=this.areaAt(c.pos);
    const across=c.target.y===dest.y+dest.height &&
      (dest.x>=here.x+here.width || here.x>=dest.x+dest.width);
    const target=across?{x:c.target.x,y:c.pos.y}:c.target;
    const distance=Math.hypot(c.pos.x-target.x,c.pos.y-target.y);
    c.pos=stepMini(c.pos,target,dt*Math.max(100*scale,distance/1.3));
    if(across){
      const area=this.areaAt(c.pos);
      c.pos.y=area.y+area.height;
    }
  }

  private stop(){
    clearInterval(this.timer);
    this.timer=undefined;
    for(const c of this.children.values())this.paint(c);
  }
  private start(){
    if(this.suspended || this.timer || ![...this.children.values()].some(c=>this.moving(c)))return;
    this.lastTick=performance.now();
    this.timer=setInterval(()=>{
      const now=performance.now(),dt=Math.min(80,now-this.lastTick)/1000;
      this.lastTick=now;
      let moving=false;
      for(const c of this.children.values()){
        if(!this.moving(c))continue;
        this.advance(c,dt);
        this.paint(c);
        moving ||= this.moving(c);
      }
      if(!moving)this.stop();
    },33);
  }

  dispose=()=>{
    this.shown=[];
    clearInterval(this.timer);
    const {owner}=this.opts;
    owner.off('move',this.reflow);
    owner.off('show',this.show);
    owner.off('hide',this.hide);
    owner.off('closed',this.dispose);
    screen.off('display-added',this.reflow);
    screen.off('display-removed',this.reflow);
    screen.off('display-metrics-changed',this.reflow);
    for(const c of this.children.values()){
      clearTimeout(c.retiring);
      if(!c.win.isDestroyed())c.win.destroy();
    }
  };
}
