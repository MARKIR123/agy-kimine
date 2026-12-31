import type {Preferences,SettingsApi,Change} from '../shared/preferences.js';
import {chatterOptions} from '../shared/chatter.js';
import {shortcuts} from '../shared/toggle-shortcut.js';
import {NICKNAME_MAX} from '../shared/types.js';
import {VOICES,type Voice} from '../shared/voice.js';
import {icon,wallpaper} from './ui/menu-icons.js';
import {preview} from './audio/preview.js';
import './ui/retro.css';
import './settings.css';

declare global {interface Window {prefs:SettingsApi}}
const api=window.prefs;
const get=<T extends HTMLElement=HTMLElement>(selector:string)=>document.querySelector<T>(selector)!;
const all=(selector:string)=>Array.from(document.querySelectorAll<HTMLButtonElement>(selector));
const radios=()=>document.querySelectorAll<HTMLInputElement>('input[type=radio]');
const tabs=[
  ['paw','外观召唤'],['voice','小嗓门'],
  ['open','陪伴隐私'],['bind','绑定会话'],
] as const;
const voices={off:['不说话','只看文字和动作'],chime:['叮！','每句话轻轻响一声'],
  meow:['喵语','软软的，心声更轻'],beep:['像素哔哔','一个字一声']};
const watch=[['peek','瞄标题','只看程序名和窗口标题'],['watch','偶尔围观','会自己截图看一眼'],
  ['summon','叫我才看','你开口她才看'],['off','蒙眼','什么都不看']];
get('#close').innerHTML=icon('x');
get('nav').innerHTML=tabs.map(([pic,name],i)=>`<button id="tab-${i}" role="tab" aria-controls="page-${i}">${icon(pic)}<span>${name}</span></button>`).join('');
const radio=(key:keyof Change,value:string|number)=>`<input type="radio" name="${key}" value="${value}">`;
const segment=(key:keyof Change,value:string|number,label:string)=>`<label>${radio(key,value)}<span>${label}</span></label>`;
const option=(key:keyof Change,value:string,label:string,note:string,extra='')=>
  `<div class="option"><label>${radio(key,value)}<span>${label}</span><small>${note}</small></label>${extra}</div>`;
const toggle=(key:string,label:string,extra='')=>
  `<div class="row"><span>${label}</span>${extra}<button role="switch" aria-label="${label}" data-toggle="${key}"></button></div>`;
const volume=(key:string,label:string)=>
  `<label class="row"><span>${label}</span><input type="range" data-volume="${key}" min="0" max="100"><output></output></label>`;
const listen=(kind:Voice|'purr')=>`<button class="listen" data-listen="${kind}" aria-label="试听${kind==='purr'?'呼噜声':voices[kind][0]}">▶ 试听</button>`;
const pages=[
  `<section><h2>个头大小</h2><div class="row"><span>选一个</span><div class="seg" role="radiogroup" aria-label="个头大小">${[1,2,3,4].map(n=>segment('scale',n,n+'×')).join('')}</div></div></section>
   <section><h2>召唤暗号</h2><div class="seg row" role="radiogroup" aria-label="召唤暗号">${shortcuts.map(k=>segment('toggleShortcut',k,k==='off'?'关':k)).join('')}</div>
    <small>在哪都能叫她出来，或者让她躲起来。</small>
    <small class="warning" hidden>快捷键被占用，请换一个暗号。</small></section>
   <section><h2>自己出来</h2>${toggle('autoStart','打开 Antigravity，她就跟着出来')}</section>`,
  `<section><h2>音量</h2>${toggle('soundMuted','声音')}${volume('soundVolume','总音量')}</section>
   <section role="radiogroup" aria-label="说话声音"><h2>说话声音</h2>${VOICES.map(k=>option('voice',k,voices[k][0],voices[k][1],listen(k))).join('')}
    ${volume('voiceVolume','语音音量')}</section>
   <section><h2>撸猫呼噜</h2>${toggle('purrEnabled','摸她时呼噜',listen('purr'))}${volume('purrVolume','呼噜音量')}</section>`,
  `<section><h2>爱嘀咕</h2>${chatterOptions.map((c,i)=>option('chatter',c.mode,['安静','偶尔','话痨'][i],
    c.max?c.minutes+' 分钟一次，每天最多 '+c.max+' 次':'叫她才说话')).join('')}</section>
   <section><h2>偷看屏幕</h2>${watch.map(([key,name,note])=>option('screenWatch',key,name,note)).join('')}
    <small>窗口标题或程序名命中隐私名单<br>（密码管理器、银行、无痕窗口等）时不看。</small></section>`,
  `<section><h2>绑定过的会话</h2><div id="saved"></div></section>
   <section><h2>怎么绑定</h2><small>在桌面端主会话输入 /kimine 绑定，<br>也可以在命令后加空格和昵称。</small></section>`,
];

// A fixed four-by-four ordered dither, drawn once at native resolution.
function wallpaperShade(){
  const threshold=[0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5];
  const tile=document.createElement('canvas');
  tile.width=4;tile.height=255;
  const ctx=tile.getContext('2d')!;
  for(let y=0;y<tile.height;y++)for(let x=0;x<4;x++){
    if(y/16>threshold[(y%4)*4+x])ctx.fillRect(x,y,1,1);
  }
  return 'url('+tile.toDataURL()+')';
}
get('.desk').style.setProperty('--shade',wallpaperShade());
get('.desk').style.setProperty('--tile',wallpaper());
get('main').innerHTML=pages.map((content,i)=>`<article role="tabpanel" id="page-${i}" aria-labelledby="tab-${i}" hidden>${content}</article>`).join('');
let state:Preferences;
function fit(){
  const pixels=Math.max(1,Math.floor(Math.min(innerWidth/384,innerHeight/300)*devicePixelRatio+0.005));
  document.documentElement.style.setProperty('--d',pixels/devicePixelRatio+'px');
}
fit();
window.addEventListener('resize',fit);

const hints=['选个合适的大小和召唤暗号。','先试听，再选喜欢的声音。','决定她什么时候说话、看屏幕。','一次只绑定一个会话。'];
let stop:(()=>void)|undefined;
let currentTab=0;
const status=get('#status');
let description=hints[0];
function explain(text:string){
  status.textContent=description=text;
}
function switchTab(i:number){
  stop?.();stop=undefined;
  currentTab=i;
  explain(hints[i]);
  all('[role=tab]').forEach((b,j)=>{
    b.setAttribute('aria-selected',String(j===i));
    b.tabIndex=j===i?0:-1;
    get('#page-'+j).hidden=j!==i;
  });
  get('main').scrollTop=0;
}
all('[role=tab]').forEach((b,i)=>{
  b.onclick=()=>switchTab(i);
  b.onkeydown=e=>{
    const next=({ArrowUp:(i+3)%4,ArrowDown:(i+1)%4,Home:0,End:3} as Record<string,number>)[e.key];
    if(next===undefined)return;
    e.preventDefault();
    api.react('leave','');
    switchTab(next);
    get('#tab-'+next).focus();
  };
});
switchTab(0);
function close(){stop?.();stop=undefined;api.close()}
window.addEventListener('pagehide',()=>stop?.());
get('#close').onclick=close;
document.addEventListener('keydown',e=>{if(e.key==='Escape' && !e.isComposing)close()});

function button(label:string,onClick:()=>void){
  const b=document.createElement('button');
  b.dataset.option=label==='移除'?'remove':'session';
  b.textContent=label;
  b.onclick=onClick;
  return b;
}
function sessions(s:Preferences){
  const host=get('#saved');
  host.replaceChildren();
  if(!s.mainCandidates?.length)host.textContent='还没有收藏，请输入 /kimine 绑定。';
  for(const item of s.mainCandidates??[]){
    const current=item.id===s.mainId;
    const line=document.createElement('div');
    line.className='row session';
    const title=document.createElement('span');
    title.textContent=item.title||'未命名会话';
    title.title=title.textContent;
    const edit=button('改名',()=>{
      const input=document.createElement('input');
      input.maxLength=NICKNAME_MAX;
      input.setAttribute('aria-label','会话昵称');
      input.value=item.title.slice(0,NICKNAME_MAX);
      const save=()=>{
        if(!input.value.trim()){input.focus();return}
        api.edit(item.id,input.value.trim());
        sessions(state);
      };
      input.onkeydown=e=>{
        if(e.isComposing)return;
        if(e.key==='Enter')save();
        if(e.key==='Escape'){e.stopPropagation();sessions(state)}
      };
      line.replaceChildren(input,button('保存',save),button('取消',()=>sessions(state)));
      input.focus();input.select();
    });
    line.append(title);
    if(current){
      const mark=document.createElement('small');
      mark.textContent='正在用';
      line.append(mark);
    }else line.append(button('切换',()=>api.select(item.id)));
    line.append(edit,button('移除',()=>api.edit(item.id)));
    host.append(line);
  }
}
function update(s:Preferences){
  const refresh=!state || s.mainId!==state.mainId || JSON.stringify(s.mainCandidates)!==JSON.stringify(state.mainCandidates);
  state=s;
  for(const b of radios())b.checked=String(s[b.name as keyof Change])===b.value;
  for(const b of all('[data-toggle]')){
    const key=b.dataset.toggle as keyof Preferences;
    b.setAttribute('aria-checked',String(key==='soundMuted'?!s.soundMuted:!!s[key]));
  }
  for(const range of document.querySelectorAll<HTMLInputElement>('[data-volume]')){
    range.value=String(Math.round(Number(s[range.dataset.volume as keyof Change])*100));
    range.style.setProperty('--level',range.value+'%');
    range.nextElementSibling!.textContent=range.value+'%';
  }
  get('.warning').hidden=!s.shortcutTaken;
  if(stop && (s.soundMuted || !s.soundVolume)){
    stop();stop=undefined;
    api.react('click','silent');
    explain('现在是静音，打开声音后再试听。');
  }
  document.body.dataset.reducedMotion=String(s.reducedMotion??false);
  if(refresh)sessions(s);
}
for(const b of radios())b.onchange=()=>api.save({[b.name]:b.name==='scale'?Number(b.value):b.value});
for(const b of all('[data-toggle]'))b.onclick=()=>{
  const key=b.dataset.toggle!;
  if(key==='autoStart')api.autoStart();
  else if(state)api.save({[key]:!state[key as keyof Preferences]});
};
for(const range of document.querySelectorAll<HTMLInputElement>('[data-volume]'))range.oninput=()=>{
  range.nextElementSibling!.textContent=range.value+'%';
  range.style.setProperty('--level',range.value+'%');
  api.save({[range.dataset.volume!]:Number(range.value)/100});
};
for(const b of all('[data-listen]'))b.onclick=()=>{
  if(!state)return;
  stop?.();stop=undefined;
  const voice=b.dataset.listen as Voice|'purr';
  if(state.soundMuted || !state.soundVolume)return explain('现在是静音，打开声音后再试听。');
  if(voice==='off')return explain('不说话时只显示文字和动作。');
  if(!(voice==='purr'?state.purrVolume:state.voiceVolume))return explain('音量为零，调高后再试听。');
  stop=voice==='purr'?preview('purr',{...state,purrEnabled:true}):preview('say',{...state,voice});
  explain('试听不会改变已经选好的声音。');
};
const help:Record<string,string>={
  remove:'移除正在用的会话也会解除绑定。',blind:'蒙眼时不看屏幕。',quiet:'安静时，叫她才说话。',
  chatty:'话痨时也有每天的次数限制。',mute:'关闭声音会静音所有音效。',preview:'试听不会改变已经选好的声音。',
};
for(const action of ['mouseover','mouseout','click'] as const){
  document.addEventListener(action,e=>{
    if(!(e.target instanceof Element))return;
    const item=e.target.closest<HTMLElement>('button,label');
    if(!item || (e.relatedTarget instanceof Node && item.contains(e.relatedTarget)))return;
    if(action==='mouseout'){
      api.react('leave','');
      explain(hints[currentTab]);return;
    }
    const control=item.querySelector('input')??item;
    if(action==='click' && control!==item && e.target!==control)return;
    const {toggle,listen,volume,option}=control.dataset;
    let name=toggle??volume??option??control.getAttribute('name')??control.id;
    if(name==='screenWatch' && item.querySelector('input')?.value==='off')name='blind';
    if(name==='chatter')name=({off:'quiet',high:'chatty'} as Record<string,string>)[item.querySelector('input')!.value]??name;
    if(name==='soundMuted' && !state?.soundMuted)name='mute';
    if(listen)name=listen!=='off' && !state?.soundMuted && state?.soundVolume && (listen==='purr'?state.purrVolume:state.voiceVolume)?'preview':'silent';
    if(action==='mouseover')explain(help[name]??hints[currentTab]);
    if(name)api.react(action==='click'?'click':'hover',name);
  });
}
api.onReaction(message=>{status.textContent=message||description});
api.onChange(update);
void api.read().then(s=>{if(!state)update(s)});
