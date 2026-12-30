// Save db66843's preview as think-b-before.html. Run in isolated Electron
// with "eyes" for the gaze study, "before" and "after" for pixel comparison.
const {app,BrowserWindow}=require('electron')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const dir=path.resolve(__dirname,'../../../art/source/actor-live')
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'chin-check-')))

async function film(eyes){
  await ready
  S.pause=true
  Math.random=()=>.5
  const dt=1000/60,make=(width,height)=>Object.assign(document.createElement('canvas'),{width,height})
  const enter=[0,10,16,22,28,35,43,54],holdAt=[57,70,78,91,123,181,431,459],exit=[0,5,11,17,23,30]
  const stop=eyes?95:480
  const raw=make(128,144),sheet=make(eyes?1536:4096,eyes?776:2328),ctx=sheet.getContext('2d')
  ctx.imageSmoothingEnabled=false;ctx.fillStyle='#faf9f6';ctx.fillRect(0,0,sheet.width,sheet.height)
  function stamp(x,y,img,title,scale){
    raw.getContext('2d').putImageData(img,0,0)
    ctx.fillStyle='#303858';ctx.font='bold 20px Microsoft YaHei';ctx.fillText(title,x+20,y+27)
    ctx.drawImage(raw,x,y+34,128*scale,144*scale)
    ctx.drawImage(raw,x+64*scale-64,y+38+144*scale)
  }
  const c=new api.Controller({random:()=>.5})
  const stats={overlap:0,peak:0,front:[0,0]}
  let prev
  for(let i=0;i<=stop+31;i++){
    const anim=i>=stop?'idle':'think'
    const proxy={draw:(p,l)=>{
      if(eyes&&i===54)for(let d=0;d<3;d++)
        stamp(d*512,0,her.draw({...p,downGaze:d},l),'下移 '+d+' 点',4)
      return her.draw(p,l)
    }}
    const o=c.render(proxy,{now:i*dt,anim,cursor:null,light:{mode:'off'},reducedMotion:false,
      bigNativeSize:{w:128,h:144},moods:her.moods,px:data.px})
    if(eyes)continue
    const bone=her.LM.bone
    if(o.redrawn){
      for(const [name,d] of Object.entries(her.LM.collision.depths())){
        if(d>stats.overlap)Object.assign(stats,{overlap:d,contact:name,at:i})
      }
      for(const joint of ['head','armL','armR','foreL','foreR','thighL','thighR','shinL','shinR']){
        if(!prev)continue
        const b=data.names.indexOf(joint)*12
        if(joint.startsWith('fore')){
          const left=joint==='foreL',sign=left?1:-1
          const facing=sign*bone[b+1]/Math.hypot(bone[b+1],bone[b+5],bone[b+9])
          stats.front[left?0:1]=Math.max(stats.front[left?0:1],facing)
        }
        let trace=0
        for(let col=b;col<b+3;col++){
          const a=[0,4,8].map(j=>bone[col+j]),old=[0,4,8].map(j=>prev.bone[col+j])
          trace+=a.reduce((s,v,j)=>s+v*old[j],0)/(Math.hypot(...a)*Math.hypot(...old))
        }
        const rate=Math.acos(Math.max(-1,Math.min(1,(trace-1)/2)))*180/Math.PI*60/(i-prev.i)
        if(rate>stats.peak)Object.assign(stats,{peak:rate,joint,frame:i})
      }
      prev={bone:bone.slice(),i}
    }
    if(enter.includes(i))stamp(512*enter.indexOf(i),0,o.image,'进入   '+(i/60).toFixed(2)+' 秒',4)
    if(holdAt.includes(i))stamp(512*holdAt.indexOf(i),776,o.image,'保持   '+(i/60).toFixed(2)+' 秒',4)
    if(exit.includes(i-stop))stamp(512*exit.indexOf(i-stop),1552,o.image,'退出   +'+((i-stop)/60).toFixed(2)+' 秒',4)
  }
  return {img:sheet.toDataURL(),stats}
}

// Hash unscaled, uncomposited RGBA so a one-dot eye or cuff change
// cannot hide under a hand overlay, UI label, bed or background.
async function controls(){
  await ready
  Math.random=()=>.5
  // choose() constructs a controller before the capture clock is seeded.
  ctl=new api.Controller({random:()=>.5})
  const dt=1000/60,out=[]
  const sample=async(label,n=60)=>{
    const hashes=[]
    let image
    for(let i=0;i<n;i++){
      advance(dt)
      const {width,height,data}=actorImage
      const bytes=await crypto.subtle.digest('SHA-256',data)
      hashes.push(Array.from(new Uint8Array(bytes)).join('.'))
      if(i===23){
        const canvas=Object.assign(document.createElement('canvas'),{width,height})
        canvas.getContext('2d').putImageData(actorImage,0,0)
        image=canvas.toDataURL()
      }
    }
    out.push({label,hashes,image})
  }
  sleepJump('light');S.pause=true
  nap.jump('light','curl')
  for(let i=0;i<36;i++)advance(dt)
  await sample('浅睡')
  nap.sleep.poke(nap.now,-1)
  await sample('赶人')
  demo('handR');S.pause=true
  await sample('拎右手')
  for(const [anim,label] of [['rub_head_r_0','撸头'],['pet_annoyed','不耐烦'],['walk_r','走路']]){
    document.querySelector('[data-anim="'+anim+'"]').click();S.pause=true
    await sample(label)
  }
  if($('err').textContent)throw Error($('err').textContent)
  return out
}

async function pairs(groups){
  const sheet=Object.assign(document.createElement('canvas'),{width:6*308,height:735})
  const ctx=sheet.getContext('2d')
  ctx.imageSmoothingEnabled=false;ctx.fillStyle='#faf9f6';ctx.fillRect(0,0,sheet.width,sheet.height)
  ctx.fillStyle='#303858';ctx.font='bold 20px Microsoft YaHei'
  ctx.fillText('改前与本次    每个动作对比 60 帧原始 RGBA，图中显示第 24 帧',16,31)
  for(const [i,{label,images,diff}] of groups.entries()){
    const x=i*308
    ctx.fillText(label+'    '+diff+' 帧不同',x+48,72)
    for(const [j,url] of images.entries()){
      const img=new Image();img.src=url;await img.decode()
      const src=Object.assign(document.createElement('canvas'),{width:img.width,height:img.height})
      const s=src.getContext('2d');s.drawImage(img,0,0)
      const pix=s.getImageData(0,0,img.width,img.height).data
      let l=img.width,r=0,t=img.height,b=0
      for(let k=0;k<pix.length;k+=4)if(pix[k+3]){
        const u=k/4%img.width,v=Math.floor(k/4/img.width)
        l=Math.min(l,u);r=Math.max(r,u);t=Math.min(t,v);b=Math.max(b,v)
      }
      if(b<=t)throw Error('empty '+label)
      ctx.fillText(j?'本次':'改前',x+10,110+j*310)
      ctx.drawImage(img,l,t,r-l+1,b-t+1,x+154-(r-l),245+j*310-(b-t),2*(r-l+1),2*(b-t+1))
    }
  }
  return sheet.toDataURL()
}

app.whenReady().then(async()=>{
  const mode=process.argv[2]
  const win=new BrowserWindow({show:false,width:1500,height:840,webPreferences:{backgroundThrottling:false}})
  const wc=win.webContents
  await win.loadFile(path.join(dir,mode==='before'?'think-b-before.html':'preview-full.html'),{query:{capture:'1'}})
  const run=(fn,arg)=>wc.executeJavaScript('('+fn.toString()+')('+JSON.stringify(arg)+')')
  const save=(name,img)=>fs.writeFileSync(path.join(dir,name+'.png'),Buffer.from(img.split(',')[1],'base64'))
  if(mode!=='before'&&mode!=='compare'){
    const result=await run(film,mode==='eyes')
    console.log(result.stats)
    save(mode==='eyes'?'think-eyes':'think-b',result.img)
  }
  if(['before','after','compare'].includes(mode)){
    const reference=path.join(dir,'chin-baseline.json')
    if(mode==='after')await win.loadFile(path.join(dir,'preview-full.html'),{query:{capture:'1'}})
    const current=await run(controls)
    if(mode==='before')fs.writeFileSync(reference,JSON.stringify(current))
    else{
      const old=JSON.parse(fs.readFileSync(reference,'utf8'))
      const groups=current.map(({label,image,hashes},i)=>({
        label,images:[old[i].image,image],diff:hashes.filter((hash,j)=>old[i].hashes[j]!==hash).length,
      }))
      console.log(groups.map(({label,diff},i)=>[label,diff,current[i].hashes.map((hash,j)=>old[i].hashes[j]!==hash?j+1:null).filter(Boolean)]))
      save('think-pixels',await run(pairs,groups))
      if(groups.some(g=>g.diff))throw Error('pixel mismatch')
    }
  }
  app.exit(0)
}).catch(e=>{console.error(e);app.exit(1)})
