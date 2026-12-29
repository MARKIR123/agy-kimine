import { expect, it } from 'vitest';
import { placeImage, visiblePixel } from '../src/renderer/actor/placement.js';

it.each([1,1.25,1.5,2])('aligns gloves, bubble and picking at DPR %f',ratio=>{
  const image={width:2,height:1,data:new Uint8ClampedArray([0,0,0,255,0,0,0,0])} as ImageData;
  const dx=-42.37,dy=12.47;
  const source={image,dx,dy,bounds:{x:dx,y:dy,w:1,h:1},contacts:[{x:dx+.25,y:dy+.5}]};
  const p=placeImage(source,23,31,3,ratio);
  for (const x of [(23+p.dx*3)*ratio,(31+p.dy*3)*ratio]) expect(x).toBeCloseTo(Math.round(x),8);
  expect(p.contacts![0].x-p.dx).toBeCloseTo(.25);
  expect(p.bounds!.y).toBeCloseTo(p.dy);
  expect(visiblePixel(p,p.dx+.999,p.dy)).toBe(true);
  expect(visiblePixel(p,p.dx+1.001,p.dy)).toBe(false);
  expect(source.dx).toBe(dx);
});
