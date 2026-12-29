// Run the production pose builder without GPU readbacks for every 16 Hz sample.
// Preserve the exact worst-frame matrices for the two comparison renders.
async function captureCollision(){
  const lm=wide.LM, solver=lm.collision, dt=62.5;
  const blank=new ImageData(wide.W,wide.H);
  const layer=await api.loadNest();
  const report={fps:16,actions:[],volumes:solver.volumes.map(v=>v.name)};
  const times=[],worst=[];
  let row,shot,current,now,frames;
  const base={reducedMotion:false,cursor:null,light:{mode:'off'},bigNativeSize:big,
    bigLightPad:{x:0,top:0},moods:her.moods,px:data.px};
  const frame={W:wide.W,H:wide.H,LM:lm,moods:wide.moods,draw(p){
    current={t:0,yaw:0,...p};
    return blank;
  }};
  function start(label) {
    solver.reset();
    current=null;shot=null;frames=0;
    row={label,frames:0,before:0,after:0,beforeOver2:0,afterOver2:0,over3:0,ms:0,worst:{},exceed:{}};
  }
  function count(o,sim) {
    const probe={measure:true,dry:true};
    const pose={...current,collision:{...current.collision,now}};
    lm.pose({...pose,probe});
    const {ms,before,after}=probe;
    const largest=values=>Math.max(0,...Object.values(values));
    const a=largest(before),b=largest(after);
    if(!shot || a>row.before) {
      const f=sim?api.sleepFrame(data,sim.sleep,sim.now,false):null;
      shot={pose,matrices:probe.matrices,cuffs:probe.cuffs,at:now,o:{...o},f,before:a,after:b};
    }
    row.before=Math.max(row.before,a);
    if(b>row.after){
      row.worstAt=now;
      row.contacts={before,after};
      row.support=solver.snapshot().body;
      row.sample=solver.volumes.map(v=>[v.name,...v.a.map(Math.round),...v.b.map(Math.round),Math.round(v.radius)]);
    }
    row.after=Math.max(row.after,b);
    if(a>2)row.beforeOver2++;
    if(b>2)row.afterOver2++;
    if(b>3)row.over3++;
    for(const [key,d] of Object.entries(after)) {
      row.worst[key]=Math.max(d,row.worst[key]??0);
      const contact=/\/(nest|head)$/.test(key);
      if(d>(contact?3:2))row.exceed[key]=(row.exceed[key]??0)+1;
    }
    times.push(ms);row.ms+=ms;frames++;
  }
  function finish(){
    row.frames=frames;row.ms/=frames;
    const max=Object.entries(row.worst).sort((a,b)=>b[1]-a[1])[0];
    console.log([row.label,frames,row.before.toFixed(1),row.beforeOver2,row.after.toFixed(1),row.afterOver2,max?.[0]??'-',row.ms.toFixed(3)].join(' '));
    report.actions.push(row);
    worst.push(shot);
  }
  const stand=()=>wide.draw({t:0});
  stand();
  const grip=api.grab.findGrab(data,wide,'head');
  for(const [label,key,secs,pose] of [
    ['Sleep cycle','drowsy',114,'side'],['Swat left','light',5,'prone'],['Swat right','light',5,'prone'],
    ['Side left','light',5,'side'],['Side right','light',5,'side'],['Rapid','deep',6,'side'],
    ['Roll','light',9,'side'],['Grumpy 120s','deep',120,'prone'],['Wake','waking',9,'prone'],['Lift asleep','deep',7,'prone']
  ]){
    start(label);
    const sim=new api.SleepStage(data,frame,layer,80);
    sim.jump(key,pose);
    const s=sim.sleep;
    if(label==='Grumpy 120s')for(let j=0;j<s.pokesNeeded;j++)s.poke(0,1);
    if(/left|right/.test(label))s.poke(0,label.includes('left')?-1:1);
    for(let i=0;i<secs*16;i++){
      now=i*dt;
      if(label==='Roll' && (i===0||i===72))s.roll(now);
      if(label==='Rapid' && [2,6,9,14,16,19].includes(i))s.poke(now,i%2?1:-1);
      if(label==='Lift asleep' && i===4){
        s.lift(now);
        sim.player=new api.grab.GrabPlayer(data,grip,now,{x:0,y:0},.4);
      }
      if(label==='Lift asleep' && i===62)sim.up();
      if(label==='Sleep cycle' && i===102*16)sim.mood.restore({...sim.mood.mood,energy:95});
      sim.advance(i?dt:0);
      const o=sim.draw({x:0,y:sim.player?-38:0},false);
      count(o,sim);
    }
    finish();
  }
  for(const kind of ['head','ahoge','earL','earR','handL','handR','waist','tail','leg']){
    stand();
    const anchor=api.grab.findGrab(data,wide,kind);
    if(!anchor)throw Error('No anchor '+kind);
    start('Grab '+kind);
    const player=new api.grab.GrabPlayer(data,anchor,0,{x:0,y:0},.4);
    for(let i=0;i<112;i++){
      now=i*dt;
      player.render(frame,now,{x:i<48?0:40*Math.sin((i-48)*.65),y:12*Math.sin(i*.5)});
      count();
    }
    finish();
  }
  const zones={head_l:[51,44],head_m:[64,40],head_r:[77,44],chin:[64,70],face:[56,58],body:[39,84],ear:[86,30],belly:[64,90],tail:[96,110]};
  for(const [label,[x,y]] of Object.entries(zones)){
    start('Pet '+label);
    const stage=new api.PetStage(()=>.5),ctl=new api.Controller({random:()=>.5});
    stage.start(0,x,y);
    for(let i=0;i<384;i++){
      now=i*dt;
      if(i<345)stage.move(now,x+2*Math.sin(i*.4),y);
      if(i===345)stage.pet.end(now);
      const sample=stage.tick(now,dt,false);
      ctl.render(frame,{...base,...sample,now,windowPosition:[stage.x,0]});
      count();
    }
    finish();
  }
  for(const anim of Object.keys(NAME).filter(a=>api.supports(a))){
    start(anim);
    const ctl=new api.Controller({random:()=>.5});
    const duration=api.getSpec(anim)?.durationMs||4000;
    for(let i=0;i<Math.ceil(duration/dt);i++){
      now=i*dt;
      ctl.render(frame,{...base,anim,now,walkDeltaNative:anim.startsWith('walk')?1.1:0});
      count();
    }
    finish();
  }
  times.sort((a,b)=>a-b);
  report.timing={frames:times.length,mean:times.reduce((a,b)=>a+b,0)/times.length,
    p95:times[Math.floor(.95*times.length)],max:times.at(-1)};
  console.log('Time '+JSON.stringify(report.timing));
  const cv=document.createElement('canvas'),w=200,h=208,cols=4;
  cv.width=cols*w*2;cv.height=Math.ceil(worst.length/cols)*h;
  const ctx=cv.getContext('2d');
  const pic=document.createElement('canvas');
  pic.width=wide.W;pic.height=wide.H;
  ctx.imageSmoothingEnabled=false;
  for(const [i,entry] of worst.entries()){
    const {pose,matrices,o,f,at,before,after}=entry;
    const x=(i%cols)*2*w,y=Math.floor(i/cols)*h;
    ctx.fillStyle='#151631';ctx.fillRect(x,y,w*2,h);
    ctx.font='bold 13px monospace';ctx.fillStyle='#fff3c1';
    ctx.fillText(report.actions[i].label+'  '+(at/1000).toFixed(2)+'s',x+7,y+16);
    for(let k=0;k<2;k++){
      const l=x+k*w;
      ctx.save();ctx.beginPath();ctx.rect(l+2,y+22,w-4,h-43);ctx.clip();
      ctx.fillStyle=k?'#f2faf7':'#fff7f1';ctx.fillRect(l,y,w,h);
      const image=wide.draw({...pose,probe:{cuffs:entry.cuffs,...(k?{matrices}:{skip:true})}});
      const ox=l+36,oy=y+38,dx=o.dx??-48,dy=o.dy??-40;
      if(o.bed){
        layer.draw(ctx,o.bed,ox,oy,1);
        if(!f.outside && !o.bed.folded)layer.mask(data,wide,{image,dx,dy},f,o.bed);
      }
      pic.getContext('2d').putImageData(image,0,0);
      ctx.drawImage(pic,ox+dx,oy+dy);
      ctx.restore();
      ctx.fillStyle=k?'#94f1db':'#ffc7b5';
      ctx.fillText((k?'After  ':'Before ')+(k?after:before).toFixed(2)+' px',l+9,y+h-6);
    }
  }
  return {sheet:cv.toDataURL(),report};
}
