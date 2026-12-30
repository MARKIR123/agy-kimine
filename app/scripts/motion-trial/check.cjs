// Verify playback in a fresh profile with all network requests blocked.
const {app,BrowserWindow,session} = require('electron')
const path = require('node:path')
const fs = require('node:fs')
app.setPath('userData',fs.mkdtempSync(path.resolve('check-profile-')))
app.whenReady().then(async()=>{
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>cb({cancel:true}))
  const win = new BrowserWindow({show:false,width:1320,height:926,webPreferences:{backgroundThrottling:false}})
  const wc=win.webContents
  await win.loadFile(path.resolve(__dirname,'../../../art/source/actor-live/motion-trial.html'))
  await wc.executeJavaScript(`(async()=>{
    await Promise.all(images.flat().map(i=>i.decode()))
    await new Promise(r=>requestAnimationFrame(r))
    if(!playing || images.length!==5 || images.flat().length!==30)throw Error('load')
    document.querySelector('#play').click()
    const bar=document.querySelector('#seek')
    const go=i=>{bar.value=i;bar.dispatchEvent(new Event('input'))}
    go(143)
    document.querySelector('#next').click()
    if(+bar.value!==0)throw Error('loop')
    document.querySelector('#loop').click()
    document.querySelector('#prev').click()
    if(+bar.value!==0)throw Error('start')
    for(const el of document.querySelectorAll('[data-speed]')){
      el.click()
      if(rate!==Number(el.dataset.speed))throw Error('speed')
    }
    for(let i=0;i<144;i++){
      go(i)
      if(previous!==i)throw Error('seek')
    }
    const rig=document.querySelector('#rig')
    const before=panels[2].toDataURL()
    rig.value='4'
    rig.dispatchEvent(new Event('change'))
    if(before===panels[2].toDataURL())throw Error('rig')
    go(47)
    document.querySelector('#next').click()
    if(playing || +bar.value!==48)throw Error('step')
    document.querySelector('#loop').click()
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
  })()`)
  fs.writeFileSync('viewer.png',(await wc.capturePage()).toPNG())
  console.log('offline viewer OK')
  app.exit(0)
}).catch(e=>{console.error(e);app.exit(1)})
