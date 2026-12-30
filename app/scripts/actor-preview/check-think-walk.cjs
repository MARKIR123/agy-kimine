// Save the prior preview as think-walk-before.html, then rebuild preview-full.
// Run in a separate hidden Electron instance with "before" and then "after".
const {app,BrowserWindow}=require('electron')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const dir=path.resolve(__dirname,'../../../art/source/actor-live')
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'walk-check-')))

async function film({before,baseline,quick}) {
  await ready
  S.pause=true
  const dt=1000/60,make=(width,height)=>Object.assign(document.createElement('canvas'),{width,height})
  const cell=make(128,144),sheet=make(2048,325*(baseline?7:5)),ctx=sheet.getContext('2d')
  ctx.imageSmoothingEnabled=false
  ctx.fillStyle='#f8f7f2';ctx.fillRect(0,0,sheet.width,sheet.height)
  const speed=before?17:api.WALK_SPEED,stride=before?84:api.STRIDE,cycle=stride/speed
  const report={speed,stride,cycle}
  const bone=her.LM.bone,offset=n=>data.names.indexOf(n)*12
  function point(n,v=data.heads[data.names.indexOf(n)].map(x=>x/data.px)){
    return [0,4,8].map(j=>{
      const i=offset(n)+j
      return v.reduce((s,x,k)=>s+bone[i+k]*x,bone[i+3]/data.px)
    })
  }
  // The bottom vertices use a single shin weight. Reproduce the shoe
  // hinge in the vertex shader, then apply the solved chain and screen yaw.
  function sole(q,side,toe){
    const theta=(q.ankles?.[side==='L'?0:1]??0)*Math.PI/180
    const c=Math.cos(theta),s=Math.sin(theta)
    const dx=(toe?18.43:-.26)-8.25,dz=toe?-8.83:-8.51
    const [x,y,z]=point('shin'+side,[8.25+dx*c+dz*s,(side==='L'?1:-1)*(toe?5.67:9.98),-21-dx*s+dz*c])
    const yaw=q.yawDeg*Math.PI/180
    return [x*Math.sin(yaw)+y*Math.cos(yaw),z]
  }
  let cues
  function label(row,title){
    ctx.font='bold 19px Microsoft YaHei';ctx.fillStyle='#183c47'
    ctx.fillText(title,15,325*row+25)
  }
  function stamp(row,col,o,text){
    const x=col*256,y=row*325+33
    cell.getContext('2d').putImageData(o.image,0,0)
    ctx.drawImage(cell,x,y,256,288)
    if(row<3&&cues)fx.draw(ctx,data,her,o.image,cues,[],x,y,2)
    ctx.font='16px monospace';ctx.fillStyle='#58727c';ctx.fillText(text,x+8,y+22)
  }
  const enter=[0,9,16,22,28,35,43,54],holdAt=[57,70,78,91,123,181,424,459],exit=[0,5,11,17,23,30]
  const stop=quick?95:480
  label(0,'思考    进入  ·  移重心，抱手，托腮低头')
  label(1,'思考    保持  ·  右脚点地，侧瞟')
  label(2,'思考    退出  ·  抬眼，松手，站稳')
  for(const action of quick?['think']:['think','walk_l','walk_r','idle']){
    const controller=new api.Controller({random:()=>.5})
    const walk=action.startsWith('walk'),right=action==='walk_r',sign=right?1:-1
    const row=right?4:3
    const marks=Array.from({length:8},(_,i)=>Math.round((1+i/8)*cycle*60))
    if(walk)label(row,(before?'改前':'现在')+'    '+(right?'向右':'向左')+'    '+cycle.toFixed(3)+' 秒 / 轮    '+speed+' 点 / 秒    '+stride+' 点 / 轮')
    const stat=report[action]={draws:0,overlap:{},peak:0,slip:0}
    const planted={}
    let prev
    const last=walk?Math.ceil(cycle*120):action==='idle'?228:stop+31
    for(let i=0;i<=last;i++){
      const anim=action==='think'&&i>=stop?'idle':action
      const o=controller.render(her,{now:i*dt,anim,cursor:null,light:{mode:'off'},reducedMotion:false,
        bigNativeSize:{w:128,h:144},walkDeltaNative:walk&&i?speed/60:0,moods:her.moods,px:data.px})
      const q=o.quantized
      if(action==='think'&&fx)cues={...api.fx.fxInput(i*dt,controller,null),reduced:false}
      if(o.redrawn){
        stat.draws++
        for(const [name,d] of Object.entries(her.LM.collision.depths())){
          if(d>(stat.overlap[name]?.d??0))stat.overlap[name]={i,d}
        }
        for(const joint of ['hips','chest','head','armL','armR','foreL','foreR','thighL','thighR','shinL','shinR']){
          if(!prev)continue
          let trace=0
          for(let axis=0;axis<3;axis++){
            const b=offset(joint)+axis*4
            for(let j=b;j<b+3;j++)trace+=bone[j]*prev.bone[j]
          }
          const rate=Math.acos(Math.max(-1,Math.min(1,(trace-1)/2)))*180/Math.PI*60/(i-prev.i)
          if(rate>stat.peak)Object.assign(stat,{peak:rate,joint,frame:i})
        }
        prev={i,bone:bone.slice()}
      }
      if(walk){
        if(marks.includes(i))stamp(row,marks.indexOf(i),o,marks.indexOf(i)*12.5+'%')
        if(i<cycle*60*.5)continue
        for(const side of ['L','R']){
          const phase=(q.stride+(side==='L'?0:.5)+(before ? .75 : 0))%1
          for(const toe of [true,false]){
            const key=side+toe
            if(phase>(before ? .5 : .52)){delete planted[key];continue}
            const [screenX,z]=sole(q,side,toe)
            const x=screenX+sign*speed*i/60
            const contact=planted[key]??={min:x,max:x}
            contact.min=Math.min(contact.min,x);contact.max=Math.max(contact.max,x)
            stat.slip=Math.max(stat.slip,contact.max-contact.min)
            stat.soleError=Math.max(stat.soleError??0,Math.abs(z+(toe?29.83:29.51)))
          }
        }
      }else if(action==='think'){
        if(i>=57&&i<stop){
          const [x,z]=sole(q,'R',false),top=sole(q,'R',true)[1]
          const heel=stat.heel??={x,z,drift:0,lift:0}
          heel.drift=Math.max(heel.drift,Math.hypot(x-heel.x,z-heel.z))
          heel.lift=Math.max(heel.lift,top+29.83)
        }
        if(enter.includes(i))stamp(0,enter.indexOf(i),o,(i/60).toFixed(2)+'s')
        if(holdAt.includes(i)&&i<stop)stamp(1,holdAt.indexOf(i),o,(i/60).toFixed(2)+'s')
        if(exit.includes(i-stop))stamp(2,exit.indexOf(i-stop),o,'+'+((i-stop)/60).toFixed(2)+'s')
        if(i===54)stat.position={L:point('foreL',[7.45,43.45,31]),elbow:point('foreR'),R:point('foreR',[7.45,-43.45,31]),
          mouth:point('head',[26.2,0,45]),hip:point('hips'),leftElbow:point('foreL')}
      }
    }
  }
  if(baseline){
    const img=new Image();img.src=baseline;await img.decode()
    ctx.fillStyle='#e4e9e6';ctx.fillRect(1536,650,512,325)
    ctx.font='bold 19px Microsoft YaHei';ctx.fillStyle='#183c47'
    ctx.fillText('改前    思考进入与保持',1551,675)
    ctx.drawImage(img,768,33,256,288,1536,683,256,288)
    ctx.drawImage(img,0,358,256,288,1792,683,256,288)
    ctx.drawImage(img,0,975,2048,650,0,1625,2048,650)
  }
  if(!before){
    const click=a=>document.querySelector('[data-anim="'+a+'"]').click()
    const initial=geo().x
    click('walk_r');S.pause=true
    for(let i=0;i<50;i++)advance(dt)
    report.page={x:S.px,anim:S.anim,screen:geo().x-initial}
    click('think');S.pause=true;advance(dt)
    if(S.anim!=='think'||report.page.screen<5||$('err').textContent)throw Error('preview controls')
  }
  return {report,png:sheet.toDataURL()}
}

app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,width:1500,height:840,webPreferences:{backgroundThrottling:false}})
  const mode=process.argv[2],before=mode==='before',quick=mode==='quick'
  const wc=win.webContents
  await win.loadFile(path.join(dir,before?'think-walk-before.html':'preview-full.html'),{query:{capture:'1'}})
  const baseline=before||quick?null:'data:image/png;base64,'+fs.readFileSync(path.join(dir,'walk-before.png'),'base64')
  const result=await wc.executeJavaScript('('+film.toString()+')('+JSON.stringify({before,quick,baseline})+')')
  const name=before?'walk-before':quick?'think-draft':'think-walk'
  for(const stat of Object.values(result.report))if(stat.overlap)stat.worst=Object.entries(stat.overlap).sort((a,b)=>b[1].d-a[1].d)[0]
  console.log(JSON.stringify(result.report,(k,v)=>k==='overlap'?undefined:v))
  fs.writeFileSync(path.join(dir,name+'.png'),Buffer.from(result.png.split(',')[1],'base64'))
  fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify(result.report,null,2))
  if(!before&&!quick){
    const {think,walk_l,walk_r,cycle,idle}=result.report
    const old=JSON.parse(fs.readFileSync(path.join(dir,'walk-before.json'),'utf8'))
    if(cycle<.95||cycle>1.15||walk_l.slip>2||walk_r.slip>2||think.heel.drift>1||
        think.heel.lift<3||idle.draws>old.idle.draws)throw Error('pose or cadence regression')
  }
  app.exit(0)
}).catch(e=>{console.error(e);app.exit(1)})
