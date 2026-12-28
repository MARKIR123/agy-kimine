import manifest from './hands/hands.json';
import type { HandPose, HandStamp } from './hands.js';

export type HandColor = 'white' | 'skin' | 'off';
export const DEFAULT_HAND_COLOR: HandColor = 'white';

interface Sprite {
  w: number; h: number; anchor: number[];
  frames: {front: string; back?: string}[];
}
const sprites: Record<HandPose,Sprite> = manifest;
const files=import.meta.glob<string>('./hands/*.png',{query:'?inline',import:'default',eager:true});
const layers=new Map<string,{white:HTMLImageElement;skin:HTMLCanvasElement}>();
let ready: Promise<void> | undefined;
const skinColors=new Map([[0xfdfaff,0xfeeae1],[0xe8e0f6,0xf7d2cc],[0xccc0e4,0xfab4b7],[0xa89acc,0xda8096]]);

async function decode(file: string) {
  const white=new Image();
  white.src=files['./hands/'+file];
  await white.decode();
  const skin=document.createElement('canvas');
  skin.width=white.width;
  skin.height=white.height;
  const ctx=skin.getContext('2d')!;
  ctx.drawImage(white,0,0);
  const image=ctx.getImageData(0,0,skin.width,skin.height), d=image.data;
  for(let i=0;i<d.length;i+=4){
    const c=skinColors.get(d[i]*65536+d[i+1]*256+d[i+2]);
    if(c){d[i]=c>>16;d[i+1]=(c>>8)&255;d[i+2]=c&255;}
  }
  ctx.putImageData(image,0,0);
  layers.set(file,{white,skin});
}

export function loadHands(){
  ready??=Promise.all(Object.values(sprites).flatMap(s=>s.frames.flatMap(f=>
    f.back ? [decode(f.front),decode(f.back)] : [decode(f.front)]))).then(()=>{});
  return ready;
}

export function handRect(hand: HandStamp) {
  const {w,h,anchor:[ax,ay]}=sprites[hand.pose];
  // The manifest anchor lies inside the pad of the finger. Align the
  // outermost fingertip instead for cheek and chin contact.
  const tipX=hand.pose==='rub' && hand.cheek ? -1 : ax;
  const tipY=hand.pose==='chin' ? hand.frame-1 : ay;
  return {x:hand.x-(hand.mirror ? w-1-tipX : tipX),y:hand.y-tipY,w,h};
}

export function drawHands(ctx: CanvasRenderingContext2D, stamps: HandStamp[],
  layer: 'front'|'back', ox: number, oy: number, scale: number, color: HandColor=DEFAULT_HAND_COLOR) {
  if(color==='off')return;
  for(const hand of stamps){
    const sprite=sprites[hand.pose];
    const file=sprite.frames[hand.frame % sprite.frames.length][layer];
    const image=file && layers.get(file)?.[color];
    if(!image)continue;
    const {x,y,w,h}=handRect(hand);
    ctx.save();
    ctx.imageSmoothingEnabled=false;
    ctx.translate(ox+(x+(hand.mirror?w:0))*scale,oy+y*scale);
    if(hand.mirror)ctx.scale(-1,1);
    ctx.drawImage(image,0,0,w*scale,h*scale);
    ctx.restore();
  }
}
