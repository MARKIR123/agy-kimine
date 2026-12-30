import { expect, it } from 'vitest';
import { wristBasis } from '../src/renderer/actor/wrist-mesh.js';
import shapes from '../src/renderer/actor/wrist-mesh.json';
import { motionWrists } from '../src/renderer/actor/wrist-pose.js';

const identity = [1,0,0, 0,1,0, 0,0,1];
const raised = [1,0,0, 0,0,-1, 0,1,0];

it.each(['idle_act_stretch','cheer','cheer@big','tidy-nest'])('limits %s wrist keys and releases each hand separately', anim => {
  for(let i=0;i<108;i++){
    const wrists=motionWrists(anim,{t:0,fists:[1,0]},i)!;
    expect(wrists[1]).toBeNull();
    const hand=wrists[0]!;
    expect(hand.shape).toBe('fist');
    expect(Math.abs(hand.twist??0)).toBeLessThanOrEqual(90);
    expect(Math.abs(hand.bend??0)).toBeLessThanOrEqual(50);
    expect(Math.abs(hand.side??0)).toBeLessThanOrEqual(25);
  }
  expect(motionWrists(anim,{t:0,fists:[0,0]},0)).toBeUndefined();
});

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
    const r = wristBasis(fore, 1, {shape:'wave'});
    expect(r[0]).toBeCloseTo(1,2);
    expect(r[7]).toBeGreaterThan(.9);
    expect(r[4]).toBeGreaterThan(0);
    expect(r[4]).toBeLessThan(fore[4]);
  }
});

it('faces the viewer with the thumb inward on both sides of the wave', () => {
  const hand=motionWrists('wave_oh',{t:0,wave:0},0)![0]!;
  expect(hand.shape).toBe('wave');
  for(const fore of [
    [.8545,.4268,-.2962, -.2663,-.1297,-.9551, -.446,.895,.0028],
    [.9334,.0965,-.3455, -.3583,.2018,-.9116, -.0183,.9747,.2229],
  ]){
    const r=wristBasis(fore,1,hand);
    expect(r[0]).toBeCloseTo(1,2);
    expect(r[5]).toBeLessThan(-.9); // thumb points inward
  }
});
