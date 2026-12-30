// Isolated 60 Hz validation. Load production pose code without starting the desktop app.
const {app,BrowserWindow} = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const preview = path.resolve(__dirname,'../../../art/source/actor-live/preview-next.html')
app.setPath('userData',fs.mkdtempSync(path.resolve('clip-profile-')))

async function render(clip){
  await ready
  S.pause=true
  const layer=await api.loadNest()
  const sim=new api.SleepStage(data,wide,layer)
  const lm=wide.LM
  if(!clip){
    const rest={moods:wide.moods}
    for(const name of ['side','prone','sit']){
      sim.jump('light',name==='side'?'side':'prone')
      if(name==='sit'){sim.sleep.phase='waking';sim.sleep.since=-7600}
      rest[name]=api.sleepFrame(data,sim.sleep,0,false)
    }
    return rest
  }
  const cancel=[['armL',1,7],['armL',0,63],['foreL',0,7],['armR',1,7],['armR',0,-63],['foreR',0,-7]]
  const make=(width,height)=>Object.assign(document.createElement('canvas'),{width,height})
  const tile=make(wide.W,wide.H),frame=make(640,360),nest=make(128,66)
  const ctx=frame.getContext('2d'),raster=tile.getContext('2d')
  ctx.imageSmoothingEnabled=false
  const bed={x:0,y:0,width:128,height:66,hidden:0,folded:false,lift:0}
  layer.draw(nest.getContext('2d'),bed,0,0,1)
  const point=(bone,x,y,z)=>{
    const k=12*data.names.indexOf(bone)
    const row=j=>lm.bone[j]*x+lm.bone[j+1]*y+lm.bone[j+2]*z+lm.bone[j+3]/data.px
    return [row(k+4),row(k+8),row(k)]
  }
  const result=[]
  lm.collision.reset()
  for(const [i,f] of clip.frames.entries()){
    const now=i*1000/60
    const [x,z,...a]=f
    const t=Object.fromEntries(Object.entries(clip.tracks).map(([n,v])=>[n,v[i]]))
    const {bedX:b,bedVisible,side,prone,seated,gripL,gripR}=t
    const turns=cancel.concat(clip.bones.flatMap((n,j)=>[0,1,2].map(k=>[n,k,a[3*j+k]])))
    const mood=clip.moods.filter(q=>q[0]<=i*24/60).at(-1)[1]
    // The original side and prone styles move the lock behind the cheek in depth.
    const curl=clip.start==='curl'||clip.end==='curl'
    const flat=1-(curl?seated:0)
    const fist=curl?0:seated
    turns.push(['hairR1',0,0,0,(-12*side-18*prone)*flat*data.px])
    const pose={t:0,hanging:true,eye:mood==='shut'?1:0,mood:wide.moods.indexOf(mood),
      turns,fists:[Math.max(fist,gripL),Math.max(fist,gripR)],sideStars:side*flat>.58,
      tailWidth:1+.13*flat*Math.min(1,side+prone),scales:clip.scales.map(([n,v])=>[n,v[i]])}
    const breath=Math.sin(now*2*Math.PI/3800)*t.breath
    const extra=layer.physics.step({x,y:-z,pose,breath},sim.sleep,now)
    for(const [n,k,v] of clip.secondary)turns.push([n,k,v[i]])
    turns.push(['chest',0,0,breath*.84*data.px],['head',0,breath*.9],
      ['earL',0,.95*breath],['earR',0,-.95*breath],...extra)
    const floor=data.top/data.px+11-z-141
    pose.collision={now,floor}
    const entry=clip.start==='stand'
    if(!entry||i*.4>=91)pose.collision.nest={x:b-x,z:floor+65,height:66}
    const image=wide.draw(pose)
    const palm=point('foreL',7.45,43,31)
    const bx=b+gripL*(x+palm[0]+50-b)
    const by=98+gripL*(94+data.top/data.px+11-72-z-palm[1]-115)
    const dx=(128-wide.W)/2+x,dy=(144-wide.H)/2-z
    if(!entry||i*.4>=86){
      const rim={...bed,x:Math.round(bx-dx),y:Math.round(by-22-dy)}
      layer.mask(data,wide,{image,dx:0,dy:0},{side,prone,entering:entry&&i*.4<106,seated:seated>.35},rim)
    }
    raster.putImageData(image,0,0)
    ctx.fillStyle='#f7f5ef'
    ctx.fillRect(0,0,640,360)
    ctx.globalAlpha=bedVisible
    ctx.drawImage(nest,Math.round((96+bx)*2),Math.round(by*2),256,132)
    ctx.globalAlpha=1
    ctx.drawImage(tile,Math.round((96+dx)*2),Math.round((22+dy)*2),2*wide.W,2*wide.H)
    const points=[point('head',26,0,50),point('hips',7,0,9.7),palm,point('foreR',7.45,-43,31),
      point('shinL',10,8,-30),point('shinR',10,-8,-30),point('tail7',-28,34,2)]
      .map(([u,v,d])=>[u+x,v+z,d])
    // Match the skin shader's forearm axis after collision corrections.
    const cuffs=['foreL','foreR'].map((bone,j)=>{
      const k=12*data.names.indexOf(bone)+1,m=lm.bone
      const front=(j?-1:1)*m[k]/Math.hypot(m[k],m[k+4],m[k+8])
      return [front,pose.fists[j]]
    })
    result.push({png:frame.toDataURL(),points,cuffs,depths:lm.collision.depths()})
  }
  return result
}

app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}})
  await win.loadFile(preview)
  for(const key of process.argv.slice(2)){
    const input=key==='poses'?'null':fs.readFileSync(key+'-60.json','utf8')
    const rows=await win.webContents.executeJavaScript('('+render.toString()+')('+input+')')
    if(key==='poses'){
      fs.writeFileSync('clip-poses.json',JSON.stringify(rows))
      console.log(rows.moods,rows.sit.x,rows.sit.y,rows.prone.x,rows.prone.y)
      continue
    }
    const dir='clip-'+key
    fs.mkdirSync(dir,{recursive:true})
    for(const [i,row] of rows.entries()){
      fs.writeFileSync(dir+'/'+i+'.png',Buffer.from(row.png.split(',')[1],'base64'))
      delete row.png
    }
    fs.writeFileSync(dir+'/metrics.json',JSON.stringify(rows))
    console.log(key,rows.length)
  }
  app.exit(0)
}).catch(e=>{console.error(e);app.exit(1)})
