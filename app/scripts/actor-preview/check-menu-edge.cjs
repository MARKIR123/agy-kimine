// Run after npm run build from app/: node scripts/actor-preview/check-menu-edge.cjs [--root=<other out dir>]
// Opens the menu while she stands on the taskbar in both corners, at every size. Offscreen window only.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
if(!process.versions.electron){
  const tmp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'agy-menu-edge-'));
  try{require('node:child_process').execFileSync(require('electron'),
    [__filename,tmp.path,'--user-data-dir='+tmp.path,...process.argv.slice(2)],{stdio:'inherit',windowsHide:true,timeout:90000})}
  finally{tmp.remove()}
  return;
}
const {app,BrowserWindow,ipcMain}=require('electron');
app.setPath('userData',process.argv[2]);
const root=path.resolve(process.argv.find(a=>a.startsWith('--root='))?.slice(7)??'out');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const screenArea={x:0,y:0,width:2048,height:1104};
async function run(){
  const win=new BrowserWindow({show:false,frame:false,transparent:true,width:340,height:340,
    webPreferences:{offscreen:true,preload:path.join(root,'preload/index.cjs'),backgroundThrottling:false,contextIsolation:true,sandbox:true,nodeIntegration:false}});
  const wc=win.webContents,js=code=>wc.executeJavaScript(code);
  const settings={scale:2,soundMuted:true,soundVolume:0,actor3d:true,lighting:'off',screenWatch:'peek',chatter:'low',toggleShortcut:'Ctrl+Alt+N'};
  let center=1860,geo={footOffsetY:300,centerOffsetX:170},size=[340,340];
  const area=()=>{const {x=0,y=0,right=0}=geo.grabInset||{};
    return {x:center-geo.centerOffsetX+x,y:screenArea.height-geo.footOffsetY+y,width:size[0]-x-right,
      workArea:screenArea,displayId:1,footOffsetY:geo.footOffsetY-y,taskbarSide:'bottom'}};
  for(const [name,get] of Object.entries({'load-temper':()=>null,'get-settings':()=>settings,'work-area':area,
    'get-sessions':()=>({shown:[],all:[],overflow:0,aggregate:'idle'}),'get-chat-history':()=>[],'walk-to':()=>'cancelled',
    'walk-state':()=>({...area(),homeX:area().x,winWidth:area().width,walking:false}),
    'get-menu-state':()=>({...settings,visible:true,mainId:'a',mainCandidates:[{id:'a',title:'整理本周笔记'},{id:'b',title:'窗台的薄荷'}]})}))
    ipcMain.handle('pet:'+name,get);
  ipcMain.on('pet:set-stage-size',(_,w,h,g)=>{geo=g;size=[w,h];win.setContentSize(w,h);wc.send('pet:work-area',area())});
  await win.loadFile(path.join(root,'renderer/index.html'));
  for(let i=0;i<150 && !await js("document.querySelector('#stage').dataset.bigMode==='actor3d'");i++)await wait(70);
  let bad=0;
  for(const scale of [1,2,3,4])for(const x of [1860,190]){
    settings.scale=scale;center=x;wc.send('pet:settings',settings);await wait(350);wc.send('pet:work-area',area());await wait(150);
    await js(`(()=>{const el=document.querySelector('#stage'),w=el.width,h=el.height,a=el.getContext('2d').getImageData(0,0,w,h).data;
      for(let y=Math.floor(h/2);y<h;y++)for(let x=Math.floor(w/2);x<w;x++)if(a[4*(y*w+x)+3]>160)
        return el.dispatchEvent(new MouseEvent('contextmenu',{clientX:x*el.clientWidth/w,clientY:y*el.clientHeight/h,bubbles:true}));
      throw Error('no actor')})()`);
    await wait(450);
    const r=await js(`(()=>{const m=document.querySelector('.px-context-menu:not(.px-context-submenu)');
      const items=[...m.querySelectorAll('[data-menu-id]')].map(b=>[b.textContent,b.getBoundingClientRect()]),s=m.querySelector('.px-menu-shell').getBoundingClientRect();
      return {n:items.length,top:m.getBoundingClientRect().top,bottom:s.bottom,left:s.left,right:s.right,
        w:innerWidth,h:innerHeight,cut:items.filter(([,b])=>b.bottom>innerHeight).map(([t])=>t)}})()`);
    const wx=center-geo.centerOffsetX,wy=screenArea.height-geo.footOffsetY;
    const ok=r.n===7 && r.top>=0 && r.left>=0 && r.right<=r.w && r.bottom<=r.h && wy+r.top>=0 && wy+r.bottom<=screenArea.height && wx+r.left>=0 && wx+r.right<=screenArea.width;
    if(!ok)bad++;
    console.log(ok?'ok ':'BAD',scale+'x','cat',x,'items',r.n,'menu on screen y',Math.round(wy+r.top),'to',Math.round(wy+r.bottom),'of',screenArea.height,r.cut.join(' '));
    if(scale===2){const f=await wc.capturePage(undefined,{stayHidden:true});fs.mkdirSync('../art/source/actor-live',{recursive:true});
      fs.writeFileSync('../art/source/actor-live/menu-edge-'+(x>1000?'right':'left')+'.png',f.toPNG())}
    await js("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");await wait(200);
  }
  if(bad)throw Error(bad+' menus leave the screen');
}
app.whenReady().then(run).then(()=>app.exit(0),e=>{console.error(e.message);app.exit(1)});
