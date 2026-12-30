// Smoke test every local atlas, step, event and transport control, offline.
const {app,BrowserWindow,session} = require('electron')
const path = require('node:path')
const fs = require('node:fs')
app.setPath('userData',fs.mkdtempSync(path.resolve('clips-check-')))
async function check(){
  const assert=(ok,msg)=>{if(!ok)throw Error(msg)}
  const raf=()=>new Promise(done=>requestAnimationFrame(done))
  await ready
  await raf()
  assert(playing,'auto-play')
  $('play').click()
  assert(!playing,'pause')
  const lengths=[]
  for(const tab of $('tabs').children){
    tab.click()
    await ready
    const n=current.clip.map.length
    assert(pos===0,'first frame')
    const snapshots=()=>['reference','result'].map(id=>$(id).toDataURL())
    const first=snapshots()
    for(let j=0;j<n;j++){
      assert(+($('seek').value)===j,'step '+j)
      $('next').click()
    }
    assert(pos===0,'loop')
    $('prev').click()
    assert(pos===n-1,'wrap')
    $('loop').click()
    $('next').click()
    assert(pos===n-1,'stop')
    $('loop').click()
    $('seek').value=Math.floor(n*.4)
    $('seek').dispatchEvent(new Event('input'))
    assert(snapshots().every((v,i)=>v!==first[i]),'seek both panels')
    for(const [j,b] of Array.from($('events').children).entries()){
      b.click()
      assert(pos===Math.ceil(current.clip.events[j][0]*2.5),'event '+j)
      assert(!b.textContent.includes('undefined'),'label')
    }
    lengths.push(n)
  }
  for(const b of $('rate').children){
    b.click();assert(rate===parseFloat(b.textContent),'speed')
  }
  go(0);$('play').click()
  await raf();await raf();await raf()
  assert(pos>0,'clock')
  return lengths
}
app.whenReady().then(async()=>{
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>cb({cancel:true}))
  const win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}})
  await win.loadFile(path.resolve(__dirname,'../../../art/source/actor-live/motion-clips.html'))
  console.log('Checked frames',await win.webContents.executeJavaScript('('+check.toString()+')()'))
  app.exit(0)
}).catch(e=>{console.error(e);app.exit(1)})
