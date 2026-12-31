import {Speech} from '../actor/speech.js';
import type {Reaction} from '../../shared/preferences.js';

const options={
  eyes:'shut',blind:'shut',chatHistory:'shy',quit:'sulk',remove:'sulk',
  chatty:'happy',quiet:'annoyed',mute:'annoyed',preview:'mouth',
} as const;
const descriptions={
  shut:'她闭上了眼。',shy:'她脸红了。',sulk:'她有点委屈。',happy:'她笑了。',
  annoyed:'她有点不高兴。',mouth:'她跟着动了动嘴。',
};

// A visual override only. Keep both the temperament and speech audio clocks untouched.
export class MenuReaction {
  settings=false;
  private name='';
  private start=0;
  private end=0;
  private clicked=false;
  private message='';
  private mouth=new Speech();
  constructor(private notify:(text:string)=>void){}

  get active(){return this.settings || !!this.name || !!this.message}

  event(action:Parameters<Reaction>[0],name:string,now:number){
    if(action==='open'||action==='close')this.settings=action==='open';
    if(action==='leave' && this.clicked && now<this.end)return;
    this.clicked=action==='click';
    this.name=Object.hasOwn(options,name)?name:'';
    this.start=now+(this.clicked?0:200);
    this.end=this.clicked?now+(name==='preview'?1400:720):Infinity;
    if(!name)this.end=0;
    this.mouth.reset();
  }
  sample(now:number,available:boolean,reduced:boolean){
    if(!this.name && !this.message)return;
    if(now>=this.end)this.name='';
    const active=available && now>=this.start && now<this.end;
    const key=active?options[this.name as keyof typeof options]:undefined;
    const message=key && this.settings?descriptions[key]:'';
    if(message!==this.message){
      this.message=message;
      this.notify(message);
    }
    this.mouth.setSpeaking(key==='mouth',now);
    return {face:key==='mouth'?undefined:key,speech:key==='mouth'?this.mouth.sample(now,reduced):undefined};
  }
}
