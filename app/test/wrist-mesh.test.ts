import { expect, it } from 'vitest';
import { inkFingerGaps, projectCreases, wristBasis } from '../src/renderer/actor/wrist-mesh.js';
import shapes from '../src/renderer/actor/wrist-mesh.json';

const identity = [1,0,0, 0,1,0, 0,0,1];
const raised = [1,0,0, 0,0,-1, 0,1,0];

it('keeps knuckles along each forearm as the palm rolls', () => {
  for (const side of [1,-1]) {
    for (const fore of [identity, raised]) {
      for (const twist of [-90,0,45,90]) {
        const r = wristBasis(fore, side, {twist});
        for (const i of [1,4,7]) expect(r[i]).toBeCloseTo(side * fore[i]);
      }
    }
  }
});

it('mirrors the pose in bone space and limits each wrist angle in degrees', () => {
  for (const sign of [-1,1]) {
    const pose = {twist:sign*90, bend:sign*50, side:sign*25};
    const left = wristBasis(identity, 1, pose);
    const right = wristBasis(identity, -1, pose);
    const clamped = wristBasis(identity, 1, {twist:sign*180, bend:sign*90, side:sign*60});
    expect(clamped).toEqual(left);
    for (let i=0;i<9;i++) expect(right[i]).toBeCloseTo(i>=3 && i<6 ? -left[i] : left[i]);
    expect(left[4]).toBeCloseTo(Math.cos(50*Math.PI/180) * Math.cos(25*Math.PI/180));
  }
});

it.each(Object.entries(shapes))('loads %s with valid triangle indices, materials and normals', (_, mesh) => {
  expect(mesh.triangles.length).toBeLessThan(500);
  expect(mesh.triangles.some(t => t[3] === 3)).toBe(true); // wrist inside cuff
  for (const [a,b,c,layer] of mesh.triangles) {
    expect([a,b,c].every(i => !!mesh.points[i])).toBe(true);
    expect(new Set([a,b,c]).size).toBe(3);
    expect([0,1,2,3,4]).toContain(layer);
  }
  for (const point of mesh.points) {
    expect(Math.abs(Math.hypot(...point.slice(3))-127)).toBeLessThan(1);
  }
});

it('keeps the waving palm forward through forearm roll and tilt', () => {
  for (const fore of [
    [.927,.187,-.324, -.375,.464,-.803, 0,.866,.5],
    [.928,.268,-.257, -.371,.663,-.649, -.003,.699,.715],
  ]) {
    const r = wristBasis(fore, 1, {wave:true});
    expect(r[0]).toBeCloseTo(1,2);
    expect(r[7]).toBeGreaterThan(.9);
    expect(r[4]).toBeGreaterThan(0);
    expect(r[4]).toBeLessThan(fore[4]);
  }
});

it('projects three front folds, one on each side and none behind the fist', () => {
  const counts = [3,1,0,1];
  counts.forEach((count, i) => {
    const view = [Math.cos(i*Math.PI/2),Math.sin(i*Math.PI/2)];
    const lines = projectCreases(shapes.fist.creases, raised, [32,32,10], view, []);
    expect(lines.length).toBe(count);
  });
});

it('drops foreshortened marks and keeps facing stable near the cutoff', () => {
  const visible:boolean[] = [];
  const count = (facing:number) => {
    const line = (z:number,length:number) => ({
      anchors:[[2,3,z],[2,3+length,z]],
      normal:[facing,0,Math.sqrt(1-facing*facing)], facing:.38,
    });
    return projectCreases([line(0,1.4),line(4,.2)], raised,
      [32,32.5,10], [1,0], visible).length;
  };
  expect([.32,.5,.32,.2,.32].map(count)).toEqual([0,1,1,0,0]);
});

const palette={hex:['ink','skin','da8096'],lines:{ink:'ink'},G:{hand:2,cuff:3}};
const gap={x:4,y:3,z:0,dx:0,dy:1,vertical:true,thumb:false,open:false};
function palm() {
  const color=new Uint8Array(10*10*4),mask=new Uint8Array(color.length);
  const at=(x:number,y:number)=>4*(x+y*10);
  for(let x=1;x<9;x++)for(let y=1;y<9;y++){
    color[at(x,y)]=x===1||x===8||y===1||y===8?1:2;
    mask.set([252,0,128,2],at(x,y));
  }
  const draw=(...gaps:typeof gap[])=>inkFingerGaps(gaps,palette,10,color,mask);
  const marks=()=>Array.from(color.keys()).filter(i=>color[i]===3).map(i=>i/4);
  return {color,mask,at,draw,marks};
}

it('starts at a notched outline and drops a thumb that would meet a knuckle', () => {
  const {draw,marks,at,color,mask}=palm();
  draw(gap,{...gap,x:3,y:4,dx:1,dy:0,thumb:true});
  expect(marks()).toEqual([34,44]);
  expect(color[at(4,1)]).toBe(0);
  expect(mask[at(4,1)+3]).toBe(0);
  expect(color[at(4,2)]).toBe(1);
});

it('rejects a distant, occluded or interrupted path to the outline', () => {
  const {draw,marks,at,mask}=palm();
  mask[at(4,2)+3]=1;
  draw(gap,{...gap,x:5,y:5},{...gap,x:6,z:4});
  expect(marks()).toEqual([]);
});

it('permits a straight thumb from the cuff, and no loose dot at a short edge', () => {
  const {draw,marks,at,mask}=palm();
  mask[at(4,1)+3]=3;
  mask[at(7,3)+3]=1;
  draw({...gap,thumb:true},{...gap,x:7,y:2});
  expect(marks()).toEqual([24,34]);
});
