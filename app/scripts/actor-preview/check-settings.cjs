// Loaded only by the isolated, offscreen step2 harness.
const {BrowserWindow,ipcMain,nativeTheme}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const out='../art/source/actor-live/';
async function capture(wc,label,rect){
  await wait(180);
  const frame=await wc.capturePage(rect,{stayHidden:true});
  assert(!frame.isEmpty());
  fs.writeFileSync(out+'settings-'+label+'.png',frame.toPNG());
}
module.exports=async function check(stage,state,errors){
  fs.mkdirSync(out,{recursive:true});
  const wc=stage.webContents;
  const run=s=>wc.executeJavaScript(s);
  const prefs={...state(),soundMuted:false,soundVolume:.5,voice:'meow',voiceVolume:.8,purrEnabled:true,purrVolume:.7,
    toggleShortcut:'Ctrl+Alt+N',autoStart:true,mainCandidates:[{id:'a',title:'主力窗'},{id:'b',title:'Logox 设计'}],mainId:'a'};
  const win=new BrowserWindow({show:false,frame:false,width:768,height:600,
    webPreferences:{preload:path.resolve('out/preload/settings.cjs'),contextIsolation:true,
      offscreen:true,backgroundThrottling:false,sandbox:true,nodeIntegration:false}});
  win.webContents.setAudioMuted(true);
  win.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)});
  const exec=s=>win.webContents.executeJavaScript(s);
  const update=()=>win.webContents.send('prefs:changed',prefs);
  const calls=[];
  ipcMain.handle('prefs:read',()=>prefs);
  ipcMain.on('prefs:save',(_,change)=>{Object.assign(prefs,change);update()});
  ipcMain.on('prefs:auto',()=>{prefs.autoStart=!prefs.autoStart;update()});
  ipcMain.on('prefs:select',(_,id)=>{prefs.mainId=id;update()});
  ipcMain.on('prefs:edit',(_,id,name)=>{
    if(name===undefined)prefs.mainCandidates=prefs.mainCandidates.filter(s=>s.id!==id);
    else prefs.mainCandidates.find(s=>s.id===id).title=name;
    update();
  });
  ipcMain.on('prefs:react',(_,action,name)=>{
    calls.push([action,name]);
    wc.send('pet:option',action,name);
  });
  ipcMain.on('pet:option-response',(_,text)=>{
    if(!win.isDestroyed())win.webContents.send('prefs:reaction',text);
  });
  wc.send('pet:cursor',{x:260,y:30});
  wc.send('pet:option','open','');
  ipcMain.once('prefs:close',()=>win.close());
  await win.loadFile(path.resolve('out/renderer/settings.html'));
  await exec('window.sel=s=>document.querySelector(s);window.tap=s=>sel(s).click();document.fonts.ready.then(()=>true)');
  for(const theme of ['light','dark']){
    nativeTheme.themeSource=theme;
    for(const [index,page] of ['look','voice','privacy','bind'].entries()){
      await exec('tap("#tab-'+index+'")');
      await capture(win.webContents,theme+'-'+page);
      assert(await exec("sel('main').scrollHeight<=sel('main').clientHeight && sel('main').scrollWidth<=sel('main').clientWidth"),page+' overflow');
    }
    for(const [id,label] of [['chatHistory','menu'],['mainSession','submenu']]){
      await run(`sel('[data-menu-id="${id}"]').dispatchEvent(new MouseEvent('pointerenter'))`);
      await wait(290);
      const rect=await run(`(()=>{
        const boxes=['.px-context-menu','.px-context-submenu','.px-menu-tip'].map(s=>sel(s).getBoundingClientRect()).filter(r=>r.width);
        const x=Math.max(0,Math.floor(Math.min(...boxes.map(r=>r.left)))-6),y=Math.max(0,Math.floor(Math.min(...boxes.map(r=>r.top)))-6);
        if(boxes.some(r=>r.x<0||r.y<0||r.right>innerWidth||r.bottom>innerHeight))throw Error('clipped '+JSON.stringify(boxes));
        return {x,y,width:Math.ceil(Math.max(...boxes.map(r=>r.right)))-x+8,height:Math.ceil(Math.max(...boxes.map(r=>r.bottom)))-y+8};
      })()`);
      await capture(wc,theme+'-'+label,rect);
    }
  }
  await exec("tap('#tab-2');sel('[name=chatter][value=high]').dispatchEvent(new MouseEvent('mouseover',{bubbles:true}))");
  await wait(450);
  assert.equal(await exec("sel('#status').textContent"),'她笑了。');
  await exec("tap('#tab-3')");
  await exec("tap('.session:last-child button')");
  await wait(100);assert.equal(prefs.mainId,'b');
  await exec("tap('.session:last-child button');sel('.session input').value='<b>昵称</b>';tap('.session input+button')");
  await wait(100);assert.equal(await exec("sel('.session:last-child span').textContent"),'<b>昵称</b>');
  await exec("tap('.session:last-child button:last-child')");
  await wait(100);assert.equal(prefs.mainCandidates.length,1);
  await exec("tap('.session button:last-child')");
  await wait(100);assert(await exec("sel('#saved').textContent.includes('/kimine 绑定')"));
  assert(!JSON.stringify(calls).includes('昵称'));
  await exec(`window.previews=[];
    window.AudioContext=class extends AudioContext{constructor(){super();previews.push(this)}};
    tap('#tab-1');tap('[data-listen=meow]');tap('#tab-2')`);
  await wait(340);
  assert.deepEqual(await exec("previews.map(p=>p.state)"),['closed']);
  await exec("tap('#tab-1');tap('[data-toggle=soundMuted]')");
  await wait(100);assert(prefs.soundMuted);
  await exec("tap('[data-listen=meow]')");
  assert(await exec("sel('#status').textContent.includes('静音')"));
  assert.equal(await exec("previews.length"),1);
  assert.equal(await exec("sel('[data-toggle=soundMuted]').getAttribute('aria-checked')"),'false');
  await exec("tap('#tab-0');tap('[name=scale][value=\"3\"]');tap('[data-toggle=autoStart]')");
  await wait(100);assert.equal(prefs.scale,3);assert(!prefs.autoStart);
  prefs.shortcutTaken=true;update();await wait(80);
  assert(await exec("!sel('.warning').hidden"));
  await exec("sel('#tab-0').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown'}))");
  assert.equal(await exec("document.activeElement.id"),'tab-1');
  // Change physical pixels per CSS pixel without changing the host desktop.
  for(const ratio of [1,1.25,1.5,1.75,2]){
    win.webContents.setZoomFactor(ratio);
    await wait(135);
    const metrics=await exec(`(()=>{
      const dot=parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--d'));
      return {pixels:dot*devicePixelRatio,font:parseFloat(getComputedStyle(sel('main')).fontSize),
        dot,overflow:sel('main').scrollWidth>sel('main').clientWidth || sel('main').scrollHeight>sel('main').clientHeight};
    })()`);
    assert(Math.abs(metrics.pixels-Math.round(metrics.pixels))<.001);
    assert(Math.abs(metrics.font-12*metrics.dot)<.01);
    assert(!metrics.overflow,JSON.stringify(metrics));
    console.log('Zoom',ratio,metrics);
  }
  win.webContents.setZoomFactor(1);
  await exec("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
  wc.send('pet:option','close','');
  await wait(160);assert(win.isDestroyed());
  assert.deepEqual(errors,[]);
};
