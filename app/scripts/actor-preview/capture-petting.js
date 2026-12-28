// Runs in the self-contained preview, using the same petting and stage adapters.
async function capturePetting() {
  const frames=[], stats={maxSkin:0,steps:[],phases:[]};
  // Exercise the actual preview controls, including the distinction between
  // gesture timing and animation time. No desktop IPC in this window.
  document.querySelector('[data-mode="pet"]').click();
  $('fast-pet').checked=true;
  advance(0);
  const mouse=(type,x,y)=>{
    const g=geo();
    view.dispatchEvent(new PointerEvent(type,{clientX:g.r.left+g.x+x*g.z,clientY:g.r.top+g.y+y*g.z,pointerId:12}));
  };
  mouse('pointerdown',64,36);
  for(let i=0;i<40;i++){
    mouse('pointermove',64+7*Math.sin(i*.3),36);
    advance(62.5);
  }
  if (!stage.pet.rubbing || stage.pet.comfort<.55 || stage.pet.comfort>.65)throw Error('Preview gesture failed '+stage.status);
  stats.preview=$('pet-info').textContent;
  mouse('pointerup',64,36);
  if(stage.pet.phase!=='release')throw Error('Preview missed release');
  S.pause=true;
  resetGrip();

  const sheet=(cols,rows,w=134)=>make(cols*w*2,rows*310);
  const zones=sheet(8,8),release=sheet(9,9),leave=sheet(6,8,220);
  const src=make(128,144), movie=sheet(1,1,256);
  let timeline, model, symbols, time, sample, image, lastPhase;
  function init(step=2) {
    timeline=new api.PetStage(()=>0);
    model=new api.Controller({random:()=>.45,petAngleStep:step});
    symbols=new api.fx.FxLayer();
    time=0;
  }
  const dt=62.5;
  const base={reducedMotion:false,cursor:null,light:{mode:'off'},bigNativeSize:big,
    bigLightPad:{x:0,top:0},moods:her.moods,px:data.px};
  async function render(x,y,draw=true) {
    if (x!=null) timeline.move(time,x,y);
    sample=timeline.tick(time,dt,false);
    const input={...base,...sample,now:time,windowPosition:[timeline.x,0]};
    if (draw) {
      const r=model.render(her,input);
      image=r.image;
      src.putImageData(image,0,0);
      if(sample.pet?.belly || r.quantized.scales?.some(([n])=>n==='foreL')) {
        const n=bellySkin(image,r.quantized.yawDeg*Math.PI/180,her);
        stats.maxSkin=Math.max(stats.maxSkin,n);
      }
    } else model.step(input);
    time+=dt;
  }
  function cell(c,i,cols,label,w=134,shift=0) {
    const ox=i%cols*w*2,oy=Math.floor(i/cols)*310;
    const x=ox+w-128+Math.round(shift)*2,y=oy+14;
    c.fillStyle='#6b8299';c.fillRect(ox,oy,w*2-2,308);
    c.fillStyle='#1d1a3040';c.fillRect(x+72,y+280,112,4);
    c.drawImage(src.canvas,x,y,256,288);
    symbols.draw(c,data,her,image,{...api.fx.fxInput(time-dt,model),rubbing:sample.pet?.rubbing},[],x,y,2);
    if(sample.pet?.rubbing) {
      const p=sample.pet.point;
      c.strokeStyle='#33294d';c.lineWidth=4;
      c.beginPath();c.arc(x+p.x*2,y+p.y*2,5,0,Math.PI*2);c.stroke();
      c.lineWidth=2;c.strokeStyle='#fff5ab';c.stroke();
    }
    c.fillStyle='#fff';c.font='14px Microsoft YaHei';c.fillText(label,ox+8,oy+18);
  }
  // Pre-warm the model before comparing angle steps.
  init();
  for(let i=0;i<12;i++)await render();
  for(const step of [4,3,2]) {
    init(step);
    timeline.start(0,46,35);
    let last,changes=0,maxJump=0;
    const start=performance.now();
    for(let i=0;i<65;i++) {
      await render(46+i*.56,35+i*.32);
      const q=model.currentQuantized;
      if (last!=null && q.lookDeg!==last) {
        changes++;maxJump=Math.max(maxJump,Math.abs(q.lookDeg-last));
      }
      last=q.lookDeg;
    }
    stats.steps.push({step,changes,maxJump,draws:model.totalDrawCalls,ms:Math.round(performance.now()-start)});
  }
  init();
  timeline.start(0,64,31);
  for(let i=0;i<320;i++)await render(64-21*Math.max(0,(i-304)/16)+3*Math.sin(i*.3),31,false);
  const path=[[43,31],[64,32],[85,31],[85,55],[65,73],[64,92],[64,92],[64,32],[52,34]];
  for(let i=0;i<64;i++) {
    const j=Math.floor(i/8),u=i/8-j;
    const [x,y]=path[j].map((n,k)=>n+(path[j+1][k]-n)*u);
    await render(x,y);
    cell(zones,i,8,String(i+1).padStart(2,'0'));
  }
  timeline.pet.end(time);
  for(let i=0;i<=80;i++) {
    await render();
    cell(release,i,9,(i/16).toFixed(2)+' s');
  }
  console.log('Captured zones and release');
  if(stats.maxSkin>4)throw Error('Visible skin in guard '+stats.maxSkin);

  init();
  timeline.start(0,60,34);
  let index=0;
  for(let i=0;i<960;i++) {
    const t=i/16;
    const record=i%3===0;
    const show=(i>=560 && i<720 && i%10===0) || (i>=720 && i<732) || (i>=732 && i<932 && (i-732)%10===0);
    const y=36+Math.sin(t*1.1)*4;
    await render(64+12*Math.sin(t*3),y,record||show);
    const phase=timeline.pet.phase==='idle'?timeline.roam.phase:timeline.pet.phase;
    if(phase!==lastPhase){stats.phases.push([t,phase]);lastPhase=phase;}
    if (show) cell(leave,index++,6,t.toFixed(2)+' s',220,timeline.x+40);
    if (record) {
      cell(movie,0,1,t.toFixed(1)+' s    '+timeline.status,256,timeline.x+40);
      frames.push(movie.canvas.toDataURL());
    }
  }
  if(stats.phases.map(p=>p[1]).join(',')!=='touch,shake,walking_out,lingering,walking_home,home')
    throw Error(JSON.stringify(stats.phases));
  return {stats,frames,zones:zones.canvas.toDataURL(),release:release.canvas.toDataURL(),leave:leave.canvas.toDataURL()};
}
