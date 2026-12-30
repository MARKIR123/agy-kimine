// From app/, build ../art/source/actor-live/preview-full.html, then run
// node scripts/actor-preview/check-wrist-mesh.cjs.
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
if(!process.versions.electron){
  const tmp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'wrist-'));
  try{
    require('node:child_process').execFileSync(require('electron'),
      [__filename,tmp.path,'--user-data-dir='+tmp.path],{stdio:'inherit',windowsHide:true,timeout:180000});
  }finally{tmp.remove()}
  return;
}
const {app,BrowserWindow}=require('electron');
app.setPath('userData',process.argv[2]);
async function verify(){
  await ready;
  S.pause=true;
  Math.random=()=>.5;
  wide.queue=undefined;
  const {G,names,px}=data;
  const report={frames:0,widths:0,switches:0,maxChange:0};
  // Native contact poses, including ink. Measure the whole silhouette
  // when both fists touch during the curl, before they separate.
  const plans={
    idle_act_stretch:[89,[18,42,60],8,10],cheer:[51,[20,24,31],8,10],
    'cheer@big':[63,[18,21,26],8,10],wave_oh:[44,[12,19,26],10,12],
    'wave-tips':[23,[3,10,16,23],10,12],
    'tidy-nest':[107,[37,51,60],7,10],'yawn-a':[114,[42,52,65],8,10],
    'yawn-b':[90,[60,68,73],7,9],...Object.fromEntries(['curl','side','prone'].map(name=>[name,[144,[61,83],6,10]])),
    handL:[45,[10,29],8,10],handR:[45,[10,29],8,10]
  };
  for(const [key,[end,frames,min,max]] of Object.entries(plans)){
    const grab=key.startsWith('hand');
    const wake=['curl','side','prone'].includes(key);
    const model=grab || wake || ['cheer@big','tidy-nest'].includes(key)?wide:her;
    const {W,H,draw}=model,ctrl=new api.Controller({random:()=>.5});
    let pose,stage,player,previous;
    if(wake){
      stage=new api.SleepStage(data,wide,bedLayer);
      stage.jump('waking',key);
    }
    if(grab){
      her.draw({t:0});
      player=new api.grab.GrabPlayer(data,api.grab.findGrab(data,her,key),0,{x:0,y:0},.5);
    }
    model.LM.collision.reset();
    model.draw=(p,l)=>{pose=p;return draw(p,l)};
    for(let i=0;i<=end;i++){
      const now=i*1000/24;
      const anim=key.startsWith('yawn')?'idle_act_yawn':
        key==='wave-tips'?'wave_oh':
        key==='wave_oh' && (i<3 || i>=34)?'idle':key;
      if(stage && i)stage.advance(1000/24);
      if(player && i===33)player.release(now);
      const {image}=stage?stage.draw({x:0,y:0},false):
        player?player.render(wide,now,{x:0,y:-80*Math.min(1,i/12)}):
        ctrl.render(model,{anim,now,light:{mode:'off'},cursor:null,reducedMotion:false,
          walkDeltaNative:3.5,moods:her.moods,px,bigNativeSize:{w:128,h:144},yawnVariant:key==='yawn-b'?'b':'a'});
      const fail=msg=>{throw Error(key+' frame '+i+': '+msg)};
      report.frames++;
      // Group touching dots, then match to the actual posed wrist, not
      // the screen half (the hands can cross in front of the body).
      const dots=new Set(),pieces=[];
      for(let p=0;p<W*H;p++){
        if(model.sample(p%W,Math.floor(p/W))?.part!==G.hand)continue;
        const rgb=image.data;
        if(rgb[p*4]===218 && rgb[p*4+1]===128 && rgb[p*4+2]===150)fail('crease');
        dots.add(p);
      }
      while(dots.size){
        const part=[dots.values().next().value];
        dots.delete(part[0]);
        for(const p of part)for(const d of [-1,1,-W,W])if(dots.delete(p+d))part.push(p+d);
        if(part.length<4)continue;
        const x=part.map(p=>p%W),y=part.map(p=>Math.floor(p/W));
        const mid=a=>(Math.min(...a)+Math.max(...a)+1)/2;
        pieces.push({x:mid(x),y:mid(y),area:part.length,width:Math.max(...x)-Math.min(...x)+1,part});
      }
      if(frames.includes(i) && !pose.wrists?.some(Boolean))fail('missing posed hand');
      previous=['L','R'].map((side,j)=>{
        const m=model.LM.bone,b=names.indexOf('fore'+side)*12;
        const at=k=>m[b+k+3]/px+7.45*m[b+k]+(j?-44:44)*m[b+k+1]+31*m[b+k+2];
        const x=W/2+at(4),y=(H-144)/2+11+data.top/px-at(8);
        const distance=p=>Math.hypot(x-p.x,y-p.y);
        const palm=pieces.sort((a,b)=>distance(a)-distance(b))[0];
        const active=!!pose.wrists?.[j],area=palm?.area??0;
        if(active && frames.includes(i)){
          if(!palm || distance(palm)>6 || palm.width<min || palm.width>max)fail(side+' width '+palm?.width);
          if(key==='wave-tips' && i!==23){
            // On the upright palm the two tips share a row, with one
            // dot of background between them. The last pose is tilted.
            const top=Math.floor(Math.min(...palm.part)/W);
            const xs=palm.part.filter(p=>Math.floor(p/W)===top).map(p=>p%W).sort((a,b)=>a-b);
            const gap=xs.findIndex((x,k)=>k && x-xs[k-1]===2);
            if(gap<2 || gap>3 || xs.length-gap<2 || xs.length-gap>3 || xs.at(-1)-xs[0]!==xs.length)
              fail('fingertips '+xs);
          }
          report.widths++;
        }
        if(previous && previous[j].active!==active){
          const before=previous[j].area,change=Math.abs(area-before)/before;
          if(!(change<=.15))fail(side+' area '+before+' to '+area);
          report.switches++;
          report.maxChange=Math.max(report.maxChange,change);
        }
        return {active,area};
      });
    }
    model.draw=draw;
  }
  if(report.switches!==38)throw Error('missing hand transitions');
  return report;
}
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});
  await win.loadFile(path.resolve('../art/source/actor-live/preview-full.html'),{query:{capture:'1'}});
  console.log(await win.webContents.executeJavaScript('('+verify.toString()+')()'));
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});
