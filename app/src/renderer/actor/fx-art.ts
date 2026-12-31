import type { BodyDeform } from '../stage/body-physics.js';
import { handRect } from './hand-art.js';
import type { HandStamp } from './hands.js';
import type { ActorData, ActorFrameInstance } from './types.js';
import { headSurface, layoutFx, visibleDot, type Atlas, type Mark } from './fx-layout.js';
import { MangaFx, type FxInput, type FxMode } from './manga-fx.js';
import type { Actor3dController } from './controller.js';
import type { GrabPlayer } from './grab.js';

const configs=import.meta.glob<{symbols:Atlas}>('./fx/fx.json',{eager:true,import:'default'});
const atlas: Atlas=configs['./fx/fx.json']?.symbols??{};
const urls=import.meta.glob<string>('./fx/*.png',{query:'?inline',import:'default',eager:true});
const frames=new Map<string,{image:HTMLImageElement; pixels:Uint8ClampedArray}>();
let ready: Promise<void> | undefined;

export function loadFx(){
  ready??=Promise.all(Object.values(atlas).flatMap(({w,h,frames:files})=>files.map(async file=>{
    const url=urls['./fx/'+file];
    if(!url)return;
    try{
      const image=new Image();
      image.src=url;
      await image.decode();
      if(image.width!==w || image.height!==h)return;
      const canvas=document.createElement('canvas');
      canvas.width=w;canvas.height=h;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});
      if(!ctx)return;
      ctx.drawImage(image,0,0);
      frames.set(file,{image,pixels:ctx.getImageData(0,0,w,h).data});
    }catch{
      // Missing optional art must never disable the actor.
    }
  }))).then(()=>{});
  return ready;
}

function opaque(file:string,x:number,y:number){
  const frame=frames.get(file);
  return !!frame?.pixels[4*(y*frame.image.width+x)+3];
}

export function fxInput(now:number,ctl:Actor3dController,player?:GrabPlayer|null): FxInput {
  if(player)return {
    now,anim:player.released?'fall_0':'dragged',started:player.start,seed:0,
    grip:player.released?undefined:player.anchor.kind,dizzy:player.swing.dizzy,
  };
  return {now,...ctl.fxState,bristle:ctl.currentQuantized?.bristle};
}

export class FxLayer {
  private readonly timeline=new MangaFx();
  private mode: FxMode='auto';
  private since=0;
  marks: Mark[]=[];

  clear(){
    this.marks=[];
    this.timeline.clear();
  }

  preview(mode: FxMode, now:number){
    this.clear();
    this.mode=mode;
    this.since=now;
  }

  draw(ctx:CanvasRenderingContext2D, data:ActorData,frame:ActorFrameInstance,image:ImageData,
    input:FxInput,hands:HandStamp[],ox:number,oy:number,scale:number,dx=0,dy=0,deform?:BodyDeform){
    this.prepare(data,frame,image,input,hands,dx,dy,deform)?.(ctx,ox,oy,scale);
  }

  // The timeline advances even when the stage can keep its previous pixels.
  prepare(data:ActorData,frame:ActorFrameInstance,image:ImageData,
    input:FxInput,hands:HandStamp[],dx=0,dy=0,deform?:BodyDeform){
    this.marks=[];
    if(this.mode==='off' || !frames.size)return;
    const cues=this.mode==='auto'?this.timeline.step(input)
      : [{name:this.mode,age:(input.now-this.since)%1400,duration:1400}];
    if(!cues.length)return;
    const surface=headSurface(data,frame,image,deform);
    if(!surface)return;
    const blocked=hands.map(hand=>{
      const rect=handRect(hand);
      return {...rect,x:rect.x-dx,y:rect.y-dy};
    });
    this.marks=layoutFx(cues,atlas,surface,blocked,!!input.reduced,opaque,input.bristle);
    return (ctx:CanvasRenderingContext2D,ox:number,oy:number,scale:number)=>{
      for(const mark of this.marks){
        const {x,y,w,h,mirror}=mark;
        const art=frames.get(mark.file), sprite=atlas[mark.name];
        if(!art || !sprite)continue;
        ctx.save();
        ctx.imageSmoothingEnabled=false;
        ctx.translate(ox+(x+dx)*scale,oy+(y+dy)*scale);
        ctx.scale(scale,scale);
        if(mark.behind || sprite.clip){
          ctx.beginPath();
          for(let v=0;v<h;v++)for(let u=0;u<w;u++){
            if(visibleDot(mark,surface,x+u,y+v,sprite))ctx.rect(u,v,1,1);
          }
          ctx.clip();
        }
        if(mirror){ctx.translate(w,0);ctx.scale(-1,1);}
        ctx.drawImage(art.image,0,0);
        ctx.restore();
      }
    };
  }
}
