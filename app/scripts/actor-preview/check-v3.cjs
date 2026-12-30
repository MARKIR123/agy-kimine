// Run from app with WALK_REF pointing at the read-only v3 capture folder.
// The reference page, source art and all generated images stay local.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
if(!process.versions.electron){
  const temp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'walk-check-'));
  try{
    require('node:child_process').execFileSync(require('electron'),
      [__filename,temp.path,'--user-data-dir='+temp.path,...process.argv.slice(2)],
      {stdio:'inherit',windowsHide:true,timeout:130000});
  }finally{temp.remove()}
  return;
}
const {app,BrowserWindow}=require('electron');
app.setPath('userData',process.argv[2]);
const dir=path.resolve('../art/source/actor-live');
async function walk({reference,curves}){
  await ready; S.pause=true;
  const make=(width,height)=>Object.assign(document.createElement('canvas'),{width,height});
  const sheet=make(1496,8*538+44);
  const ctx=sheet.getContext('2d'),raw=make(128,144);
  ctx.imageSmoothingEnabled=false;
  ctx.fillStyle='#f9f7f2';ctx.fillRect(0,0,sheet.width,sheet.height);
  ctx.font='bold 19px Microsoft YaHei';ctx.fillStyle='#3c3053';
  for(let j=0;j<2;j++)ctx.fillText((j?'当前步态':'参考页第三列 v3')+'     全身 2×       头部和双脚 6×       原大',56+j*720,29);
  const traces=[],slips=[];
  let delta=0;
  for(const sign of [1,-1]){
    const c=new api.Controller({random:()=>.5}),contacts={};
    for(let i=0;i<=96;i++){
      const args={now:i*1000/24,anim:sign>0?'walk_r':'walk_l',cursor:null,light:{mode:'off'},reducedMotion:false,
        walkDeltaNative:i?api.STRIDE/24:0,bigNativeSize:{w:128,h:144},moods:her.moods,px:data.px};
      if(i<48){c.step(args);continue}
      const o=c.render(her,args),q=o.quantized,frame=i%24;
      const angle=(name,k)=>q.extraTurns.filter(t=>t[0]===name && t[1]===k).reduce((a,t)=>a+t[2],0);
      if(sign===1&&i>=72&&i<96)traces.push(curves.map(([b,k])=>angle(b,k)));
      delta=Math.max(delta,Math.abs(Math.sin((q.stride-frame/24)*Math.PI)));
      for(const [side,j] of [['L',0],['R',1]]){
        const phase=(frame+(j?18:6))%24,ix=data.names.indexOf('shin'+side)*12;
        if(phase>12)continue;
        const mat=her.LM.bone,a=q.ankles[j]*Math.PI/180;
        for(const [dx,y,dz] of [[10.18,5.67,-8.83],[-8.51,9.98,-8.51]]){
          const x=8.25+dx*Math.cos(a)+dz*Math.sin(a),z=-21-dx*Math.sin(a)+dz*Math.cos(a);
          const position=mat[ix]*x+mat[ix+1]*y*(j?-1:1)+mat[ix+2]*z+mat[ix+3]/data.px+api.STRIDE*i/24;
          const id=side+y;
          if(!phase||!contacts[id])contacts[id]=[];
          const xs=contacts[id];xs.push(position);
          if(phase===12&&xs.length===13)slips.push(Math.max(...xs)-Math.min(...xs));
        }
      }
      if(sign<0||i<72||i>=96||frame%3)continue;
      const y=44+frame/3*538;
      ctx.fillStyle='#dad5e2';ctx.fillRect(0,y,1496,2);
      ctx.fillStyle='#3c3053';ctx.fillText(String(frame).padStart(2,'0'),12,y+264);
      raw.getContext('2d').putImageData(o.image,0,0);
      const ref=new Image();ref.src=reference[frame/3];await ref.decode();
      for(const [j,img] of [ref,raw].entries()){
        const x=50+j*720;
        ctx.drawImage(img,x,y+116,256,288);
        ctx.drawImage(img,39,14,54,61,x+256,y+7,324,366);
        ctx.drawImage(img,41,118,54,26,x+256,y+374,324,156);
        ctx.drawImage(img,x+581,y+190);
      }
    }
  }
  const stats={};
  for(const [j,[name,axis,ref]] of curves.entries()){
    const actual=traces.map(row=>row[j]);
    const span=a=>Math.max(...a)-Math.min(...a);
    const ratio=span(actual)/span(ref);
    let best=Infinity,lag;
    for(let d=-6;d<=6;d++){
      const error=actual.reduce((sum,v,i)=>sum+(v-ref[(24+i-d)%24])**2,0);
      if(error<best){best=error;lag=d}
    }
    stats[name+axis]=[+ratio.toFixed(2),lag];
  }
  const slip=Math.max(...slips);
  if(!slips.length||!(slip<1)||delta>1e-5)throw Error('Lost floor contact '+slip);
  return {img:sheet.toDataURL(),stats,slip,delta};
}
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,width:1520,height:860,webPreferences:{backgroundThrottling:false}});
  const wc=win.webContents;
  wc.on('console-message',e=>{if(e.level==='error')console.log(e.message)});
  const load=file=>win.loadFile(file,{query:{capture:'1'}});
  const run=(fn,p)=>wc.executeJavaScript('('+fn.toString()+')('+JSON.stringify(p)+')');
  const save=(name,img)=>fs.writeFileSync(path.join(dir,name),Buffer.from(img.split(',')[1],'base64'));
  const ref=process.env.WALK_REF;
  const html=fs.readFileSync(path.join(ref,'walk-poc-compare.html'),'utf8');
  const local=path.join(process.argv[2],'reference.html');
  // Expose the existing third-column canvas in a disposable copy only.
  fs.writeFileSync(local,html.replace('boot().catch(fail);',`window.capture=boot().then(()=>{
    state.playing=false;
    return Array.from({length:8},(_,i)=>{
      state.clockMs=i*125;
      renderAll(true);
      return cellR1.toDataURL();
    });
  });`));
  await load(local);
  const reference=await wc.executeJavaScript('window.capture');
  const curves=JSON.parse(fs.readFileSync(path.join(ref,'walk-video-retarget-v3.json'),'utf8')).secondary;
  await load(path.join(dir,'preview-full.html'));
  const {img,...report}=await run(walk,{reference,curves});
  save('walk-v3.png',img);
  console.log(JSON.stringify(report));
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});
