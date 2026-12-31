// node scripts/actor-preview/wiring.cjs --rules --offscreen
const fs=require('node:fs'),assert=require('node:assert/strict');
module.exports=async ports=>{
  const {js,wc,tick,area,geo,save}=ports;
  const x=geo.centerOffsetX, y=geo.footOffsetY-8;
  console.log({geo,area:area()});
  await js(`(()=>{
    const canvas=document.getElementById('stage');
    const sheet=document.createElement('canvas');
    const c=sheet.getContext('2d');
    let i;
    window.resetSheet=()=>{
      i=0;sheet.width=4*500;sheet.height=3*360;
      c.fillStyle='#e8e2ec';c.fillRect(0,0,sheet.width,sheet.height);
      c.imageSmoothingEnabled=false;
    };
    resetSheet();
    window.sheetPng=()=>sheet.toDataURL().split(',')[1];
    window.shot=(name,center,foot,dx,dy)=>{
      const x=i%4*500,y=Math.floor(i/4)*360;
      c.fillStyle='#faf8fc';c.fillRect(x+4,y+4,492,352);
      c.fillStyle='#4b3655';c.font='bold 18px Microsoft YaHei';
      c.fillText(String(++i).padStart(2,'0')+'   '+name,x+21,y+35);
      c.fillStyle='#d8cddd';c.fillRect(x+20,y+332,460,2);
      c.drawImage(canvas,x+250+dx-center,y+332+dy-foot,canvas.clientWidth,canvas.clientHeight);
      return [canvas.dataset.sleepPhase,canvas.dataset.bigAnim];
    };
    window.rim=(kind,dx=0,dy=0)=>{
      canvas.dispatchEvent(new PointerEvent('pointer'+kind,{bubbles:true,clientX:${x},clientY:${y},
        screenX:640+dx,screenY:792+dy,button:0,buttons:kind==='up'?0:1,pointerId:2,pointerType:'mouse'}));
    };
  })()`);
  const write=async file=>fs.writeFileSync('../art/source/actor-live/'+file+'.png',Buffer.from(await js('sheetPng()'),'base64'));
  const shot=async(name,carry=false)=>{
    const {x,y,footOffsetY,width}=area();
    const state=await js('shot('+JSON.stringify(name)+','+[ports.geo.centerOffsetX,ports.geo.footOffsetY,carry?x+width/2-640:0,carry?y+footOffsetY-800:0].join(',')+')');
    console.log(name,state,x,y,width);
    return state;
  };
  // Three taps on the rim would wake her if they leaked into body pokes.
  await js("for(let i=0;i<3;i++){rim('down');rim('up')}");
  assert.equal(await tick(200,4),'asleep');
  await shot('安睡',true);
  await js("rim('down')");
  for(const [dx,dy] of [[-19,-23],[-35,-47],[-55,-75],[-33,-88],[-6,-93],[16,-82],[37,-68],[56,-50],[65,-30]]){
    await js("rim('move',"+dx+","+dy+")");
    assert.equal(await tick(420,10),'asleep');
    assert.equal(area().x+area().width/2,640+dx);
    assert.equal(area().y+area().footOffsetY,800+dy);
    await shot('端窝  ·  横移 '+dx+'   抬高 '+(-dy),true);
  }
  await js("rim('up',65,-30)");
  await tick(90,4);await shot('松手',true);
  assert.equal(await tick(700,24),'asleep');
  await shot('落稳',true);
  if(!process.argv.includes('--reply'))await write('sleep-carry');
  await js('resetSheet()');
  // The torso and hands may overhang the logical stage. The whole bed must fit.
  await js("rim('down');rim('move',639,0)");
  assert.equal(await tick(350,10),'asleep');
  assert.equal(area().x+area().width,1280-48);
  await js("rim('move',-65,0);rim('up',-65,0)");
  await tick(500,12);
  const sessions=(userInputSeq,aggregate)=>wc.send('pet:sessions',{aggregate,all:[],shown:[],overflow:0,
    main:{bound:{conversationId:'fake',title:'测试'},online:true,userInputSeq,delivery:'idle'}});
  sessions(2,'working');
  wc.send('pet:mini-attention',{busy:true,lifted:true,look:{x:20,y:20}});
  wc.send('pet:mini-attention',{busy:false});
  assert.equal(await tick(300,6),'asleep');
  wc.send('pet:dnd-state',{dnd:true});
  sessions(3,'working');
  wc.send('pet:dnd-state',{dnd:false});
  wc.send('pet:rest-pause',{reason:'hidden',on:true});
  sessions(4,'working');
  wc.send('pet:rest-pause',{reason:'hidden',on:false});
  sessions(4,'working');
  assert.equal(await tick(500,10),'asleep');
  await shot('安睡');
  sessions(5,'thinking');
  assert.equal(await tick(280,8),'waking');
  await shot('收到消息');
  sessions(6,'working');
  if(process.argv.includes('--reply')){
    wc.send('pet:main-bubble',{kind:'reply',text:'做完了！'});
    assert.equal(await tick(200,6),'waking');
    assert.equal(await js("document.querySelector('.px-speech-bubble:not([hidden]) span')?.textContent"),'做完了！');
    sessions(6,'idle');
    assert.equal(await tick(12500,250),'awake');
    return;
  }
  let ms=280,anim;
  for(const target of [1200,2300,3500,4800,6000,7100,8200,9200,10000,11200]){
    await tick(target-ms,Math.ceil((target-ms)/45));ms=target;
    const [phase,a]=await shot((ms/1000).toFixed(1)+' 秒');
    assert.notEqual(phase,'grumpy');
    anim=a;
  }
  await write('sleep-work');
  assert.equal(anim,'phone');
  assert.equal(save().woken.count,0);
  assert.equal(save().grudge,0);
};
