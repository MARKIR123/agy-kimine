import {expect,it,vi} from 'vitest';
import {PhoneSequence} from '../src/renderer/stage/phone-sequence.js';
import {PHONE_HOLD,PHONE_RELEASE,PHONE_END} from '../src/renderer/actor/phone.js';

function setup(){
  const phone=new PhoneSequence();
  const at=(now:number)=>phone.draw(now,false,false);
  phone.change('working',0);
  expect(at(0)?.ms).toBe(0);
  return {phone,at};
}

it('bridges rapid thinking/work changes and keeps at least 2.2 seconds of operation',()=>{
  const {phone,at}=setup();
  for(let i=1;i<=8;i++){
    phone.change(i%2?'thinking':'working',i*250);
    expect(at(i*250)?.ms).toBe(i*250);
  }
  phone.change('thinking',2010);
  expect(at(3100)?.ms).toBe(3100);
  // A long thought between two tools keeps the middle section looping.
  for(let now=4000;now<20_000;now+=500){
    const ms=at(now)!.ms;
    expect(ms).toBeGreaterThanOrEqual(PHONE_HOLD);
    expect(ms).toBeLessThan(PHONE_RELEASE);
  }
  expect(at(20_050)?.ms).toBeCloseTo(PHONE_RELEASE);
  expect(at(21_500)).toBeUndefined();
});

it('pauses on the current fingertip position while waiting, then resumes without another entry',()=>{
  const {phone,at}=setup();
  at(2200);
  phone.change('waiting',2201);
  expect(at(2450)).toEqual({ms:2200,lookUp:1});
  expect(at(10000)).toEqual({ms:2200,lookUp:1});
  phone.change('working',10005);
  expect(at(10300)).toEqual({ms:2500,lookUp:0});
});

it('keeps tapping through a long tool and only glances up now and then',()=>{
  const {phone,at}=setup();
  at(3000);
  phone.change('maybe-waiting',3000);
  const poses=Array.from({length:600},(_,i)=>at(3000+(i+1)*50)!);
  expect(new Set(poses.slice(-40).map(p=>p.ms)).size).toBeGreaterThan(30);
  expect(poses.every(p=>p.ms>=PHONE_HOLD && p.ms<PHONE_RELEASE)).toBe(true);
  const up=poses.filter(p=>p.lookUp>.5).length/poses.length;
  expect(up).toBeGreaterThan(.1);
  expect(up).toBeLessThan(.3);
  phone.change('done',33_010);
  expect(at(33_020)?.ms).toBeCloseTo(PHONE_RELEASE);
});

it('uses the full pocket sequence for idle and accelerates it when a reply arrives',()=>{
  const {phone,at}=setup();
  at(5000);
  phone.change('done',5001);
  expect(at(5010)?.ms).toBe(PHONE_RELEASE);
  const before=at(5250)!.ms;
  const show=vi.fn();
  phone.bubble(true,5250,show);
  expect(at(5250)?.ms).toBeCloseTo(before);
  expect(at(5800)?.ms).toBeGreaterThan(PHONE_END-200);
  expect(show).not.toHaveBeenCalled();
  expect(at(5871)).toBeUndefined();
  expect(show).toHaveBeenCalledOnce();
});

it('reverses a partial entry, replaces pending text and never restarts for stale working state',()=>{
  const {phone,at}=setup();
  const a=vi.fn(),b=vi.fn();
  at(650);
  phone.bubble(true,650,a);
  expect(at(800)!.ms).toBeLessThan(650);
  phone.bubble(true,810,b);
  expect(at(1280)).toBeUndefined();
  expect(at(1500)).toBeUndefined();
  expect(a).not.toHaveBeenCalled();
  expect(b).toHaveBeenCalledOnce();
});

it('does not take out a phone for a thought, a notice, an interruption or an unbound session',()=>{
  const {phone,at}=setup();
  const show=vi.fn();
  phone.bubble(false,560,show);
  expect(show).toHaveBeenCalledOnce();
  expect(at(1200)?.ms).toBeGreaterThan(PHONE_HOLD);
  expect(phone.draw(1250,true,false)).toBeUndefined();
  phone.reset();
  phone.change('thinking',1400);
  expect(at(2000)).toBeUndefined();
  phone.change('working',2010);
  expect(phone.draw(2020,true,false)).toBeUndefined();
});

it('catches a down/up poke between two render frames and a reply before entry',()=>{
  const {phone,at}=setup();
  at(2000);
  phone.interrupt(2010);
  expect(at(2020)).toBeUndefined();
  expect(at(2360)).toBeUndefined();
  expect(at(2700)?.ms).toBe(0);
  phone.reset();
  phone.change('working',3000);
  const show=vi.fn();
  phone.bubble(true,3001,show);
  expect(show).toHaveBeenCalledOnce();
  expect(at(3010)).toBeUndefined();
});

it('keeps a reply that is waiting for the pocket when a thought arrives',()=>{
  const {phone,at}=setup();
  at(3000);
  const reply=vi.fn(),thought=vi.fn();
  phone.bubble(true,3000,reply);
  phone.bubble(false,3200,thought);
  expect(thought).toHaveBeenCalledOnce();
  expect(reply).not.toHaveBeenCalled();
  expect(at(3630)).toBeUndefined();
  expect(reply).toHaveBeenCalledOnce();
});
