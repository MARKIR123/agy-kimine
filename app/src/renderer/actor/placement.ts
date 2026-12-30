import type { SleepImage } from './nest.js';

export function screenPixel(css:number,ratio=globalThis.devicePixelRatio||1) {
  return Math.round(css*ratio)/ratio;
}

// Keep animation and physics in native dots. Snap exactly once, after scale
// and origin. Pointer inversion, gloves and UI use the same displayed offset.
export function placeImage(source:SleepImage,ox:number,oy:number,scale:number,ratio=globalThis.devicePixelRatio||1):SleepImage {
  const dx=(screenPixel(ox+source.dx*scale,ratio)-ox)/scale;
  const dy=(screenPixel(oy+source.dy*scale,ratio)-oy)/scale;
  const shift = <T extends {x:number;y:number}>(p:T)=>({...p,x:p.x+(dx-source.dx),y:p.y+(dy-source.dy)});
  return {...source,dx,dy,contacts:source.contacts?.map(shift),bounds:source.bounds && shift(source.bounds)};
}

export function visiblePixel({image,dx,dy}:SleepImage,x:number,y:number) {
  const u=Math.floor(x-dx),v=Math.floor(y-dy);
  return u>=0 && v>=0 && u<image.width && v<image.height && !!image.data[(v*image.width+u)*4+3];
}
