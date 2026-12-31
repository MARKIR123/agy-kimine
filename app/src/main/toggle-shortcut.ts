import type { GlobalShortcut } from 'electron';
import type { ToggleShortcut } from '../shared/toggle-shortcut.js';

export class ToggleBinding {
  private active?:string;
  constructor(private readonly api:Pick<GlobalShortcut,'register'|'unregister'|'isRegistered'>,
              private readonly toggle:()=>void){}

  bind(key:ToggleShortcut):boolean {
    if(this.active===key)return true;
    this.dispose();
    if(key==='off')return true;
    try{
      if(this.api.isRegistered(key) || !this.api.register(key,this.toggle))return false;
      this.active=key;
      return true;
    }catch{return false}
  }

  dispose(){
    if(this.active)this.api.unregister(this.active);
    this.active=undefined;
  }
}
