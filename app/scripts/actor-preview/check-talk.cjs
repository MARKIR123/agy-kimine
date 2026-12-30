// Save the unmodified preview in art/source/actor-live/phone-talk-base.html
// before rebuilding preview-full.html. Run with an isolated Electron process.
const {app,BrowserWindow}=require('electron')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const dir=path.resolve(__dirname,'../../../art/source/actor-live')
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'talk-check-')))

async function controls(){
  await ready
  S.pause=true
  Math.random=()=>.5
  ctl=new api.Controller({random:()=>.5})
  const out={}
  async function sample(name){
    const hashes=[]
    let draws=0
    for(let i=0;i<60;i++){
      advance(1000/60)
      if(drewActor)draws++
      hashes.push(Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',actorImage.data))).join('.'))
    }
    out[name]={hashes,draws}
  }
  await sample('idle')
  for(const anim of ['think','walk_r','rub_head_r_0','cry']){
    play(anim)
    await sample(anim)
  }
  sleepJump('light');S.pause=true
  for(let i=0;i<40;i++)advance(1000/60)
  await sample('sleep')
  nap.sleep.talk(nap.now,true)
  await sample('reply')
  return out
}

async function film(){
  await ready
  S.pause=true
  Math.random=()=>.5
  ctl=new api.Controller({random:()=>.5})
  voice=new api.Speech(()=>.5)
  const make=(width,height)=>Object.assign(document.createElement('canvas'),{width,height})
  const raw=make(128,144),sheet=make(12*224,884),ctx=sheet.getContext('2d')
  ctx.imageSmoothingEnabled=false
  ctx.fillStyle='#faf9f6';ctx.fillRect(0,0,sheet.width,sheet.height)
  ctx.fillStyle='#303858';ctx.font='bold 19px Microsoft YaHei'
  for(const yaw of [0,22]){
    const y=yaw?442:0
    S.yaw=yaw
    ctl=new api.Controller({random:()=>.5})
    voice.reset()
    setTalk(true);S.pause=true
    ctx.fillText((yaw?'微侧 22°':'正脸')+'    「哼，我才没有在等你呢！」    连续 12 帧 · 60 fps · 面部四倍，下排原大',20,y+28)
    // Start 50 ms before the accent on 呢. Advance every intermediate tick.
    for(let i=0;i<65;i++)advance(1000/60)
    for(let i=0;i<12;i++){
      const x=i*224
      advance(1000/60)
      raw.getContext('2d').putImageData(actorImage,0,0)
      ctx.fillText((i+1)+'   '+$('line').textContent.slice(-3)+'   '+['闭嘴','小开','大开'][speech.mouth],x+10,y+61)
      ctx.drawImage(raw,yaw?47:36,33,56,56,x,y+70,224,224)
      ctx.drawImage(raw,x+48,y+293)
    }
  }
  S.yaw=0
  play('think')
  for(let i=0;i<75;i++)advance(1000/60)
  if(!ctl.currentQuantized.key.includes('|say'))throw Error('thinking speech missing')
  $('reply').click();S.pause=true
  for(let i=0;i<40;i++)advance(1000/60)
  if(!nap.sleep.roused || !speech || !actorImage)throw Error('half-awake reply missing')
  $('talk').click()
  advance(220)
  if(speech||$('err').textContent)throw Error('toggle failed '+$('err').textContent)
  return sheet.toDataURL()
}

app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,width:1500,height:840,webPreferences:{backgroundThrottling:false}})
  const run=fn=>win.webContents.executeJavaScript('('+fn.toString()+')()')
  const load=file=>win.loadFile(path.join(dir,file),{query:{capture:'1'}})
  if(process.argv[2]!=='film'){
    await load('phone-talk-base.html')
    const before=await run(controls)
    await load('preview-full.html')
    const after=await run(controls)
    for(const [name,{hashes,draws}] of Object.entries(before)){
      const diff=hashes.filter((h,i)=>h!==after[name].hashes[i]).length
      console.log(name,{diff,draws,after:after[name].draws})
      if(diff || draws!==after[name].draws)throw Error(name+' changed')
    }
  }
  await load('preview-full.html')
  const image=await run(film)
  fs.writeFileSync(path.join(dir,'talk.png'),Buffer.from(image.split(',')[1],'base64'))
  app.exit(0)
}).catch(e=>{console.error(e);app.exit(1)})
