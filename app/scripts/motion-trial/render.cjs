// Offline test harness. Use the isolated Electron runtime, never the desktop entry point.
const fs = require('node:fs')
const path = require('node:path')
const { app, BrowserWindow } = require('electron')
const base = process.cwd()
const preview = path.resolve(__dirname, '../../../art/source/actor-live/preview-next.html')
app.setPath('userData', fs.mkdtempSync(path.join(base,'trial-profile-')))
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache')

async function play(kind, input) {
  await ready
  S.pause = true
  const layer = await api.loadNest()
  const sim = new api.SleepStage(data, wide, layer)
  const canvas = document.createElement('canvas')
  canvas.width = 320
  canvas.height = 180
  const ctx = canvas.getContext('2d')
  const tile = document.createElement('canvas')
  tile.width = wide.W
  tile.height = wide.H
  const lm = wide.LM
  const cancel = [['armL',1,7],['armL',0,63],['foreL',0,7],['armR',1,7],['armR',0,-63],['foreR',0,-7]]
  const turns = a => cancel.concat(a.flatMap((r,i) => r.map((d,k) => [input.bones[i],k,d])))
  lm.collision.reset()
  if (kind==='verify') {
    const sample = a => wide.draw({t:0,turns:turns(a),probe:{skip:true},noPhysics:true}).data.slice()
    return input.expected.map((a,i) => {
      const l = sample(a), r = sample(input.recovered[i])
      let n = 0
      for (let j=0;j<l.length;j+=4) if (l.subarray(j,j+4).some((c,k)=>c!==r[j+k])) n++
      return n
    })
  }
  const rest = api.sleepFrame(data,sim.sleep,0,false)
  if (kind==='rest') return rest
  sim.jump('nesting','side')
  const output = []
  for(let i=0;i<144;i++){
    const now = i*1000/24
    let result
    if (kind==='hand') {
      if(i) sim.advance(1000/24)
      result = sim.draw({x:0,y:0},false)
    } else {
      const f = input.frames[i]
      const x = Math.round(f.root[1]), y = -Math.round(f.root[2])
      const dx = (128-wide.W)/2+x, dy = (144-wide.H)/2+y
      const bed = {x:Math.round(f.bed), y:76, width:128,height:66,hidden:0,folded:false,lift:0}
      const side = kind==='fit' ? Math.min(1,Math.max(0,(f.xyz[1][0]-5)/84)) : 0
      const grip = i>=47 && i<82
      const seated = i>=103 && i<116
      const secondary = rest.pose.turns.filter(q=>!input.bones.includes(q[0]))
        .map(([b,k,d,z=0,u=0])=>[b,k,d*side,z*side,u*side])
      const lift = kind==='fit' ? Math.min(1,Math.max(0,(-Math.min(f.xyz[8][1],f.xyz[10][1])-14)/42))*(1-side) : 0
      const pose = {t:0, hanging:true,turns:turns(f.xyz),eye:(i>=111 || (i>=5 && i<=9) || (i>=22 && i<=25))?1:0,
        fists:[grip?1:0,0],scales:[['skirtF',[1,1,1+.15*side+.32*lift]]]}
      const spring = layer.physics.step({x,y,pose,breath:0},sim.sleep,now)
      pose.turns.push(...secondary,['skirtF',1,-29*lift],['skirtL',0,8*lift],['skirtR',0,-8*lift],
        ['tail3',2,27*lift],['tail4',2,28*lift],...spring)
      const floor = data.top/data.px+11+y-141
      pose.collision = {now,floor}
      if(i>=85) pose.collision.nest = {x:bed.x-x,z:floor+65,height:66}
      result = {image:wide.draw(pose), dx,dy,bed}
      if(i>=85) layer.mask(data,wide,result,{side,prone:0,entering:i<105,seated},bed)
    }
    const {image,dx,dy,bed} = result
    ctx.clearRect(0,0,320,180)
    tile.getContext('2d').putImageData(image,0,0)
    // Same first-frame camera registration (+4 dots) for all three renders.
    const actor = () => ctx.drawImage(tile,96+dx,22+dy)
    actor()
    const alpha = canvas.toDataURL()
    ctx.clearRect(0,0,320,180)
    layer.draw(ctx,bed,96,22,1)
    actor()
    const point = (name,x,y,z) => {
      const b = 12*data.names.indexOf(name)
      const row = k => lm.bone[k]*x+lm.bone[k+1]*y+lm.bone[k+2]*z+lm.bone[k+3]/data.px
      return [96+dx+wide.W/2+row(b+4),22+dy+(wide.H-144)/2+data.top/data.px+11-row(b+8),row(b)]
    }
    output.push({png:canvas.toDataURL(),alpha,depths:lm.collision.depths(),
      feet:[point('shinL',10,8,-30),point('shinR',10,-8,-30)],hand:point('foreL',7.45,43,31),bed})
  }
  return output
}

const read = name => JSON.parse(fs.readFileSync(name+'.json','utf8'))
const write = (name,v) => fs.writeFileSync(name+'.json',JSON.stringify(v))
app.whenReady().then(async()=>{
  const win = new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}})
  await win.loadFile(preview)
  const run = (kind,input={}) => win.webContents.executeJavaScript('('+play.toString()+')('+JSON.stringify(kind)+','+JSON.stringify(input)+')')
  const bones = read('body/roundtrip').names
  for (const name of process.argv.slice(2)) {
    if(name==='verify'){
      write('rest',await run('rest'))
      for(const rig of ['body','full']){
        const n = await run(name,{bones,expected:read(rig+'-expected'),recovered:read(rig+'-recovered')})
        console.log(rig,'changed pixels',n)
        if(Math.max(...n)>5) throw Error('FBX image round trip failed')
      }
      continue
    }
    const result = await run(name,name==='hand'?{}:read(name))
    fs.mkdirSync(name,{recursive:true})
    for (const [i,f] of result.entries()) {
      for (const key of ['png','alpha']) {
        fs.writeFileSync(path.join(name,key+i+'.png'),Buffer.from(f[key].split(',')[1],'base64'))
        delete f[key]
      }
    }
    write(name+'/metrics',result)
    console.log(name,result.length)
  }
  app.exit(0)
}).catch(e=>{console.error(e);app.exit(1)})
