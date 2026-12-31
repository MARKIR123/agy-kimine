import type {MenuState,Settings} from './types.js';
import type {VoiceSettings} from './voice.js';

export type Preferences=MenuState & VoiceSettings;
export type Change=Partial<Pick<Settings,'scale'|'toggleShortcut'|'soundVolume'|'soundMuted'|'screenWatch'|'chatter'|keyof VoiceSettings>>;
export const optionNames=['tab-0','tab-1','tab-2','tab-3','close','scale','toggleShortcut','autoStart','soundMuted','soundVolume',
  'voice','voiceVolume','purrEnabled','purrVolume','chatter','screenWatch','preview','session','remove','quiet','blind','mute','chatty','silent'];
export type Reaction=(action:'hover'|'click'|'leave'|'open'|'close',name:string)=>void;
export interface SettingsApi {
  read():Promise<Preferences>;
  save(change:Change):void;
  autoStart():void;
  select(id:string|null):void;
  edit(id:string,nickname?:string):void;
  close():void;
  react:Reaction;
  onReaction(cb:(text:string)=>void):void;
  onChange(cb:(state:Preferences)=>void):void;
}
