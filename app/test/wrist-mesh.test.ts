import { expect, it } from 'vitest';
import { projectCreases, wristBasis } from '../src/renderer/actor/wrist-mesh.js';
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
    expect(lines.length).toBe(6*count);
  });
});

it('drops isolated or touching marks and keeps facing stable near the cutoff', () => {
  const visible:boolean[] = [];
  const count = (facing:number) => {
    const line = (z:number,length:number) => ({
      anchors:[[2,3,z],[2,3+length,z]],
      normal:[facing,0,Math.sqrt(1-facing*facing)],
    });
    return projectCreases([line(0,1.4),line(1,1.4),line(4,.2)], raised,
      [32,32.5,10], [1,0], visible).length/6;
  };
  expect([.32,.5,.32,.2,.32].map(count)).toEqual([0,1,1,0,0]);
});
