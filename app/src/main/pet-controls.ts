// The plugin repeats this line in the chat, see pet-mcp.mjs.
export const ALREADY_HERE='本喵已经在桌面了，主人有什么吩咐吗喵';

type Port = {
  state(): 'starting' | 'hidden' | 'running';
  show(): void;
  send(action:'ping'|'dismiss'): void;
  say(text:string): void;
  hide(): void;
  quit(): void;
};

export class PetControls {
  private returning?: Promise<void>;
  private ready?: () => void;
  constructor(private port: Port) {}
  status() {
    return { service:'agy-mascot', version:1, state:this.returning ? 'returning' : this.port.state() };
  }
  homeReady(){ this.ready?.(); }
  async control(action:unknown) {
    if(action!=='summon' && action!=='ping' && action!=='dismiss')throw Error('无效操作');
    if(action!=='dismiss'){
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
    if(!this.returning){
      this.returning=new Promise<void>(resolve=>{
        // Cold GPU setup can take several seconds before the walk and nest clip.
        const timer=setTimeout(()=>this.homeReady(),23_000);
        this.ready=()=>{
          this.ready=undefined;
          clearTimeout(timer);
          this.port.hide();
          resolve();
          // Let the HTTP response flush before normal shutdown closes the bridge.
          setImmediate(()=>this.port.quit());
        };
      });
      if(this.port.state()==='hidden')this.homeReady();
      else this.port.send(action);
    }
    await this.returning;
    return {...this.status(),state:'off'};
  }
}
