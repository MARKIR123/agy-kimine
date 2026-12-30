import { MINI_H, MINI_W } from '../shared/mini.js';
import type { CursorPosition as Point, Rect } from '../shared/types.js';

const clamp = (v:number, low:number, high:number) => Math.round(Math.max(low, Math.min(v, high)));

export function miniSlots(center:number, area:Rect, scale:number, count:number):Point[] {
  const left = area.x + MINI_W * scale / 2;
  const right = area.x + area.width - MINI_W * scale / 2;
  const floor = area.y + area.height;
  const gap = MINI_W * scale;
  const first = (48 + MINI_W / 2) * scale;
  const result:Point[] = [];
  const side = center > (left + right) / 2 ? -1 : 1;
  // Fill the roomier side first, then the other side, then a higher row.
  for (const sign of [side, -side]) {
    for (let d = first; result.length < count; d += gap) {
      const x = center + sign * d;
      if (x < left || x > right) break;
      result.push({x:Math.round(x), y:floor});
    }
  }
  const columns = Math.max(1, Math.floor(area.width / gap));
  for (let i=0; result.length<count; i++) {
    const x = side < 0 ? right - (i % columns)*gap : left + (i % columns)*gap;
    result.push({x: Math.round(x), y:floor - (1 + Math.floor(i/columns))*MINI_H*scale});
  }
  return result;
}

export function miniBounds(pos:Point, area:Rect, scale:number, card:boolean) {
  const w = MINI_W * scale, h = MINI_H * scale;
  const cx = clamp(pos.x,area.x+w/2,area.x+area.width-w/2);
  const foot = clamp(pos.y,area.y+h,area.y+area.height);
  const width = Math.min(area.width,card ? 186*scale : w);
  const height = Math.min(area.height,card ? (MINI_H+178)*scale : h);
  const x = clamp(cx-width/2,area.x,area.x+area.width-width);
  const y = clamp(foot-height,area.y,area.y+area.height-height);
  return {bounds:{x,y,width,height}, left:cx-x-w/2, top:foot-y-h};
}

// Raw interpolation continues across gaps. Only the on-screen bounds are clamped.
export function stepMini(pos:Point, target:Point, distance:number):Point {
  const dx = target.x-pos.x, dy=target.y-pos.y;
  const length = Math.hypot(dx,dy);
  if (length<=distance) return {...target};
  return {x:pos.x+distance*dx/length, y:pos.y+distance*dy/length};
}
