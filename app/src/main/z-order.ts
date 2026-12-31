// The existing Windows foreground probe owns all Win32 calls. Keep the
// inspection and repair together so the target cannot be stale on IPC return.
export const orderProbe = `
  [DllImport("user32.dll")] static extern IntPtr GetTopWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int index);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int height, uint flags);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h,int attr,out int value,int size);
  static bool Top(IntPtr h) { return (GetWindowLong(h,-20)&8)!=0; } // WS_EX_TOPMOST
  static bool Visible(IntPtr h) {
    int cloaked;
    return IsWindowVisible(h) && !IsIconic(h) &&
      (DwmGetWindowAttribute(h,14,out cloaked,4)!=0 || cloaked==0);
  }
  static bool Overlap(RECT a,RECT b) {
    return a.Left<b.Right && a.Right>b.Left && a.Top<b.Bottom && a.Bottom>b.Top;
  }
  static bool Full(IntPtr h, RECT r) {
    var m=new MONITORINFO { cbSize=Marshal.SizeOf(typeof(MONITORINFO)) };
    return GetMonitorInfo(MonitorFromWindow(h,2),ref m) &&
      r.Left<=m.rcMonitor.Left && r.Top<=m.rcMonitor.Top &&
      r.Right>=m.rcMonitor.Right && r.Bottom>=m.rcMonitor.Bottom;
  }
  public static string Stack(string command) {
    string[] args=command.Split(' ');
    uint pid=uint.Parse(args[1]),owner;
    var group=new System.Collections.Generic.Dictionary<IntPtr,RECT>();
    var ordered=new System.Collections.Generic.List<IntPtr>();
    string reason="clear";
    for(int i=2;i<args.Length;i++){
      IntPtr h=new IntPtr(long.Parse(args[i]));
      RECT bounds;
      GetWindowThreadProcessId(h,out owner);
      if(owner!=pid || !Visible(h) || !GetWindowRect(h,out bounds))return "skip";
      group.Add(h,bounds);
      if(!Top(h))reason="lost";
    }
    IntPtr fg=GetForegroundWindow();
    RECT r;
    if(GetWindowRect(fg,out r) && Full(fg,r) && (GetWindowLong(fg,-16)&0x00C00000)==0){
      var title=new StringBuilder(64);
      GetClassName(fg,title,title.Capacity);
      if(title.ToString()!="Progman" && title.ToString()!="WorkerW")
        foreach(var b in group.Values)if(Overlap(r,b))return "fullscreen";
    }
    // Walk front to back. Only windows above an overlapping member count.
    int limit=512;
    for(IntPtr h=GetTopWindow(IntPtr.Zero);h!=IntPtr.Zero && limit-->0;h=GetWindow(h,2)){
      if(group.Remove(h)){
        ordered.Add(h);
        if(group.Count==0)break;
        continue;
      }
      if(!Top(h) || !Visible(h) || !GetWindowRect(h,out r))continue;
      bool overlaps=false;
      foreach(var b in group.Values)if(Overlap(r,b)){overlaps=true;break;}
      if(!overlaps)continue;
      var name=new StringBuilder(128);
      GetClassName(h,name,name.Capacity);
      string cls=name.ToString();
      if(cls=="Shell_TrayWnd" || cls=="Shell_SecondaryTrayWnd")continue;
      if(cls=="#32768" ||
         cls=="#32770" || cls=="tooltips_class32" || cls=="Windows.UI.Core.CoreWindow" ||
         cls=="XamlExplorerHostIslandWindow" || cls=="Windows.UI.Composition.DesktopWindowContentBridge")
        return "popup";
      if(Full(h,r))return "fullscreen";
      if(reason=="clear")reason=h.ToString();
    }
    if(group.Count!=0 || reason=="clear" || args[0]=="check")return reason;
    // HWND_TOPMOST, NOSIZE | NOMOVE | NOACTIVATE | NOOWNERZORDER.
    // Never show a hidden window. Preserve the order of open pet cards.
    for(int i=ordered.Count-1;i>=0;i--){
      IntPtr h=ordered[i];
      GetWindowThreadProcessId(h,out owner);
      if(owner!=pid || !IsWindowVisible(h))return "skip";
      if(!SetWindowPos(h,new IntPtr(-1),0,0,0,0,0x213))return "failed";
    }
    return "raised:"+reason;
  }
`;

export class OrderGuard {
  private last='';
  private retries=0;
  private raisedAt=0;
  private inFlight=false;

  constructor(private readonly inspect:(repair:boolean)=>Promise<string|null>) {}

  reset(){
    this.last='';
    this.retries=0;
  }

  async check(now:number) {
    if(this.inFlight)return;
    this.inFlight=true;
    try {
      // Two quick recoveries. Yield to persistent overlays until they leave.
      const repair=this.retries<2 || (this.retries<3 && now-this.raisedAt>=5000);
      const result=await this.inspect(repair);
      if(result?.startsWith('raised:')){
        const blocker=result.slice(7);
        this.retries=this.last===blocker && now-this.raisedAt<10000 ? this.retries+1 : 1;
        this.last=blocker;
        this.raisedAt=now;
      }else if((result==='clear' && now-this.raisedAt>3000) ||
               (!repair && result && result!==this.last && /^(lost|[0-9]+)$/.test(result))){
        this.retries=0;
      }
      return result;
    }finally{this.inFlight=false}
  }
}
