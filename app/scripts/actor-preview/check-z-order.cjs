// Run from app/ after building. No single-instance lock, server, real sessions or pet profile.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
if(!process.versions.electron){
  const tmp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'pet-order-'));
  const bundle=fs.mkdtempDisposableSync(path.resolve('out/z-order-'));
  const entry=path.join(bundle.path,'entry.mjs');
  fs.writeFileSync(entry,"export {createPetWindow} from '../../src/main/window.ts';export {foregroundProbe} from '../../src/main/screen-context.ts';");
  // Do not activate test windows to displace a real foreground video/game.
  // Only the foreground bounds check uses our own HWND. The Z list, topmost
  // flags, full-monitor blocker, visibility and repair remain real Win32 calls.
  const desktop={name:'isolated-foreground',transform(code,id){
    if(!id.endsWith('z-order.ts'))return;
    return code.replace('IntPtr fg=GetForegroundWindow();','IntPtr fg=new IntPtr(long.Parse(args[2]));');
  }};
  require('rolldown').build({input:entry,platform:'node',external:['electron'],
    plugins:process.argv.includes('--cpu')?[]:[desktop],
    output:{file:path.join(bundle.path,'window.mjs'),format:'esm'}}).then(()=>{
    require('node:child_process').execFileSync(require('electron'),
      [__filename,tmp.path,'--user-data-dir='+tmp.path,bundle.path,...process.argv.slice(2)],
      {stdio:'inherit',windowsHide:true,timeout:55000});
  }).finally(()=>{tmp.remove();bundle.remove()});
  return;
}
const {app,BrowserWindow,ipcMain,screen,globalShortcut}=require('electron');
app.setPath('userData',process.argv[2]);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function run(){
  const {createPetWindow,foregroundProbe}=await import(require('node:url').pathToFileURL(path.join(process.argv[4],'window.mjs')));
  const settings={scale:2,screenWatch:'off',soundMuted:true,chatter:'off',position:{x:420,y:460,displayId:screen.getPrimaryDisplay().id}};
  fs.writeFileSync(path.join(process.argv[2],'settings.json'),JSON.stringify(settings));
  const occupied=!process.argv.includes('--cpu') && globalShortcut.register('Ctrl+Alt+N',()=>{});
  const pet=createPetWindow({markRead(){},readProgress:async()=>null,onQuit(){}});
  const win=pet.window,wc=win.webContents,js=code=>wc.executeJavaScript(code);
  if(process.argv.includes('--cpu'))wc.once('dom-ready',()=>void js(`
    Math.random=()=>.91;
    window.actions=new Set();
    new MutationObserver(()=>actions.add(stage.dataset.bigAnim)).observe(stage,{attributes:true,attributeFilter:['data-big-anim']});
    true`));
  const sessions={aggregate:'idle',shown:[],all:[],overflow:0,main:{bound:{conversationId:'fake',title:'测试',boundAt:1},online:true,delivery:'idle'}};
  for(const [name,get] of Object.entries({'get-settings':pet.getSettings,'get-sessions':()=>sessions,
    'get-menu-state':pet.getMenuState,'load-temper':()=>null,'work-area':pet.getWorkArea,'walk-state':pet.getWalkState,
    'get-chat-history':()=>[],'walk-to':(_,x,speed,nest)=>pet.walkTo(x,speed,nest)}))ipcMain.handle('pet:'+name,get);
  for(const [name,fn] of Object.entries({'set-stage-size':pet.setStageSize,'walk-cancel':pet.cancelWalk,
    'set-interactive':pet.setInteractive,'set-focusable':()=>{},'menu-action':pet.menuAction,
    'hide':pet.hide,'drag-end':pet.dragEnd,'move-window-to':pet.moveWindowTo}))ipcMain.on('pet:'+name,(_, ...args)=>fn(...args));
  wc.on('console-message',e=>{if(e.level==='error')console.error(e.message)});
  try{
    await new Promise(r=>wc.once('did-finish-load',r));
    await js(`(async()=>{for(let i=0;i<200;i++){if(stage.dataset.bigMode==='actor3d')return;await new Promise(r=>setTimeout(r,50))}throw Error('3D unavailable')})()`);
    if(process.argv.includes('--cpu')){
      const cpu=async label=>{
        const values=()=>app.getAppMetrics().map(p=>[p.pid,p.cpu.cumulativeCPUUsage]);
        const before=new Map(values()),start=performance.now();
        await wait(label==='idle'?6000:8000);
        const result=values().map(([pid,sum])=>[pid,100000*(sum-(before.get(pid)??sum))/(performance.now()-start)]);
        const byId=new Map(result);
        console.log(label,{main:byId.get(process.pid),renderer:byId.get(wc.getOSProcessId()),
          total:result.reduce((v,row)=>v+row[1],0)});
      };
      await wait(2800);
      await js("actions.clear();true");
      await cpu('idle');
      console.log('animations',await js('[...actions]'));
      await js(`window.drawCalls=0;const proto=CanvasRenderingContext2D.prototype,clear=proto.clearRect;
        proto.clearRect=function(...args){if(this.canvas===stage)window.drawCalls++;return clear.apply(this,args)};true`);
      pet.hide();
      await wait(800);
      const prev=await js('window.drawCalls');
      await cpu('hidden');
      const hiddenDraws=(await js('window.drawCalls'))-prev;
      console.log({hiddenDraws});
      assert.equal(hiddenDraws,0);
      return;
    }
    const {powerMonitor}=require('electron');
    const ids=group=>group.map(w=>w.getNativeWindowHandle().readUInt32LE().toString());
    const check=(...group)=>foregroundProbe.order(ids(group),false);
    const until=async(fn,timeout=1250)=>{
      const start=performance.now();
      do{if(await fn())return Math.round(performance.now()-start);await wait(35)}while(performance.now()-start<timeout);
      throw Error('timeout '+fn+' ('+await check(win)+')');
    };
    const ready=await check(win);
    console.log('order probe',ready);
    assert.equal(ready,'clear');
    assert.equal(pet.getSettings().shortcutTaken,true);
    assert.equal(await js("document.querySelectorAll('.px-hoverbar-btn')[2].title"),'隐藏基米奈');
    const keys=['Ctrl+Alt+H','Alt+`'];
    const available=keys.filter(key=>!pet.updateSettings({toggleShortcut:key}).shortcutTaken);
    console.log('available choices',available);
    const alternate=available.at(-1);
    if(alternate)pet.updateSettings({toggleShortcut:alternate});
    assert.ok(alternate);
    assert.equal(JSON.parse(fs.readFileSync(path.join(process.argv[2],'settings.json'))).toggleShortcut,alternate);
    await wait(120);
    assert.ok((await js("document.querySelectorAll('.px-hoverbar-btn')[2].title")).includes(alternate));
    console.log('shortcut conflict + switch',alternate);
    const view={id:'child',parentId:'fake',title:'测试',status:'working',source:'desktop',updatedAt:1,label:'整理中',unread:false};
    pet.syncMinis([view]);
    const mini=BrowserWindow.getAllWindows().find(w=>w!==win);
    await until(()=>mini.isVisible(),5000);
    const bounds=win.getBounds(),mb=mini.getBounds();
    const left=Math.min(bounds.x,mb.x),top=Math.min(bounds.y,mb.y);
    const area={x:left,y:top,width:Math.max(bounds.x+bounds.width,mb.x+mb.width)-left,
      height:Math.max(bounds.y+bounds.height,mb.y+mb.height)-top};
    const blocker=new BrowserWindow({...area,frame:false,opacity:.06,show:false,skipTaskbar:true});
    const raise=()=>blocker.setAlwaysOnTop(true,'screen-saver');
    blocker.showInactive();
    raise();
    const [other]=ids([blocker]);
    console.log('later window',other,await check(win,mini),win.isAlwaysOnTop(),mini.isAlwaysOnTop());
    const foreground=BrowserWindow.getFocusedWindow();
    const restored=await until(async()=>await check(win,mini)==='clear');
    assert.equal(BrowserWindow.getFocusedWindow(),foreground);
    console.log('recovered without activation',restored,'ms');
    blocker.hide();
    win.setAlwaysOnTop(false);
    console.log('forced flag loss',await check(win,mini));
    console.log('flag recovery',await until(async()=>await check(win,mini)==='clear'));
    blocker.setBounds(screen.getPrimaryDisplay().bounds);
    blocker.showInactive();raise();
    await wait(1000);
    assert.equal(await check(win,mini),'fullscreen');
    blocker.setBounds(area);raise();
    screen.emit('display-metrics-changed',{},screen.getPrimaryDisplay(),['workArea']);
    await until(async()=>await check(win,mini)==='clear');
    powerMonitor.emit('resume');
    for(let i=0;i<6;i++){raise();await wait(210)}
    await wait(850);
    assert.equal(await check(win,mini),other,'kept fighting a persistent window');
    console.log('fullscreen, display event, resume, contention OK');
    blocker.destroy();
    await until(async()=>await check(win,mini)==='clear');
    await js(`window.hitCat=()=>{
      const el=document.querySelector('#stage'),w=el.width,h=el.height;
      const a=el.getContext('2d').getImageData(0,0,w,h).data;
      for(let y=Math.floor(h/2);y<h;y++)for(let x=Math.floor(w/2);x<w;x++)
        if(a[4*(y*w+x)+3]>160){
          const rect=el.getBoundingClientRect();
          return {clientX:rect.x+x*el.clientWidth/w,clientY:rect.y+y*el.clientHeight/h,bubbles:true};
        }
      throw Error('missing cat');
    };true`);
    let carrying=false;
    wc.ipc.once('pet:carry',()=>carrying=true);
    await js(`(()=>{
      const p=hitCat();
      const send=(type,x)=>stage.dispatchEvent(new PointerEvent(type,{...p,button:1,buttons:4,pointerId:21,screenX:x,screenY:650}));
      send('pointerdown',720);
      send('pointermove',755);
    })()`);
    await until(()=>carrying);
    await wait(120);
    pet.hide();
    await wait(250);
    pet.show();
    await wait(450);
    const pos=pet.getWorkArea();
    await js(`stage.dispatchEvent(new PointerEvent('pointermove',{...hitCat(),pointerId:21,screenX:850,screenY:500}))`);
    await wait(250);
    assert.equal(pet.getWorkArea().x,pos.x);
    assert.equal(pet.getWorkArea().y,pos.y);
    assert.equal(await js('stage.dataset.sleepPhase'),'awake');
    console.log('grab cancellation OK');
    await js("document.querySelector('.px-hoverbar-btn').click();document.querySelector('.px-text-input').value='保留草稿'");
    const walk=pet.walkTo(pet.getWorkArea().x+50,40);
    pet.hide();
    assert.equal(await walk,'cancelled');
    assert.ok(!win.isVisible() && !mini.isVisible() && wc.isAudioMuted());
    await wait(900);
    assert.ok(!win.isVisible() && !mini.isVisible());
    pet.show();
    await wait(350);
    assert.ok(!win.isFocused() && win.isVisible() && mini.isVisible());
    assert.equal(await js("document.querySelector('.px-text-input').value"),'保留草稿');
    assert.ok(await js("document.querySelector('.px-input-bubble').hidden"));
    assert.equal(await check(win,mini),'clear');
    for(const text of ['第一条','第二条'])wc.send('pet:main-bubble',{kind:'reply',text,unread:true});
    const speech=text=>js("document.querySelector('.px-speech-bubble:not([hidden])')?.textContent.includes('"+text+"')");
    await until(()=>speech('第一条'),3000);
    await until(()=>speech('第二条'),8500);
    console.log('hide, walk, draft, mini, unread FIFO OK');
    pet.menuAction('setShortcut:off');
    assert.equal(globalShortcut.isRegistered(alternate),false);
    if(occupied)globalShortcut.unregister('Ctrl+Alt+N');
    pet.menuAction('setShortcut:Ctrl+Alt+N');
    console.log('default',pet.getMenuState().shortcutTaken?'taken':'available');
    await wait(400);
    await js(`stage.dispatchEvent(new MouseEvent('contextmenu',hitCat()))`);
    await wait(450);
    await js(`document.querySelector('[data-menu-id="shortcut"]').dispatchEvent(new PointerEvent('pointerenter'))`);
    await wait(400);
    const rect=await js(`(()=>{
      const a=document.querySelector('.px-context-menu').getBoundingClientRect();
      const b=document.querySelector('.px-context-submenu').getBoundingClientRect();
      const hide=document.querySelector('[data-menu-id="hide"]');
      if(!a.height || !b.height || hide.scrollWidth>hide.clientWidth+1)throw Error('menu hidden or clipped '+JSON.stringify([a,b,hide.clientWidth,hide.scrollWidth]));
      const x=Math.max(0,Math.floor(Math.min(a.x,b.x))-4),y=Math.max(0,Math.floor(Math.min(a.y,b.y))-4);
      return {x,y,width:Math.ceil(Math.max(a.right,b.right))-x+5,height:Math.ceil(Math.max(a.bottom,b.bottom))-y+5};
    })()`);
    fs.mkdirSync('../art/source/actor-live',{recursive:true});
    fs.writeFileSync('../art/source/actor-live/hide-menu.png',(await wc.capturePage(rect)).toPNG());
    console.log('menu',rect);
  }finally{pet.dispose();foregroundProbe.dispose();win.destroy();globalShortcut.unregisterAll()}
}
app.whenReady().then(run).then(()=>app.exit(0),e=>{console.error(e);app.exit(1)});
