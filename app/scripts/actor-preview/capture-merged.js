// Run capture.cjs --merged after building the preview. Keep the atlas local.
async function captureMerged({version,small,wide,stats,make,chestPatch,bellySkin},reference) {
  const {HandMotion,drawHands,loadHands}=version.hands;
  const {GrabPlayer,findGrab}=version.grab;
  await loadHands();
  const W=150,H=178,cols=6,rows=8;
  const belly=make(3*W*6,3*H*6);
  const sheet=make(cols*W*3,rows*H*3);
  const src=make(wide.W,wide.H);
  let index=0;
  function cell(label,image,hands=[],dx=0,dy=0,shift=0){
    const ox=(index%cols)*W*3,oy=Math.floor(index/cols)*H*3;
    index++;
    const x=ox+3*(W/2-64),y=oy+3*(26+shift);
    src.clearRect(0,0,wide.W,wide.H);
    src.putImageData(image,0,0);
    drawHands(sheet,hands,'back',x,y,3);
    sheet.drawImage(src.canvas,x+3*dx,y+3*dy,wide.W*3,wide.H*3);
    drawHands(sheet,hands,'front',x,y,3);
    sheet.fillStyle='#a7e8da';sheet.font='bold 24px Microsoft YaHei';
    sheet.fillText(label,ox+18,oy+34);
    sheet.fillStyle='#334059';sheet.fillRect(ox+12,oy+H*3-3,W*3-24,1);
  }
  const pic=new Image();
  pic.src=reference.png;
  await pic.decode();
  function classic(t){
    const {frames,puppet:{rig,anims}}=reference.atlas;
    const c=make(128,144);
    c.clearRect(0,0,128,144);
    for(const item of version.evalPuppet(rig,anims.hiss,t,Math.floor(t/rig.base.idle.ms))){
      const f=frames[item.frame];
      c.drawImage(pic,f.x,f.y,f.w,f.h,20+item.x+(f.ox??0),12+item.y+(f.oy??0),f.w,f.h);
    }
    cell('旧版 2D · 哈气 '+t+' ms',c.getImageData(0,0,128,144));
  }
  const seen=new Set();
  stats.torso={};
  stats.belly={};
  function sample(anim,zone,x,y,time,dir=1,bellyIndex=-1){
    if(!version.getSpec(anim))throw Error('Missing '+anim);
    seen.add(anim);
    console.log('Pose '+anim);
    const ctl=new version.Controller({random:()=>.42}),m=new version.hands.HeadPress();
    const check=/^(rub_belly|face_scheme|face_moved)/.test(anim);
    const end=check?1400:zone?1800:time;
    const ticks=Array.from({length:Math.floor(end/62.5)+1},(_,i)=>i*62.5);
    // Exercise every millisecond through the short fold, then the full loop
    // at the fastest supported belly frame rate. Bypass the redraw throttle.
    const scan=bellyIndex>=0 && bellyIndex%3===2;
    if(scan){
      stats.belly[anim]={};
      for(let t=0;t<=170;t++)ticks.push(t);
    }
    for(const now of [...new Set([...ticks,time])].sort((a,b)=>a-b)){
      const px=x+dir*(4-8*Math.abs(1-now/1000));
      const touch=m.update(now,zone?{zone,x:px,y}:undefined,false);
      if(scan)ctl.invalidateCache();
      let pose;
      const r=ctl.render({draw:(p,l)=>{pose=p;return small.draw(p,l);}},{
        now,anim,touch,moods:small.moods,px:data.px,cursor:zone?{x:px-20,y:y-12}:null,
        light:{mode:'off'},bigNativeSize:big,bigLightPad:{x:0,top:0},reducedMotion:false,
      });
      if(now===time){
        const col=index%cols,row=Math.floor(index/cols);
        cell(anim+' · '+now+' ms',r.image);
        if(bellyIndex>=0){
          belly.drawImage(sheet.canvas,col*W*3,row*H*3,W*3,H*3,
            (bellyIndex%3)*W*6,Math.floor(bellyIndex/3)*H*6,W*6,H*6);
        }
      }
      if(!pose)continue;
      const inspectChest=(img,yaw,frame)=>{
        const n=chestPatch(img,yaw,frame);
        if(n>(stats.torso[anim]?.[0]??-1))stats.torso[anim]=[n,now,Math.round(yaw*180/Math.PI)];
      };
      inspectChest(r.image,pose.yaw,small);
      if(scan)for(const deg of [-30,0,30,'live']){
        const yaw=deg==='live'?pose.yaw:deg*Math.PI/180;
        const image=deg==='live'?r.image:wide.draw({...pose,yaw});
        const n=bellySkin(image,yaw,deg==='live'?small:wide);
        const byYaw=stats.belly[anim];
        if(n>(byYaw[deg]?.[0]??-1))byYaw[deg]=[n,now];
      }
      if(check && (!scan || now%62.5===0))for(const deg of [-30,-15,0,15,30]){
        const yaw=deg*Math.PI/180;
        inspectChest(wide.draw({...pose,yaw}),yaw,wide);
      }
    }
  }
  for(const name of ['pet_enjoy','pet_enjoy@head','pet_enjoy@face','pet_enjoy@body','pet_enjoy@smug','pet_annoyed']){
    const zone=name.endsWith('face')?'face':name.endsWith('body')?'belly':'head_m';
    sample(name,zone,zone==='face'?83:64,zone==='belly'?91:zone==='face'?60:29,name==='pet_annoyed'?250:1000);
  }
  for(const side of ['l','m','r'])for(let i=0;i<2;i++)
    sample('rub_head_'+side+'_'+(side==='m'?0:i),'head_'+side,side==='l'?50:side==='r'?78:64,28,i?1000:375,i?1:-1);
  for(const side of ['l','r'])for(let i=0;i<2;i++)
    sample('rub_face_'+side+'_'+i,'face',side==='l'?48:80,i?64:58,i?1000:375,i?1:-1);
  for(let i=0;i<2;i++)sample('rub_chin_'+i,'chin',64,73,i?1000:375,i?1:-1);
  for(const [row,style] of ['shy','guard','angry'].entries())
    for(const [i,t] of [125,250,750].entries())
      sample('rub_belly_'+style+'_0','belly',i===2?77:61,i===2?101:85,t,i===2?1:-1,row*3+i);
  for(const name of ['rub_ear_twitch_0','rub_ear_shy_0'])sample(name,'ear',85,30,375);
  for(const [name,t] of [['idle_act_yawn',875],['idle_act_scratch',1125],['face_scheme',625],['face_moved',750]])sample(name,null,64,64,t);
  for(const t of [375,1000]){classic(t);sample('hiss',null,64,64,t);}
  for(const n of [1,2,3,4])sample('hiss@'+n,null,64,64,500);
  sample('pet_enjoy','head_m',64,28,250);
  small.draw({t:0});
  const p=new GrabPlayer(data,findGrab(data,small,'waist'),0,{x:0,y:0},.36),m=new HandMotion();
  for(let i=0;i<=76;i++){
    const t=i*62.5;
    const r=p.render(wide,t,{x:0,y:0});
    m.update(t,'waist',false);
    if([3,11,76].includes(i))cell('腋下抱起 · '+['受惊','踢腿','认命'][[3,11,76].indexOf(i)],r.image,m.layout(r.contacts),r.dx,r.dy,-15);
  }
  const missing=version.thirdMoves.filter(n=>!seen.has(n));
  if(missing.length || index!==cols*rows)throw Error('Coverage '+index+' '+missing);
  const reviews=[1,2].map(k=>{
    const c=make(cols*W*k,rows*H*k);
    c.drawImage(sheet.canvas,0,0,c.canvas.width,c.canvas.height);
    return c.canvas.toDataURL();
  });
  return {stats,belly:belly.canvas.toDataURL(),sheet:sheet.canvas.toDataURL(),reviews,frames:[]};
}
