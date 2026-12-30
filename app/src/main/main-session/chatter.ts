import {localDate} from '../../renderer/stage/bond.js';
import type {ChatterMode} from '../../shared/types.js';
import {readJson,writeJson} from './binding.js';

import {chatterOptions} from '../../shared/chatter.js';
export interface Pulse {
  mode: ChatterMode;
  dnd: boolean;
  quiet: boolean;
  fullscreen: boolean;
  idle: number;
  interacting: boolean;
  mood: string;
}

// Reserve each opportunity before dispatch, so a crash or a delayed hook
// cannot issue a second knock. The cap resets at midnight, the interval does not.
export class Chatter {
  private last:number;
  private day:string;
  private count:number;
  constructor(private file:string) {
    const saved=readJson(file);
    this.last=Number.isFinite(saved?.last) ? saved.last : Date.now();
    this.day=saved?.day ?? localDate(this.last);
    this.count=Number.isInteger(saved?.count) ? saved.count : 0;
    if(!saved)writeJson(file,{last:this.last,day:this.day,count:0});
  }
  reserve(p:Pulse,now:number) {
    if(p.mode==='off' || p.quiet || p.interacting || p.dnd || p.fullscreen || p.idle>=1800)return false;
    const limit=chatterOptions.find(row=>row.mode===p.mode);
    if(!limit || now-this.last<limit.minutes*60000)return false;
    const day=localDate(now);
    const count=day===this.day ? this.count : 0;
    if(count>=limit.max)return false;
    writeJson(this.file,{last:now,day,count:count+1});
    this.last=now;
    this.day=day;
    this.count=count+1;
    return true;
  }
}
