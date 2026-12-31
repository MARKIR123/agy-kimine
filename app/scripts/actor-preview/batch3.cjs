// Run from app/ after build. Only load renderer/preload and the isolated mini-window manager.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const solo=process.argv.includes('--solo');
const baseline=process.argv.includes('--base'), measure=process.argv.includes('--cpu');
const root=path.resolve(baseline?'node_modules/.cache/batch3-base':'out');
if (!process.versions.electron) {
  const temp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'batch3-'));
  const run=()=>require('node:child_process').execFileSync(require('electron'),
    [__filename,temp.path,'--user-data-dir='+temp.path,...process.argv.slice(2)],
    {stdio:'inherit',windowsHide:true,timeout:58000});
  require('rolldown').build({input:'src/main/mini-windows.ts',platform:'node',external:['electron'],
    output:{file:path.join(temp.path,'manager.cjs'),format:'cjs'}}).then(run).finally(()=>temp.remove());
  return;
}
const {app,BrowserWindow,ipcMain,screen}=require('electron');
app.setPath('userData',process.argv[2]);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const settings={scale:2,actor3d:true,lighting:'off',screenWatch:'off',soundMuted:true,soundVolume:0,chatter:'off',reducedMotion:false};
let area;
const minis=Array.from({length:3},(_,i)=>({id:'child'+i,parentId:'fake',title:'整理笔记 '+(i+1),status:'working',source:'desktop',updatedAt:Date.now(),label:'整理中',unread:false}));
let shown=measure&&!solo?minis:[];
const sessions=()=>({aggregate:'idle',shown,all:shown,overflow:0,main:{bound:{conversationId:'fake',title:'测试',boundAt:1},online:true,delivery:'idle'}});
async function run(){
  const started=Date.now();
  area=screen.getPrimaryDisplay().workArea;
  console.log(area);
  const win=new BrowserWindow({show:false,width:340,height:340,frame:false,transparent:true,
    webPreferences:{preload:path.join(root,'preload/index.cjs'),backgroundThrottling:false,sandbox:true,contextIsolation:true}});
  const wc=win.webContents;
  const js=code=>wc.executeJavaScript(code);
  const errors=[];
  wc.on('console-message',e=>{if(e.level==='error')errors.push(e.message)});
  let geo={footOffsetY:300,centerOffsetX:170},width=340,center=area.x+Math.round(area.width*.38),floor=area.y+area.height,height=340,route;
  const pos=()=>{
    const {x=0,y=0,right=0}=geo.grabInset??{};
    return {x:center-geo.centerOffsetX+x,y:floor-geo.footOffsetY+y,width:width-x-right,height,
      workArea:area,displayId:1,footOffsetY:geo.footOffsetY-y,taskbarSide:'bottom'};
  };
  const walk=()=>({...pos(),homeX:390,winWidth:width,walking:!!route});
  function move(){
    const x=center-geo.centerOffsetX,y=floor-geo.footOffsetY;
    win.setBounds({x:Math.round(x),y:Math.round(y),width,height});
    wc.send('pet:work-area',pos());
    wc.send('pet:walk-state',walk());
  }
  let saved,requests=[];
  for(const [name,get] of Object.entries({'get-settings':()=>settings,'get-sessions':sessions,'load-temper':()=>null,
    'work-area':pos,'walk-state':walk,'get-chat-history':()=>[],'walk-to':(_,x,speed,nest)=>{
      requests.push({x,speed,nest});
      return new Promise(resolve=>{route={x,speed,resolve};wc.send('pet:walk-state',walk())});
    }}))ipcMain.handle('pet:'+name,get);
  ipcMain.on('pet:save-temper',(_,s)=>saved=s);
  ipcMain.on('pet:set-stage-size',(_,w,h,g)=>{geo=g;width=w;height=h;move()});
  ipcMain.on('pet:walk-cancel',()=>{route?.resolve('cancelled');route=null;move()});
  let cursor={x:center+160,y:floor-64};
  const windows=()=>BrowserWindow.getAllWindows().filter(w=>w!==win);
  const mgr=baseline?null:new (require(path.join(process.argv[2],'manager.cjs')).MiniWindows)({
    owner:win,root,anchor:()=>({x:center,y:floor,scale:settings.scale,reduced:false}),
    cursor:()=>cursor,mark:()=>{},look:()=>{},read:async()=>null,
  });
  app.on('browser-window-created',(_,child)=>{
    child.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)});
  });
  mgr?.sync(shown);
  ipcMain.on('pet:move-by',(_,x,y)=>{center+=x;floor+=y;move()});
  ipcMain.on('pet:move-window-to',(_,x,y)=>{center+=x-pos().x;floor+=y-pos().y;move()});
  ipcMain.on('pet:drag-end',()=>mgr?.carry(false));
  wc.on('dom-ready',()=>void js(`(()=>{
    window.modes=[];
    const el=document.querySelector('canvas');
    new MutationObserver(()=>{if(modes.at(-1)!==el.dataset.bigMode)modes.push(el.dataset.bigMode)}).observe(el,{attributes:true,attributeFilter:['data-big-mode']});
  })()`));
  // Fault injection affects only this temporary profile.
  if(process.argv.includes('--failure')){
    wc.session.webRequest.onBeforeRequest((details,done)=>done({cancel:/\/frame-[^/]+\.js$/.test(details.url)}));
    await win.loadFile(path.join(root,'renderer/index.html'));
    const fallback=await js(`(async()=>{
      for(let i=0;i<240 && !stage.dataset.bigMode;i++)await new Promise(r=>setTimeout(r,50));
      const rgba=stage.getContext('2d').getImageData(0,0,stage.width,stage.height).data;
      return [stage.dataset.bigMode,rgba.filter((v,i)=>i%4===3&&v>200).length];
    })()`);
    console.log('3D load blocked',fallback,errors);
    assert.ok(['puppet','sprite'].includes(fallback[0]) && fallback[1]>300);
    assert.ok(errors.some(s=>s.includes('falling back to 2D')));
    return;
  }
  await win.loadFile(path.join(root,'renderer/index.html'));
  await js(`(async()=>{
    if(document.hidden){Object.defineProperty(document,'hidden',{value:false,configurable:true});document.dispatchEvent(new Event('visibilitychange'))}
    window.wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    for(let i=0;i<240 && stage.dataset.bigMode!=='actor3d';i++)await wait(50);
    if(stage.dataset.bigMode!=='actor3d')throw Error(JSON.stringify(stage.dataset));
  })()`);
  if(measure){
    await wait(solo?8500:2400);
    if(!baseline&&!solo){
      assert.equal(windows().length,3);
      for(const child of windows()){
        console.log(child.getBounds(),await child.webContents.executeJavaScript("document.querySelector('canvas').dataset.anim"));
        assert.ok(await child.webContents.executeJavaScript("document.querySelector('canvas').dataset.anim"));
      }
    }
    assert.deepEqual(errors,[]);
    app.getAppMetrics();
    const values=[];
    for(let i=0;i<(solo?12:6);i++){
      await wait(1000);
      const rows=app.getAppMetrics();
      values.push(rows.reduce((s,p)=>s+p.cpu.percentCPUUsage,0));
    }
    console.log({baseline,count:shown.length,values,avg:values.reduce((s,n)=>s+n,0)/values.length});
    return;
  }
  await js(`(async()=>{
    let now=performance.now(),origin=Date.now()-now,queue=[];
    window.requestAnimationFrame=cb=>queue.push(cb);
    Object.defineProperty(performance,'now',{value:()=>now});Date.now=()=>Math.round(origin+now);
    for(let i=0;i<100&&!queue.length;i++)await wait(15);
    window.tick=async(ms,n=1)=>{
      for(let i=0;i<n;i++){now+=ms/n;for(const cb of queue.splice(0))cb(now)}
      await wait(4);
      return {...stage.dataset};
    }
  })()`);
  const tick=(ms,n=1)=>js('tick('+ms+','+n+')');
  const sheets=[];
  const frame=async(w,isBig=false)=>{
    const data=await w.webContents.executeJavaScript(`(()=>{
      const c=document.querySelector('canvas'),r=c.getBoundingClientRect();
      return {url:c.toDataURL(),left:r.left,top:r.top,w:r.width,h:r.height,anim:c.dataset.anim||c.dataset.bigAnim};
    })()`);
    const b=w.getBounds();
    return {...data,x:b.x+data.left,y:b.y+data.top,isBig};
  };
  async function snap(label){
    const layers=await Promise.all([frame(win,true),...windows().map(w=>frame(w))]);
    const note=await js("document.querySelector('.px-speech-bubble:not([hidden])')?.textContent");
    console.log(label,layers.map(({x,y,anim})=>[x,y,anim]),note);
    sheets.push({label,layers,note});
  }
  const pointerScript=`(()=>{
    const c=document.querySelector('canvas');
    const find=()=>{
      const {width:w,height:h}=c,ctx=c.getContext('2d'),pixels=ctx.getImageData(0,0,w,h).data;
      const rect=c.getBoundingClientRect();
      for(let y=Math.round(h*.32);y<h;y++)for(let d=0;d<w/2;d++)for(let sign of [-1,1]){
        const x=Math.floor(w/2)+d*sign;
        if(pixels[(y*w+x)*4+3]>200 && pixels[((y+5)*w+x)*4+3]>200){
          return {x:rect.x+x*rect.width/w,y:rect.y+y*rect.height/h};
        }
      }
      throw Error('empty sprite');
    };
    let start;
    window.press=(type,dx=0,dy=0,button=1)=>{
      if(type==='down')start=find();
      c.dispatchEvent(new PointerEvent('pointer'+type,{button,buttons:type==='up'?0:1,pointerId:14,
        clientX:start.x,clientY:start.y,screenX:800+dx,screenY:700+dy,bubbles:true}));
      return true;
    };
    return true;
  })()`;
  if(process.argv.includes('--cry')){
    // Synthetic IPC in this temporary Electron process only.
    let exits=0;
    ipcMain.on('pet:quit-confirmed',()=>exits++);
    const visible=()=>js("!document.querySelector('.px-quit-plea').hidden");
    const open=async()=>{
      wc.send('pet:confirm-quit');
      await wait(50);
      const data=await tick(420,25);
      assert.equal(await visible(),true);
      assert.equal(data.bigMode,'actor3d');
      const box=await js(`(()=>{const q=document.querySelector('.px-quit-plea'),r=q.getBoundingClientRect();
        const b=[...q.querySelectorAll('button')].map(x=>x.getBoundingClientRect());
        return {tops:b.map(x=>x.top),gap:b[1].left-b[0].right,left:r.left,right:innerWidth-r.right,top:r.top,over:r.right-b[1].right,inset:b[0].left-r.left,text:q.innerText}})()`);
      console.log('farewell',JSON.stringify(box));
      assert.equal(box.tops[0],box.tops[1],'farewell buttons wrapped');
      assert.ok(box.gap>0 && box.over>0 && box.inset>0 && box.left>=0 && box.right>=0 && box.top>=0,'farewell dialog cropped');
      return data;
    };
    const capture=()=>js("stage.toDataURL()");
    const shot=async name=>fs.writeFileSync('../art/source/actor-live/quit-'+name+'.png',(await wc.capturePage()).toPNG());
    await tick(320,20);
    const first=await open();
    const a=await capture();
    await tick(760,46);
    const b=await capture();
    assert.ok(a!==b,'cry did not advance');
    await shot('plea');
    await js("document.querySelector('[data-quit-action=stay]').click()");
    await tick(700,40);
    await shot('stay');
    await tick(2200,90);
    assert.equal(exits,0);
    await wait(2050);
    assert.equal(await visible(),false);
    await js(pointerScript);
    await js("press('down');press('move',-60,-110)");
    await tick(240,12);
    await open();
    await js("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',cancelable:true}))");
    assert.equal((await tick(360,20)).bigMode,'actor3d');
    await js("press('up',-60,-110)");
    await tick(2400,90);
    assert.equal(exits,0);
    wc.send('pet:settings',{...settings,reducedMotion:true});
    await wait(60);
    const still=await open();
    const image=await capture();
    await tick(1100,66);
    assert.ok(image===await capture(),'reduced motion changed');
    await js("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',cancelable:true}))");
    await tick(400,24);
    assert.equal(await visible(),false);
    assert.equal(exits,0);
    wc.send('pet:settings',settings);
    await wait(60);
    await open();
    await js("document.querySelector('[data-quit-action=confirm]').click()");
    assert.equal((await tick(1300,78)).bigMode,'actor3d');
    await shot('farewell');
    assert.equal(exits,0);
    await wait(3700);
    assert.equal(await js("getComputedStyle(document.body).opacity"),'0');
    assert.equal(exits,1);
    assert.deepEqual(errors,[]);
    console.log('quit plea',first.bigMode,first.bigAnim,'reduced',still.bigMode,'stay, escape, confirm OK');
    return;
  }
  if(process.argv.includes('--phone')){
    return require('./check-phone-session.cjs')({js,tick,wc,wait,sessions,errors,pointerScript});
  }
  if(process.argv.includes('--batch4')){
    return require('./batch4.cjs')({win,wc,js,frame,tick,wait,mgr,errors,windows,pointerScript,
      cursor,center,floor,showMini(){
        shown=minis.slice(0,1);
        mgr.sync(shown);
        wc.send('pet:sessions',sessions());
      }});
  }
  if(!baseline){
    await tick(400,6);
    await snap('01   就绪后直接以 3D 出场');
    assert.deepEqual(await js('modes'),['actor3d']);
    await js("Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'));true");
    await tick(200);
    await js("Object.defineProperty(document,'hidden',{value:false,configurable:true});document.dispatchEvent(new Event('visibilitychange'));true");
    await tick(350,6);
    assert.deepEqual(await js('modes'),['actor3d']);
  }
  for(let t=10;t<=720&&!route;t+=10){
    if(process.argv.includes('--talk') && t%120===0)wc.send('pet:turn-complete',{id:'fake-'+t,valid:true});
    const status=await tick(10000,2);
    if(t%120===0||route)console.log({t,boredom:saved?.mood.boredom,mode:status.bigMode,phase:status.sleepPhase,anim:status.bigAnim,requests});
  }
  if(baseline)return;
  assert.ok(route && !route.nest && route.speed===84.56,'no independent stroll');

  const home=center;
  const sign=Math.sign(route.x-pos().x);
  for(let i=0;i<11;i++){center+=sign*6; move(); await tick(65)}
  assert.match(await js('stage.dataset.bigAnim'),/^walk_/);
  await snap('02   沿屏幕底边散步');
  await js(pointerScript);
  await js("press('down')");
  await wait(45);
  assert.ok(!route,'press must stop the walk');
  await js("press('up')");
  await tick(3000,15);
  assert.equal(requests.length,1);
  assert.notEqual(home,center);
  shown=minis.slice(0,2);
  mgr.sync(shown);wc.send('pet:sessions',sessions());
  await wait(1100);
  const cats=windows().sort((a,b)=>a.getBounds().x-b.getBounds().x);
  assert.equal(cats.length,2);
  const mini=cats[0],m=code=>mini.webContents.executeJavaScript(code);
  await m(pointerScript);
  const inputs=[];
  mini.webContents.ipc.on('mini:input',(_,key)=>inputs.push(key));
  await m("for(const [x,y] of [[48,85],[1,1]])document.dispatchEvent(new MouseEvent('mousemove',{clientX:x,clientY:y}));true");
  await wait(80);
  assert.deepEqual(inputs.slice(-2),['over','out']);
  assert.equal(mini.isAlwaysOnTop(),true);
  await tick(500,8);
  await wait(150);
  await snap('03   两只小猫在身旁');
  const before=cats.map(w=>w.getBounds());
  const a=center;
  await js("press('down');press('move',-160,-92)");
  await tick(450,12);
  assert.equal(Math.round(center-a),-160);
  assert.deepEqual(cats.map(w=>w.getBounds()),before);
  await snap('04   拎起基米奈，小猫留在原地');
  await js("press('up',-160,-92)");
  await wait(100);
  for(let i=0;i<16;i++)await tick(300,8);
  for(let i=0;i<40;i++){
    await wait(100);
    if(!mgr.carried && !mgr.timer)break;
  }
  assert.ok(!mgr.carried && !mgr.timer,'did not settle');
  await tick(500,8);
  await wait(150);
  const after=cats.map(w=>w.getBounds());
  console.log('follow',before,after);
  assert.ok(after.every((b,i)=>b.x<before[i].x-65));
  assert.ok(Math.abs(after[0].x-center-96)<3);
  await snap('05   放下后，小猫自己走近');
  const sibling=cats[1].getBounds();
  const fixed={center,floor};
  cursor={x:after[0].x+50,y:after[0].y+70};
  await js('Math.random=()=>.02;true');
  await m("press('down')");
  await wait(90);
  cursor={x:cursor.x+110,y:cursor.y-222};
  await m("press('move',110,-222)");
  await wait(180);
  const reaction=await tick(680,14);
  assert.ok(mini.getBounds().y<after[0].y-175);
  assert.deepEqual(sibling,cats[1].getBounds());
  assert.deepEqual(fixed,{center,floor});
  console.log('reaction',reaction);
  assert.match(reaction.bigAnim,/^gaze_/);
  await snap('06   拎起小猫，基米奈抬头看它');
  assert.ok(sheets.at(-1).note?.includes('哼'));
  await m("press('up',110,-222)");
  await wait(1800);
  await m("press('down',0,0,0);press('move',16,0,0);press('up',16,0,0)");
  assert.equal(await m("document.querySelector('canvas').getContext('2d').getImageData(26,4,1,1).data[0]"),252);
  await m("press('down',0,0,0);press('up',0,0,0)");
  await wait(240);
  assert.equal(await m("!!document.querySelector('.px-card')"),true);
  await m("document.querySelector('.px-titlebar-close').click()");
  await wait(110);
  assert.equal(await m("!!document.querySelector('.px-card')"),false);
  await wait(900); // Let the petting heart finish before testing the report animation.
  mgr.sync([{...shown[0],status:'done'},shown[1]]);
  await wait(130);
  assert.equal(await m("document.querySelector('canvas').dataset.anim"),'run_report');
  mgr.sync([]);
  await wait(200);
  assert.equal(await m("document.querySelector('canvas').dataset.anim"),'leave');
  await wait(1400);
  assert.equal(windows().length,0);
  assert.deepEqual(errors,[]);
  const png=await js(`(async()=>{
    const sheet=document.createElement('canvas');sheet.width=1540;sheet.height=1410;
    const ctx=sheet.getContext('2d');ctx.fillStyle='#eae6f4';ctx.fillRect(0,0,sheet.width,sheet.height);
    ctx.imageSmoothingEnabled=false;
    let i=0;
    for(const {label,layers,note} of ${JSON.stringify(sheets)}){
      let x=10+(i%2)*765,y=10+Math.floor(i/2)*465;i++;
      ctx.save();ctx.fillStyle='#fbfaff';ctx.fillRect(x,y,755,455);
      ctx.beginPath();ctx.rect(x,y,755,455);ctx.clip();
      ctx.fillStyle='#47395c';ctx.font='bold 21px Microsoft YaHei';ctx.fillText(label,x+24,y+37);
      const left=layers.length===1 ? layers[0].x+layers[0].w/2-377 : ${a}-298;
      ctx.fillStyle='#d9d1ea';ctx.fillRect(x,y+431,755,3);
      for(const item of layers){
        const img=new Image();img.src=item.url;await img.decode();
        ctx.drawImage(img,Math.round(x+item.x-left),Math.round(y+431+item.y-${area.y+area.height}),item.w,item.h);
      }
      if(note){
        ctx.fillStyle='#e7dff8';ctx.fillRect(x+64,y+87,227,42);
        ctx.fillStyle='#4f3b64';ctx.font='20px Microsoft YaHei';ctx.fillText(note,x+78,y+115);
      }
      ctx.restore();
    }
    return sheet.toDataURL().split(',')[1];
  })()`);
  fs.mkdirSync('../art/source/actor-live',{recursive:true});
  fs.writeFileSync('../art/source/actor-live/batch3.png',Buffer.from(png,'base64'));
  mgr.dispose();
  console.log('ok',Date.now()-started);
}
app.whenReady().then(run).then(()=>app.exit(0),e=>{console.error(e);app.exit(1)});
