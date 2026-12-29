// Compare expressions with the same head angle, light, timing and background.
async function gazeOptions() {
  const options = ['open','sleepy','calm','moved','shy','smile','happy','sulk','smug'];
  const sheet = document.createElement('canvas');
  const w=480,h=348;
  sheet.width=w*3; sheet.height=h*3;
  const ctx=sheet.getContext('2d');
  ctx.imageSmoothingEnabled=false;
  const cv=document.createElement('canvas');
  cv.width=wide.W;cv.height=wide.H;
  const layer=await api.loadNest();
  for (const [i,name] of options.entries()) {
    const mood=wide.moods.indexOf(name);
    if(mood<0)throw Error('Unknown expression '+name);
    const frame=Object.create(wide);
    frame.draw=(pose,light)=>wide.draw({...pose,eye:0,mood},light);
    const sim=new api.SleepStage(data,frame,layer);
    sim.jump('waking','prone');
    sim.advance(750);
    const out=sim.draw({x:0,y:0},false);
    const x=(i%3)*w,y=Math.floor(i/3)*h;
    ctx.save();
    ctx.beginPath();ctx.rect(x,y,w-3,h-3);ctx.clip();
    ctx.fillStyle='#fbf7ef';ctx.fillRect(x,y,w,h);
    ctx.fillStyle='#191932';ctx.font='bold 20px monospace';ctx.fillText(name,x+16,y+27);
    cv.getContext('2d').putImageData(out.image,0,0);
    const u=x-40,v=y-266;
    layer.draw(ctx,out.bed,u,v,5);
    ctx.drawImage(cv,u+5*out.dx,v+5*out.dy,5*wide.W,5*wide.H);
    ctx.restore();
  }
  return sheet.toDataURL();
}

// Replay identical inputs at 16 Hz. Only the secondary dynamics change.
async function compareSleepPhysics(){
  const sheet=document.createElement('canvas'),pic=document.createElement('canvas');
  const w=240,h=174;
  sheet.width=8*w;sheet.height=12*h;
  pic.width=wide.W;pic.height=wide.H;
  const ctx=sheet.getContext('2d');
  ctx.imageSmoothingEnabled=false;
  for(const [index,key] of ['light','waking'].entries())for(const on of [0,1]){
    const layer=await api.loadNest();
    layer.physicsEnabled=!!on;
    const sim=new api.SleepStage(data,wide,layer);
    sim.jump(key,index?'prone':'side');
    if(!index)sim.sleep.roll(0);
    const start=index?28:25;
    for(let i=0;i<start+24;i++){
      sim.advance(i?62.5:0);
      const o=sim.draw({x:0,y:0},false);
      if(i<start)continue;
      const n=i-start,x=n%8*w,y=(index*6+Math.floor(n/8)*2+on)*h;
      ctx.save();ctx.beginPath();ctx.rect(x,y,w-2,h-2);ctx.clip();
      ctx.fillStyle=on?'#ecfbf8':'#fff8f1';ctx.fillRect(x,y,w,h);
      layer.draw(ctx,o.bed,x+56,y+22,1);
      pic.getContext('2d').putImageData(o.image,0,0);
      ctx.drawImage(pic,x+56+o.dx,y+22+o.dy);
      ctx.fillStyle='#191932';ctx.font='bold 12px monospace';
      ctx.fillText((index?'Sit':'Roll')+'  '+(i/16).toFixed(3)+'s   '+(on?'ON':'OFF'),x+6,y+14);
      ctx.restore();
    }
  }
  return sheet.toDataURL();
}

// Runs in the hidden preview, using the same simulation and 224-dot rig as the controls.
async function captureSleep() {
  for (const key of ['drowsy','nesting','waking','packing','deep','light']) {
    document.querySelector('[data-sleep="'+key+'"]').click();
    if (nap?.key !== key || !nap.output) throw Error('Sleep shortcut failed: '+key);
  }
  for (const speed of [5,20,1]) {
    document.querySelector('[data-sleep-speed="'+speed+'"]').click();
    const start = nap.now;
    advance(50);
    if (nap.now-start !== speed*50) throw Error('Sleep clock failed');
  }
  if (!reduced.matches && !fx.marks.some(m=>m.name==='zzz')) throw Error('Missing zzz');
  if (!nap.down(45,88,{x:0,y:0})) throw Error('Head not clickable');
  nap.up();
  advance(125);
  if (nap.sleep.pokes !== 1 || !$('now').textContent.includes('再戳') || fx.marks.length) throw Error('Poke failed');
  if (!nap.down(45,88,{x:0,y:0})) throw Error('Head moved out of reach');
  nap.move(5,0);
  nap.up();
  if (nap.sleep.last?.kind !== 'nuzzle' || nap.sleep.pokes !== 1) throw Error('Stroke failed');
  const oldX=nap.output.bed.x;
  if (!nap.down(45,88,{x:0,y:0})) throw Error('Grip failed');
  nap.move(18,-24);
  S.px=18; S.py=-24;
  advance(125);
  if (nap.output.bed.x+S.px !== oldX) throw Error('Nest followed grip');
  nap.up();
  S.py=0;
  advance(500);
  if (nap.output.bed.x!==oldX || !nap.sleep.sleeping) throw Error('Soft landing failed');
  $('roll-over').click();
  if (nap.sleep.pose !== 'prone') throw Error('Roll failed');
  $('listen').click();
  if (!nap.sleep.roused) throw Error('Listen failed');
  document.querySelector('[data-mode="look"]').click();
  advance(125);
  S.pause=true;
  if (napMode || $('err').textContent) throw Error('Return to normal preview failed');
  console.log('sleep preview controls passed');
  const layer = await api.loadNest();
  const image = document.createElement('canvas');
  image.width = wide.W;
  image.height = wide.H;
  const surface = image.getContext('2d');
  const result = { 'gaze-options':await gazeOptions(),physics:await compareSleepPhysics() };
  const cases = [
    ['swat',4,'light','prone'], ['roll',4,'light','side'], ['grumpy',5,'light','prone'],
    ['wake',5,'waking','prone'], ['nest',6,'drowsy','side'], ['left',4,'light','side'],
    ['right',4,'light','prone'], ['rapid',5,'deep','side'], ['lift',5,'deep','prone'],
    ['pack',3,'packing','side'],
  ];
  for (const [kind,seconds,key,pose] of cases) {
    const sim = new api.SleepStage(data,wide,layer,kind==='grumpy'?45:0);
    sim.jump(key,pose);
    const s = sim.sleep;
    if (kind === 'nest') s.since -= 88000;
    if (kind === 'roll') s.roll(sim.now);
    if (kind === 'grumpy') for(let i=0;i<s.pokesNeeded;i++) s.poke(sim.now,-1);
    if (['swat','left','right'].includes(kind)) s.poke(sim.now,kind==='right'?1:-1);
    const sheet = document.createElement('canvas');
    const w=240,h=174;
    sheet.width=w*8;sheet.height=h*seconds;
    const ctx=sheet.getContext('2d');
    ctx.imageSmoothingEnabled=false;
    fx.clear();
    for(let i=0;i<seconds*16;i++){
      const t=i/16;
      sim.advance(i?62.5:0);
      if(kind==='rapid' && [2,6,9,14,16,19].includes(i))s.poke(sim.now,i%2?1:-1);
      if(kind==='lift' && i===3) {
        let found=false;
        for(let y=63;y<100&&!found;y++)for(let x=39;x<65&&!found;x++) {
          found=sim.down(x,y,{x:0,y:0});
        }
        if(!found)throw Error('Missed sleeping head');
        sim.move(0,-15);
      }
      if(kind==='lift' && i===61)sim.up();
      const dy=sim.player?-44*Math.min(1,(i-3)/10):0;
      const o=sim.draw({x:0,y:dy},false);
      if(kind==='lift' && o.bed) {
        if(!i) sim.initialY=o.bed.y;
        if(Math.abs(o.bed.y+dy-sim.initialY)>.51) throw Error('Bed moved');
      }
      if (i%2) continue;
      const n=i/2;
      const x=(n%8)*w+56,y=Math.floor(n/8)*h+22+Math.round(dy);
      ctx.save();
      ctx.beginPath();ctx.rect(x-56,y-22-dy,w-3,h-3);ctx.clip();
      ctx.fillStyle='#fbf7ef';
      ctx.fillRect(x-56,y-22-dy,w,h);
      layer.draw(ctx,o.bed,x,y,1);
      surface.putImageData(o.image,0,0);
      ctx.drawImage(image,x+o.dx,y+o.dy);
      fx.draw(ctx,data,wide,o.image,{now:sim.now,sleep:s,anim:'doze',started:s.since,seed:0},[],x,y,1,o.dx,o.dy);
      ctx.fillStyle='#191932';ctx.fillRect(x-56,y-22-dy,88,16);
      ctx.fillStyle='#ffe499';ctx.font='bold 12px monospace';
      ctx.fillText('#'+n+' '+t.toFixed(2)+'s',x-52,y-10-dy);
      ctx.restore();
    }
    result[kind]=sheet.toDataURL();
    console.log('sleep-'+kind+' '+seconds*8+' frames');
  }
  return result;
}
