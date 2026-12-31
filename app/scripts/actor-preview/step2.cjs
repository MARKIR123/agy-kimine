// Run from app/ after building. Never load the desktop main process or sidecar.
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const assert=require('node:assert/strict');
if(!process.versions.electron){
  const temp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'neon-step2-'));
  const dir=temp.path;
  const {build}=require('rolldown');
  build({input:'src/main/tray-menu.ts',platform:'node',output:{file:path.join(dir,'tray.cjs'),format:'cjs'}})
    .then(()=>require('node:child_process').execFileSync(require('electron'),
      [__filename,dir,'--user-data-dir='+dir,...process.argv.slice(2)],{stdio:'inherit',windowsHide:true}))
    .finally(()=>temp.remove());
  return;
}
const {app,BrowserWindow,Menu,ipcMain}=require('electron');
const dir=process.argv[2];
app.setPath('userData',dir);
const {trayTemplate}=require(path.join(dir,'tray.cjs'));
const settings={scale:2,toggleShortcut:'Ctrl+Alt+N',actor3d:true,soundMuted:true,soundVolume:0,chatter:'low',lighting:'off',
  screenWatch:'peek',reducedMotion:false,screenBlacklist:[],meetingApps:[]};
const now=Date.now();
const roots=[{id:'sample',title:'整理本周笔记',updatedAt:now},{id:'example',title:'窗台的薄荷',updatedAt:now-3600000}];
const history=[
  {ts:now-62000,role:'user',kind:'chat',text:'今天的笔记整理好了吗？'},
  {ts:now-48000,role:'cat',kind:'os',text:'还差一点点，别催嘛。'},
  {ts:now-2000,role:'cat',kind:'chat',text:'整理好啦，放桌上了。'},
];
let bound=null;
const state=()=>({...settings,visible:true,mainCandidates:roots,mainId:bound?.conversationId});
const sessions=()=>({main:{bound,online:true,delivery:'idle'},shown:[],overflow:0,all:[],aggregate:'idle'});
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const errors=[];
async function run(){
  const win=new BrowserWindow({show:false,transparent:true,frame:false,width:1080,height:650,
    webPreferences:{preload:path.resolve('out/preload/index.cjs'),contextIsolation:true,
      offscreen:true,backgroundThrottling:false,sandbox:true,nodeIntegration:false}});
  const wc=win.webContents;
  wc.on('console-message',e=>{if(e.level==='error')errors.push(e.message)});
  const exec=src=>wc.executeJavaScript(src);
  for(const [name,get] of Object.entries({'get-settings':()=>settings,'get-sessions':sessions,'get-menu-state':state,
    'get-chat-history':(_,old)=>old?[{...history[0],text:'旧记录'}]:history,
    'load-temper':()=>null,'work-area':()=>null,'walk-state':()=>null,'walk-to':()=>'cancelled'})){
    ipcMain.handle('pet:'+name,get);
  }
  ipcMain.on('pet:menu-action',(_,action)=>{
    if(action==='bindMain:sample'){
      bound={conversationId:'sample',title:roots[0].title,boundAt:now};
      wc.send('pet:sessions',sessions());
    }
  });
  await win.loadFile(path.resolve('out/renderer/index.html'));
  for(let i=0;i<180;i++){
    if(await exec("document.querySelector('#stage').dataset.bigMode==='actor3d'"))break;
    await wait(70);
  }
  await exec(`window.sel=s=>document.querySelector(s);
    window.press=id=>sel('[data-menu-id="'+id+'"]').click();
    window.menu=()=>{
      const el=sel('#stage'),w=el.width,h=el.height;
      const a=el.getContext('2d').getImageData(0,0,w,h).data;
      for(let y=Math.floor(h/2);y<h;y++)for(let x=Math.floor(w/2);x<w;x++)
        if(a[4*(y*w+x)+3]>160){
          el.dispatchEvent(new MouseEvent('contextmenu',{clientX:x*el.clientWidth/w,clientY:y*el.clientHeight/h,bubbles:true}));
          return;
        }
      throw Error('no actor');
    };true`);
  const images=[];
  async function shot(label,query){
    await exec("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))");
    await wait(500);
    const rect=await exec(`(()=>{
      const e=sel('${query}'),r=e.getBoundingClientRect();
      if(!r.width||!r.height)throw Error('hidden '+e.className);
      const pad=e.id==='tray-preview'?0:3;
      if (e.classList.contains('px-context-submenu') && r.x+4<sel('.px-context-menu').getBoundingClientRect().right)throw Error('submenu overlaps');
      const x=Math.max(0,Math.floor(r.x)-pad),y=Math.max(0,Math.floor(r.y)-pad);
      return {x,y,width:Math.ceil(r.right)-x+pad,height:Math.ceil(r.bottom)-y+pad};
    })()`);
    console.log(label,rect);
    const frame=await wc.capturePage(rect,{stayHidden:true});
    assert.ok(!frame.isEmpty());
    images.push({label,src:frame.toDataURL()});
  }
  wc.send('pet:main-bubble',{kind:'say',text:'请在桌面端输入 /kimine 绑定',choose:true});
  await shot('未绑定提示','.px-speech-bubble');
  await exec("sel('.px-speech-bubble').click()");
  await shot('绑定会话','.px-context-submenu');
  await exec("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
  await wait(240);
  await exec("sel('.px-hoverbar-btn').click();sel('.px-text-input').value='给今天的笔记加个标题';sel('.px-send-btn').click()");
  await wait(360);
  await exec("press('main-sample')");
  await wait(350);
  assert.equal(await exec("sel('.px-text-input').value"),'给今天的笔记加个标题');
  assert.ok(bound);
  await exec("sel('.px-input-bubble .px-titlebar-close').click();menu()");
  await shot('右键菜单','.px-context-menu');
  if(process.argv.includes('--settings')){
    await require('./check-settings.cjs')(win,state,errors);
    win.destroy();return;
  }
  await exec("press('mainSession')");
  await shot('已收藏会话','.px-context-submenu');
  await exec("press('chatHistory')");
  await shot('悄悄话本','.px-history-panel');
  await exec("sel('.px-history-footer button').click()");
  await wait(180);
  assert.equal(await exec("sel('.px-history-clear-btn').hidden && sel('.px-history-list').textContent.includes('旧记录')"),true);
  const native=Menu.buildFromTemplate(trayTemplate(state(),()=>{}));
  assert.ok(native.items.some(i=>i.label==='绑定会话'));
  const items=native.items.map(i=>({label:i.label,checked:i.checked && i.type==='checkbox',sub:!!i.submenu}));
  // Native tray windows cannot be opened in a hidden test. Render its actual
  // Electron Menu items in the isolated window without registering a Tray.
  await exec(`(()=>{
    const root=document.createElement('div');
    root.id='tray-preview';
    root.style.cssText='position:fixed;left:490px;top:14px;width:245px;background:#fbfafc;color:#302739;z-index:200;padding:10px;border:1px solid #bbb2c1;border-radius:10px;font:17px Microsoft YaHei';
    for(const item of ${JSON.stringify(items)}){
      const row=document.createElement('div');
      row.style.cssText='padding:7px 15px;display:flex;justify-content:space-between;white-space:pre';
      if(!item.label)row.style.cssText='border-top:1px solid #dfdbe2;margin:5px 0';
      const arrow=document.createElement('span');
      arrow.textContent=item.sub?'›':'';
      row.textContent=(item.checked?'✓  ':'    ')+item.label;
      row.append(arrow);root.append(row);
    }
    document.body.append(root);
  })()`);
  await shot('托盘菜单模板','#tray-preview');
  const png=await exec(`(async()=>{
    const cv=document.createElement('canvas');cv.width=1460;cv.height=752;
    const c=cv.getContext('2d');
    c.fillStyle='#ece8f2';c.fillRect(0,0,1460,752);
    const boxes=[[640,14,414,192],[640,218,414,254],[14,14,286,724],
      [640,484,414,254],[1066,14,380,724],[312,14,316,724]];
    let n=0;
    for(const {src,label} of ${JSON.stringify(images)}){
      const [x,y,w,h]=boxes[n++];
      const img=new Image();img.src=src;await img.decode();
      c.fillStyle='#fbfaff';c.fillRect(x,y,w,h);
      c.fillStyle='#52415f';c.font='bold 20px Microsoft YaHei';c.fillText(label,x+21,y+34);
      const k=Math.min((w-30)/img.width,(h-58)/img.height);
      c.drawImage(img,x+(w-img.width*k)/2,y+44+(h-50-img.height*k)/2,img.width*k,img.height*k);
    }
    return cv.toDataURL().split(',')[1];
  })()`);
  assert.deepEqual(errors,[]);
  fs.mkdirSync('../art/source/actor-live',{recursive:true});
  fs.writeFileSync('../art/source/actor-live/step2.png',Buffer.from(png,'base64'));
  win.destroy();
}
app.whenReady().then(run).then(()=>app.exit(0),e=>{console.error(e,errors);app.exit(1)});
