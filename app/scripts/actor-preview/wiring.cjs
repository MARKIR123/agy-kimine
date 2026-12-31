// Run after npm run build from app/. Only the preload and renderer are loaded.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const baseline=process.argv.includes('--baseline');
// Optional saved snapshot from idle-cost.cjs. Both builds can use the same offscreen compositor.
const root=path.resolve(baseline?'node_modules/.cache/idle-cost/before':'out');
if (!process.versions.electron) {
  const tmp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'agy-wiring-'));
  try {
    require('node:child_process').execFileSync(require('electron'),
      [__filename,tmp.path,'--user-data-dir='+tmp.path,...process.argv.slice(2)], {stdio:'inherit',windowsHide:true,timeout:60000});
  } finally { tmp.remove(); }
  return;
}
const {app, BrowserWindow, ipcMain} = require('electron');
app.setPath('userData', process.argv[2]);
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
const assert = require('node:assert/strict');
const started = Date.now();
const errors = [], sizes = [], states = [];
async function run(){
  const win = new BrowserWindow({show:false,frame:false,transparent:true,width:340,height:340,
    webPreferences:{offscreen:baseline || process.argv.includes('--offscreen'),preload:path.join(root,'preload/index.cjs'),backgroundThrottling:false,
      contextIsolation:true,sandbox:true,nodeIntegration:false}});
  const wc = win.webContents;
  wc.on('console-message',e=>{if(e.level==='error')errors.push(e.message)});
  wc.on('render-process-gone',(_,details)=>errors.push(details.reason));
  const settings = {scale:2,soundMuted:true,soundVolume:0,actor3d:true,lighting:'off',screenWatch:false};
  let center=640, floor=800, geo={footOffsetY:300,centerOffsetX:170}, width=340;
  function area(){
    const {x=0,y=0,right=0}=geo.grabInset||{};
    return {x:center-geo.centerOffsetX+x, y:floor-geo.footOffsetY+y,width:width-x-right,
      workArea:{x:0,y:0,width:1280,height:800},displayId:1,footOffsetY:geo.footOffsetY-y,taskbarSide:'bottom'};
  }
  function resize(w,h){
    const b={x:Math.round(center-geo.centerOffsetX),y:Math.round(floor-geo.footOffsetY),width:w,height:h};
    win.setBounds(b);
    const actual=win.getBounds();
    if(actual.x!==b.x||actual.y!==b.y||actual.width<w||actual.height<h)
      errors.push(JSON.stringify({actual,b}));
    wc.send('pet:work-area',area());
  }
  const walk=()=>({...area(),homeX:area().x,winWidth:area().width,walking:false});
  ipcMain.handle('pet:load-temper',()=>({version:1,savedAt:Date.now(),mood:{energy:18,boredom:0},grudge:0}));
  ipcMain.handle('pet:get-settings',()=>settings);
  ipcMain.handle('pet:get-sessions',()=>({shown:[],all:[],overflow:0,aggregate:'idle'}));
  ipcMain.handle('pet:work-area',area);
  ipcMain.handle('pet:walk-state',walk);
  ipcMain.handle('pet:get-chat-history',()=>[]);
  let route;
  ipcMain.handle('pet:walk-to',(_,x,speed,nest)=>{
    if(!nest)return 'cancelled';
    return new Promise(resolve=>{route={target:center+x-area().x,speed,resolve}});
  });
  ipcMain.on('pet:set-stage-size',(_,w,h,g)=>{
    geo=g; width=w;
    resize(w,h);
    sizes.push([w,h,center,floor]);
  });
  ipcMain.on('pet:move-by',(_,x,y)=>{
    center+=x;floor+=y;resize(width,win.getBounds().height);
  });
  ipcMain.on('pet:move-window-to',(_,x,y)=>{
    const a=area();center+=x-a.x;floor+=y-a.y;resize(width,win.getBounds().height);
  });
  ipcMain.on('pet:sleep-state',(_,s)=>states.push([s.quiet,s.asleep]));
  let interactive=false;
  ipcMain.on('pet:set-interactive',(_,value)=>{interactive=value});
  let save;
  ipcMain.on('pet:save-temper',(_,s)=>{save=s});
  await win.loadFile(path.join(root,'renderer/index.html'));
  assert.equal(win.isVisible(),false);
  const js=code=>wc.executeJavaScript(code);
  await js(`(async()=>{
    const stage=document.getElementById('stage');
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    if(document.hidden){
      Object.defineProperty(document,'hidden',{value:false});
      document.dispatchEvent(new Event('visibilitychange'));
    }
    for(let i=0;i<300 && stage.dataset.bigMode!=='actor3d';i++)await wait(50);
    if(stage.dataset.bigMode!=='actor3d')throw Error(JSON.stringify(stage.dataset));
    let now=performance.now(), offset=Date.now()-now, q=[];
    window.requestAnimationFrame=cb=>q.push(cb);
    Object.defineProperty(performance,'now',{value:()=>now});
    Date.now=()=>Math.round(now+offset);
    for(let i=0;i<100 && !q.length;i++)await wait(20);
    if(!q.length)throw Error('No RAF');

    window.tick=async(ms,frames=1)=>{
      const nearEdge=window.atRight===true;
      for(let i=0;i<frames;i++){
        now+=ms/frames;
        for(const cb of q.splice(0))cb(now);
        if(stage.dataset.bigMode==='actor3d'){
          const {l,r,t,b,w,h}=sample();
          const canCrop=nearEdge && stage.dataset.sleepPhase==='nesting';
          if(l>r || t>b || !l || !t || (!canCrop && r===w-1) || b===h-1)
            throw Error('Blank or cropped frame '+JSON.stringify([stage.dataset.sleepPhase,l,r,t,b,w,h]));
        }
        if(i%5===0)await wait(1);
      }
      await wait(20);
      return stage.dataset.sleepPhase;
    };
    const sheet=document.createElement('canvas');
    sheet.width=1200;sheet.height=4*316;
    const c=sheet.getContext('2d');
    c.fillStyle='#eae5ef';c.fillRect(0,0,sheet.width,sheet.height);
    window.png=()=>sheet.toDataURL().split(',')[1];
    const sample=()=>{
      const {width:w,height:h}=stage;
      const a=stage.getContext('2d').getImageData(0,0,w,h).data;
      let l=w,r=0,t=h,b=0;
      for(let j=0;j<a.length;j+=4)if(a[j+3]>20){
        const x=j/4%w,y=Math.floor(j/4/w);
        l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
      }
      return {l,r,t,b,w,h,a};
    };
    let n=0;
    window.snap=(name)=>{
      const {l,r,t,b,w,h}=sample();
      const x=n%3*400,y=Math.floor(n/3)*316;
      const k=Math.min(372/(r-l+1),250/(b-t+1),1.5);
      c.fillStyle='#faf8fc';c.fillRect(x+4,y+4,392,308);
      c.fillStyle='#4b3655';c.font='bold 18px Microsoft YaHei';
      c.fillText(String(++n).padStart(2,'0')+'   '+name,x+24,y+37);
      c.imageSmoothingEnabled=false;
      c.drawImage(stage,l,t,r-l+1,b-t+1,x+200-(r-l+1)*k/2,y+177-(b-t+1)*k/2,(r-l+1)*k,(b-t+1)*k);
      return [name,stage.dataset.sleepPhase,stage.dataset.bigMode,l,w-1-r,t,h-1-b];
    };
    let p;
    window.eventAt=(kind,side,altKey=false,dx=0,dy=0)=>{
      if(kind==='pointerdown'){
        const {l,r,t,b,w,h,a}=sample(),k=stage.clientWidth/w;
        p=undefined;
        for(let y=t+Math.round((b-t)*.22);y<b && !p;y++){
          for(let x=Math.round(w/2+side*20/k);x>l && x<r;x+=side){
            if(a[(y*w+x)*4+3]>180){p=[x*k,y*k];break}
          }
        }
        if(!p)throw Error('No pointer target');
      }
      const [clientX,clientY]=p;
      stage.dispatchEvent(new PointerEvent(kind,{bubbles:true,clientX,clientY,screenX:500+dx,screenY:400+dy,
        button:0,buttons:kind==='pointerup'?0:1,pointerId:1,pointerType:'mouse',altKey}));
    };
    window.poke=side=>{eventAt('pointerdown',side);eventAt('pointerup',side)};
  })()`);
  const rows=[];
  const snap=async(label,phase)=>{
    const row=await js('snap('+JSON.stringify(label)+')');rows.push(row);console.log(row.join(' '));
    if(row[1]!==phase)console.log({save,elapsed:Date.now()-started});
    assert.equal(row[1],phase);
  };
  const tick=(ms,n=1)=>js('tick('+ms+','+n+')');
  await tick(70000);await tick(1300,24);await snap('犯困','drowsy');
  if(process.argv.includes('--rules')){
    wc.send('pet:sessions',{aggregate:'working',all:[],shown:[],overflow:0,
      main:{bound:{conversationId:'fake',title:'测试'},userInputSeq:2,delivery:'idle'}});
    assert.equal(await tick(100,3),'drowsy');
  }
  await tick(90000);await tick(2100,42);await snap('拖窝','nesting');
  await tick(2500,50);await snap('跨进窝','nesting');
  await tick(4000,80);await snap('蜷起来睡','asleep');
  if(process.argv.includes('--rules')){
    await require('./sleep-rules.cjs')({js,wc,tick,area,get geo(){return geo},save:()=>save});
    assert.deepEqual(errors,[]);
    win.destroy();
    return;
  }
  // Cursor IPC uses base sprite coordinates. Check a visible rim and an empty corner.
  wc.send('pet:cursor',{x:geo.centerOffsetX/geo.scale-geo.pad.x,
    y:geo.footOffsetY/geo.scale-geo.pad.top-5});
  await tick(40);
  assert.equal(interactive,true,'visible nest rim should receive clicks');
  wc.send('pet:cursor',{x:-geo.pad.x+1,y:-geo.pad.top+1});
  await tick(40);
  assert.equal(interactive,false);
  // The first resize can report the old origin after the drag has already moved.
  const resizeOrigin=area();
  await js("eventAt('pointerdown',1,true);eventAt('pointermove',1,true,340,-110)");
  wc.send('pet:work-area',resizeOrigin);
  await tick(680,28);await snap('睡着被拎起','asleep');
  await js("eventAt('pointerup',1,true,340,-110)");
  await tick(1600,96);await snap('轻放回窝','asleep');
  await js('poke(-1)');await tick(260,9);await snap('戳左边','asleep');
  await tick(1300,26);await js('poke(1)');await tick(320,10);await snap('戳右边','asleep');
  await tick(1300,26);await js('poke(-1)');await tick(960,24);await snap('戳醒','grumpy');
  for(let i=0;i<140;i++)if(await tick(250,3)==='packing')break;
  await tick(850,20);await snap('收窝','packing');
  await tick(2700,54);await snap('醒着','awake');
  // The second work area starts at x=1280. Drive the isolated movement
  // port at its requested speed, using the same virtual clock as the actor.
  center=1150;
  resize(width,win.getBounds().height);
  wc.send('pet:walk-state',walk());
  await js('window.atRight=true');
  await tick(70000);await tick(91000);
  assert.ok(route && route.target<center);
  console.log('right edge walk',center,route.target,route.speed);
  while(center>route.target){
    center=Math.max(route.target,center-Math.round(route.speed/8));
    resize(width,win.getBounds().height);
    wc.send('pet:walk-state',{...walk(),walking:true,direction:'l'});
    assert.equal(await tick(125,2),'drowsy');
  }
  wc.send('pet:walk-state',walk());
  route.resolve('arrived');
  await tick(125,3);
  assert.equal(await tick(100,2),'nesting');
  const limit=1280-win.getBounds().x;
  console.log('right edge limit',limit,'stage width',width);
  await js(`window.checkRight=()=>{
    const stage=document.getElementById("stage");
    const {width:w,height:h}=stage;
    const a=stage.getContext('2d').getImageData(0,0,w,h).data;
    const last=Math.ceil(${limit}*w/stage.clientWidth);
    for(let x=last;x<w;x++)for(let y=0;y<h;y++)
      if(a[(y*w+x)*4+3])throw Error('Painted into the adjacent work area');
  };true`);
  for(let i=0;i<78;i++){
    await tick(100,2);
    await js('checkRight()');
  }
  assert.equal(await tick(600,8),'asleep');
  wc.send('pet:settings',{...settings,actor3d:false});
  await tick(1000,20);
  await snap('旧设置仍为 3D','asleep');
  fs.mkdirSync('../art/source/actor-live',{recursive:true});
  fs.writeFileSync(baseline?'../art/source/actor-live/wiring-before.png':'../art/source/actor-live/wiring.png',Buffer.from(await js('png()'),'base64'));
  console.log({sizes,states,grudge:save?.grudge,elapsed:Date.now()-started});
  assert.equal(rows.every(row=>row[2]==='actor3d'),true);
  assert.ok(rows.every(row=>row.slice(3).every(d=>d>0)));
  assert.ok(states.some(([q,s])=>q&&s) && save.grudge>0);
  let kept=0;
  ipcMain.on('pet:stayed',()=>kept++);
  wc.send('pet:summon','ping');
  assert.equal(await tick(150,6),'awake');
  assert.equal(await js("document.getElementById('stage').dataset.bigAnim"),'wave_oh');
  wc.send('pet:summon','host-closed');
  assert.equal(await tick(150,6),'awake');
  const asking=()=>js("!document.querySelector('.px-quit-plea').hidden");
  assert.equal(await asking(),true);
  wc.send('pet:summon','keep');
  await tick(150,6);
  assert.equal(kept,1);
  assert.deepEqual(errors,[]);
  win.destroy();
}
app.whenReady().then(run).then(()=>app.exit(0),e=>{console.error(e,errors,sizes,states);app.exit(1)});
