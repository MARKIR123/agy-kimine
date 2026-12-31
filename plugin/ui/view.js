'use strict';
const $ = id => document.getElementById(id);
const root = document.documentElement;
const system = matchMedia('(prefers-color-scheme: dark)');
let theme,variables=[];
const known = /^(?:--color-(?:background|text|border|ring)-(?:primary|secondary|tertiary|inverse|ghost|info|danger|success|warning|disabled)|--font-(?:sans|mono|weight-(?:normal|medium|semibold|bold)|(?:text|heading)-(?:xs|sm|md|lg|xl|2xl|3xl)-(?:size|line-height))|--border-(?:radius-(?:xs|sm|md|lg|xl|full)|width-regular)|--shadow-(?:hairline|sm|md|lg))$/;
function context(ctx = {}) {
  if ('theme' in ctx) theme = ['light','dark'].includes(ctx.theme) ? ctx.theme : undefined;
  root.dataset.theme = theme || (system.matches ? 'dark' : 'light');
  if ('styles' in ctx) {
    for (const key of variables) root.style.removeProperty(key);
    const values = ctx.styles?.variables || {};
    variables = Object.keys(values).filter(k => known.test(k) && typeof values[k] === 'string').sort();
    for (const k of variables) {
      if (k.startsWith('--color-') && CSS.supports('color',values[k]) && !/var\(/.test(values[k]))
        root.style.setProperty(k,values[k]);
      if (k === '--font-sans' && !/[();{}]/.test(values[k])) root.style.setProperty(k,values[k]);
    }
  }
}
system.addEventListener('change',()=>context());
context();

const card=$('card'),act=$('act'),home=$('home');
let ready=false,pending=false,refreshing=false,queued,sequence=0,reply;
function send(method,params,id){
  parent.postMessage({jsonrpc:'2.0',method,params,id},'*');
}
function request(method,params,timeout){
  return new Promise((resolve,reject)=>{
    const id=++sequence;
    const timer=setTimeout(()=>{reply=undefined;reject();},timeout);
    reply=msg=>{
      if(msg.id!==id)return;
      clearTimeout(timer);
      reply=undefined;
      if(msg.error || !msg.result)reject();
      else resolve(msg.result);
    };
    send(method,params,id);
  });
}
window.addEventListener('message',event=>{
  const msg=event.data;
  if(event.source!==parent || msg?.jsonrpc!=='2.0')return;
  if(msg.method==='ui/notifications/host-context-changed')context(msg.params);
  else if(!msg.method)reply?.(msg);
});
function show(mode,title,line,label,action='status'){
  if(card.className===mode && act.dataset.action===action && $('status').textContent===title &&
     $('line').textContent===line && act.textContent===label)return;
  act.dataset.action=action;
  card.className=mode;
  $('status').textContent=title;
  $('line').textContent=line;
  act.textContent=label;
  home.hidden=mode!=='on';
}
function paint(data,retry='status'){
  switch(data?.state){
    case 'running':return show('on','在桌面上','出门了，人在桌面上呢。','让她招个手','ping');
    case 'hidden':return show('on','已隐藏','基米奈藏起来了。','叫她出来','summon');
    case 'off':return show('off','窝里睡着了','……才没有在等你。','叫她出来','summon');
    case 'returning':return show('waiting','正在回窝','正在钻进窝里。','查看状态');
    case 'starting':return show('waiting','正在启动','等一下，耳朵还没理好。','查看状态');
    default:return show('error','没有回应',data?.reason||'暂时联系不上基米奈。','重试',retry);
  }
}
async function call(action){
  const response=await request('tools/call',{name:'kimine_pet_control',arguments:{action}},action==='dismiss'?27000:11000);
  return response.structuredContent;
}
async function run(action,background=false,observed){
  if(pending){
    if(refreshing && !background)queued??=action;
    return;
  }
  pending=true;
  refreshing=background;
  if(!background)act.disabled=home.disabled=true;
  let result;
  try{
    if(!ready){
      const init=await request('ui/initialize',{protocolVersion:'2026-01-26',
        appInfo:{name:'agy-kimine',version:'0.3.0'},appCapabilities:{}},8000);
      context(init.hostContext);
      send('ui/notifications/initialized',{});
      ready=true;
    }
    if(action==='summon'){
      const status=observed??await call('status');
      if(status?.state==='off'){
        paint(status);
        show('busy','正在启动','等一下，耳朵还没理好。','正在叫她…');
        await Promise.allSettled(document.querySelector('.sprite').getAnimations().map(a=>a.finished));
      }else if(status?.state!=='hidden')return paint(status);
    }
    if(action==='dismiss')show('on','正在回窝','正在钻进窝里。','等她回窝…');
    result=await call(action);
    paint(result,action);
  }catch{
    paint(null,ready?action:'status');
  }finally{
    pending=refreshing=false;
    if(!background)act.disabled=home.disabled=false;
    if(queued){
      const next=queued;
      queued=undefined;
      void run(next,false,result);
    }
  }
}
act.onclick=()=>run(act.dataset.action);
home.onclick=()=>run('dismiss');
function refresh(){if(ready && !document.hidden)run('status',true);}
window.addEventListener('focus',refresh);
document.addEventListener('visibilitychange',refresh);
run('status');
