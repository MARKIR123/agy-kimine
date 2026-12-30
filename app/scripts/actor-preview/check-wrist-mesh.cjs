// From app/, build ../art/source/actor-live/preview-full.html, then run
// node scripts/actor-preview/check-wrist-mesh.cjs. Inspect actual native
// pixels, independently of how the renderer chooses projected gap anchors.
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
  $('mesh-hands').checked=true;
  Math.random=()=>.5;
  const {names,heads,px,G,tones,hex,lines}=data;
  const ink=tones[0][hex.indexOf(lines.ink)],cheek=tones[0][44];
  const results={};
  function check(model,image,key,frame,open){
    const {width:w,data:rgba}=image;
    const part=i=>model.sample(i%w,Math.floor(i/w))?.part;
    const is=(i,rgb)=>rgb.every((v,j)=>rgba[4*i+j]===v);
    const dots=new Set(),neighbors=[1,-1,w,-w];
    for(let i=0;i<rgba.length/4;i++){
      if(rgba[4*i]===218 && rgba[4*i+1]===128 && rgba[4*i+2]===150 && part(i)===G.hand)dots.add(i);
    }
    const edge=i=>part(i)===G.cuff || (part(i)===G.hand && (is(i,ink)||is(i,cheek)));
    const report=results[key]??={frames:0,lines:0};
    report.frames++;
    let count=0;
    while(dots.size){
      const p=dots.values().next().value;
      const component=[p];
      dots.delete(p);
      for(const q of component)for(const d of neighbors)if(dots.delete(q+d))component.push(q+d);
      const step=component[1]-p;
      const fail=reason=>{throw Error(key+' '+frame+' at '+p%w+','+Math.floor(p/w)+' '+reason)};
      if(component.length!==2 && !(open && component.length===3))fail('length '+component.length);
      if(component.some((q,i)=>q!==p+i*step))fail('bent');
      if(!edge(p-step) && !edge(component.at(-1)+step))fail('detached');
      for(const q of component)for(const d of [w+1,w-1,-w+1,-w-1])if(dots.has(q+d))fail('touching');
      report.lines++;
      count++;
    }
    return count;
  }
  // Lift an isolated forearm about its actual elbow, then turn its wrist.
  const posed={t:0,probe:{measure:true},noPhysics:true};
  wide.draw(posed);
  const fore=names.indexOf('foreL'),arm=names.indexOf('armL');
  function isolated(shape,lift,roll){
    const c=Math.cos(lift),s=Math.sin(lift),m=Math.cos(roll),n=Math.sin(roll);
    const r=[m,0,n,s*n,c,-s*m,-c*n,s,c*m];
    const matrices=posed.probe.matrices.slice();
    const t=[18,63,24].map((v,i)=>v*px-heads[fore].reduce((u,f,j)=>u+f*r[i*3+j],0));
    matrices[fore]=matrices[arm]={r,t};
    return wide.draw({t:0,noPhysics:true,probe:{matrices,drape:[
      {coverage:1,travel:0,rise:s},{coverage:0,travel:0,rise:0}]},
      wrists:[{shape},null],fists:[shape==='fist'?1:0,0]});
  }
  for(const shape of ['fist','open']){
    for(let i=0;i<=90;i++)check(wide,isolated(shape,i*Math.PI/180,0),shape+' sweep',i,shape==='open');
    for(let i=0;i<8;i++){
      const n=check(wide,isolated(shape,Math.PI/2,i*Math.PI/4),shape+' roll',i*45,shape==='open');
      if(!i && n!==(shape==='fist'?3:2))throw Error(shape+' front: '+n);
      if(i===4 && n)throw Error(shape+' back: '+n);
      if(shape==='fist' && i%4===2 && n!==1)throw Error('profile: '+n);
    }
  }
  for(const anim of ['idle_act_stretch','cheer@big','cheer','wave_oh']){
    const controller=new api.Controller({random:()=>.5}),model=anim==='cheer@big'?wide:her;
    model.LM.collision.reset();
    const proxy={LM:model.LM,draw(p,l){
      p.wrists=previewWrists(anim,p,p.collision.now*.024);
      return model.draw(p,l);
    }};
    const end=Math.ceil(api.getSpec(anim).durationMs*.024);
    for(let i=0;i<=end;i++){
      const {image}=controller.render(proxy,{anim,now:i*1000/24,light:{mode:'off'},cursor:null,
        reducedMotion:false,walkDeltaNative:3.5,moods:her.moods,px,bigNativeSize:{w:128,h:144}});
      check(model,image,anim,i,anim==='wave_oh');
    }
    if(!results[anim].lines)throw Error('No finger gaps in '+anim);
  }
  return results;
}
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});
  await win.loadFile(path.resolve('../art/source/actor-live/preview-full.html'),{query:{capture:'1'}});
  console.log(await win.webContents.executeJavaScript('('+verify.toString()+')()'));
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});
