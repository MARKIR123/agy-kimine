import { bigCheer, sideSit, smallCheer } from '../src/renderer/actor/cheer-sit.js';
import { inverse, product, xyz } from '../src/renderer/actor/rotation.js';
import { expect, it } from 'vitest';
import { BODY, readClip, sampleClip, type MotionClip } from '../src/renderer/actor/clip.js';
import { motion } from '../src/renderer/actor/library.js';

// First output knot after a source discontinuity. Phone transfers to its
// second take, think reverses the entry, yawn skips the reset before rubbing.
it.each([['phone',145],['think',118],['yawn-b',54]] as const)(
  '%s keeps every continuous channel within its normal speed at the cut to f%i',(name,join)=>{
    const clip=motion(name)!;
    expect(join).toBeGreaterThan(0);
    expect(join).toBeLessThan(clip.frames.length);
    const check=(key:string,values:number[],angle=false)=>{
      const steps=values.slice(1).map((v,i)=>{
        const d=Math.abs(v-values[i]);
        return angle ? Math.abs((d+180)%360-180) : d;
      });
      const [cut]=steps.splice(join-1,1);
      // Allow a 15% overshoot plus the uncertainty of two rounded deltas.
      expect.soft(cut,key).toBeLessThanOrEqual(1.15*Math.max(...steps)+.002);
    };
    clip.frames[0].forEach((_,i)=>{
      const key=i<2 ? ['x','z'][i] : clip.bones[Math.floor((i-2)/3)]+'['+(i-2)%3+']';
      check(key,clip.frames.map(row=>row[i]),i>=2);
    });
    for(const [bone,axis,values] of clip.secondary)check(bone+'['+axis+']',values,true);
    for(const [name,values] of Object.entries(clip.tracks))check(name,values);
    for(const [kind,channels] of [['offset',clip.offsets],['scale',clip.scales]] as const){
      for(const [bone,rows] of channels??[]){
        rows[0].forEach((_,i)=>check(kind+' '+bone+'['+i+']',rows.map(row=>row[i])));
      }
    }
  });

const raw:MotionClip = { version:1,name:'swat',fps:24,start:'prone',end:'prone',bones:BODY,
  frames:[179,-179,-175].map((v,i)=>[i,-i,v,...Array.from({length:35},(_,n)=>n+i)]),
  secondary:[['hairL1',2,[1,2,3]]],scales:[['armL',[[1,1,1],[1,1,2],[1,1,3]]]],
  tracks:{side:[0,0,0],prone:[1,1,1],seated:[0,0,0],breath:[0,.5,1],gripL:[0,.5,1],bedX:[1,2,3]},
  moods:[[0,'shut'],[1,'open']],events:[[2,'land']] };

it('reproduces every knot, interpolates across the angle seam and holds endpoints',()=>{
  const clip = readClip(raw);
  clip.frames.forEach((f,i)=>{
    const s = sampleClip(clip,i*1000/24);
    expect([s.x,s.z,...s.turns.slice(0,36).map(t=>t[2])]).toEqual(f);
  });
  const s = sampleClip(clip,500/24);
  expect(Math.abs(s.turns[0][2])).toBeGreaterThan(179);
  expect(s.x).toBeCloseTo(.4375);
  expect(s.mood).toBe('shut');
  expect(sampleClip(clip,999)).toEqual(sampleClip(clip,2000/24));
  expect(sampleClip(clip,45,{strength:0})).toEqual(sampleClip(clip,0));
  expect(sampleClip(clip,45,{strength:2})).toEqual(sampleClip(clip,45,{strength:1.3}));
});

it('reflects both sides, axial rotations, scales and props reversibly',()=>{
  const s = sampleClip(raw,1000/24,{mirror:true});
  expect([s.x,s.bedX,s.gripL,s.gripR]).toEqual([-1,-2,0,.5]);
  expect(s.turns.at(-1)).toEqual(['hairR1',2,-2]);
  expect(s.scales[0][0]).toBe('armR');
  const row = [s.x,s.z,...BODY.flatMap(name=>s.turns.filter(t=>t[0]===name).map(t=>t[2]))];
  const twice = sampleClip({...raw,frames:[row]},0,{mirror:true});
  for (const [name,axis,d] of twice.turns.slice(0,36)) expect(d).toBe(raw.frames[1][2+3*BODY.indexOf(name)+axis]);
});

it('keeps spring inputs on the authored side of the pitch singularity',()=>{
  const clip=structuredClone(raw);
  for(const row of clip.frames) row.splice(5,3,0,97,-46);
  const hips=sampleClip(clip,20).turns.slice(3,6);
  expect(hips[0][2]).toBeCloseTo(0);
  expect(hips[1][2]).toBeCloseTo(97);
  expect(hips[2][2]).toBeCloseTo(-46);
});

it('rejects invalid versions, bone order, dimensions, ranges and event times',()=>{
  for (const bad of [{fps:60},{bones:[...BODY].reverse()},{frames:[[NaN]]},{secondary:[['tail',4,[]]]},
    {tracks:{...raw.tracks,gripR:[0,1,2]}},{events:[[3,'oops']]},{scales:[null]}]) {
    expect(()=>readClip({...raw,...bad})).toThrow(/Invalid motion clip/);
  }
});

// Measure relative rotations across the take. A folded knee can cross an
// Euler branch without changing its direction.
it('limits single-frame turns at the reach, knee and palm transitions',()=>{
  function check(clip:MotionClip,bone:string,start:number,end:number,limit:number){
    const offset=2+3*clip.bones.indexOf(bone);
    expect(offset).toBeGreaterThanOrEqual(2);
    for(let i=start;i<=end;i++){
      const a=xyz(clip.frames[i-1],offset),b=xyz(clip.frames[i],offset);
      const [x,y,z,w]=product(inverse(a),b);
      const degrees=360/Math.PI*Math.atan2(Math.hypot(x,y,z),Math.abs(w));
      expect(degrees,clip.name+' '+bone+' f'+i).toBeLessThan(limit);
    }
  }
  for(const side of ['L','R']){
    check(smallCheer,'arm'+side,7,10,5);
    check(smallCheer,'fore'+side,7,10,15);
    check(smallCheer,'shin'+side,17,22,18);
    check(smallCheer,'shin'+side,35,38,12);
    check(smallCheer,'fore'+side,41,46,18);
    check(bigCheer,'shin'+side,24,32,26);
    check(bigCheer,'shin'+side,60,63,10);
  }
  check(sideSit,'foreR',131,136,10);
});

it('rises in one push, accelerates into landing and cushions the contact',()=>{
  const dz=(c:MotionClip,i:number)=>c.frames[i][1]-c.frames[i-1][1];
  for(let i=17;i<=23;i++){
    const v=dz(smallCheer,i);
    expect(v).toBeGreaterThan(0);
    if(i<=18)expect(v).toBeGreaterThan(dz(smallCheer,i-1));
    else expect(v).toBeLessThan(dz(smallCheer,i-1));
  }
  expect(bigCheer.frames.filter(row=>row[1]>=15.5)).toHaveLength(1);
  for(let i=24;i<=32;i++){
    const v=dz(bigCheer,i);
    expect(v).toBeLessThan(0);
    if(i<=29)expect(v).toBeLessThan(dz(bigCheer,i-1));
    else expect(v).toBeGreaterThan(dz(bigCheer,i-1));
  }
});
