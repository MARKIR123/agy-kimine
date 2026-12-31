// From app/ run node scripts/actor-preview/release-perf.cjs old-page new-page
// Each page is a standalone build.mjs output under art/source/actor-live.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
if(!process.versions.electron){
  const tmp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'actor-perf-'));
  try{
    require('node:child_process').execFileSync(require('electron'),
      [__filename,tmp.path,'--user-data-dir='+tmp.path,...process.argv.slice(2)],{stdio:'inherit',windowsHide:true});
  }finally{tmp.remove()}
  return;
}
const {app,BrowserWindow}=require('electron');
app.setPath('userData',process.argv[2]);
const dir=path.resolve('../art/source/actor-live');
const [oldPage,newPage,mode='full']=process.argv.slice(4);
const keys=['idle','walk_r','idle_act_stretch','cheer@big','tidy-nest','wave_oh','sleep','drag'];
const full=mode==='full', rounds=full?3:1, frames=full?1200:mode==='probe'?300:48;
const results=[],file=path.join(dir,'perf-'+mode+'.json');
function setup(keys){
  S.pause=true;
  Math.random=()=>.5;
  const drivers=window.motionDriver??api;
  const zero={x:0,y:0};
  const tick=1000/60;
  const canvas=Object.assign(document.createElement('canvas'),{width:wide.W,height:wide.H});
  const pen=canvas.getContext('2d');
  const gls=window.contexts;
  const timers=gls.map(gl=>gl.getExtension('EXT_disjoint_timer_query_webgl2'));
  const make=key=>{
    const model=['cheer@big','tidy-nest','sleep','drag'].includes(key)?wide:her;
    model.LM.collision.reset();
    model.LM.resetCuffs?.();
    const driver=['idle_act_stretch','cheer@big','tidy-nest'].includes(key)?drivers:api;
    const ctrl=new driver.Controller({random:()=>.5});
    const duration=driver.getSpec(key)?.durationMs;
    const cycle=duration?Math.round(duration/tick):0;
    const input={anim:key,now:0,cursor:null,reducedMotion:false,light:{mode:'off'},
      bigNativeSize:{w:128,h:144},moods:model.moods,px:data.px,walkDeltaNative:84.56/60};
    let stage,grab;
    if(key==='sleep')stage=new api.SleepStage(data,wide,bedLayer);
    if(key==='drag'){
      her.draw({t:0});
      grab=new api.grab.GrabPlayer(data,api.grab.findGrab(data,her,'handL'),0,zero,.5);
    }
    return i=>{
      const now=i*tick;
      let result;
      if(stage){
        stage.advance(tick);
        result=stage.draw(zero,false);
      }else if(grab){
        result=grab.render(model,now,{x:80*Math.sin(now*.005),y:-80+30*Math.cos(now*.003)});
      }else{
        input.now=now;
        input.restart=!!cycle && i>0 && i%cycle===0;
        result=ctrl.render(model,input);
      }
      if(result.redrawn!==false)pen.putImageData(result.image,0,0);
      return result.redrawn!==false;
    };
  };
  let next;
  window.prepare=key=>{next=make(key);for(let i=0;i<60;i++)next(i)};
  window.measure=async(key,count,pace)=>{
    const mixed=key==='mix',times=[],gpu=[];
    let draws=0,base=0;
    const index=['cheer@big','tidy-nest','sleep','drag'].includes(key)?1:0;
    const gl=gls[index],ext=timers[index];
    const pending=[];
    const start=performance.now();
    for(let i=0;i<count;i++){
      if(mixed && !(i%300)){base=i;next=make(keys[i/300%keys.length])}
      if(pace){
        const delay=start+i*tick-performance.now();
        if(delay>0)await new Promise(r=>setTimeout(r,delay));
      }
      const query=!mixed && ext && i%11===0 ? gl.createQuery() : null;
      if(query)gl.beginQuery(ext.TIME_ELAPSED_EXT,query);
      const t=performance.now();
      if(next(mixed?i-base:i+60))draws++;
      times.push(performance.now()-t);
      if(query){
        // Submit the end timestamp now, before the next 60 Hz timer wait.
        gl.endQuery(ext.TIME_ELAPSED_EXT);
        gl.flush();
        pending.push(query);
      }
      while(pending.length && gl.getQueryParameter(pending[0],gl.QUERY_RESULT_AVAILABLE)){
        const q=pending.shift();
        if(!gl.getParameter(ext.GPU_DISJOINT_EXT))gpu.push(gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6);
        gl.deleteQuery(q);
      }
    }
    for(const q of pending)gl.deleteQuery(q);
    const elapsed=performance.now()-start;
    times.sort((a,b)=>a-b);
    const avg=a=>a.reduce((x,y)=>x+y,0)/a.length;
    return {key,count,draws,elapsed,mean:avg(times),p95:times[Math.ceil(count*.95)-1],gpuSamples:gpu.length,gpu:gpu.length?avg(gpu):null};
  };
  return {gpu:timers.map(Boolean),contexts:gls.length,available:keys.map(k=>!!api.getSpec(k))};
}

async function run(){
  const win=new BrowserWindow({show:false,width:1200,height:820,webPreferences:{backgroundThrottling:false}});
  const wc=win.webContents;
  const js=code=>wc.executeJavaScript(code);
  wc.on('console-message',e=>{if(e.level==='error')console.error(e.message)});
  await win.loadURL('about:blank');
  console.log('benchmark',mode,oldPage,newPage);
  wc.debugger.attach('1.3');
  const command=(name,p)=>wc.debugger.sendCommand(name,p);
  await command('Page.enable');
  await command('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.contexts=[];
    const canvas=HTMLCanvasElement.prototype,original=canvas.getContext;
    canvas.getContext=function(mode,...args){
      const gl=original.call(this,mode,...args);
      if(mode==='webgl2' && gl && !contexts.includes(gl))contexts.push(gl);
      return gl;
    };`});
  const heap=async()=>{
    await command('HeapProfiler.collectGarbage');
    return (await command('Runtime.getHeapUsage')).usedSize;
  };
  const cpu=()=>{
    const rows=app.getAppMetrics();
    return [process.pid,wc.getOSProcessId()].map(pid=>rows.find(m=>m.pid===pid).cpu);
  };
  const page=name=>path.join(dir,name+'.html');
  // The old renderer has no fitted stretch, large cheer or tidy clips.
  // Drive only those poses with the same release controller on each side.
  const driver=fs.readFileSync(page(newPage),'utf8').match(/<script>([^]*?)<\/script>/)[1];
  for(let r=0;r<rounds;r++)for(const name of r%2?[newPage,oldPage]:[oldPage,newPage]){
    console.log('loading',name);
    const start=performance.now();
    await win.loadFile(page(name),{query:{capture:'1'}});
    await js('ready.then(()=>true)');
    const startup=performance.now()-start;
    if(name===oldPage)await js('(()=>{const keep=[window.LiveModel,window.ActorFrame];'+driver+
      ';window.motionDriver=ActorBuild0;[window.LiveModel,window.ActorFrame]=keep;})()');
    const env=await js('('+setup.toString()+')('+JSON.stringify(keys)+')');
    const row={name,r,startup,env,runs:[]};
    results.push(row);
    console.log('load',name,r,Math.round(startup),JSON.stringify(env));
    for(const key of keys){
      await js('prepare('+JSON.stringify(key)+')');
      const before=cpu();
      const t0=performance.now();
      const stats=await js('measure('+JSON.stringify(key)+','+frames+','+full+')');
      const elapsed=performance.now()-t0;
      const after=cpu();
      [stats.main,stats.renderer]=after.map((a,i)=>a.cumulativeCPUUsage==null?
        a.percentCPUUsage*os.cpus().length:100000*(a.cumulativeCPUUsage-before[i].cumulativeCPUUsage)/elapsed);
      row.runs.push(stats);
      console.log(name,r,JSON.stringify(stats));
      fs.writeFileSync(file,JSON.stringify(results,null,2));
    }
    if(r===rounds-1){
      // Exercise the mixed loop and all its clips before measuring retained heap.
      if(full)await js('measure("mix",2400,false)');
      row.before=await heap();
      row.mix=await js('measure("mix",'+(full?7200:90)+','+full+')');
      row.after=await heap();
      console.log(name,'heap delta',row.after-row.before);
      fs.writeFileSync(file,JSON.stringify(results,null,2));
    }
  }
  wc.debugger.detach();
}
setTimeout(()=>{console.error('benchmark timeout');app.exit(1)},full?2700000:120000).unref();
app.whenReady().then(run).then(()=>app.exit(0),e=>{console.error(e);app.exit(1)});
