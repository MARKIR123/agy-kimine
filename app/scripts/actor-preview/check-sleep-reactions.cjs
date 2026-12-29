// Save the baseline preview as swat-before.html, then rebuild preview-full.html.
// From app run node_modules/electron/dist/electron scripts/actor-preview/check-sleep-reactions.cjs
// with "before", "after", "paws", then "timing". Only a hidden preview window is used.
const {app,BrowserWindow}=require('electron')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const dir=path.resolve(__dirname,'../../../art/source/actor-live')
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'nap-check-')))

async function film(actions){
  await ready
  const paw=actions[0]==='paw'
  if(paw)actions.shift()
  Math.random=()=>.5
  const dt=1000/60,W=176,H=170
  const output=[],rows=[]
  const make=(width,height)=>Object.assign(document.createElement('canvas'),{width,height})
  let fists
  for(const method of ['draw','queue']){
    const render=wide[method].bind(wide)
    wide[method]=(pose,...args)=>{
      fists=pose.fists
      return render(pose,...args)
    }
  }
  S.zoom=2
  for(const pose of ['curl','side','prone'])for(const action of actions){
    if(paw&&pose==='prone')continue
    if(action==='lift'&&pose!=='curl')continue
    sleepJump('light')
    S.pause=true
    nap.jump(action==='push'?'deep':'light',pose)
    const s=nap.sleep
    for(let i=0;i<36;i++)advance(dt)
    if(action==='push'||action==='glare'){
      s.poke(nap.now,-1)
      for(let i=0;i<44;i++)advance(dt)
    }
    const up=action==='wake'||action==='grumpy'
    const marks=paw?[10,18,26,34,42,50,58,66]:up?[6,30,60,93,117,132,145,156,171,192,220,270]:
      [3,6,12,18,27,36,45,55,70,88,109,150]
    const strip=make(W*marks.length,H),ctx=strip.getContext('2d')
    ctx.imageSmoothingEnabled=false
    const lift=action==='lift'
    if(lift){
      const o=nap.output
      for(let y=0;y<wide.H&&!nap.press;y++)for(let x=0;x<wide.W&&!nap.press;x++)
        if(wide.has(x,y)&&wide.has(x,y+14))nap.down(x+o.dx,y+14+o.dy,{x:0,y:0})
      if(!nap.press)throw Error('missing pickup')
    }else if(action==='wake')nap.mood.restore({...nap.mood.mood,energy:90})
    else if(action==='grumpy')for(let i=0;i<3;i++)s.poke(nap.now,1)
    else s.poke(nap.now,action==='right'?1:-1)
    const n=up?299:lift?174:240
    let peak=0,contact='',sum=0,maxCuff=0,at=0,open=0
    const m=wide.LM.bone
    const projection=action==='right'?{tailAboveHead:-Infinity}:
      {minBend:180,minMouthGap:Infinity,maxLength:0,reach:0}
    for(let i=1;i<=n;i++){
      if(lift){
        const dy=-45*Math.min(1,i/60)
        nap.move(0,dy)
        if(nap.player)S.py=dy
      }
      advance(dt)
      if(paw){
        const pos=(name,bind)=>{
          const id=data.names.indexOf(name),b=bind||data.heads[id]
          return [0,4,8].map(j=>{
            const k=id*12+j
            return (b[0]*m[k]+b[1]*m[k+1]+b[2]*m[k+2]+m[k+3])/data.px
          })
        }
        const arm=pos('armR'),el=pos('foreR'),hand=pos('foreR',[7.45,-43,31].map(x=>x*data.px))
        const u=el.map((x,j)=>x-arm[j]),v=hand.map((x,j)=>x-el[j])
        const bend=Math.acos(u.reduce((a,x,j)=>a+x*v[j],0)/Math.hypot(...u)/Math.hypot(...v))*180/Math.PI
        const mouth=pos('head',[.27,0,.463]),head=pos('head',[.065,0,.63])
        const tip=pos('tail7',[-27.94,34.03,-1.40].map(x=>x*data.px))
        if(action==='right'){
          projection.tailAboveHead=Math.max(projection.tailAboveHead,tip[2]-head[2])
        }else{
          projection.minBend=Math.min(projection.minBend,bend)
          projection.minMouthGap=Math.min(projection.minMouthGap,mouth[2]-Math.max(hand[2],el[2]))
          projection.maxLength=Math.max(projection.maxLength,Math.hypot(...u)/14.2,Math.hypot(...v)/16.81)
          projection.reach=Math.max(projection.reach,-hand[1]-nap.output.dx-(wide.W-128)/2)
        }
      }
      const hits=Object.entries(wide.LM.collision.depths())
      for(const [k,d] of hits){
        if(d>peak){peak=d;contact=k+'@'+i}
        sum+=d
      }
      for(const [name,sign] of [['foreL',1],['foreR',-1]]){
        const k=data.names.indexOf(name)*12+1
        const front=sign*m[k]/Math.hypot(m[k],m[k+4],m[k+8])
        if(front>maxCuff){maxCuff=front;at=i}
        if((fists?.[sign===1?0:1]??0)<.9)open=Math.max(open,front)
      }
      const col=marks.indexOf(i)
      if(col<0)continue
      const x=W*col,ox=x+(W-128)/2,oy=14+(lift?4:0),o=nap.output
      ctx.save();ctx.beginPath();ctx.rect(x,0,W-1,H-1);ctx.clip()
      ctx.fillStyle='#f7f5ef';ctx.fillRect(x,0,W,H)
      bedLayer.draw(ctx,o.bed,ox,oy,1)
      api.hands?.drawHands(ctx,stamps,'back',ox,oy,1,color)
      ctx.drawImage(cell,ox+Math.round(o.dx),oy+Math.round(o.dy))
      api.hands?.drawHands(ctx,stamps,'front',ox,oy,1,color)
      ctx.fillStyle='#554465';ctx.font='11px monospace'
      ctx.fillText(pose+' '+action+' '+i,x+5,13);ctx.restore()
    }
    if(lift){nap.up(false,true);S.py=0}
    if($('err').textContent)throw Error($('err').textContent)
    if(paw)for(const key in projection)projection[key]=+projection[key].toFixed(3)
    output.push({pose,action,n,peak:+peak.toFixed(2),contact,mean:+(sum/n).toFixed(3),
      maxCuff:+maxCuff.toFixed(3),at,open:+open.toFixed(3),marks,...(paw?projection:{})})
    rows.push(strip)
  }
  if(paw){
    // Show every eighth frame, from the first reach through the second tap.
    const out=make(2864,1960),pen=out.getContext('2d')
    pen.imageSmoothingEnabled=false
    const label=(s,x,y,size,color='#35294c')=>{
      pen.font='600 '+size+'px "Microsoft YaHei",sans-serif'
      pen.fillStyle=color
      pen.fillText(s,x,y)
    }
    pen.fillStyle='#eeeaf5'
    pen.fillRect(0,0,out.width,out.height)
    label('睡梦里的反应',28,56,36)
    label('60 帧 / 秒   ·   每 8 帧取一张   ·   放大 2 倍',2160,54,26)
    const captions={left:'戳左侧',right:'戳背后',push:'第二次戳'}
    for(const [i,row] of rows.entries()){
      const {pose,action,marks}=output[i],y=90+310*i
      for(let j=0;j<8;j++){
        const x=24+j*352
        pen.fillStyle='#fff'
        pen.fillRect(x,y,347,303)
        pen.drawImage(row,j*W+2,28,172,133,x+1,y+36,344,266)
        if(!j)label((pose==='curl'?'蜷睡':'侧睡')+'  /  '+captions[action],x+12,y+26,21)
        label((marks[j]/60).toFixed(2)+' 秒',x+245,y+26,20,'#6a597c')
      }
    }
    return {png:out.toDataURL(),output}
  }
  const sheet=make(W*12,H*rows.length)
  rows.forEach((r,i)=>sheet.getContext('2d').drawImage(r,0,i*H))
  return {png:sheet.toDataURL(),output}
}

async function compare([before,after,rows]){
  const sheets=await Promise.all([before,after].map(async src=>{
    const img=new Image()
    img.src=src
    await img.decode()
    return img
  }))
  const picks=[
    ['蜷睡 · 戳左侧',0,7],['蜷睡 · 戳尾巴一侧',1,3],['趴睡 · 戳尾巴一侧',14,4],
    ['蜷睡 · 第二次戳',2,7],['蜷睡 · 瞪眼',3,7],['侧睡 · 戳左侧',7,6],
    ['蜷睡 · 自然醒',4,2],['侧睡 · 自然醒',11,2],['蜷睡 · 撑起身体',4,6],
    ['蜷睡 · 戳醒',5,2],['侧睡 · 戳醒',12,2],['蜷睡 · 被拎起',6,7],
  ]
  const out=Object.assign(document.createElement('canvas'),{width:2192,height:1624})
  const ctx=out.getContext('2d')
  ctx.imageSmoothingEnabled=false
  const rect=(c,...box)=>{ctx.fillStyle=c;ctx.fillRect(...box)}
  const label=(t,x,y,size,color='#302446',weight=600)=>{
    ctx.fillStyle=color
    ctx.font=weight+' '+size+'px "Microsoft YaHei",sans-serif'
    ctx.fillText(t,x,y)
  }
  rect('#eae7f4',0,0,out.width,out.height)
  label('睡眠动作  /  同帧对照',34,61,38)
  label('60 帧 / 秒     ·     像素放大 2 倍     ·     时间从触发动作开始计算',1480,57,22,'#59497a',400)
  picks.forEach(([caption,r,c],i)=>{
    const x=32+i%3*716,y=96+Math.floor(i/3)*378
    rect('#fff',x,y,696,360)
    label(caption,x+19,y+37,24)
    label((rows[r].marks[c]/60).toFixed(2)+' 秒',x+585,y+36,22,'#685b81',400)
    for(const [j,sheet] of sheets.entries()){
      const left=x+6+j*344
      ctx.drawImage(sheet,c*176+3,r*170+15,170,150,left,y+54,340,300)
      rect(j?'#456f6c':'#796a85',left,y+54,65,33)
      label(j?'改后':'改前',left+12,y+78,20,'white')
    }
  })
  return out.toDataURL()
}

async function timing(){
  await ready
  sleepJump('nesting');S.pause=true
  const dt=1000/60,times=[],origin=performance.now()
  for(let i=1;i<=450;i++){
    const wait=origin+i*dt-performance.now()
    if(wait>0)await new Promise(resolve=>setTimeout(resolve,wait))
    const t=performance.now()
    advance(dt)
    times.push(performance.now()-t)
  }
  times.sort((a,b)=>a-b)
  sleepJump('light');S.pause=true
  for(let i=0;i<90;i++)advance(dt)
  let reused=0
  for(let i=0;i<228;i++){
    const prev=bedLayer.last
    advance(dt)
    if(prev===bedLayer.last)reused++
  }
  return {mean:times.reduce((a,b)=>a+b,0)/450,p95:times[427],reused,error:$('err').textContent}
}

app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,width:1500,height:840,webPreferences:{backgroundThrottling:false}})
  const [mode='after',...args]=process.argv.slice(2)
  if(!/^[a-z0-9-]+$/.test(mode))throw Error('invalid capture name')
  const wc=win.webContents
  await win.loadFile(path.join(dir,mode==='before'?'swat-before.html':'preview-full.html'),{query:{capture:'1'}})
  const run=(fn,params=[])=>wc.executeJavaScript('('+fn.toString()+')('+JSON.stringify(params)+')')
  if(mode==='timing'){
    const result=await run(timing)
    console.log(result)
    if(result.error||result.reused<=114||result.mean>=4.5||result.p95>=7)throw Error('frame budget')
  }else{
    const result=await run(film,mode==='paws'?['paw','left','right','push']:
      args.length?args:['left','right','push','glare','wake','grumpy','lift'])
    console.table(result.output.map(({marks,...row})=>row))
    fs.writeFileSync(path.join(dir,mode==='paws'?'swat-fix-2.png':'reactions-'+mode+'.png'),Buffer.from(result.png.split(',')[1],'base64'))
    fs.writeFileSync(path.join(dir,'reactions-'+mode+'.json'),JSON.stringify(result.output,null,2))
    const baseline=path.join(dir,'reactions-before.png')
    if(mode==='after'&&!args.length&&fs.existsSync(baseline)){
      const before='data:image/png;base64,'+fs.readFileSync(baseline,'base64')
      const png=await run(compare,[before,result.png,result.output])
      fs.writeFileSync(path.join(dir,'swat-fix.png'),Buffer.from(png.split(',')[1],'base64'))
    }
  }
  app.exit(0)
}).catch(e=>{console.error(e);app.exit(1)})
