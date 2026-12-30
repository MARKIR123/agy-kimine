// Smoke-test the local page without any network access or desktop app lifecycle.
const {app,BrowserWindow,session} = require('electron')
const path = require('node:path')
const fs = require('node:fs')
app.setPath('userData',fs.mkdtempSync(path.resolve('flow-check-')))
async function check(){
  await Promise.all(sheets.map(q=>q.decode()))
  const raf = ()=>new Promise(r=>requestAnimationFrame(r))
  const verify = (condition,message)=>{if(!condition)throw Error(message)}
  await raf()
  verify(loaded&&playing&&fps===30&&smooth,'initial state')
  $('#play').click()
  verify(!playing,'pause')
  const go=seconds=>{
    $('#seek').value=seconds
    $('#seek').dispatchEvent(new Event('input'))
  }
  go(2.735)
  const snapshot = j=>canvas[j].toDataURL()
  const ref=snapshot(0), prior=snapshot(1), smoothImg=snapshot(2)
  $('#snap button').click()
  verify(!smooth&&snapshot(2)!==smoothImg&&snapshot(0)===ref&&snapshot(1)===prior,'placement')
  $('#snap button:last-child').click()
  $('#hand').click()
  verify(snapshot(1)!==prior&&snapshot(0)===ref&&snapshot(2)===smoothImg,'baseline')
  for(const b of document.querySelectorAll('#rate button')){
    b.click()
    verify(+b.textContent===fps,'rate')
    go(0)
    for(let j=0;j<assets[fps].pos.length;j++){
      verify(idx(fps)===j,'step '+j)
      $('#next').click()
    }
    verify(t===0,'loop')
    $('#prev').click()
    verify(idx(fps)===assets[fps].pos.length-1,'back')
    $('#loop').click()
    $('#next').click()
    verify(idx(fps)===assets[fps].pos.length-1,'no loop')
    $('#loop').click()
  }
  $('#hand').click()
  for(const b of document.querySelectorAll('#speed button')){
    b.click()
    verify(speed===parseFloat(b.textContent),'speed')
  }
  $('#rate button:nth-child(3)').click()
  $('#zoom').click()
  verify($('#grid').classList.contains('zoom'),'zoom')
  $('#zoom').click()
  go(5.37)
  $('#play').click()
  const then=t
  await raf();await raf();await raf()
  verify(t>then,'animation')
  go(5.37)
  await raf();await raf()
  return [fps,t,canvas.map(c=>[c.width,c.height]),document.body.scrollWidth]
}
app.whenReady().then(async()=>{
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>cb({cancel:true}))
  const win=new BrowserWindow({show:false,width:1440,height:840,webPreferences:{backgroundThrottling:false}})
  const wc=win.webContents
  await win.loadFile(path.resolve(__dirname,'../../../art/source/actor-live/motion-trial-2.html'))
  console.log(await wc.executeJavaScript('('+check.toString()+')()'))
  fs.writeFileSync('flow-view.png',(await wc.capturePage()).toPNG())
  console.log('offline checks passed')
  app.exit(0)
}).catch(e=>{console.error(e);app.exit(1)})
