// From app/, build sleeve-base.html at the reference revision and
// preview-full.html at HEAD. Both pages stay with the private actor assets.
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
if(!process.versions.electron){
  const tmp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'sleeves-'));
  try{
    require('node:child_process').execFileSync(require('electron'),
      [__filename,tmp.path,'--user-data-dir='+tmp.path],{stdio:'inherit',windowsHide:true,timeout:180000});
  }finally{tmp.remove()}
  return;
}
const {app,BrowserWindow}=require('electron');
app.setPath('userData',process.argv[2]);
async function verify(baseline){
  await ready;
  S.pause=true;
  Math.random=()=>.5;
  const input=(anim,i,fps=24)=>({
    anim,now:i*1000/fps,light:{mode:'off'},cursor:null,reducedMotion:false,
    walkDeltaNative:84.56/fps,moods:her.moods,px:data.px,bigNativeSize:{w:128,h:144}
  });
  const ref=[];
  for(const anim of ['idle','walk_r','walk_l']){
    const controller=new api.Controller({random:()=>.5});
    her.LM.collision.reset();
    const canvas=Object.assign(document.createElement('canvas'),{width:128,height:144*80});
    const ctx=canvas.getContext('2d');
    for(let i=0;i<80;i++){
      const {image}=controller.render(her,input(anim,i));
      ctx.putImageData(image,0,i*144);
    }
    if(baseline){
      const image=new Image();
      image.src=baseline[ref.length];
      await image.decode();
      const read=()=>new Uint32Array(ctx.getImageData(0,0,128,canvas.height).data.buffer);
      const after=read();
      ctx.clearRect(0,0,128,canvas.height);
      ctx.drawImage(image,0,0);
      const before=read(),diff=before.findIndex((v,k)=>v!==after[k]);
      if(diff>=0)throw Error(anim+' pixel mismatch, frame '+Math.floor(diff/(128*144))+' at '+diff%128+','+Math.floor(diff/128)%144);
    }
    ref.push(canvas.toDataURL());
  }
  if(!baseline)return ref;

  // Measure the rendered hand, including the ink and the exposed skin.
  // During the tuck and release the wrist still belongs inside the cuff.
  const stretch=new api.Controller({random:()=>.5});
  her.LM.collision.reset();
  for(let i=0;i<=66;i++){
    const {image}=stretch.render(her,input('idle_act_stretch',i));
    if(i<8)continue;
    for(const start of [0,64]){
      const hand=[],skin=[];
      for(let y=0;y<144;y++)for(let x=start;x<start+64;x++){
        if(her.sample(x,y)?.part!==data.G.hand)continue;
        hand.push(x);
        if(image.data[(y*128+x)*4]>175)skin.push(x);
      }
      const width=xs=>Math.max(...xs)-Math.min(...xs)+1;
      if(width(hand)<7 || width(hand)>10 || width(skin)<6 || width(skin)>8)
        throw Error('stretch fist at '+i+': '+width(hand)+' dots, '+width(skin)+' skin');
    }
  }

  const {names,heads,px}=data,still=new ImageData(128,144);
  const length=(a,b)=>Math.hypot(...a.map((v,k)=>v-b[k]));
  let longest=0,draws=0;
  const keys=new Set([...Object.keys(NAME),...api.thirdMoves]);
  for(const key of keys){
    const anim=key==='yawn-b'?'idle_act_yawn':key;
    const c=new api.Controller({random:()=>.5});
    her.LM.collision.reset();
    const frame={draw(p){
      p.probe={dry:true,measure:true};
      her.LM.pose(p);
      draws++;
      function at(name,bind){
        const i=names.indexOf(name),{r,t}=p.probe.matrices[i];
        const pos=bind||heads[i].map(x=>x/px);
        return t.map((x,j)=>x/px+pos.reduce((sum,v,k)=>sum+v*r[3*j+k],0));
      }
      for(const side of ['L','R']){
        const shoulder=at('arm'+side),fore='fore'+side,elbow=at(fore);
        const fist=at(fore,[7.45,side==='L'?44:-44,31]);
        const total=length(shoulder,elbow)+length(elbow,fist);
        if(!(total<=35))throw Error(key+' '+side+' at '+p.collision.now+' ms: '+total);
        longest=Math.max(longest,total);
      }
      return still;
    }};
    const end=Math.ceil(Math.max(1.5,(api.getSpec(anim)?.durationMs||0)/1000,
      anim==='phone'?7.5:anim==='think'?5.5:anim==='cry'?10:0)*24);
    for(let i=0;i<=end;i++)c.render(frame,{...input(anim,i),yawnVariant:key==='yawn-b'?'b':'a'});
  }
  return {identical:240,motions:keys.size,draws,longest};
}
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});
  let result;
  for(const page of ['sleeve-base','preview-full']){
    await win.loadFile(path.resolve('../art/source/actor-live/'+page+'.html'),{query:{capture:'1'}});
    result=await win.webContents.executeJavaScript('('+verify.toString()+')('+JSON.stringify(result)+')');
  }
  console.log(result);
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});
