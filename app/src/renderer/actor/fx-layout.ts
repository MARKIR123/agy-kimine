import { rowShearOffset, type BodyDeform } from '../stage/body-physics.js';
import { fxFrame, type Cue, type FxName } from './manga-fx.js';
import type { ActorData, ActorFrameInstance } from './types.js';
import type { Point } from './pendulum.js';

export interface Sprite {
  w: number; h: number; anchor: number[]; frames: string[]; clip?: string;
}
export interface Rect extends Point { w: number; h: number }
export interface Mark extends Rect {
  name: FxName; file: string; mirror: boolean; behind: boolean;
}
export type Atlas = Partial<Record<FxName, Sprite>>;
export interface Surface {
  w: number; h: number;
  head: Point; crown: Point; mouth: Point; cheeks: Point[];
  facing: number; side: number;
  has(x: number,y: number): boolean;
  protected(x: number,y: number): boolean;
  skin(x: number,y: number): boolean;
}

const palettes = new WeakMap<ActorData, Set<number>>();
function skinColors(data: ActorData) {
  let colors=palettes.get(data);
  if(!colors){
    colors=new Set<number>();
    const lines=data.lines as {skin: string[]};
    for(const h of lines.skin){
      colors.add(parseInt(h,16));
      for(const tone of data.tones){
        const [r,g,b]=tone[data.hex.indexOf(h)];
        colors.add((r<<16)|(g<<8)|b);
      }
    }
    palettes.set(data,colors);
  }
  return colors;
}

// Apply the posed head matrix and then the same view projection as live.js.
// Points follow the head, sprites stay upright in the screen pixel grid.
export function headSurface(data: ActorData,frame: ActorFrameInstance,image: ImageData,
  deform?: BodyDeform): Surface | undefined {
  const m=frame.LM.bone,i=12*data.names.indexOf('head');
  if(!m || i<0 || !frame.sample || !data.lines)return;
  const yaw=frame.yaw??0,c=Math.cos(yaw),s=Math.sin(yaw);
  // Body deformation is applied to the finished image. Above the torso
  // seam the vertex shifts by -squashRows, then by that row's shear.
  const squash=deform?.squashRows??0;
  const shift=(y:number)=>deform?rowShearOffset(y,deform):0;
  const project=(x: number,y: number,z: number)=>{
    const at=(j: number)=>m[i+j]*x+m[i+j+1]*y+m[i+j+2]*z+m[i+j+3];
    const row=(frame.H-144)/2+11+(data.top-at(8))/data.px-squash;
    return {x:frame.W/2+(c*at(4)+s*at(0))/data.px+shift(Math.round(row)),y:row};
  };
  const g=data.G as Record<string,number>, colors=skinColors(data);
  const part=(x: number,y: number)=>frame.sample!(x-shift(y),y+squash)?.part;
  return {
    w:frame.W,h:frame.H,
    head:project(.065,0,.63),crown:project(.06,0,.864),
    mouth:project(.27,0,.463),cheeks:[project(.244,-.094,.50),project(.244,.094,.50)],
    side:c*m[i+4]+s*m[i],facing:c*m[i]-s*m[i+4],
    has:(x,y)=>deform?!!image.data[(y*frame.W+x)*4+3]:frame.has(x,y),
    protected(x,y){
      const p=part(x,y);
      return p===g.pin || p===g.ahoge || p===g.face;
    },
    skin(x,y){
      if(part(x,y)!==g.face)return false;
      const k=4*(frame.W*y+x),d=image.data;
      return !!d[k+3]&&colors.has((d[k]<<16)|(d[k+1]<<8)|d[k+2]);
    },
  };
}

export function visibleDot(mark: Mark, surface: Surface, x: number,y: number, sprite: Sprite) {
  if(sprite.clip==='face')return surface.facing>.15 && surface.skin(x,y);
  return !mark.behind || !surface.has(x,y);
}

function intersects(a: Rect,b: Rect) {
  return a.x<b.x+b.w && b.x<a.x+a.w && a.y<b.y+b.h && b.y<a.y+a.h;
}

export function layoutFx(cues: Cue[], atlas: Atlas, surface: Surface, hands: Rect[], reduced: boolean,
  opaque: (file: string,x: number,y: number)=>boolean=()=>true, bristle=0) {
  const marks: Mark[]=[];
  const {head,crown,mouth}=surface;
  const sign=surface.side>.05?1:-1;
  for(const cue of cues){
    const {name,age}=cue, sprite=atlas[name];
    if(!sprite?.frames.length)continue;
    const {w,h,frames,anchor:[ax,ay]}=sprite;
    const tick=reduced?0:Math.floor(age/100);
    const put=(px: number,py: number,mirror=false,behind=false,local=cue)=>{
      const x=Math.round(px)-(mirror?w-1-ax:ax), y=Math.round(py)-ay;
      const file=frames[fxFrame(local,frames.length,reduced)];
      const mark={name,file,x,y,w,h,mirror,behind};
      if(x<0 || x+w>surface.w || y<0 || y+h>surface.h || hands.some(r=>intersects(r,mark)))return false;
      if(sprite.clip!=='face' && !behind){
        for(let v=0;v<h;v++)for(let u=0;u<w;u++){
          if(!opaque(file,mirror?w-1-u:u,v))continue;
          if(surface.protected(x+u,y+v))return false;
          if((name==='gloom'||name==='anger'||name==='puff') && surface.has(x+u,y+v))return false;
        }
      }
      marks.push(mark);
      return true;
    };
    const either=(fn:(side:number)=>boolean,first=-1)=>fn(first)||fn(-first);
    switch(name){
      case 'exclaim':
      case 'question':
        either(d=>put(crown.x+d*26,Math.max(ay+1,crown.y-4))) ||
          either(d=>put(head.x+d*37,head.y-8));
        break;
      case 'shock':
        for(const dy of [0,-3,-6])if([0,-3,3,-6,6].some(dx=>put(crown.x+dx,Math.max(ay+1,crown.y-2+dy))))break;
        break;
      case 'anger':
        for(const r of [36,40,44,48]){
          if(either(d=>put(head.x+d*(r+Math.round(6*Math.min(1,bristle))),head.y-18-(tick%4===2?2:0))))break;
        }
        break;
      case 'sweat':
        either(d=>put(head.x+d*33,head.y-7+(reduced?5:Math.min(tick,8)),d>0)) ||
          either(d=>put(head.x+d*37,head.y));
        break;
      case 'puff':
        if(surface.facing>0){
          for(let r=1;r<35;r++)if(put(mouth.x+sign*(r+tick),mouth.y-tick,sign>0))break;
        }
        break;
      case 'blush':
        if(surface.facing>.15)for(const p of surface.cheeks)put(p.x,p.y);
        break;
      case 'flower':
        for(let j=0;j<2;j++){
          const t=reduced?500:age-j*450;
          if(t<0 || t>=1000)continue;
          const lift=reduced?0:Math.floor(t/100);
          const d=j===0?-1:1;
          const local={name,age:t,duration:1000};
          put(head.x+d*(36+Math.round(lift*.6)),head.y-(j?9:15)-lift*2,false,false,local) ||
            put(head.x-d*41,head.y-24-lift,false,false,local);
        }
        break;
      case 'heart':
        either(d=>put(head.x+d*32,head.y-19-2*tick));
        break;
      case 'star':
        for(let j=0;j<3;j++){
          const theta=tick*Math.PI/8+j*2*Math.PI/3+.3;
          const x=head.x+36*Math.cos(theta),depth=Math.sin(theta);
          const y=head.y-14+7*depth;
          put(x,y,false,depth<0) || put(x,y-8,false,depth<0) || put(x,y-16,false,depth<0);
        }
        break;
      case 'gloom':
        either(d=>put(head.x+d*33,head.y-23,d>0)) || either(d=>put(head.x+d*40,head.y-20,d>0));
        break;
      case 'zzz':
        either(d=>put(head.x+d*33,head.y-8-Math.floor(tick/2)),1);
        break;
    }
  }
  return marks;
}
