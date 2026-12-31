import type { PetWorkArea } from '../../shared/types.js';

// Three long alternating strokes, not a single fast move or a small correction.
// Electron pointer and work-area coordinates are both DIPs, even at 200% DPI.
export const BASKET_SWEEP = 96;
export const BASKET_SHAKE_MS = 600;
// sqrt(2 * 1800 * 470) ≈ 1300 DIP/s. A body grab uses 850 (~200 DIP).
export const BASKET_IMPACT = 1300;

class Axis {
  private direction = 0;
  private turns: number[] = [];
  constructor(private peak:number, private at:number) {}
  move(value:number, now:number) {
    const delta = value-this.peak;
    if (delta*this.direction > 0) {
      this.peak=value;
      this.at=now;
    } else if (Math.abs(delta)>=BASKET_SWEEP) {
      this.turns.push(this.at);
      if(this.turns.length>3)this.turns.shift();
      this.direction=Math.sign(delta);
      this.peak=value;
      this.at=now;
      return this.turns.length===3 && now-this.turns[0]<=BASKET_SHAKE_MS;
    }
    return false;
  }
}

export class BasketCarry {
  private horizontal:Axis;
  private vertical:Axis;
  private dx:number;
  private dy:number;
  constructor(area:PetWorkArea, x:number, y:number, now:number) {
    this.dx=x-area.x;
    this.dy=y-area.y;
    this.horizontal=new Axis(x,now);
    this.vertical=new Axis(y,now);
  }
  shaken(x:number,y:number,now:number) {
    return this.horizontal.move(x,now) || this.vertical.move(y,now);
  }
  position(area:PetWorkArea,x:number,y:number,screenSize:Pick<Screen,'width'|'height'>,scale:number) {
    const {workArea:r,taskbarSide:side,width,footOffsetY}=area;
    const w=Math.max(r.width,screenSize.width),h=Math.max(r.height,screenSize.height);
    const left=r.x-(side==='left'?w-r.width:0);
    const top=r.y-(side==='top'?h-r.height:0);
    // Across monitors move the cat center onto the pointer so the existing
    // display-change IPC picks the new monitor. Reapply the grip on that event.
    if(x<left || x>=left+w || y<top || y>=top+h) {
      return {x:Math.round(x-width/2),y:Math.round(y-footOffsetY+71*scale)};
    }
    // The 128-dot bed fits the logical stage. The tail and gloves extend
    // up to 24 dots farther. Reserve space on both sides where possible.
    const inset=Math.max(0,Math.min(24*scale,Math.floor((r.width-width)/2)));
    return {
      x:Math.max(r.x+inset,Math.min(x-this.dx,r.x+r.width-width-inset)),
      y:Math.max(r.y,Math.min(y-this.dy,r.y+r.height-footOffsetY)),
    };
  }
}
