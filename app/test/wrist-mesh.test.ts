import { expect, it } from 'vitest';
import { wristBasis } from '../src/renderer/actor/wrist-mesh.js';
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
