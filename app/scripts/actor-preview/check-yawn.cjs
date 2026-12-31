// Offline only. Run after rebuilding preview-full.html, then fit-yawn.py --sheet.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
if(!process.versions.electron){
  const temp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'yawn-check-'));
  try{
    require('node:child_process').execFileSync(require('electron'),
      [__filename,temp.path,'--user-data-dir='+temp.path],
      {stdio:'inherit',windowsHide:true,timeout:120000});
  }finally{temp.remove()}
  return;
}
const {app,BrowserWindow}=require('electron');
app.setPath('userData',process.argv[2]);
const dir=path.resolve('../art/source/actor-live');
async function capture(variant){
  await ready;
  S.pause=true;
  her.LM.collision?.reset();
  const c=new api.Controller({random:()=>.5});
  const reference=variant==='think';
  const count=reference?30:variant==='a'?115:91;
  const strip=Object.assign(document.createElement('canvas'),{width:128*10,height:144*Math.ceil(count/10)});
  const ctx=strip.getContext('2d');
  const rows=[];
  for(let i=0;i<count;i++){
    const o=c.render(her,{now:i*1000/24,anim:reference?'think':'idle_act_yawn',yawnVariant:variant,
      cursor:null,light:{mode:'off'},reducedMotion:false,bigNativeSize:{w:128,h:144},moods:her.moods,px:data.px});
    ctx.putImageData(o.image,i%10*128,Math.floor(i/10)*144);
    const bone=her.LM.bone;
    const at=(name,x,y,z)=>{
      const b=data.names.indexOf(name)*12;
      return [0,4,8].map(j=>bone[b+j]*x+bone[b+j+1]*y+bone[b+j+2]*z+bone[b+j+3]/data.px);
    };
    const palm=at('foreL',7.45,44,31);
    const mouth=at('head',26.54,0,43.1);
    const eye=at('head',21,10,51);
    rows.push({palm,mouth,eye,front:bone[data.names.indexOf('foreL')*12+1]});
  }
  return {img:strip.toDataURL(),rows};
}
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});
  await win.loadFile(path.join(dir,'preview-full.html'),{query:{capture:'1'}});
  for(const variant of ['a','b','think']){
    const {img,rows}=await win.webContents.executeJavaScript('('+capture.toString()+')('+JSON.stringify(variant)+')');
    const base=path.join(dir,'yawn-'+variant);
    fs.writeFileSync(base+'-frames.png',Buffer.from(img.split(',')[1],'base64'));
    fs.writeFileSync(base+'-frames.json',JSON.stringify(rows));
    if(variant==='think')continue;
    const assert=require('node:assert/strict');
    const peak=Math.max(...rows.map(r=>r.front));
    assert(peak<.24,'cuff points towards the viewer');
    const ranges=variant==='a'?[[42,71,'mouth']]:[[30,53,'mouth'],[57,75,'eye']];
    for(const [start,end,key] of ranges){
      const poses=rows.slice(start,end+1);
      const depth=Math.min(...poses.map(r=>r.palm[0]-r[key][0]));
      assert(depth>4,'palm is behind the facial surface');
      const offsets=poses.map(r=>r.palm[1]-r[key][1]);
      const min=Math.min(...offsets),max=Math.max(...offsets);
      if(variant==='a')assert(min>4 && max<7,'lost the corner of the mouth');
      else if(key==='mouth')assert(min>0 && max<4,'mouth is uncovered');
      else assert(min< -1 && max>0 && min> -3 && max<3,'missed the gold eye');
      console.log(variant,key,poses.length,'frames, closest depth',depth,'lateral range',min,max);
    }
  }
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});
