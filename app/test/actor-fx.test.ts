import { describe,expect,it } from 'vitest';
import { FX_NAMES,MangaFx,fxFrame,type Cue,type FxInput,type FxName } from '../src/renderer/actor/manga-fx.js';
import { layoutFx,visibleDot,headSurface,type Surface } from '../src/renderer/actor/fx-layout.js';
import type { ActorData,ActorFrameInstance } from '../src/renderer/actor/types.js';
import { symbols } from '../src/renderer/actor/fx/fx.json';

const input=(anim:string,now:number,extra:Partial<FxInput>={}):FxInput=>
  ({anim,now,started:0,seed:.1,...extra});
const sample=(s:FxInput,fx=new MangaFx())=>fx.step(s).map(c=>c.name);
const head:Surface={
  w:128,h:144,head:{x:64,y:51},crown:{x:64,y:26},mouth:{x:64,y:66},
  cheeks:[{x:54,y:64},{x:74,y:64}],side:0,facing:1,
  skin:()=>true,protected:()=>false,has:()=>false,
};
const cue=(name:FxName,age=400):Cue=>({name,age,duration:1400});
describe('manga reactions',()=>{
  const cases: [string,number,FxName][]=[
    ['shocked',50,'exclaim'],['hiss@2',80,'shock'],['hiss',700,'anger'],
    ['sulk',450,'anger'],['rub_belly_angry_0',200,'puff'],
    ['pet_annoyed',250,'puff'],['rub_belly_shy_0',200,'sweat'],['rub_ear_shy_0',550,'blush'],
    ['rub_head_m_0',1600,'flower'],['pet_enjoy',6700,'heart'],['dizzy',100,'star'],
    ['think',350,'question'],['doze',800,'zzz'],
  ];
  it.each(cases)('%s at %i ms triggers %s',(anim,t,name)=>{
    expect(sample(input(anim,t))).toContain(name);
  });
  it('reserves gloom for manual preview',()=>{
    for(const anim of ['pet_annoyed','rub_belly_angry_0']) {
      expect(sample(input(anim,900))).not.toContain('anger');
    }
    for(const anim of ['deadpan','rub_belly_guard_0','pet_enjoy']){
      for(const seed of [.1,.92])expect(sample(input(anim,350,{seed}))).not.toContain('gloom');
    }
    expect(layoutFx([cue('gloom')],symbols,head,[],false)).toHaveLength(1);
  });
  it('keeps anger outside the ears and moves further out for a hiss',()=>{
    const [normal]=layoutFx([cue('anger')],symbols,head,[],false);
    const [hiss]=layoutFx([cue('anger')],symbols,head,[],false,undefined,1);
    expect(hiss.x).toBeLessThan(normal.x);
    const [other]=layoutFx([cue('anger')],symbols,{...head,has:x=>x<head.head.x},[],false);
    expect(other.x).toBeGreaterThan(head.head.x);
  });
  it('orders surprises before stars, stars before anger, and only layers blush',()=>{
    expect(sample(input('hiss',80,{dizzy:true}))).toEqual(['shock']);
    expect(sample(input('hiss',800,{dizzy:true}))).toEqual(['star']);
    expect(sample(input('dragged',50,{grip:'earR',dizzy:true}))).toEqual(['exclaim']);
    expect(sample(input('dragged',800,{grip:'handR'}))).toEqual(['sweat']);
    expect(sample(input('rub_belly_shy_0',700))).toEqual(['sweat','blush']);
    expect(new Set(cases.map(c=>c[2]))).toEqual(new Set(Object.keys(FX_NAMES).filter(name=>name!=='gloom')));
  });
  it('keeps the original stroke clock and leaks one heart before the second shy toss',()=>{
    const fx=new MangaFx();
    const rub=(now:number,petStart=0)=>sample(input('rub_chin_1',now,{
      petStart,started:now-10,petSeed:.1,rubbing:true,
    }),fx);
    expect(rub(1499)).toEqual([]);
    expect(rub(1999)).toEqual(['flower']);
    expect(rub(6600)).toEqual(['heart']);
    expect(rub(7000)).toEqual(['heart','blush']);
    expect(rub(7200)).toEqual(['blush','puff']);
    expect(rub(16600,10000)).not.toContain('heart');
    expect(sample(input('pet_enjoy',6800,{seed:.5}))).not.toContain('heart');
    expect(sample(input('pet_enjoy',6800,{impatience:.9}))).toEqual([]);
  });
  it('interrupts immediately, suppresses rapid replay, and clears on shutdown',()=>{
    const fx=new MangaFx();
    expect(sample(input('shocked',50),fx)).toEqual(['exclaim']);
    expect(sample(input('idle',100),fx)).toEqual([]);
    expect(sample(input('shocked',310,{started:300}),fx)).toEqual([]);
    expect(sample(input('shocked',2020,{started:2000}),fx)).toEqual(['exclaim']);
    fx.clear();
    expect(sample(input('shocked',2110,{started:2100}),fx)).toEqual(['exclaim']);
  });
  it('stops at two flowers, avoids gloves and accepts missing sprites',()=>{
    const marks=layoutFx([cue('flower',700)],symbols,head,[],false);
    expect(marks).toHaveLength(2);
    const [left]=layoutFx([cue('anger')],symbols,head,[],false);
    const [right]=layoutFx([cue('anger')],symbols,head,[left],false);
    expect(right.x).toBeGreaterThan(head.head.x);
    expect(layoutFx([cue('anger')],{},head,[],false)).toEqual([]);
  });
  it('requires both the face mask and a skin colour and rejects a rear view',()=>{
    const data={px:.01,top:1,names:['head'],G:{face:7},lines:{skin:['feeae1']},
      hex:['feeae1'],tones:[[[254,234,225]]]} as unknown as ActorData;
    const frame={W:3,H:1,LM:{bone:Float32Array.from([1,0,0,0,0,1,0,0,0,0,1,0])},
      sample:(x:number)=>({part:x===2?1:7})} as unknown as ActorFrameInstance;
    const image={data:new Uint8ClampedArray([254,234,225,255,10,10,10,255,254,234,225,255])} as ImageData;
    const surface=headSurface(data,frame,image)!;
    const [mark]=layoutFx([cue('blush')],symbols,head,[],false);
    expect([0,1,2].map(x=>visibleDot(mark,surface,x,0,symbols.blush))).toEqual([true,false,false]);
    expect(layoutFx([cue('blush')],symbols,{...head,facing:-1},[],false)).toEqual([]);
  });
  it('tracks a deformed face and samples the corresponding undeformed part',()=>{
    const data={px:.01,top:1,names:['head'],G:{face:7},lines:{skin:['feeae1']},
      hex:['feeae1'],tones:[[[254,234,225]]]} as unknown as ActorData;
    const frame={W:128,H:144,LM:{bone:Float32Array.from([1,0,0,0,0,1,0,0,0,0,1,0])},
      sample:(x:number,y:number)=>({part:x===64&&y===48?7:1})} as unknown as ActorFrameInstance;
    const image={data:new Uint8ClampedArray(128*144*4)} as ImageData;
    image.data.set([254,234,225,255],4*(128*50+69));
    const surface=headSurface(data,frame,image,{squashRows:-2,shearPerRow:.1,pivotRow:0})!;
    expect(surface.head).toEqual({x:69,y:50});
    expect(surface.skin(69,50)).toBe(true);
  });
  it('occludes only the far stars at occupied pixels',()=>{
    const marks=layoutFx([cue('star',0)],symbols,head,[],false);
    expect(marks).toHaveLength(3);
    expect(marks.some(m=>m.behind)).toBe(true);
    for(const m of marks){
      expect(visibleDot(m,{...head,has:()=>true},0,0,symbols.star)).toBe(!m.behind);
      expect(visibleDot(m,head,0,0,symbols.star)).toBe(true);
    }
  });
  it('holds a single frame and fixed offsets in reduced motion',()=>{
    for(const name of Object.keys(FX_NAMES) as FxName[]){
      const at=(age:number)=>layoutFx([cue(name,age)],symbols,head,[],true);
      expect(at(0)).toEqual(at(700));
    }
    expect(fxFrame(cue('anger',0),3,true)).toBe(2);
    expect([0,100,200,1200,1300].map(t=>fxFrame(cue('anger',t),3,false))).toEqual([0,1,2,1,0]);
  });
});
