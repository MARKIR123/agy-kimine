import type {Rectangle} from 'electron';

// Choose the largest whole physical dot that fits beside the actor.
export function settingsBounds(area:Rectangle,ratio:number,pet:Rectangle){
  const right=pet.x+pet.width+8;
  const left=pet.x-8;
  const room=Math.max(area.x+area.width-right,left-area.x);
  const max=Math.min(area.width/384,area.height/300);
  // On narrow displays try the space above or below before overlapping the pet.
  const above=pet.y-area.y-8;
  const below=area.y+area.height-pet.y-pet.height-8;
  const vertical=room*ratio<384 && Math.max(above,below)*ratio>=300;
  const available=vertical?Math.max(above,below)/300:room/384;
  const pixels=Math.max(1,Math.min(Math.round(2*ratio),Math.floor(Math.min(max,available)*ratio)));
  const width=Math.ceil(384*pixels/ratio),height=Math.ceil(300*pixels/ratio);
  const x=vertical?pet.x+(pet.width-width)/2:area.x+area.width-right>=left-area.x?right:left-width;
  const y=vertical?(above>=below?pet.y-height-8:pet.y+pet.height+8):pet.y+(pet.height-height)/2;
  return {width,height,x:Math.round(Math.max(area.x,Math.min(area.x+area.width-width,x))),
    y:Math.round(Math.max(area.y,Math.min(area.y+area.height-height,y)))};
}
