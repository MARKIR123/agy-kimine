// Build preview-60.html and save an unchanged copy as clip-runtime-before.html
// before editing the renderer. Run "node scripts/actor-preview/profile.cjs before"
// and repeat with "after", "pixels" or "quiet [seconds]" or "breath".
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const dir = path.resolve(__dirname,'../../../art/source/actor-live');
if (!process.versions.electron) {
  require('node:child_process').execFileSync(require('electron'),[__filename,...process.argv.slice(2)],
    {stdio:'inherit',windowsHide:true});
  return;
}
const {app,BrowserWindow} = require('electron');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'clip-profile-')));
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');

async function start(mode) {
  await ready;
  Math.random=()=>.5;
  S.zoom=2;
  resetGrip();
  S.mode='look';
  S.clock=0;
  S.mx=S.my=null;
  ctl=new api.Controller({random:()=>.5});
  if(mode==='idle')play('idle');
  else sleepJump(mode);
  S.pause=true;
  advance(0);
}

async function measure(paced,profile) {
  const step=1000/60, frames=450;
  const samples=[], restore=[], changes=[];
  const budget=new api.FrameBudget();
  let row, parent;
  // Nested timers charge each interval only to its innermost stage.
  function wrap(obj,key,stage){
    if(!profile || !obj?.[key])return;
    const original=obj[key];
    restore.push(()=>obj[key]=original);
    obj[key]=function(...args){
      const outer=parent,t=performance.now();
      parent=stage;
      const value=original.apply(this,args);
      const cost=performance.now()-t;
      row[stage]=(row[stage]??0)+cost;
      row[outer]=(row[outer]??0)-cost;
      parent=outer;
      return value;
    };
  }
  wrap(bedLayer,'render','pose');
  wrap(bedLayer.physics,'step','springs');
  wrap(wide.LM.collision,'solve','collision');
  wrap(wide.LM,'render','draw');
  wrap(wide,'draw','palette');
  wrap(wide,'queue','palette');
  wrap(wide,'present','palette');
  wrap(WebGL2RenderingContext.prototype,'readPixels','read');
  wrap(WebGL2RenderingContext.prototype,'getBufferSubData','read');
  wrap(bedLayer,'mask','rim');
  wrap(CanvasRenderingContext2D.prototype,'putImageData','upload');
  wrap(window,'paint','paint');
  const origin=performance.now();
  for(let i=1;i<=frames;i++){
    const wait=origin+i*step-performance.now();
    if(paced && wait>0)await new Promise(r=>setTimeout(r,wait));
    row={page:0};parent='page';
    const t=performance.now();
    advance(step);
    row.total=performance.now()-t;
    row.page+=row.total;
    const rate=budget.rate;
    budget.record(i*step,row.total);
    if(rate!==budget.rate)changes.push([i,budget.rate]);
    samples.push(row);
  }
  const elapsed=performance.now()-origin;
  for(const undo of restore)undo();
  if($('err').textContent)throw Error($('err').textContent);
  const stats={};
  for(const key of new Set(samples.flatMap(Object.keys))){
    const a=samples.map(s=>s[key]??0).sort((a,b)=>a-b);
    stats[key]={mean:a.reduce((x,y)=>x+y)/frames,p95:a[Math.ceil(.95*frames)-1]};
  }
  return {frames,elapsed,changes,stats};
}

async function quiet(key,seconds) {
  const frame=key==='idle'?her:wide;
  let draws=0,uploads=0,ticks=0,paints=0;
  const clear=ctx.clearRect;
  ctx.clearRect=function(...args){paints++;return clear.apply(this,args)};
  const render=frame.LM.render, upload=cellCtx.putImageData;
  frame.LM.render=function(...args){draws++;return render.apply(this,args)};
  cellCtx.putImageData=function(...args){uploads++;return upload.apply(this,args)};
  const origin=performance.now();
  let last=origin,deadline=origin;
  do{
    deadline+=1000/playbackRate();
    const wait=Math.min(origin+1000*seconds,deadline)-performance.now();
    if(wait>0)await new Promise(r=>setTimeout(r,wait));
    const t=performance.now();
    if(t-last<1)continue;
    advance(t-last);
    ticks++;
    last=t;
  }while(last-origin<1000*seconds);
  ctx.clearRect=clear;
  frame.LM.render=render;
  cellCtx.putImageData=upload;
  if($('err').textContent)throw Error($('err').textContent);
  return {elapsed:last-origin,ticks,draws,uploads,paints,status:napMode?nap.status:S.anim};
}

async function breath(){
  const step=1000/60,cycle=228;
  for(let i=0;i<cycle;i++)advance(step);
  const sheet=document.createElement('canvas');
  sheet.width=4*320;sheet.height=220;
  const pen=sheet.getContext('2d');
  pen.imageSmoothingEnabled=false;
  pen.fillStyle='#f4f2ed';
  pen.fillRect(0,0,sheet.width,sheet.height);
  const first=[],changes=[];
  let last,repeated=0,maxEdgeShift=0;
  for(let i=0;i<cycle*2;i++){
    const a=new Uint32Array(actorImage.data.buffer);
    const phase=i%cycle;
    if(i<cycle){
      first.push(a.slice());
      if(i%57===0){
        const x=i/57*320+32;
        pen.save();
        pen.beginPath();pen.rect(x-32,0,320,220);pen.clip();
        bedLayer.draw(pen,nap.output.bed,x,-80,2);
        pen.drawImage(cell,x+nap.output.dx*2,-80+nap.output.dy*2,cell.width*2,cell.height*2);
        pen.restore();
      }
    }else if(a.every((v,j)=>v===first[phase][j]))repeated++;
    let top=wide.H;
    for(let j=0;j<a.length;j++)if(a[j]>>>24){top=Math.floor(j/wide.W);break}
    if(last){
      if(a.some((v,j)=>v!==last.frame[j]))changes.push(i);
      maxEdgeShift=Math.max(maxEdgeShift,Math.abs(top-last.top));
    }
    last={frame:a.slice(),top};
    advance(step);
  }
  const extremes=first[57].reduce((n,v,j)=>n+(v!==first[171][j]?1:0),0);
  return {cycle,repeated,extremes,maxEdgeShift,changes,png:sheet.toDataURL()};
}

async function pixels(){
  const copy=document.createElement('canvas');
  copy.width=view.width;copy.height=view.height;
  const raster=copy.getContext('2d',{willReadFrequently:true});
  const frames=[];
  const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).join('.');
  // Capture native RGBA after rim masking, every picking sample, all projected
  // joints, bed placement and the final composite. Include the hidden tail frame.
  for(let i=0;i<=451;i++){
    if(i)advance(1000/60);
    const hits=new Uint8Array(wide.W*wide.H*2);
    for(let y=0,k=0;y<wide.H;y++)for(let x=0;x<wide.W;x++,k+=2){
      const hit=wide.sample(x,y);
      if(hit){hits[k]=hit.part;hits[k+1]=128+hit.depth*2}
    }
    const {dx,dy,bed}=nap.output;
    raster.globalCompositeOperation='copy';
    raster.drawImage(view,0,0);
    const canvas=raster.getImageData(0,0,view.width,view.height);
    frames.push({actor:await digest(actorImage.data),hits:await digest(hits),bone:await digest(wide.LM.bone),
      placement:JSON.stringify([dx,dy,bed,wide.yaw]),canvas:await digest(canvas.data)});
  }
  return frames;
}

app.whenReady().then(async()=>{
  const [mode,seconds='60']=process.argv.slice(2);
  const win=new BrowserWindow({show:false,width:1500,height:840,webPreferences:{backgroundThrottling:false}});
  const wc=win.webContents;
  wc.on('console-message',e=>{if(e.level==='error')console.error(e.message)});
  const run=(fn,...args)=>wc.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')');
  const load=before=>win.loadFile(path.join(dir,before?'clip-runtime-before.html':'preview-60.html'),{query:{capture:'1'}});
  const report={};
  await load(mode==='before');
  if(mode==='before'||mode==='after'){
    for(const [key,pace,profile] of [['unpaced',false,true],['paced',true,true],['plain',true,false]]){
      await run(start,'nesting');
      report[key]=await run(measure,pace,profile);
      console.log(key,report[key]);
    }
  } else if(mode==='quiet'){
    const cpu=()=>app.getAppMetrics().filter(p=>p.type==='Tab'||p.type==='GPU')
      .map(p=>({pid:p.pid,type:p.type,time:p.cpu.cumulativeCPUUsage}));
    for(const key of ['light','idle']){
      await run(start,key);
      await run(quiet,key,2);
      console.log('Measuring',key,seconds,'s');
      const before=cpu(),t=performance.now();
      const stats=await run(quiet,key,Number(seconds));
      const elapsed=(performance.now()-t)/1000;
      const processes=cpu().map(p=>({type:p.type,percent:100*(p.time-before.find(b=>b.pid===p.pid).time)/elapsed}));
      if(!['GPU','Tab'].every(k=>processes.some(p=>p.type===k))||!stats.uploads)throw Error('Incomplete CPU run');
      report[key]={...stats,processes,total:processes.reduce((s,p)=>s+p.percent,0)};
      console.log(report[key]);
    }
  } else if(mode==='breath'){
    await run(start,'light');
    const {png,...stats}=await run(breath);
    report.breath=stats;
    console.log(stats);
    fs.writeFileSync(path.join(dir,'clip-runtime-breath.png'),Buffer.from(png.split(',')[1],'base64'));
    if(!stats.extremes || !stats.changes.length)throw Error('Breathing stopped');
  } else if(mode==='pixels'){
    const capture=async before=>{
      await load(before);
      await run(start,'nesting');
      return run(pixels);
    };
    const old=await capture(true), current=await capture(false);
    for(const field of Object.keys(old[0])){
      const differences=[];
      for(let i=1;i<=450;i++)if(old[i][field]!==current[i+1][field])differences.push(i);
      report[field]={frames:450,differences};
      console.log(field,differences.length,differences.slice(0,10));
    }
  } else throw Error('Unknown mode');
  fs.writeFileSync(path.join(dir,'clip-runtime-'+mode+'.json'),JSON.stringify(report,null,2));
  if(mode==='pixels'&&Object.values(report).some(s=>s.differences.length))throw Error('Pixel comparison failed');
  app.exit(0);
}).catch(error=>{console.error(error);app.exit(1)});
