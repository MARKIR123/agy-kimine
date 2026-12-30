import './ui/style.css';
import { SpritePlayer } from './sprites/atlas.js';
import { resolveSpritePack } from './sprites/loader.js';
import { MiniCatActor } from './stage/minicat.js';
import { StatusCardView } from './ui/card.js';
import { MINI_H, MINI_W, type MiniState, type MiniPort } from '../shared/mini.js';
import type { ProgressView } from '../shared/types.js';

const port = (window as unknown as {mini:MiniPort}).mini;
const canvas = document.querySelector('canvas')!;
canvas.width=MINI_W;
canvas.height=MINI_H;
const ctx=canvas.getContext('2d',{willReadFrequently:true})!;
const ui=document.querySelector('#ui-root')!;
const {atlas,imageUrl}=resolveSpritePack().mini;
const image=new Image();
image.src=imageUrl;
const player=new SpritePlayer(atlas,image);
let actor:MiniCatActor;
let state:MiniState;
let timer:number|undefined;
let lastFrame='';
let card:StatusCardView|undefined;
let progress:ProgressView|null=null, expanded=false, loading=false;
let press:{id:number;x:number;y:number;drag:boolean;rub:boolean}|null=null;
let heartUntil=0, over=false;

function renderCard(){
  if(!state.card){
    card?.element.remove();
    card=undefined;
    expanded=false;
    return;
  }
  const options={session:state.view,slotIndex:state.slot,expanded,progress,
    loadingProgress:loading,pinnableClose:true};
  if(!card){
    card=new StatusCardView(options,{
      onClose:()=>port.send('close'),onMarkRead:()=>port.send('read'),onGoLook:()=>port.send('look'),
      onLayoutChange:()=>{},onHoverChange:()=>{},
      async onReadProgress(){
        expanded=!expanded;
        if(expanded && !loading){
          loading=true;
          renderCard();
          try{progress=await port.progress()}catch{progress=null}finally{loading=false}
        }
        renderCard();
        return progress;
      },
    });
    ui.append(card.element);
  }else card.update(options);
  const el=card.element;
  const s=state.scale;
  Object.assign(el.style,{position:'absolute',maxHeight:168*s+'px',overflowY:'auto'});
  el.style.left=Math.max(3*s,Math.min(innerWidth-el.offsetWidth-3*s,
    state.left+MINI_W*s/2-el.offsetWidth/2))+'px';
  el.style.top=Math.max(3*s,state.top-el.offsetHeight-4*s)+'px';
}

function draw(){
  clearTimeout(timer);
  if(!state || document.hidden)return;
  const now=performance.now();
  const frame=actor.update(now);
  if(actor.left){port.send('left');return}
  const heart=now<heartUntil && !state.leaving;
  const anim=state.leaving?'leave':press?.drag || state.drop==='fall'?'shocked':state.drop==='land'?'idle':heart?'idle':state.walking?'walk':frame.anim;
  player.play(anim);
  if(!state.reduced)player.update(now);
  const index=player.currentFrameIndex;
  const bob=state.walking && index%2 ? 2 : 0;
  const key=[anim,index,heart,bob,state.walking].join('/');
  if(key!==lastFrame){
    lastFrame=key;
    canvas.dataset.anim=anim;
    ctx.clearRect(0,0,MINI_W,MINI_H);
    ctx.imageSmoothingEnabled=false;
    ctx.save();
    if(state.walking===1){ctx.translate(MINI_W,0);ctx.scale(-1,1)}
    player.draw(ctx,(MINI_W-atlas.nativeSize.w)/2,MINI_H-atlas.baseline-1-bob,1);
    ctx.restore();
    if(heart){
      ctx.fillStyle='#fc5895';
      for(const [i,w] of [6,8,8,6,4,2].entries())ctx.fillRect(28-w/2,2+i,w,1);
      ctx.clearRect(27,2,2,1);
    }
  }
  if(!state.reduced || state.leaving || heart){
    const duration=atlas.anims[anim].ms;
    const ms=(Array.isArray(duration)?duration[index]:duration) || 140;
    timer=window.setTimeout(draw, Math.max(65,Math.min(ms,heart || frame.reporting ? 100 : 250)));
  }
}
function hit(x:number,y:number){
  const r=canvas.getBoundingClientRect();
  if(x<r.left || y<r.top || x>=r.right || y>=r.bottom)return false;
  return ctx.getImageData(Math.floor((x-r.left)*MINI_W/r.width),Math.floor((y-r.top)*MINI_H/r.height),1,1).data[3]>15;
}
function track(e:MouseEvent){
  if(!state || state.leaving || press)return;
  const next=hit(e.clientX,e.clientY) || !!document.elementFromPoint(e.clientX,e.clientY)?.closest('.px-card');
  if(next!==over){over=next;port.send(over?'over':'out')}
}
document.addEventListener('mousemove',track);
document.addEventListener('pointermove',track);
document.addEventListener('mouseleave',()=>{
  if(!press){over=false;port.send('out')}
});
canvas.onpointerdown=e=>{
  if(!state || state.leaving || press || e.button>1 || !hit(e.clientX,e.clientY))return;
  e.preventDefault();
  if(canvas.hasPointerCapture(e.pointerId)===false && e.isTrusted)canvas.setPointerCapture(e.pointerId);
  press={id:e.pointerId,x:e.screenX,y:e.screenY,drag:e.button===1 || e.altKey,rub:false};
  port.send('press');
  if(press.drag)port.send('hold');
  draw();
};
canvas.onpointermove=e=>{
  if(!press || press.id!==e.pointerId)return;
  if(press.drag){port.send('move');return}
  if(Math.hypot(e.screenX-press.x,e.screenY-press.y)>4){
    if(!press.rub)port.send('rub');
    press.rub=true;
    heartUntil=performance.now()+850;
    draw();
  }
};
function release(click:boolean){
  if(!press)return;
  if(click && !press.drag && !press.rub)port.send(state.card?'close':'open');
  port.send(press.drag?'drop':'release');
  press=null;
  over=false;
  port.send('out');
  draw();
}
canvas.onpointerup=e=>{if(e.pointerId===press?.id){release(true);track(e)}};
canvas.onpointercancel=canvas.onlostpointercapture=()=>release(false);
document.onvisibilitychange=()=>{if(document.hidden)release(false);draw()};
window.addEventListener('resize',renderCardIfReady);
function renderCardIfReady(){if(state?.card)renderCard()}

port.onState(next=>{
  const now=performance.now();
  if(!state || (state.leaving && !next.leaving))actor=new MiniCatActor(next.view);
  else actor.sync(next.view,now);
  if(next.leaving && !state?.leaving){
    press=null;
    actor.leave(now);
  }
  state=next;
  document.documentElement.style.setProperty('--s',String(next.scale));
  document.documentElement.dataset.reducedMotion=String(next.reduced);
  Object.assign(canvas.style,{left:next.left+'px',top:next.top+'px',width:MINI_W*next.scale+'px',height:MINI_H*next.scale+'px'});
  renderCard();
  draw();
});
image.decode().then(()=>port.send('ready'));
