import {describe,expect,it} from 'vitest';
import {BasketCarry,BASKET_IMPACT} from '../src/renderer/stage/basket.js';
import {BodyPhysics,isDizzyLanding} from '../src/renderer/stage/body-physics.js';

const area={displayId:1,x:500,y:480,width:258,footOffsetY:294,taskbarSide:'bottom' as const,
  workArea:{x:0,y:0,width:1280,height:800}};

describe('carrying a sleeping cat by the basket',()=>{
  it('ignores a fast straight move, jitter and slow changes of direction',()=>{
    const carry=new BasketCarry(area,0,0,0);
    for(const [i,x] of [200,400,600,555,620,570,610,590].entries())
      expect(carry.shaken(x,0,i*25)).toBe(false);
    for(const [i,x] of [0,240,0,240,0].entries())
      expect(carry.shaken(x,0,500+i*350)).toBe(false);
  });
  it('requires three long alternating sweeps in one short interval',()=>{
    const carry=new BasketCarry(area,0,0,0);
    expect([115,0,125].map((y,i)=>carry.shaken(5,y,150+i*150))).toEqual([false,false,true]);
  });
  it.each([1,1.25,1.5,1.75,2])('clamps the full bed on a secondary screen at %sx DPI',dpi=>{
    const width=Math.floor(1920/dpi),height=Math.floor(1080/dpi);
    const secondary={...area,displayId:2,x:-600,y:-450,taskbarSide:'left' as const,
      workArea:{x:-width+48,y:-height,width:width-48,height}};
    const c=new BasketCarry(secondary,-440,-180,0);
    const screen={width,height};
    expect(c.position(secondary,-width,-height,screen,2)).toEqual({x:-width+96,y:-height});
    expect(c.position(secondary,-1,-1,screen,2)).toEqual({x:-306,y:-294});
    const cross=c.position(secondary,20,30,screen,2);
    expect(cross.x+129).toBe(20);
    expect(c.position(area,20,30,{width:1280,height:840},2)).toEqual({x:48,y:0});
  });
  it.each([[0,false],[210,false],[410,false],[500,true]] as const)('free fall from %i DIP', (height,hard)=>{
    const body=new BodyPhysics({...area,y:800-area.footOffsetY-height});
    body.release(0,0,0);
    let impact;
    for(let i=0;i<90;i++)impact=body.step(1000/60).landedSpeed??impact;
    expect(isDizzyLanding(impact,BASKET_IMPACT)).toBe(hard);
    expect(body.settled).toBe(true);
  });
});
