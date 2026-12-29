// Local preview fixture only. Never bundle the trial into the app.
import { readFileSync } from 'node:fs';
export function take2(path) {
  const {bones,frames} = JSON.parse(readFileSync(path,'utf8'));
  const seq = fn=>frames.map((f,i)=>+fn(i,f).toFixed(3));
  const step = (i,a,b)=>{const t=Math.min(1,Math.max(0,(i-a)/(b-a)));return t*t*(3-2*t)};
  const seat = i=>step(i,102,114);
  const lift = i=>Math.max(seat(i),step(i,76,85)*(1-step(i,95,103)));
  const late = i=>step(i,121,141);
  const sway = i=>Math.sin((i-132)*.31)*step(i,132,139)*Math.exp(-Math.max(0,i-141)/11);
  const secondary = [
    ['head',1,seq(i=>1.8*sway(i))],['skirtF',1,seq(i=>-25*lift(i))],
    ['skirtL',0,seq(i=>9*lift(i))],['skirtR',0,seq(i=>-7*lift(i))],
    ['hairC1',1,seq(i=>19*late(i))],['hairR1',1,seq(i=>-45*late(i))],['hairL1',1,seq(i=>14*late(i))],
    ['hairR2',0,seq(i=>21*late(i)+4*sway(i))],['hairL2',0,seq(i=>-14*late(i)-6*sway(i))],
    ['earL',0,seq(i=>-10*late(i))],['earR',0,seq(i=>7*late(i))],['ahoge',0,seq(i=>4*sway(i))],
    ['tail3',2,seq(i=>27*lift(i)-33*late(i))],['tail4',2,seq(i=>28*lift(i)-36*late(i))],
  ];
  for(let j=1;j<=7;j++) {
    const follow = i=>step(i,119+j*1.2,137+j*1.2);
    secondary.push(['tail'+j,1,seq(i=>-6*follow(i)+sway(i)*j*.4)],['tail'+j,2,seq(i=>5*follow(i))]);
  }
  return {version:1,name:'nest',fps:24,start:'stand',end:'curl',bones,
    frames:frames.map(f=>[...f.root.slice(1),...f.xyz.flat()].map(n=>+n.toFixed(3))),secondary,
    scales:[['skirtF',seq(i=>1+.25*lift(i)).map(v=>[1,1,v])]],
    tracks:{bedX:seq((_,f)=>f.bed),gripL:seq((_,f)=>Math.min(1,Math.max(0,f.grip))),
      side:seq((_,f)=>f.down),prone:seq((_,f)=>f.down*.6),seated:seq(seat),breath:seq(i=>step(i,135,146))},
    moods:[[0,'sleepy'],[5,'shut'],[8,'sleepy'],[19,'shut'],[26,'sleepy'],[28,'open'],[107,'sleepy'],[116,'shut']],
    events:[[48,'grab'],[86,'step'],[114,'sit'],[137,'land']]};
}
