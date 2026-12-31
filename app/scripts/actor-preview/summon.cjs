// From app/: node scripts/actor-preview/summon.cjs. No external host or real pet.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
if(!process.versions.electron){
  const profile=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'neon-panel-'));
  try{
    require('node:child_process').execFileSync(require('electron'),[__filename,'--user-data-dir='+profile.path,...process.argv.slice(2)],
      {stdio:'inherit',windowsHide:true,timeout:90000});
  }finally{profile.remove();}
  return;
}
const {app,BrowserWindow}=require('electron');
async function host(html,theme){
  document.body.style='display:flex;margin:0;background:'+(theme==='dark'?'#191a1e':'#f5f5f8');
  const check=(v,label)=>{if(!v)throw Error(label)};
  const next=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  async function mount(initial){
    const frame=document.createElement('iframe');
    frame.style='border:0;width:350px;height:384px';
    document.body.append(frame);
    const doc=()=>frame.contentDocument;
    const el=id=>doc().getElementById(id);
    const mode=()=>el('card')?.className;
    const idle=()=>doc().defaultView.timers.size===0;
    const actions=[];
    let state=initial,fail=false,hold=false,release;
    const until=async predicate=>{
      for(let i=0;i<150;i++){
        if(predicate())return;
        await next();
      }
      throw Error('timeout '+mode()+' '+actions);
    };
    const post=result=>frame.contentWindow.postMessage({jsonrpc:'2.0',...result},'*');
    window.addEventListener('message',e=>{
      if(e.source!==frame.contentWindow)return;
      const {method,params,id}=e.data;
      if(method==='ui/initialize')return post({id,result:{hostContext:{theme}}});
      if(method!=='tools/call')return;
      check(params.name==='kimine_pet_control','control only');
      const {action}=params.arguments;
      actions.push(action);
      if(action==='summon'){
        check(mode()==='busy' || state==='hidden','leave before spawn');
        state=fail?'error':'running';
      }
      if(action==='dismiss'){
        check(mode()==='on','no duplicate before desktop disappears');
        state='off';
      }
      const answer=()=>post({id,result:{structuredContent:{state,reason:fail?'启动失败，请检查安装。':undefined}}});
      if(hold && action==='status')release=answer;
      else answer();
    });
    frame.srcdoc=html.replace('<script>',`<script>
      window.timers=new Set();
      const start=window.setTimeout,stop=window.clearTimeout;
      window.setTimeout=(fn,ms)=>{const id=start(()=>{timers.delete(id);fn()},ms);timers.add(id);return id};
      window.clearTimeout=id=>{timers.delete(id);stop(id)};
      window.setInterval=()=>{throw Error('no polling')};
    `);
    await until(()=>actions.length>0 && idle());
    check(actions.join()==='status','one initial query');
    check(doc().documentElement.dataset.theme===theme,'theme');
    return {el,actions,mode,until,idle,doc,frame,set:s=>state=s,fail:()=>fail=true,
      slow:()=>hold=true,release:()=>{hold=false;release();},held:()=>!!release,
      refresh:()=>frame.contentWindow.dispatchEvent(new Event('focus'))};
  }
  const [a,b,c,d]=await Promise.all(['off','off','running','off'].map(mount));
  check(a.mode()==='off' && c.mode()==='on','states');
  check(c.doc().querySelector('.stage').offsetHeight===64 && !c.doc().querySelector('.sprite').offsetWidth,'paw strip');
  const css=b.doc().createElement('style');
  css.textContent='.busy .sprite{animation-play-state:paused}';
  b.doc().head.append(css);
  b.el('act').click();
  d.fail();d.el('act').click();
  await b.until(()=>b.mode()==='busy');
  await d.until(()=>d.mode()==='error');
  check(d.el('act').textContent==='重试','retry');
  check(!b.actions.includes('summon'),'no early start');
  await next();await next();
  const paints=performance.getEntriesByType('paint').map(p=>[p.name,p.startTime]);
  window.mouseTarget=()=>{
    check(!a.doc().hasFocus(),'iframe starts unfocused');
    a.slow();
    const rect=a.el('act').getBoundingClientRect();
    const box=a.frame.getBoundingClientRect();
    return {x:Math.round(box.x+rect.x+rect.width/2),y:Math.round(box.y+rect.y+rect.height/2)};
  };
  window.afterDown=async()=>{await a.until(a.held);return a.el('act').disabled;};
  window.afterUp=async()=>{
    a.release();
    await a.until(()=>a.mode()==='on');
    check(a.actions.filter(s=>s==='summon').length===1,'first click must summon once');
    const mutations=[];
    const observer=new MutationObserver(changes=>mutations.push(...changes));
    observer.observe(a.el('card'),{childList:true,attributes:true,subtree:true});
    a.refresh();
    await a.until(a.idle);
    observer.disconnect();
    check(mutations.length===0,'no DOM writes on unchanged status');
  };
  window.finish=async()=>{
    css.remove();
    await b.until(()=>b.mode()==='on');
    b.el('act').click();
    await b.until(()=>b.actions.at(-1)==='ping' && b.idle());
    b.el('home').click();
    await b.until(()=>b.mode()==='off');
    c.set('off');c.refresh();
    await c.until(()=>c.mode()==='off');
    c.set('running');c.el('act').click();
    await c.until(()=>c.mode()==='on');
    check(!c.actions.includes('summon'),'no stale launch');
    check([a,b,c,d].every(item=>item.idle()),'no remaining timers');
    return b.actions;
  };
  return paints;
}
async function releaseHost(html,theme){
  document.body.style='display:flex;margin:0;background:'+(theme==='dark'?'#191a1e':'#f5f5f8');
  const next=()=>new Promise(resolve=>setTimeout(resolve,16));
  const until=async predicate=>{
    for(let i=0;i<180;i++){if(predicate())return;await next();}
    throw Error('panel transition timed out');
  };
  const panels=await Promise.all(['offer','transfer','check','installed'].map(async variant=>{
    const frame=document.createElement('iframe');
    frame.style='border:0;width:350px;height:426px';
    document.body.append(frame);
    const el=id=>frame.contentDocument.getElementById(id);
    const calls=[];
    let state={state:'off',needsInstall:true},pending;
    if(variant==='installed')state={state:'off',installed:true};
    if(variant==='check')state={state:'installing',phase:'verify',revision:'v'};
    const reply=(id,result)=>frame.contentWindow.postMessage({jsonrpc:'2.0',id,result},'*');
    window.addEventListener('message',e=>{
      if(e.source!==frame.contentWindow)return;
      const {id,method,params}=e.data;
      if(method==='ui/initialize')return reply(id,{hostContext:{theme}});
      if(method!=='tools/call')return;
      const {action,confirmed}=params.arguments;
      calls.push(action);
      if(action==='summon')return reply(id,{structuredContent:{state:'consent'}});
      if(action==='install' && confirmed)state={state:'installing',phase:'download',percent:47,speed:6320,source:'GitHub',revision:'a'};
      if(action==='wait'){pending=id;return;}
      if(action==='cancel'){
        state={state:'error',reason:'已取消，下载进度已保留。'};
        reply(pending,{structuredContent:state});
      }
      if(action==='shortcut')state.shortcut=true;
      if(action==='cleanup' && confirmed)state={state:'off',needsInstall:true};
      reply(id,{structuredContent:state});
    });
    frame.srcdoc=html.replace('<script>',"<script>Object.defineProperty(document,'hidden',{value:false});");
    await until(()=>el('act')&&!el('act').disabled);
    if(variant==='offer'||variant==='transfer'){
      el('act').click();await until(()=>el('act').dataset.action==='install');
      if(calls.includes('install'))throw Error('early download');
      if(variant==='transfer'){
        el('act').click();await until(()=>!!pending && el('detail').textContent.includes('47%'));
      }
    }
    return {el,calls,finish:()=>reply(pending,{structuredContent:{state:'error',reason:'SHA-256 校验失败，已删除下载文件。'}})};
  }));
  window.more=async()=>{
    const [a,b,c,d]=panels;
    b.el('act').click();c.finish();
    d.el('shortcut').click();
    await until(()=>d.el('shortcut').textContent.includes('移除'));
    d.el('clean').click();await until(()=>d.el('card').className==='confirm');
    if(d.calls.includes('cleanup'))throw Error('early cleanup');
    await until(()=>b.el('card').className==='error' && c.el('card').className==='error');
    a.el('home').click();
    await next();await next();
  };
  window.complete=async()=>{
    const d=panels[3];
    d.el('act').click();
    await until(()=>d.calls.includes('cleanup'));
    return panels.map(p=>p.calls.join('/'));
  };
  await next();await next();
}
app.on('window-all-closed',()=>{});
async function main(){
  const {prepareArt}=await import('../plugin-local.mjs');
  const artwork=process.argv.includes('--art');
  if(artwork)prepareArt();
  const {page}=await import('../../../plugin/scripts/pet-mcp.mjs');
  const pixel=require('electron').nativeImage.createFromBitmap(Buffer.alloc(4),{width:1,height:1}).toPNG().toString('base64');
  const html=artwork?page():page(()=>pixel);
  console.log('HTML bytes',Buffer.byteLength(html));
  for(const theme of ['light','dark']){
    const win=new BrowserWindow({width:1400,height:384,useContentSize:true,show:false,webPreferences:{backgroundThrottling:false}});
    const source='<body><script>window.test=('+host.toString()+')('+JSON.stringify(html).replaceAll('<','\\u003c')+','+JSON.stringify(theme)+')</script>';
    const begin=performance.now();
    win.once('ready-to-show',()=>console.log(theme,'first paint ms',Math.round(performance.now()-begin)));
    await win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(source));
    const js=s=>win.webContents.executeJavaScript(s);
    await js('window.test');
    const dir='../art/source/actor-live/';
    fs.mkdirSync(dir,{recursive:true});
    if(artwork)fs.writeFileSync(dir+'summon-'+theme+'.png',(await win.webContents.capturePage()).toPNG());
    // Enable a focused host in the hidden test window. Chromium routes the
    // actual mouse press through the iframe and focuses it before the click.
    const input=win.webContents.debugger;
    input.attach();
    await input.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
    const point=await js('mouseTarget()');
    const mouse=type=>input.sendCommand('Input.dispatchMouseEvent',{...point,type,button:'left',clickCount:1});
    await mouse('mousePressed');
    console.log('disabled during slow focus refresh',await js('afterDown()'));
    await mouse('mouseReleased');
    await js('afterUp()');
    input.detach();
    console.log(await js('finish()'));
    const preview='<body><script>window.test=('+releaseHost.toString()+')('+JSON.stringify(html).replaceAll('<','\\u003c')+','+JSON.stringify(theme)+')</script>';
    win.setContentSize(1400,426);
    console.log('install previews',theme);
    await win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(preview));
    await js('window.test');
    console.log('previews ready');
    const capture=async label=>{
      if(!artwork)return;
      await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(resolve,100))))');
      fs.mkdirSync('../art/source/summon',{recursive:true});
      fs.writeFileSync('../art/source/summon/pack-'+label+'-'+theme+'.png',(await win.webContents.capturePage()).toPNG());
    };
    await capture('install');
    await js('more()');
    await capture('cleanup');
    console.log(await js('complete()'));
    win.destroy();
  }
}
app.whenReady().then(main).then(()=>app.exit(0),e=>{console.error(e.message);app.exit(1)});
