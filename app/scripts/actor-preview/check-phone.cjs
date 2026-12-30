// From app after build.mjs. No desktop app or real user data is opened.
// --hands compares preview-full.html with the original phone-before.html
// built from 95a5923 in the same folder. --quick samples key frames only.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
if(!process.versions.electron){
  const temp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'phone-check-'));
  try{
    require('node:child_process').execFileSync(require('electron'),
      [__filename,temp.path,'--user-data-dir='+temp.path,...process.argv.slice(2)],
      {stdio:'inherit',windowsHide:true,timeout:115000});
  }finally{temp.remove()}
  return;
}
const {app,BrowserWindow}=require('electron');
app.setPath('userData',process.argv[2]);
const dir=path.resolve('../art/source/actor-live');
// Extract the selected frames from the original clips for the contact sheet.
const hands=process.argv.includes('--hands');
const views=hands?[
 ['双手握住','a',37,26],['抬起食指','a',57,30],['轻点','a',60,34],
 ['上划起点','a',88,51],['上划终点','a',57,60],['探向裙边','a',18,7],
 ['拿出手机','a',30,18],['交接','a',33,23],['收起换手','b',46,149],
 ['放回裙边','b',56,158],
]:[
 ['拿出 · 探向裙边','a',18,7],['握住边缘','a',25,14],['提到身侧','a',30,19],['双手接住','a',37,26],
 ['轻点 · 伸指','a',54,30],['触屏','a',60,34],['松开','a',51,46],null,
 ['上划 · 起点','a',88,51],['终点','a',57,60],null,null,
 ['收起 · 换手','b',46,149],['放到身侧','b',52,154],['滑回裙边','b',59,162],['抬头','b',75,174],
];
function refs(){
  const read=`import cv2,sys,json,base64
from pathlib import Path
cv2.setNumThreads(1)
result=[]
for view in json.loads(sys.argv[2]):
 if not view:
  result.append(None)
  continue
 label,source,index,k=view
 cap=cv2.VideoCapture(str(Path(sys.argv[1])/('phone-'+source+'.mp4')))
 cap.set(1,index)
 ok,pixels=cap.read()
 assert ok
 cap.release()
 result.append(base64.b64encode(cv2.imencode('.png',pixels[42:330,192:448])[1]).decode())
print(json.dumps(result))`;
  return JSON.parse(require('node:child_process').execFileSync(process.env.PHONE_PYTHON||'X:/agy-mocap/venv/Scripts/python.exe',
    ['-B','-c',read,process.env.PHONE_REF||'../../gourami/art/source/phone-ref',JSON.stringify(views)],
    {windowsHide:true,maxBuffer:5e6,encoding:'utf8'}));
}
async function shoot({views,refs,hands,quick}){
  await ready;
  S.pause=true;
  const c=new api.Controller({random:()=>.5});
  const make=(width,height)=>Object.assign(document.createElement('canvas'),{width,height});
  const raw=make(128,144),sheet=hands?null:make(3072,1920);
  const ctx=sheet?.getContext('2d');
  if(ctx){
    ctx.imageSmoothingEnabled=false;ctx.fillStyle='#e3dfed';ctx.fillRect(0,0,sheet.width,sheet.height);
  }
  const saved=new Map();
  for (let i=0;!hands && i<16;i++) {
    const x=i%4*768,y=Math.floor(i/4)*480;
    ctx.fillStyle='#faf9f5';ctx.fillRect(x+3,y+3,762,474);
    ctx.fillStyle='#443657';ctx.font='bold 20px Microsoft YaHei';
    const view=views[i];
    if(!view)continue;
    const [label,source,n]=view;
    ctx.fillText(label+'    '+source.toUpperCase()+'  '+(n/24).toFixed(2)+' s',x+24,y+35);
    ctx.fillText('3D    '+(view[3]/24).toFixed(2)+' s',x+410,y+35);
    const img=new Image();img.src='data:image/png;base64,'+refs[i];await img.decode();
    ctx.drawImage(img,x+6,y+42,376,423);
  }
  const frames=[];
  const at=views.map(v=>v?.[3]);
  let gap=Infinity,error=0,count=0,inside=0,visible=0;
  const times=[];
  for(let i=0;i<=450;i++){
    if(quick && i && !at.some(v=>Math.round(v*2.5)===i))continue;
    const now=i*1000/60;
    const before=performance.now();
    const o=c.render(her,{now,anim:'phone',cursor:null,light:{mode:'off'},reducedMotion:false,
      bigNativeSize:{w:128,h:144},moods:her.moods,px:data.px});
    if(o.redrawn && i>5)times.push(performance.now()-before);
    const grip=her.LM.phoneGrip;
    if(grip){
      const {pad,center,radius,halfThickness}=grip;
      if(o.quantized.phone.tap>.999){
        count++;
        if(Math.abs(center[1]-pad[1])<=5 && Math.abs(center[2]-pad[2])<=7)inside++;
        error=Math.max(error,Math.abs(center[0]-halfThickness-pad[0]-radius));
      }
      if(grip.reveal>.99){
        let dots=0;
        for(let x=Math.floor(center[1]+59);x<Math.ceil(center[1]+69);x++)
          for(let y=68;y<114;y++)if(her.sample(x,y)?.part===19)dots++;
        if(!dots)throw Error('Missing phone at frame '+i);
        visible++;
      }
      let bottom=0;
      for(let x=Math.floor(center[1]+59);x<=Math.ceil(center[1]+69);x++)
        for(let y=52;y<87;y++)if(her.sample(x,y)?.part===data.G.face)bottom=Math.max(bottom,y+1);
      if(bottom)gap=Math.min(gap,data.top/data.px+11-center[2]-7-bottom);
    }
    const k=at.findIndex(v=>v!==undefined && Math.round(v*2.5)===i);
    if(k<0)continue;
    raw.getContext('2d').putImageData(o.image,0,0);
    if(hands){
      frames[k]={image:raw.toDataURL(),grip};
      continue;
    }
    const x=k%4*768,y=Math.floor(k/4)*480;
    ctx.drawImage(raw,x+384,y+42,384,432);
    const copy=make(128,144);copy.getContext('2d').drawImage(raw,0,0);saved.set(k,copy);
  }
  if(hands)return {frames,stats:{count,inside,visible,error,gap}};
  for(const [slot,k,label] of [[7,5,'轻点'],[10,8,'上划起点'],[11,9,'上划终点']]){
    const x=slot%4*768,y=Math.floor(slot/4)*480;
    const pic=saved.get(k);
    ctx.fillStyle='#443657';ctx.fillText(label+'    脸和手  6×',x+30,y+35);
    ctx.drawImage(pic,17,40,94,70,x+8,y+48,564,420);
    ctx.fillText('原大',x+618,y+134);
    ctx.drawImage(pic,x+597,y+153);
  }
  times.sort((a,b)=>a-b);
  return {stats:{count,inside,visible,error,gap,redraws:times.length,avg:times.reduce((x,y)=>x+y)/times.length,
    p95:times[Math.floor(.95*times.length)]},img:sheet.toDataURL()};
}
async function compare({views,refs,before,after}){
  const make=(width,height)=>{
    const canvas=Object.assign(document.createElement('canvas'),{width,height});
    const ctx=canvas.getContext('2d');
    ctx.imageSmoothingEnabled=false;
    ctx.fillStyle='#fbfaf6';ctx.fillRect(0,0,width,height);
    ctx.fillStyle='#392e51';ctx.font='bold 18px Microsoft YaHei';
    return ctx;
  };
  const sheet=make(1792,views.length*350+48),review=make(2*522,Math.ceil(views.length/2)*264);
  ['视频 8×','修改前 8×','修改后 8×','原大  ·  视频    /    修改前    /    修改后'].forEach((s,i)=>sheet.fillText(s,i*460+16,31));
  for(let i=0;i<views.length;i++){
    const [label,source,n,k]=views[i],y=i*350+48;
    const sources=['data:image/png;base64,'+refs[i],before[i].image,after[i].image];
    const cx=k===18||k===158?60:64,cy=k>=7&&k<=24||k>=149?95:87;
    sheet.fillStyle='#e4dfee';sheet.fillRect(0,y,1792,2);
    sheet.fillStyle='#392e51';sheet.fillText(label+'     '+source.toUpperCase()+' '+n+'    /    3D '+k,1392,y+73);
    for(let j=0;j<3;j++){
      const img=new Image();img.src=sources[j];await img.decode();
      const scale=j?1:2;
      sheet.drawImage(img,(cx-28)*scale,(cy-21)*scale,56*scale,42*scale,12+j*460,y+8,448,336);
      sheet.drawImage(img,1392+132*j,y+100,128,144);
      if(j===2){
        const x=i%2*522,top=Math.floor(i/2)*264;
        review.drawImage(img,cx-31,cy-21,62,42,x,top+4,372,252);
        review.fillText(label+' '+k,x+382,top+35);
        review.drawImage(img,x+382,top+50);
      }
    }
  }
  return [sheet.canvas.toDataURL(),review.canvas.toDataURL()];
}
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,width:1520,height:860,webPreferences:{backgroundThrottling:false}});
  const wc=win.webContents;
  wc.on('console-message',e=>{if(e.level==='error')console.log(e.message)});
  const run=(fn,p)=>wc.executeJavaScript('('+fn.toString()+')('+JSON.stringify(p)+')');
  const load=name=>win.loadFile(path.join(dir,name),{query:{capture:'1'}});
  const save=(name,img)=>fs.writeFileSync(path.join(dir,name),Buffer.from(img.split(',')[1],'base64'));
  const input={views,refs:refs(),hands,quick:process.argv.includes('--quick')};
  const halo=process.argv.includes('--halo');
  let before;
  if(hands){
    await load(halo?'phone-halo.html':'phone-before.html');
    before=(await run(shoot,input)).frames;
  }
  await load('preview-full.html');
  const {stats,img,frames}=await run(shoot,input);
  console.log(JSON.stringify(stats));
  if(hands){
    const [sheet,review]=await run(compare,{...input,before,after:frames});
    save(halo?'phone-hands2.png':'phone-hands.png',sheet);
    save('phone-review.png',review);
    if(!input.quick && (!stats.count || stats.inside!==stats.count || stats.error>1e-4 || stats.gap<0))
      throw Error('Check the fingertip position and chin clearance');
  }else save('phone-fit.png',img);
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});
