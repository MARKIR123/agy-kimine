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
let ready=false,pending=false,refreshing=false,queued,sequence=0,epoch=0;
const replies=new Map();
function send(method,params,id){
  parent.postMessage({jsonrpc:'2.0',method,params,id},'*');
}
function request(method,params,timeout){
  return new Promise((resolve,reject)=>{
    const id=++sequence;
    const timer=setTimeout(()=>{replies.delete(id);reject();},timeout);
    replies.set(id,msg=>{
      if(msg.id!==id)return;
      clearTimeout(timer);
      replies.delete(id);
      if(msg.error || !msg.result)reject();
      else resolve(msg.result);
    });
    send(method,params,id);
  });
}
window.addEventListener('message',event=>{
  const msg=event.data;
  if(event.source!==parent || msg?.jsonrpc!=='2.0')return;
  if(msg.method==='ui/notifications/host-context-changed')context(msg.params);
  else if(!msg.method)replies.get(msg.id)?.(msg);
});
function show(mode,title,line,label,action='status'){
  if(card.className===mode && act.dataset.action===action && $('status').textContent===title &&
     $('line').textContent===line && act.textContent===label)return;
  act.hidden=false;
  home.textContent='送她回窝';
  act.dataset.action=action;
  card.className=mode;
  $('status').textContent=title;
  $('line').textContent=line;
  act.textContent=label;
  home.hidden=mode!=='on';
}
function visible(el,on){if(el.hidden===on)el.hidden=!on;}
function paint(data,retry='status'){
  const active=data?.state==='installing';
  visible($('transfer'),active);
  visible($('manage'),!!data?.installed && !active);
  if(data?.installed){
    const title=data.shortcut?'从开始菜单移除':'放到开始菜单';
    if($('shortcut').textContent!==title)$('shortcut').textContent=title;
    visible($('clean'),data.state==='off');
  }
  switch(data?.state){
    case 'consent':
      show('off','首次使用','下载 158 MB，安装后约占 400 MB。','下载并叫她出来','install');
      home.hidden=false;home.textContent='暂不下载';return;
    case 'installing':{
      const downloading=data.phase==='download';
      const phases={prepare:'正在准备',download:'正在下载',verify:'正在校验文件',extract:'正在解压',start:'正在启动'};
      const title=phases[data.phase]||phases.prepare;
      show('install',title,downloading?'正在为基米奈准备新家。':'关掉面板也会继续。','取消','cancel');
      act.hidden=data.phase==='start';
      if(downloading)$('meter').value=data.percent;else $('meter').removeAttribute('value');
      $('detail').textContent=downloading?data.percent+'% · '+data.source+' · '+data.speed+' KB/s':title;
      return;
    }
    case 'running':return show('on','在桌面上',data.reason||'出门了，人在桌面上呢。','让她招个手','ping');
    case 'hidden':return show('on','已隐藏','基米奈藏起来了。','叫她出来','summon');
    case 'off':return show('off','窝里睡着了',data.reason||'……才没有在等你。','叫她出来','summon');
    case 'returning':return show('waiting','正在回窝','正在钻进窝里。','查看状态');
    case 'starting':return show('waiting','正在启动','等一下，耳朵还没理好。','查看状态');
    default:return show('error',data?.reason?.includes('已取消')?'已取消':data?.reason?.includes('校验')?'校验失败':'没有回应',data?.reason||'暂时联系不上基米奈。','重试',retry);
  }
}
async function call(action,revision){
  const args={action};
  if(action==='install'||action==='cleanup')args.confirmed=true;
  if(action==='wait')args.revision=revision;
  const response=await request('tools/call',{name:'kimine_pet_control',arguments:args},action==='dismiss'||action==='wait'?27000:18000);
  return response.structuredContent;
}
async function follow(state,id){
  try{
    while(state?.state==='installing' && id===epoch && !document.hidden){
      state=await call('wait',state.revision||'');
      if(id!==epoch)return;
      if(state?.state==='running'){
        const current=await call('status');
        if(id!==epoch)return;
        state={...current,reason:state.reason};
      }
      paint(state,'summon');
    }
  }catch{if(id===epoch)paint();}
}
async function run(action,background=false,observed){
  if(pending){
    if(refreshing && !background)queued??=action;
    return;
  }
  const id=++epoch;
  pending=true;
  refreshing=background;
  if(!background)act.disabled=home.disabled=true;
  let result;
  try{
    if(!ready){
      const init=await request('ui/initialize',{protocolVersion:'2026-01-26',
        appInfo:{name:'agy-kimine',version:'0.4.0'},appCapabilities:{}},8000);
      context(init.hostContext);
      send('ui/notifications/initialized',{});
      ready=true;
    }
    if(action==='summon'||action==='install'){
      const status=observed??await call('status');
      if(status?.state==='off' && (action==='install'||!status.needsInstall)){
        paint(status);
        show('busy','正在启动','等一下，耳朵还没理好。','正在叫她…');
        await Promise.allSettled(document.querySelector('.sprite').getAnimations().map(a=>a.finished));
      }else if(status?.state!=='hidden' && status?.state!=='off'){
        paint(status);
        if(status?.state==='installing')void follow(status,id);
        return;
      }
    }
    if(action==='dismiss')show('on','正在回窝','正在钻进窝里。','等她回窝…');
    result=await call(action);
    paint(result,['cleanup','install','cancel','shortcut'].includes(action)?'status':action);
    if(result?.state==='installing')void follow(result,id);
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
home.onclick=()=>run(['install','cleanup'].includes(act.dataset.action)?'status':'dismiss');
$('shortcut').onclick=()=>run('shortcut');
$('clean').onclick=()=>{
  if(pending)return;
  $('manage').hidden=true;
  show('confirm','清理基米奈','删除桌宠和运行时，保留记忆、聊天记录和设置。','确认清理','cleanup');
  home.hidden=false;home.textContent='取消';
};
function refresh(){if(ready && !document.hidden && !['cleanup','install'].includes(act.dataset.action))run('status',true);}
window.addEventListener('focus',refresh);
document.addEventListener('visibilitychange',refresh);
run('status');
