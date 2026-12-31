// The plugin repeats this line in the chat, see pet-mcp.mjs.
export const ALREADY_HERE='本喵已经在桌面了，主人有什么吩咐吗喵';

type Port = {
  state(): 'starting' | 'hidden' | 'running';
  show(): void;
  /** `host-closed` asks like `dismiss`, `keep` withdraws the question. */
  send(action:'ping'|'dismiss'|'host-closed'|'keep'): void;
  say(text:string): void;
  hide(): void;
  quit(): void;
};

export class PetControls {
  private returning?: Promise<boolean>;
  private finish?: (left:boolean) => void;
  constructor(private port: Port) {}
  status() {
    return { service:'agy-mascot', version:1, state:this.returning ? 'returning' : this.port.state() };
  }
  /** She has said goodbye. False if nobody was waiting for that. */
  gone(){
    if(!this.finish)return false;
    this.finish(true);
    return true;
  }
  /** The user kept her. */
  stayed(){ this.finish?.(false); }
  keep(){ if(this.returning)this.port.send('keep'); }

  leave(action:'dismiss'|'host-closed'){
    // Set finish before sending: a hidden pet leaves at once, without asking.
    this.returning??=new Promise<boolean>(resolve=>{
      // Cold GPU setup can take several seconds before she asks and waves.
      const timer=setTimeout(()=>this.gone(),23_000);
      this.finish=left=>{
        this.finish=undefined;
        clearTimeout(timer);
        if(left){
          this.port.hide();
          // Let the HTTP response flush before normal shutdown closes the bridge.
          setImmediate(()=>this.port.quit());
        }else this.returning=undefined;
        resolve(left);
      };
      if(this.port.state()==='hidden')this.gone();
      else this.port.send(action);
    });
    return this.returning;
  }
  async control(action:unknown) {
    if(action!=='summon' && action!=='ping' && action!=='dismiss')throw Error('无效操作');
    if(action==='dismiss'){
      const left=await this.leave(action);
      return left ? {...this.status(),state:'off'} : {...this.status(),stayed:true};
    }
    if(!this.returning){
      const already=action==='summon' && this.port.state()==='running';
      this.port.show();
      if(action==='ping' || already)this.port.send('ping');
      if(already){
        this.port.say(ALREADY_HERE);
        return {...this.status(),already};
      }
    }
    return this.status();
  }
}
