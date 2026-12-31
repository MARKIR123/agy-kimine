// She lives with Antigravity: once the plugin's sidecar has connected, losing
// it means Antigravity closed. The grace covers its normal reconnects and a
// woken computer. She asks before leaving, so a longer gap is harmless too.
export class Companion {
  left=false;
  private timer?:NodeJS.Timeout;
  constructor(private port:{leave():void;back():void},private grace=3000){}
  connection(up:boolean){
    if(up){
      clearTimeout(this.timer);
      this.timer=undefined;
      if(this.left)this.port.back();
      return;
    }
    if(this.left)return;
    this.timer??=setTimeout(()=>{
      this.timer=undefined;
      this.left=true;
      this.port.leave();
    },this.grace);
    this.timer.unref();
  }
  // The user kept her. Ask again only after another visit from Antigravity.
  stay(){this.left=false;}
}
