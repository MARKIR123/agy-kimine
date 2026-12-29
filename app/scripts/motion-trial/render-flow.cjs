// Render all poses at their actual sample times. Store the actor and bed separately
// so the viewer can quantize the composite at native or physical pixel resolution.
const path = require('node:path')
const fs = require('node:fs')
const {app,BrowserWindow} = require('electron')
app.setPath('userData',fs.mkdtempSync(path.resolve('take2-profile-')))
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache')
const source = path.resolve(__dirname,'../../../art/source/actor-live/preview-next.html')

async function render({fps,bones,rows,hand}) {
  await ready
  S.pause = true
  const layer = await api.loadNest()
  const sim = new api.SleepStage(data,wide,layer)
  if(hand) sim.jump('nesting','side')
  const lm = wide.LM
  const make = (w,h) => Object.assign(document.createElement('canvas'),{width:w,height:h})
  const actor = make(wide.W,wide.H), frame = make(320,180), nest = make(128,66)
  const raster = actor.getContext('2d'), ctx = frame.getContext('2d')
  const nctx = nest.getContext('2d')
  const bed = {x:0,y:0,width:128,height:66,hidden:0,folded:false,lift:0}
  layer.draw(nctx,bed,0,0,1)
  const cancel = [['armL',1,7],['armL',0,63],['foreL',0,7],['armR',1,7],['armR',0,-63],['foreR',0,-7]]
  const step = (a,b,t) => {
    const u = Math.min(1,Math.max(0,(t-a)/(b-a)))
    return u*u*(3-2*u)
  }
  const point = (bone,x,y,z) => {
    const k = 12*data.names.indexOf(bone)
    const row = j=>lm.bone[j]*x+lm.bone[j+1]*y+lm.bone[j+2]*z+lm.bone[j+3]/data.px
    return [row(k+4),row(k+8)]
  }
  const result = []
  for(let i=0;i<6;i++)wide.draw({t:i/60})
  lm.collision.reset()
  for(let i=0;i<(hand?120:rows.length);i++) {
    const now = 1000*i/fps, t = 24*i/fps
    const before = performance.now()
    ctx.clearRect(0,0,320,180)
    if(hand){
      if(i)sim.advance(1000/fps)
      const {image,dx,dy,bed} = sim.draw({x:0,y:0},false)
      layer.draw(ctx,bed,96,22,1)
      raster.putImageData(image,0,0)
      ctx.drawImage(actor,96+dx,22+dy)
      result.push({png:frame.toDataURL(),at:layer.lastAt})
      continue
    }
    const [x,z,b,g,down,...angles] = rows[i]
    const grip = Math.max(0,Math.min(g,1))
    const sleep = api.sleepFrame(data,sim.sleep,Math.max(0,now-137*1000/24),false)
    const breath = sleep.breath*step(135,146,t)+Math.sin(t*.135)*(1-step(27,39,t))
    const seat = step(102,114,t)
    const cross = step(76,85,t)*(1-step(95,103,t))
    const lift = Math.max(seat,cross)
    const late = step(121,141,t)
    const sway = Math.sin((t-132)*.31)*step(132,139,t)*Math.exp(-Math.max(0,t-141)/11)
    const y = -z
    const turns = cancel.concat(bones.flatMap((n,j)=>[0,1,2].map(k=>[n,k,angles[3*j+k]])))
    const mood = t>=116 || (t>=19&&t<26) || (t>=5&&t<8) ? 'shut' :
      t<28 || t>106 ? 'sleepy' : 'open'
    const pose = {t:0,hanging:true,eye:mood==='shut'?1:0,mood:Math.max(0,wide.moods.indexOf(mood)),
      fists:[grip,0],turns,scales:[['skirtF',[1,1,1+.25*lift]]]}
    const extra = layer.physics.step({x,y,pose,breath},sim.sleep,now)
    turns.push(['chest',0,0,data.px*breath*.84],['head',0,breath*.9],['head',1,1.8*sway],
      ['skirtF',1,-25*lift],['skirtL',0,9*lift],['skirtR',0,-7*lift],
      ['hairC1',1,19*late],['hairR1',1,-45*late],['hairL1',1,14*late],
      ['hairR2',0,21*late+4*sway],['hairL2',0,-14*late-6*sway],
      ['earL',0,.95*breath-10*late],['earR',0,-.95*breath+7*late],
      ['ahoge',0,4*sway],['tail3',2,27*lift-33*late],['tail4',2,28*lift-36*late])
    for(let j=1;j<=7;j++){
      const follow=step(119+j*1.2,137+j*1.2,t)
      turns.push(['tail'+j,1,follow*(-6-breath*j*.55)+sway*j*.4],['tail'+j,2,follow*5])
    }
    turns.push(...extra)
    const floor = data.top/data.px+11+y-141
    pose.collision = {now,floor}
    if(t>=91)pose.collision.nest={x:b-x,z:floor+65,height:66}
    const image = wide.draw(pose)
    const handL = point('foreL',7.45,43,31)
    // Keep the seam attached after the collision solver moves the wrist.
    const bx = b+step(46,48,t)*(1-step(80,82,t))*(x+handL[0]+50-b)
    const by = 98+grip*(94+data.top/data.px+11-72+y-handL[1]-115)
    const dx = (128-wide.W)/2+x, dy=(144-wide.H)/2+y
    if(t>=86){
      // Mask in the sprite coordinate system. Fractional indices are not valid raster offsets.
      const rel = {image,dx:0,dy:0}
      const rim = {...bed,x:Math.round(bx-dx),y:Math.round(by-22-dy)}
      layer.mask(data,wide,rel,{side:down,prone:down*.6,entering:t<106,seated:seat>.35},rim)
    }
    raster.putImageData(image,0,0)
    ctx.drawImage(nest,Math.round(96+bx),Math.round(by))
    ctx.drawImage(actor,Math.round(96+dx),Math.round(22+dy))
    const ms = performance.now()-before
    const points = [point('head',26,0,50),point('hips',7,0,9.7),handL,point('foreR',7.45,-43,31),
      point('shinL',10,8,-26),point('shinR',10,-8,-26),point('shinL',10,8,-30),point('shinR',10,-8,-30)]
      .map(([u,v])=>[u+x,v+z])
    result.push({png:actor.toDataURL(),pos:[96+dx,22+dy,96+bx,by],points,ms,depths:lm.collision.depths()})
  }
  return {result,bed:nest.toDataURL(),width:wide.W,height:wide.H}
}

const read = p => JSON.parse(fs.readFileSync(p+'.json','utf8'))
const png = (p,v)=>fs.writeFileSync(p+'.png',Buffer.from(v.split(',')[1],'base64'))
app.whenReady().then(async()=>{
  const win = new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}})
  await win.loadFile(source)
  const bones = read('body/roundtrip').names
  for (const mode of process.argv.slice(2)){
    const hand = mode==='hand'
    const params = {fps:hand?16:+mode,hand,bones,rows:hand?[]:read('samples'+mode)}
    const {result,bed,width,height} = await win.webContents.executeJavaScript('('+render.toString()+')('+JSON.stringify(params)+')')
    const folder = 'take2-'+mode
    fs.mkdirSync(folder,{recursive:true})
    png('basket',bed)
    for(const [i,row] of result.entries()){
      png(folder+'/'+i,row.png)
      delete row.png
    }
    if(hand && result.some((v,i)=>Math.abs(v.at-i*62.5)>.001))throw Error('16 Hz stage cache')
    fs.writeFileSync(folder+'/metrics.json',JSON.stringify(result))
    console.log('render',mode,result.length,width,height,result[0])
  }
  app.exit(0)
}).catch(e=>{console.error(e);app.exit(1)})
