// Render isolated before/after pages in a disposable Electron profile.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
if(!process.versions.electron){
  const temp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'springs-check-'));
  try{
    require('node:child_process').execFileSync(require('electron'),
      [__filename,temp.path,'--user-data-dir='+temp.path,...process.argv.slice(2)],
      {stdio:'inherit',windowsHide:true,timeout:120000});
  }finally{temp.remove()}
  return;
}
const {app,BrowserWindow}=require('electron');
app.setPath('userData',process.argv[2]);
const dir=path.resolve('../art/source/actor-live');
async function capture({before}){
  await ready; S.pause=true;
  const make=(width,height)=>Object.assign(document.createElement('canvas'),{width,height});
  const raw=make(128,144),rc=raw.getContext('2d'),pics=[];
  const views=[
    ['回头','idle_act_look_back',440],['抬头','idle_act_look_up',470],
    ['落地','land_0',170],['提起','dragged',210],['摸头','rub_head_l_0',290],
    ['思考','think',850],['手机','phone',1420],['睡醒','waking',580]
  ];
  for(const [,anim,end] of views){
    her.LM.collision?.reset();
    const c=new api.Controller({random:()=>.61});
    let out;
    if(anim==='waking'){
      const nap=new api.SleepStage(data,wide,bedLayer);
      nap.jump('waking');
      for(let t=0;t<=end;t+=40){
        nap.advance(40);
        out=nap.draw({x:0,y:0},false);
      }
    }else{
      for(let t=0;t<=end;t+=10){
        const input={now:t,anim,cursor:null,light:{mode:'off'},reducedMotion:false,
          bigNativeSize:{w:128,h:144},moods:her.moods,px:data.px};
        if(t<end)c.step(input);else out=c.render(her,input);
      }
    }
    rc.clearRect(0,0,128,144);
    rc.putImageData(out.image,Math.round(out.dx||0),Math.round(out.dy||0));
    pics.push(raw.toDataURL());
  }
  if(!before)return pics;
  const sheet=make(1740,4*470),ctx=sheet.getContext('2d');
  ctx.imageSmoothingEnabled=false;
  ctx.fillStyle='#faf8f4';ctx.fillRect(0,0,sheet.width,sheet.height);
  ctx.fillStyle='#3b344b';ctx.font='bold 18px Microsoft YaHei';
  for(const [i,[label]] of views.entries()){
    const x=i%2*870,y=Math.floor(i/2)*470;
    for(const [j,src] of [before[i],pics[i]].entries()){
      const img=new Image();img.src=src;await img.decode();
      ctx.fillText(label+'    '+(j?'调整后':'调整前'),x+20+j*432,y+28);
      ctx.drawImage(img,x+20+j*432,y+32,384,432);
    }
  }
  return sheet.toDataURL();
}
async function idle(){
  await ready;S.pause=true;
  const make=(width,height)=>Object.assign(document.createElement('canvas'),{width,height});
  const sheet=make(1680,1340),ctx=sheet.getContext('2d'),raw=make(128,144);
  ctx.imageSmoothingEnabled=false;
  ctx.fillStyle='#fbfaf7';ctx.fillRect(0,0,sheet.width,sheet.height);
  ctx.fillStyle='#362951';ctx.font='bold 19px Microsoft YaHei';
  const show=(i,label,out)=>{
    const x=i%4*420,y=Math.floor(i/4)*670;
    ctx.fillText(label,x+18,y+27);
    raw.getContext('2d').putImageData(out.image,0,0);
    ctx.drawImage(raw,x+18,y+33,384,432);
    const sy=i<4?67:i<7?18:104;
    ctx.drawImage(raw,i===7?56:29,sy,68,32,x+6,y+468,408,192);
  };
  const input={cursor:null,light:{mode:'off'},reducedMotion:false,bigNativeSize:{w:128,h:144},moods:her.moods,px:data.px};
  const phases=new Set(),height=[],head=[];
  const point=(name)=>{
    const i=data.names.indexOf(name),m=her.LM.bone;
    return data.heads[i].reduce((v,k,j)=>v+m[i*12+8+j]*k,m[i*12+11])/data.px;
  };
  const idle=new api.Controller({random:()=>.99});
  for(let i=0;i<=228;i++){
    const out=idle.render(her,{...input,anim:'idle',now:i*1000/60});
    height.push(point('chest'));head.push(point('head'));phases.add(out.quantized.t);
    const j=[0,48,96,165].indexOf(i);
    if(j>=0)show(j,['开始吸气    0 s','吸气中    0.8 s','吸气末    1.6 s','呼气中    2.75 s'][j],out);
  }
  for(let i=0;i<4;i++){
    const anim=i===3?'idle_tail_flick':'idle_ear_twitch';
    const c=new api.Controller({random:()=>[.12,.52,.9,.18][i]});
    for(let t=0;t<280;t+=20)c.step({...input,anim,now:t});
    show(i+4,['单耳 L','单耳 R','双耳','尾尖轻甩'][i],c.render(her,{...input,anim,now:280}));
  }
  const span=v=>Math.max(...v)-Math.min(...v);
  return {image:sheet.toDataURL(),stats:{phases:phases.size,lift:span(height),head:span(head)}};
}
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,width:1520,height:860,webPreferences:{backgroundThrottling:false}});
  const wc=win.webContents;
  wc.on('console-message',e=>{if(e.level==='error')console.log(e.message)});
  const load=file=>win.loadFile(path.join(dir,file),{query:{capture:'1'}});
  const run=(fn,p)=>wc.executeJavaScript('('+fn.toString()+')('+JSON.stringify(p)+')');
  const save=(name,img)=>fs.writeFileSync(path.join(dir,name),Buffer.from(img.split(',')[1],'base64'));
  if(process.argv.includes('--idle')){
    await load('preview-full.html');
    const {image,stats}=await run(idle,{});
    save('idle-breath.png',image);
    console.log(stats);
    return app.exit(0);
  }
  await load('before-v3.html');
  const before=await run(capture,{});
  await load('preview-full.html');
  save('springs-all.png',await run(capture,{before}));
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});
