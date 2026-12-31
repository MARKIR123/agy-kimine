// She lives with Antigravity: once the plugin's sidecar has connected, losing
// it for good means Antigravity closed. The grace covers its normal reconnects,
// a woken computer and a restarted sidecar.
export class Companion {
  left=false;
  private timer?:NodeJS.Timeout;
  constructor(private leave:()=>void,private grace=10_000){}
  connection(up:boolean){
    if(this.left)return;
    if(up){
      clearTimeout(this.timer);
      this.timer=undefined;
      return;
    }
    this.timer??=setTimeout(()=>{
      this.left=true;
      this.leave();
    },this.grace);
    this.timer.unref();
  }
}
