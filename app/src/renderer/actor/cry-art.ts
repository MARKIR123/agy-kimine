import type { CryFrame } from './cry.js';

type Dot = [x:number,y:number,r:number,g:number,b:number];
type Layers = Record<'face'|'mouth'|'tears'|'cuffs'|'highlights', Dot[]>;
const sources=import.meta.glob<Layers>('./cry.local.json',{eager:true,import:'default'});
const layers=Object.values(sources)[0];

// Optional native-pixel decals. Keep the built-in 3D expression if the
// private source has not been prepared. The frame owns and reuses its buffer.
export function paintCry(image:ImageData, face:CryFrame, folded:boolean) {
  if (!layers || image.width!==128 || image.height!==144) return;
  const pixels=image.data;
  const rise=Math.round(face.rise);
  const nod=Math.round(2*face.lower);
  function put(x:number,y:number,r:number,g:number,b:number){
    const i=4*((y-rise)*128+x);
    pixels[i]=r;pixels[i+1]=g;pixels[i+2]=b;pixels[i+3]=255;
  }
  for(const [x,y,r,g,b] of layers.face){
    // The jaw rests against the hands, so take up the nod in the cheeks.
    const down=y<72 ? nod : Math.round(nod*Math.max(0,(76-y)/4));
    put(x,y+down,r,g,b);
  }
  // Let the pupils track down independently of the head. Preserve the
  // outline and sclera, displacing only the interior of each iris.
  if(face.lower>.55) {
    for(const [left,top] of [[53,65],[71,64]]) {
      for(let y=top+5;y>top;y--)for(let x=left;x<left+6;x++){
        const dst=4*((y+nod-rise)*128+x);
        pixels.copyWithin(dst,dst-512,dst-508);
      }
    }
  }
  if(folded){
    for(const dot of layers.cuffs)put(...dot);
    for(const [x,y,r,g,b] of layers.highlights)put(x,y+rise,r,g,b);
    // Trim a single protruding outline pixel on the upright tuft. Only
    // move a contour when both neighbours are already one pixel inward.
    const row=128*4;
    for(let y=26;y<=31;y++){
      const i=4*(128*y+54);
      if(pixels[i+3] && !pixels[i-row+3] && !pixels[i+row+3] &&
          pixels[i-row+7] && pixels[i+row+7]){
        pixels.copyWithin(i+4,i,i+4);
        pixels.fill(0,i,i+4);
      }
    }
  }
  for(const [x,y,r,g,b] of layers.mouth){
    const dy=face.lip===1 && x>=62 && x<=66 ? -1 : face.lip===2 && x<63 ? 1 : 0;
    put(x,y+dy,r,g,b);
  }
  if(face.ms<360) {
    for(const dot of layers.tears)put(...dot);
    return;
  }
  for(const [side,phase] of face.tears.entries()){
    // The pool remains on the outer lid. A bead rolls inward down the
    // cheek, then clears the palm and disappears behind the cuff.
    for(const [x,y,r,g,b] of layers.tears){
      if((x>64)!==!!side || y>=75)continue;
      if(phase>.83 && (x===49 || x===80 || y===(side?72:73)))continue;
      put(x,y+nod,r,g,b);
    }
    const t=Math.min(1,phase/.72),fall=Math.max(0,(phase-.72)/.28);
    const y=Math.round(73+nod+(5-nod)*t+7*fall*fall)-(side?1:0);
    const x=side ? 77-Math.round(2*t) : 51+Math.round(2*t);
    if(fall<.88){
      put(x,y,199,236,246);
      put(x,y+1,154,232,255);
      put(x+1,y+1,154,232,255);
      if(fall<.45)put(x+1,y,154,232,255);
    }
  }
}
