// From app/ run after each build: node scripts/actor-preview/idle-cost.cjs save before
// Repeat for "after". Use pixels before / pixels after to compare offscreen composites.
// When the desktop is available: profile before 1 --strip, measure before 1 --strip,
// measure after 1 --strip. Alternate for 3 pairs, changing the numeric run ID.
// Only instrument private copies of the build. Never start the real main entry point.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const electron=!!process.versions.electron;
const [mode,version,runId='1']=process.argv.slice(electron?4:2);
assert.match(version,/^\w+$/);
assert.match(runId,/^\d+$/);
assert(['save','measure','sleep','profile','pixels','hidden'].includes(mode));
const manual=mode==='pixels';
const snapshot=path.resolve('node_modules/.cache/idle-cost',version);
const root=electron?path.join(process.argv[2],'fixture'):snapshot;
const output=path.resolve('../art/source/actor-live');
fs.mkdirSync(output,{recursive:true});
if(!electron){
  if(mode==='save'){
    if(fs.existsSync(root))throw Error("Choose a new snapshot name: "+root);
    for(const part of ['renderer','preload'])fs.cpSync('out/'+part,path.join(root,part),{recursive:true});
    require('rolldown').build({input:'src/main/window.ts',platform:'node',external:['electron'],
      output:{file:path.join(root,'main/fixture.mjs'),format:'esm'}});
    return;
  }
  if(!manual)assert(process.argv.includes('--strip'),'Use --strip only when the desktop is available');
  const tmp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'pet-idle-'));
  try{
    require('node:child_process').execFileSync(require('electron'),
      [__filename,tmp.path,'--user-data-dir='+tmp.path,mode,version,runId],
      {stdio:'inherit',windowsHide:true,timeout:62000});
  }finally{tmp.remove()}
  return;
}
const {app,ipcMain,screen}=require('electron');
app.setPath('userData',process.argv[2]);
// The thin visible strip may be occluded by the Windows taskbar.
if(!manual && mode!=='hidden')app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function instrument(){
  // No tray, shortcuts, desktop activation or real profile. Pixel tests stay
  // hidden. For CPU runs leave only a labelled 22 DIP strip on the desktop.
  delete process.env.ELECTRON_RENDERER_URL;
  // Private build modifications disappear with the temporary profile.
  fs.cpSync(snapshot,root,{recursive:true});
  const file=path.join(root,'main/fixture.mjs');
  let fixture=fs.readFileSync(file,'utf8').replace(/shortcutTaken = !shortcut\.bind\(stored[\s\S]*?const onDisplayChanged =/,'const devPreviewShortcutRegistered=false;const onDisplayChanged =');
  assert(!fixture.includes('new Tray(') && !fixture.includes('globalShortcut.register('));
  if(manual){
    fixture=fixture.replaceAll(/(?:c\.)?win\.showInactive\(\);/g,'void 0;').replaceAll('contextIsolation: true','offscreen: true, backgroundThrottling: false, contextIsolation: true');
  }
  fs.writeFileSync(path.join(root,'main/test.mjs'),fixture);
  const assets=path.join(root,'renderer/assets');
  const js=path.join(assets,fs.readdirSync(assets).find(f=>/^index-.*\.js$/.test(f)));
  let src=fs.readFileSync(js,'utf8');
  function inject(a,b){assert(src.includes(a),a);src=src.replaceAll(a,b)}
  inject('const bootNow = performance.now();',`
    window.testAnim='idle';window.testMode='normal';window.resetCounts=()=>window.counts={raf:0,clear:0,upload:0,attrs:0,layout:0};
    resetCounts();
    Math.random=()=>.5;
    const manual=${mode==='pixels'};
    if(manual && document.hidden) {
      Object.defineProperty(document,'hidden',{value:false});
      document.dispatchEvent(new Event('visibilitychange'));
    }
    if(!manual){
      const badge=document.createElement('div');
      badge.textContent='测试';
      badge.style.cssText='position:fixed;top:0;left:12px;z-index:99999;background:#432960;color:white;padding:2px 8px;font:13px sans-serif;pointer-events:none';
      document.body.appendChild(badge);
    }
    if(manual){window.now=100;performance.now=()=>window.now;Date.now=()=>1800000000000+window.now}
    const bootNow=performance.now();
    const proto=CanvasRenderingContext2D.prototype;
    for(const key of ['clearRect','drawImage','fillRect','fill','putImageData']){
      const orig=proto[key];
      proto[key]=function(...args){
        if(key==='putImageData')counts.upload++;
        if(this.canvas===canvas){
          if(key==='clearRect')counts.clear++;
          if(testMode==='no-write')return;
        }
        return orig.apply(this,args);
      };
    }
    if(${mode==='profile'}){
      new MutationObserver(ms=>counts.attrs+=ms.length).observe(document.body,{attributes:true,subtree:true});
      const orig=Element.prototype.getBoundingClientRect;
      Element.prototype.getBoundingClientRect=function(){counts.layout++;return orig.call(this)};
      for(const key of ['offsetWidth','offsetHeight','offsetLeft','offsetTop']){
        const d=Object.getOwnPropertyDescriptor(HTMLElement.prototype,key);
        Object.defineProperty(HTMLElement.prototype,key,{...d,get(){counts.layout++;return d.get.call(this)}});
      }
    }`);
  inject('wantsRoam: !rest.quiet','wantsRoam: false && !rest.quiet');
  inject('const rawBigAnim = tidy.walkAnim ?? requested;', 'const rawBigAnim = window.testAnim || (tidy.walkAnim ?? requested);');
  inject('const drawStage = (heightAboveGround = 0) => {','const drawStage = (heightAboveGround = 0) => { if(testMode==="no-stage")return;');
  inject('requestAnimationFrame(renderLoop);','if(!manual)requestAnimationFrame(renderLoop);');
  inject('const renderLoop = (now) => {',`
    window.bench={actor3d,rest,DAYLIGHT,speechBubble,bar(){hoverOverBar=true;hoverBar.setVisible(true);syncStageDimensions();positionUiElements()},
      tick(n=1){while(n-->0)renderLoop(window.now+=1000/60)},
      sleep(){mood.restore({...mood.mood,energy:20});rest.sleep.startAsleep(performance.now())}};
    const renderLoop = (now) => {
      counts.raf++;
      if(testMode==='freeze')return;
      if(testMode==='raf'){requestAnimationFrame(renderLoop);return}
      if(window.testAnim==='wave_oh' && now>=(window.restartWave??0)){
        pendingActor3dRestart=true;window.restartWave=now+1900;
      }
  `);
  fs.writeFileSync(js,src);
}
async function run(){
  instrument();
  const {createPetWindow}=await import(require('node:url').pathToFileURL(path.join(root,'main/test.mjs')));
  const settings={scale:2,screenWatch:'off',soundMuted:true,chatter:'off',toggleShortcut:'off',
    position:{x:420,y:460,displayId:screen.getPrimaryDisplay().id}};
  fs.writeFileSync(path.join(process.argv[2],'settings.json'),JSON.stringify(settings));
  screen.getCursorScreenPoint=()=>({x:0,y:0});
  const pet=createPetWindow({markRead(){},readProgress:async()=>null,onQuit(){}});
  const win=pet.window,wc=win.webContents,js=code=>wc.executeJavaScript(code);
  if(!manual){
    const {bounds:b}=screen.getAllDisplays().sort((a,b)=>(b.bounds.y+b.bounds.height)-(a.bounds.y+a.bounds.height))[0];
    const y=b.y+b.height-22;
    const bounds=win.setBounds.bind(win);
    win.setBounds=rect=>bounds({...rect,y,x:Math.max(b.x,Math.min(b.x+b.width-rect.width,rect.x))});
    win.setBounds(win.getBounds());
    win.setIgnoreMouseEvents(true);
    win.prependOnceListener('ready-to-show',()=>{
      if(win.getBounds().y!==y)throw Error('Test strip moved');
    });
  }
  let cursor=0,silent=false;
  const send=wc.send.bind(wc);
  wc.send=(name,...args)=>{if(name==='pet:cursor'){if(silent)return;cursor++}return send(name,...args)};
  const sessions={aggregate:'idle',shown:[],all:[],overflow:0,main:{bound:{conversationId:'fake',title:'测试',boundAt:1},online:true,delivery:'idle'}};
  for(const [name,get] of Object.entries({'get-settings':pet.getSettings,'get-sessions':()=>sessions,
    'get-menu-state':pet.getMenuState,'load-temper':()=>null,'work-area':pet.getWorkArea,'walk-state':pet.getWalkState,
    'get-chat-history':()=>[],'walk-to':(_,x,speed,nest)=>pet.walkTo(x,speed,nest)}))ipcMain.handle('pet:'+name,get);
  for(const [name,fn] of Object.entries({'set-stage-size':pet.setStageSize,'walk-cancel':pet.cancelWalk,
    'set-interactive':()=>{},'set-focusable':()=>{},'menu-action':pet.menuAction,
    'hide':pet.hide,'drag-end':pet.dragEnd,'move-window-to':pet.moveWindowTo}))ipcMain.on('pet:'+name,(_, ...args)=>fn(...args));
  wc.on('console-message',e=>{if(e.level==='error')console.error(e.message)});
  try{
    await new Promise(r=>wc.once('did-finish-load',r));
    console.log(mode,version,runId,'loaded');
    await js(`(async()=>{
      for(let i=0;i<200;i++){
        if(window.bench && window.now && bench.actor3d.isReady)bench.tick();
        if(stage.dataset.bigMode==='actor3d')return;
        await new Promise(r=>setTimeout(r,50));
      }
      throw Error('3D unavailable');
    })()`);

    console.log('ready');
    await wait(manual?120:2400);
    const results=[];
    if(manual)assert(!win.isVisible());
    const measure=async(label,duration)=>{
      await wait(1050);
      const info=await js('resetCounts();[stage.width,stage.height,devicePixelRatio,document.getAnimations().length,stage.dataset.bigAnim,stage.dataset.sleepPhase]');
      cursor=0;
      const before=new Map(app.getAppMetrics().map(p=>[p.pid,p.cpu.cumulativeCPUUsage]));
      const startCpu=process.cpuUsage();
      const t=performance.now();
      await wait(duration);
      const elapsed=performance.now()-t;
      const own=process.cpuUsage(startCpu);
      const cpu={main:0,renderer:0,gpu:0,other:0,total:0};
      for(const p of app.getAppMetrics()){
        const v=p.pid===process.pid ? (own.user+own.system)/10/elapsed :
          100000*(p.cpu.cumulativeCPUUsage-(before.get(p.pid)??p.cpu.cumulativeCPUUsage))/elapsed;
        cpu[p.pid===process.pid?'main':p.pid===wc.getOSProcessId()?'renderer':p.type==='GPU'?'gpu':'other']+=v;
        cpu.total+=v;
      }
      for(const k in cpu)cpu[k]=+cpu[k].toFixed(2);
      const row={label,ms:Math.round(elapsed),...cpu,cursor,info,bounds:win.getBounds(),...await js('counts')};
      results.push(row);
      console.log(JSON.stringify(row));
      if((mode==='measure' || mode==='sleep') && label!=='hidden') assert(row.raf>duration*.05 && row.upload>0,'inactive window');
      if(label==='hidden')assert.equal(row.clear,0);
    };
    if(mode==='profile'){
      for(const name of ['normal','silent','no-write','no-stage','raf','freeze']){
        silent=name!=='normal';
        await js('window.testMode='+JSON.stringify(name));
        await measure(name,4400);
      }
    }else if(mode==='hidden'){
      await wait(2500);
      pet.hide();
      for(let i=0;i<3;i++)await measure('hidden',8000);
    }else if(mode==='sleep'){
      await measure('idle',6200);
      await js('bench.sleep();true');
      await measure('sleep',6200);
    }else if(mode==='measure'){
      await measure('idle',6200);
      await js('window.testAnim="walk_r"');
      void pet.walkTo(2000,25);
      await measure('walk',6200);
      pet.cancelWalk();
      await js('window.testAnim="wave_oh"');
      await measure('wave',6200);
      await js('window.testAnim="idle";bench.sleep();true');
      await measure('sleep',6200);
      pet.hide();
      await measure('hidden',5200);
    }else if(mode==='pixels'){
      await pixels(js,wc,results);
    }else throw Error(mode);
    fs.writeFileSync(path.join(output,'idle-'+mode+'-'+version+'-'+runId+'.json'),JSON.stringify(results,null,2));
    assert(!results.some(row=>row.diff),'Composited pixels differ');
  }finally{pet.dispose();if(!win.isDestroyed())win.destroy()}
}

async function pixels(js,wc,results){
  for(const [label,code] of [
    ['idle','bench.tick(150)'],
    ['blink','window.testAnim="idle_blink";bench.tick(4)'],
    ['ear','window.testAnim="idle_ear_twitch";bench.tick(14)'],
    ['bubble','window.testAnim="idle";bench.speechBubble.showMain("reply","今天也辛苦啦");bench.tick(40)'],
    ['hover','bench.speechBubble.hide();bench.bar();bench.tick(70)'],
    ['light','Object.assign(bench.DAYLIGHT,{mode:"time",hour:22});bench.tick(12)'],
    ['day','bench.DAYLIGHT.mode="off";bench.tick(12)'],
    ['sleep','bench.sleep();bench.tick(320)'],
    ['breath','bench.tick(218)'],
  ]){
    const [,setup,frames]=/^(.*)bench.tick\((\d+)\)$/.exec(code);
    await js(setup+'bench.tick();true');
    // Let resize IPC and the offscreen compositor settle before the final frames.
    await wait(180);
    await js('bench.tick('+(Number(frames)+2)+');true');
    await js('document.getAnimations().filter(a=>isFinite(a.effect.getComputedTiming().endTime)).forEach(a=>a.finish());true');
    wc.invalidate();
    await wait(430);
    const image=await wc.capturePage(undefined,{stayHidden:true});
    assert(!wc.getOwnerBrowserWindow().isVisible());
    assert(!image.isEmpty());
    const buf=image.toBitmap(),size=image.getSize(),base=path.join(output,'idle-'+label);
    fs.writeFileSync(base+'-'+version+'.png',image.toPNG());
    const digits=new Uint32Array(buf.buffer,buf.byteOffset,buf.length/4);
    const visible=digits.reduce((n,v)=>n+!!v,0);
    assert(visible>20000,label+' has no visible actor');
    let diff=0;
    if(version==='before')fs.writeFileSync(base+'.bin',buf);
    else{
      const original=fs.readFileSync(base+'.bin');
      assert.equal(original.length,buf.length);
      const old=new Uint32Array(original.buffer,original.byteOffset,original.length/4);
      diff=digits.reduce((n,v,i)=>n+(v!==old[i]),0);
    }
    const row={label,size,visible,diff,...await js('counts')};
    console.log(row.label,row.visible,row.diff,row.clear);
    results.push(row);
  }
  // Test whether equal breath keys really imply equal masked pixels.
  const sleep=await js(`(()=>{
    const cache=new Map(),stats={frames:1200,uploads:0,repeats:0,changed:0,maxDiff:0};
    for(let i=0;i<stats.frames;i++){
      const old=bench.actor3d.sleeping;
      bench.tick();
      const current=bench.actor3d.sleeping;
      if(old===current)continue;
      stats.uploads++;
      const key=bench.actor3d.nest.breathKey;
      if(!key)continue;
      const pixels=new Uint32Array(current.image.data.buffer),first=cache.get(key);
      if(!first){cache.set(key,pixels.slice());continue}
      stats.repeats++;
      let diff=0;
      for(let j=0;j<pixels.length;j++)if(pixels[j]!==first[j] && (pixels[j]>>>24 || first[j]>>>24))diff++;
      if(diff)stats.changed++;
      stats.maxDiff=Math.max(stats.maxDiff,diff);
    }
    return stats;
  })()`);
  console.log(sleep);
  results.push({label:'sleepKeys',...sleep});
}

app.whenReady().then(run).then(()=>app.exit(0),e=>{console.error(e);app.exit(1)});
