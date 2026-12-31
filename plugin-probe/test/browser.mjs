// Run with the existing Electron dependency in app/. The host is an
// in-memory HTML document; no plugin install, network or real clipboard.
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { page } from '../scripts/server.mjs';

async function exercise(panel, inline) {
  function check(value,reason) { if (!value) throw Error(reason); }
  const frame = document.createElement('iframe');
  frame.style = 'border:none;width:352px;height:790px';
  document.body.append(frame);
  let init, calls=0, clip='', block=true;
  const actions=[];
  const doc=()=>frame.contentDocument;
  const el=id=>doc().getElementById(id);
  const text=id=>el(id).textContent;
  const post=message=>frame.contentWindow.postMessage({jsonrpc:'2.0',...message},'*');
  const notify=(name,params)=>post({method:'ui/notifications/'+name,params});
  const waitFor=predicate=>new Promise(resolve=>{
    if(predicate()) return resolve();
    const observer=new MutationObserver(()=>{
      if(predicate()){observer.disconnect();resolve();}
    });
    observer.observe(doc().body,{childList:true,subtree:true,attributes:true});
  });
  const receive=()=>new Promise(resolve=>{
    const listener=e=>{
      if(e.source!==frame.contentWindow)return;
      window.removeEventListener('message',listener);
      resolve(e.data);
    };
    window.addEventListener('message',listener);
  });
  async function mount(html,ctx) {
    const first=receive();
    frame.srcdoc=html;
    init=await first;
    check(init.method==='ui/initialize' && init.params.protocolVersion==='2026-01-26','initialize');
    check(el('act').disabled && text('act')==='叫她出来','paint before tool result');
    Object.defineProperty(frame.contentWindow.navigator,'clipboard',{value:{
      writeText:async s=>{if(block)throw Error('blocked');clip=s;}
    },configurable:true});
    const ack=receive();
    post({id:init.id,result:{hostContext:ctx,protocolVersion:init.params.protocolVersion,hostCapabilities:{}}});
    check((await ack).method==='ui/notifications/initialized','initialized');
  }
  async function click(button,action,from,outside) {
    const request=receive();
    el(button).click();
    const msg=await request;
    check(msg.method==='tools/call' && msg.params.name==='probe_action' &&
      msg.params.arguments.action===action && msg.params.arguments.from===from,'button RPC');
    actions.push(action);
    if(from==='panel' && action==='summon')check(el('card').className==='busy','leaving');
    post({id:msg.id,result:{structuredContent:{outside,count:++calls},_meta:{events:[
      {tool:'probe_action',event:'PreToolUse',hasConversation:false}
    ]}}});
    await waitFor(()=>!el('act').disabled);
  }
  await mount(panel,{theme:'light',styles:{variables:{'--color-text-primary':'#123456','--secret-private':'private'}}});
  check(text('theme')==='浅色' && text('names')==='--color-text-primary','light theme and whitelist');
  check(frame.contentWindow.getComputedStyle(doc().body).color==='rgb(18, 52, 86)','host color');
  notify('tool-input',{arguments:{}});
  await waitFor(()=>text('source').includes('手动'));
  notify('tool-result',{structuredContent:{outside:false,count:0,agent:false,panelClicks:0}});
  await click('act','summon','panel',true);
  check(el('card').className==='on' && !el('home').hidden,'outside');
  check(!doc().querySelector('.sprite').offsetWidth && doc().querySelector('.stage').offsetHeight===64,'paws only');
  check(text('counter').includes('本页 1 次') && text('hooks').includes('无会话'),'counter and hook');
  notify('host-context-changed',{theme:'dark',styles:{variables:{}}});
  await waitFor(()=>text('theme')==='深色');
  check(text('names')==='未收到' && !doc().documentElement.style.getPropertyValue('--color-text-primary'),'clear variables');
  await click('act','ping','panel',true);
  notify('tool-result',{structuredContent:{outside:true,count:calls,panelClicks:2,agent:true}});
  await waitFor(()=>text('source').includes('代理打开'));
  check(text('kept').includes('保留了 2 次'),'retained view');
  el('copy').click();
  await waitFor(()=>!el('report').hidden);
  check(el('report').selectionEnd===el('report').value.length && !el('report').value.includes('private'),'manual copy');
  block=false;el('copy').click();
  await waitFor(()=>text('feedback').includes('已复制'));
  check(clip===el('report').value,'same clipboard report');
  await mount(panel,{});
  check(text('theme').includes('未收到') && text('names')==='未收到','missing theme');
  notify('tool-result',{structuredContent:{outside:true,count:calls,panelClicks:2,agent:false}});
  await waitFor(()=>text('kept').includes('重置'));
  check(text('counter').includes('本页 0 次'),'new page');
  await click('home','dismiss','panel',false);
  check(el('card').className==='off' && el('home').hidden,'return home');
  frame.style.height='150px';
  await mount(inline,{theme:'dark'});
  const size=await receive();
  check(size.method==='ui/notifications/size-changed' && size.params.height===120,'inline height');
  for(const w of [260,320,420]){
    frame.style.width=w+'px';
    check(el('card').offsetHeight===120 && doc().body.scrollWidth<=w,'fits inline');
  }
  await click('act','summon','inline',true);
  check(el('act').hidden && !doc().querySelector('.sprite').offsetWidth && text('line').includes('出门了'),'inline text only');
  return {actions,bytes:[new Blob([panel]).size,new Blob([inline]).size]};
}

if (!process.versions.electron) {
  const dir = mkdtempSync(join(tmpdir(),'probe-browser-'));
  try {
    const electron = createRequire(new URL('../../app/package.json',import.meta.url))('electron');
    execFileSync(electron,[fileURLToPath(import.meta.url),'--user-data-dir='+dir,'--disable-background-networking'],{
      timeout:30000,stdio:'inherit',windowsHide:true,
    });
  } finally { rmSync(dir,{recursive:true,force:true,maxRetries:3}); }
} else {
  const {app,BrowserWindow}=await import('electron');
  app.whenReady().then(async()=>{
    const win=new BrowserWindow({show:false,webPreferences:{sandbox:true,nodeIntegration:false,backgroundThrottling:false}});
    const wc=win.webContents;
    wc.on('console-message',event=>{if(event.level==='error')console.error(event.message)});
    await win.loadURL('data:text/html,<body></body>');
    const args=[page('panel'),page('inline')].map(s=>JSON.stringify(s)).join(',');
    const result=await wc.executeJavaScript('('+exercise.toString()+')('+args+')');
    console.log('Fake host passed',result);
    win.destroy();
    app.quit();
  }).catch(e=>{console.error(e);app.exit(1)});
}
