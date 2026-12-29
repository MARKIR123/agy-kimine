// Run after build.mjs. The only windows used are private, hidden file previews.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const dir = path.resolve(__dirname,'../../../art/source/actor-live');
if (!process.versions.electron) {
  require('node:child_process').execFileSync(require('electron'),[__filename],{stdio:'inherit',windowsHide:true});
  return;
}
const {app,BrowserWindow} = require('electron');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'clip-benchmark-')));
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');

async function film(fps,mode) {
  await ready;
  S.pause=true;
  S.zoom=2;
  const make=(width,height)=>Object.assign(document.createElement('canvas'),{width,height});
  const step=1000/fps;
  Math.random=()=>.5;
  function start(key){
    resetGrip();
    S.mode='look';
    S.clock=0;
    S.mx=S.my=null;
    ctl=new api.Controller({random:()=>.5});
    if(key==='nest')sleepJump('nesting');
    else if(key==='grab')demo('head');
    else if(key==='pet'){
      S.mode='pet';
      livePet=true;
      stage.start(0,64,32);
      play('pet_enjoy');
    } else play(key);
    S.pause=true;
    advance(0);
  }
  if(mode==='checks'){
    const result=[];
    for(const [phase,action] of [['light','roll'],['light','swat'],['light','mirror'],['light','grumpy'],['waking','wake']]){
      sleepJump(phase);
      S.pause=true;
      const s=nap.sleep;
      if(action==='roll') {
        for(let k=0;k<3;k++){
          s.roll(nap.now);
          for(let j=0;j<200;j++)advance(step);
          result.push([s.phase,s.pose,nap.output.dx,nap.output.dy]);
        }
      }else{
        if(action==='grumpy')for(let i=0;i<3;i++)s.poke(nap.now,1);
        if(action==='swat'||action==='mirror')s.poke(nap.now,action==='swat'?-1:1);
        for(let j=0;j<245;j++)advance(step);
        result.push([action,s.phase,nap.output.dx,nap.output.dy]);
      }
    }
    if($('err').textContent || !result.every(r=>Number.isFinite(r[2]+r[3]))) throw Error('Playback failed');
    return result;
  }
  if(mode==='timing'){
    start('nest');
    const times=[],draw=[],changes=[];
    const budget=new api.FrameBudget();
    const render=bedLayer.render.bind(bedLayer);
    bedLayer.render=(...args)=>{const t=performance.now();const output=render(...args);draw.push(performance.now()-t);return output};
    let changed=0;
    const origin=performance.now();
    const frames=450;
    for(let i=1;i<=frames;i++){
      const wait=origin+i*step-performance.now();
      if(wait>0) await new Promise(r=>setTimeout(r,wait));
      const last=bedLayer.lastAt;
      const t=performance.now();
      advance(step);
      const ms=performance.now()-t;
      times.push(ms);
      const rate=budget.rate;
      budget.record(i*step,ms);
      if(rate!==budget.rate)changes.push([i,budget.rate]);
      if(last!==bedLayer.lastAt)changed++;
    }
    bedLayer.render=render;
    times.sort((a,b)=>a-b);
    draw.sort((a,b)=>a-b);
    return {frames,changed,changes,drawMean:draw.reduce((a,b)=>a+b,0)/frames,drawP95:draw[Math.ceil(frames*.95)-1],elapsed:performance.now()-origin,mean:times.reduce((a,b)=>a+b,0)/frames,
      p95:times[Math.ceil(frames*.95)-1],max:times.at(-1),status:nap.status,error:$('err').textContent};
  }
  const keys=mode==='nest'?['nest']:['pet','grab','walk_r','idle','cheer'];
  const count=mode==='nest'?15:8;
  const w=mode==='nest'?330:156,h=176,cols=mode==='nest'?3:8;
  const sheet=make(w*cols,h*Math.ceil(count*keys.length/cols));
  const pen=sheet.getContext('2d');
  pen.imageSmoothingEnabled=false;
  const samples={};
  for(const [row,key] of keys.entries()) {
    start(key);
    samples[key]=[];
    const every=fps/(key==='nest'?2:4);
    for(let i=1;i<=count*every;i++) {
      if(key==='pet')stage.move(i*step,64+18*Math.sin(i*step*.006),32);
      advance(step);
      if(i%every)continue;
      const index=row*count+i/every-1;
      const x=index%cols*w,y=Math.floor(index/cols)*h;
      pen.fillStyle='#f4f2ed';
      pen.fillRect(x,y,w-1,h-1);
      // Sample the native raster. Resampling the DPR-scaled canvas would
      // alias outlines when one native dot spans a fractional pixel count.
      const ox=x+w/2-64,oy=y+15;
      const offset=napMode?nap.output:shown;
      pen.save();
      pen.beginPath();pen.rect(x,y,w-1,h-1);pen.clip();
      if(napMode)bedLayer.draw(pen,nap.output.bed,ox,oy,1);
      api.hands?.drawHands(pen,stamps,'back',ox,oy,1,color);
      pen.drawImage(cell,ox+Math.round(offset?.dx??0),oy+Math.round(offset?.dy??0));
      api.hands?.drawHands(pen,stamps,'front',ox,oy,1,color);
      pen.restore();
      pen.fillStyle='#554465';
      pen.font='11px monospace';
      pen.fillText(key+' '+(i/fps).toFixed(2),x+4,y+12);
      const q=ctl.currentQuantized;
      samples[key].push([i/fps,S.anim,q?.stride,q?.mood,q?.eye,player?.swing.angle]);
    }
  }
  if($('err').textContent)throw Error($('err').textContent);
  return {samples,png:sheet.toDataURL()};
}
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,width:1500,height:840,webPreferences:{backgroundThrottling:false}});
  const wc=win.webContents;
  wc.on('console-message',e=>{if(e.level==='error')console.error(e.message)});
  const run=(fps,mode)=>wc.executeJavaScript('('+film.toString()+')('+fps+',"'+mode+'")');
  const report={};
  for(const fps of [16,60]){
    await win.loadFile(path.join(dir,fps===16?'preview-next.html':'preview-60.html'),{query:{capture:'1'}});
    console.log('Rendering comparison at',fps);
    const {samples,png}=await run(fps,'compare');
    report[fps]=samples;
    fs.writeFileSync(path.join(dir,'clip-runtime-'+fps+'.png'),Buffer.from(png.split(',')[1],'base64'));
  }
  const {png}=await run(60,'nest');
  fs.writeFileSync(path.join(dir,'clip-runtime-nest.png'),Buffer.from(png.split(',')[1],'base64'));
  console.log('Checking all three rolls, swat on both sides, grumpy and wake');
  report.checks=await run(60,'checks');
  console.log(report.checks);
  const cpu=()=>app.getAppMetrics().map(p=>({pid:p.pid,type:p.type,seconds:p.cpu.cumulativeCPUUsage}));
  const before=cpu(),t=performance.now();
  console.log('Timing 450 frames of nesting');
  report.timing=await run(60,'timing');
  const elapsed=(performance.now()-t)/1000;
  report.cpu=cpu().map(p=>({type:p.type,percentOfOneCore:Math.max(0,100*(p.seconds-before.find(b=>b.pid===p.pid)?.seconds)/elapsed)}));
  report.logical=os.cpus().length;
  console.log(report.timing,report.cpu,report.logical);
  fs.writeFileSync(path.join(dir,'clip-runtime-metrics.json'),JSON.stringify(report,null,2));
  if(report.timing.error)throw Error(report.timing.error);
  app.exit(0);
}).catch(error=>{console.error(error);app.exit(1)});
