// Run with node scripts/actor-preview/batch4.cjs after building.
// Reuse the isolated window manager, fake session, preload, draw clock and IPC.
const fs=require('node:fs'),assert=require('node:assert/strict');
if(require.main===module){
  process.argv.push('--batch4');
  require('./batch3.cjs');
  return;
}
module.exports=async function batch4({win,wc,js,frame,tick,wait,mgr,errors,windows,pointerScript,
  cursor,center,floor,showMini}){
  const rows=[];
  await tick(400,8);
  const bubble=async(message)=>{
    wc.send('pet:main-bubble',message);
    await wait(30);
    const note=await js("document.querySelector('.px-speech-bubble:not([hidden]) span')?.textContent");
    assert.ok(note?.includes(message.text),note);
    return note;
  };
  const speech=async(message,times)=>{
    const note=await bubble(message);
    let prev=0;
    await tick(0);
    for(const t of times){
      const status=await tick(t-prev,Math.ceil((t-prev)/25));
      assert.equal(status.bigMode,'actor3d');
      const labels={reply:'回复',say:'短句',os:'心声'};
      rows.push({note,label:labels[message.kind]+'   +'+t+' ms',layers:[await frame(win,true)]});
      prev=t;
    }
  };
  await speech({kind:'reply',text:'你看，这里！'},[60,160,260,480,580,680,780]);
  await speech({kind:'say',text:'好！'},[60]);
  await speech({kind:'os',text:'我就看看。'},[60,260]);
  await bubble({kind:'say',text:'请在桌面端输入 /kimine 绑定',choose:true});
  await tick(100,4);
  assert.equal(await js("document.querySelector('.px-speech-bubble .px-notice-action').textContent"),'绑定会话');
  await bubble({kind:'notice',text:'没送到',retryId:'fake'});
  await tick(200,8);

  showMini();
  const [mini]=windows();
  const m=code=>mini.webContents.executeJavaScript(code);
  for(let i=0;i<80;i++){
    if(await m("document.querySelector('canvas')?.dataset.anim"))break;
    await wait(25);
  }
  await m(pointerScript);
  const start=mini.getBounds();
  Object.assign(cursor,{x:start.x+50,y:start.y+70});
  await m("press('down')");
  await wait(80);
  cursor.x+=112;cursor.y-=270;
  await m("press('move',112,-270)");
  await wait(125);
  await tick(480,12);
  const air=mini.getBounds();
  assert.equal(air.y,start.y-270);
  const drops=[];
  const released=performance.now();
  await m("press('up',112,-270)");
  for(const t of [45,195,360,505,875]){
    await wait(Math.max(0,released+t-performance.now()));
    const child=await frame(mini);
    const ms=Math.round(performance.now()-released);
    await tick(ms-(drops.at(-1)?.ms??0),3);
    const big=await frame(win,true);
    drops.push({x:child.x,y:child.y,anim:child.anim,ms});
    rows.push({label:(t<450?'下落':t<600?'落地':'走回')+'   +'+ms+' ms',layers:[big,child]});
  }
  console.log(drops);
  assert.ok(drops.slice(0,4).every(d=>d.x===air.x));
  assert.ok(drops[0].y<drops[1].y && drops[1].y<drops[2].y && drops[2].y<start.y);
  assert.ok(drops.slice(0,3).every(d=>d.anim==='shocked'));
  assert.equal(drops[3].y,start.y);
  assert.equal(drops[3].anim,'idle');
  assert.equal(drops[4].anim,'walk');
  assert.ok(drops[4].x<air.x && drops[4].y===start.y);
  await wait(600);
  assert.deepEqual(mini.getBounds(),start);
  assert.deepEqual(errors,[]);

  const png=await js(`(async()=>{
    const sheet=document.createElement('canvas');
    sheet.width=1616;sheet.height=1194;
    const c=sheet.getContext('2d');
    c.fillStyle='#ebe6f6';c.fillRect(0,0,sheet.width,sheet.height);
    c.imageSmoothingEnabled=false;
    let i=0;
    const frames=${JSON.stringify([...rows.slice(10),...rows.slice(0,10)])};
    for (const {label,note,layers} of frames) {
      const x=8+i%5*322,y=8+Math.floor(i/5)*394;i++;
      c.save();c.fillStyle='#fbfaff';c.fillRect(x,y,312,384);
      c.beginPath();c.rect(x,y,312,384);c.clip();
      c.fillStyle='#45385b';c.font='bold 18px Microsoft YaHei';
      c.fillText(label,x+17,y+30);
      if(note){
        c.fillStyle=label.startsWith('心声')?'#eeeaf3':'#e4dcfb';
        c.fillRect(x+17,y+46,278,40);
        c.fillStyle='#46355c';c.font='19px Microsoft YaHei';c.fillText(note,x+29,y+73);
      } else {
        c.fillStyle='#d6cfe7';c.fillRect(x,y+359,312,3);
      }
      for(const item of layers){
        const image=new Image();image.src=item.url;await image.decode();
        if(!note){
          const k=.64;
          c.drawImage(image,Math.round(x+76+(item.x-${center})*k),Math.round(y+359+(item.y-${floor})*k),
            Math.round(item.w*k),Math.round(item.h*k));
        }else{
          const tmp=document.createElement('canvas');
          tmp.width=image.width;tmp.height=image.height;
          const g=tmp.getContext('2d');g.drawImage(image,0,0);
          const {data}=g.getImageData(0,0,tmp.width,tmp.height);
          let l=tmp.width,r=0,t=tmp.height,b=0;
          for(let p=3;p<data.length;p+=4)if(data[p]>180){
            const col=(p-3)/4%tmp.width,row=Math.floor((p-3)/4/tmp.width);
            l=Math.min(l,col);r=Math.max(r,col);t=Math.min(t,row);b=Math.max(b,row);
          }
          const k=282/(r-l+1);
          c.drawImage(image,l,t,r-l+1,b-t+1,x+15,y+96,282,Math.round(k*(b-t+1)));
        }
      }
      c.restore();
    }
    return sheet.toDataURL().split(',')[1];
  })()`);
  fs.mkdirSync('../art/source/actor-live',{recursive:true});
  fs.writeFileSync('../art/source/actor-live/batch4.png',Buffer.from(png,'base64'));
  mgr.dispose();
  console.log('ok',rows.length,'frames');
};
