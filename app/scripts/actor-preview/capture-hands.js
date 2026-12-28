// Run after build.mjs with node scripts/actor-preview/capture.cjs --hands.
// All measurements are on native actor pixels, before either glove layer.
async function handPreview({version,small,wide,stats,make,light,chestPatch}) {
  const {HandMotion,drawHands,loadHands,handRect}=version.hands;
  const {GrabPlayer,findGrab,names}=version.grab;
  await loadHands();
  const W=156,H=202;
  const sheet=make(5*W*3,5*H*3), src=make(wide.W,wide.H), frames=[];
  stats.handError=stats.petSkin=0;
  const bounds=(r,hands)=>{
    const b=r.bounds??{x:0,y:0,w:128,h:144};
    const rects=[b,...hands.map(handRect)];
    return [Math.min(...rects.map(a=>a.x)),Math.min(...rects.map(a=>a.y)),
      Math.max(...rects.map(a=>a.x+a.w)),Math.max(...rects.map(a=>a.y+a.h))];
  };
  function blit(ctx,r,hands,x,y,color){
    src.clearRect(0,0,wide.W,wide.H);
    src.putImageData(r.image,0,0);
    drawHands(ctx,hands,'back',x,y,3,color);
    ctx.drawImage(src.canvas,x+3*(r.dx??0),y+3*(r.dy??0),wide.W*3,wide.H*3);
    drawHands(ctx,hands,'front',x,y,3,color);
  }
  function cell(i,label,r,hands,color='white'){
    const [l,t,b,d]=bounds(r,hands);
    if(b-l>W || d-t>H-12)throw Error('Sheet clipped '+label);
    const x=i%5*W*3,y=Math.floor(i/5)*H*3;
    blit(sheet,r,hands,x+3*Math.round((W-l-b)/2),y+3*Math.round((H+12-t-d)/2),color);
    sheet.fillStyle='#a7e8da';
    sheet.font='bold 24px Microsoft YaHei';
    sheet.fillText(label,x+20,y+35);
    sheet.fillStyle='#334059';sheet.fillRect(x+12,y+H*3-3,W*3-24,1);
  }
  function gif(r,hands,x=0,y=0){
    const c=make(720,720), ox=3*Math.round(56+x), oy=3*Math.round(76+y);
    const [l,t,b,d]=bounds(r,hands);
    if(ox+l*3<0||oy+t*3<0||ox+b*3>720||oy+d*3>720)throw Error('GIF clipped '+frames.length);
    blit(c,r,hands,ox,oy,'white');
    frames.push(c.canvas.toDataURL());
  }
  const kinds=['head','ahoge','earL','earR','handL','handR','tail'];
  let motion,peak=0;
  function sample(kind,i,r,player){
    if(i===0)motion=new HandMotion();
    motion.update(i*62.5,undefined,kind,false,false);
    const hands=motion.layout(data,wide,r.contacts);
    if(i>=2)hands.forEach((h,j)=>{
      const p=r.contacts[j];
      stats.handError=Math.max(stats.handError,Math.hypot(p.x-h.x,p.y-h.y));
    });
    if(kind==='waist'){
      if(i===3)cell(0,'刚抱起',r,hands);
      if(i===11)cell(1,'踢腿',r,hands);
      if(i===81){
        cell(2,'认命',r,hands);
        cell(24,'腋下抱起 · 肤色',r,hands,'skin');
      }
      if(i>=52 && i<68 && Math.abs(player.swing.angle)>peak){
        peak=Math.abs(player.swing.angle);
        sheet.fillStyle='#182031';sheet.fillRect(W*9,0,W*3,H*3);
        cell(3,'最大摆幅',r,hands);
      }
      if(i===154)cell(4,'晃久了',r,hands);
    }else if(i===14 && kinds.includes(kind))cell(5+kinds.indexOf(kind),names[kind],r,hands);
  }

  function pet(controller,m,now,rub,anim){
    const touch=m.update(now,rub,undefined,anim==='hiss',false);
    const r=controller.render(small,{now,anim,touch,moods:small.moods,px:data.px,
      light:{mode:'off'},cursor:null,bigNativeSize:{w:89,h:130},bigLightPad:{x:0,top:0},reducedMotion:false});
    const hands=m.layout(data,small);
    stats.petSkin=Math.max(stats.petSkin,chestPatch(r.image,0,small));
    if(rub && now>=100){
      const [hand]=hands;
      if(!small.has(hand.x,hand.y))throw Error('Lost contact '+rub.zone);
    }
    return [r,hands];
  }
  function finish(){
    console.log('Hand contacts and release');
    for(const [row,[zone,label,x,y]] of [
      ['head_l','揉头左',51,26],['head_r','揉头右',77,26],['chin','托下巴',64,72],
      ['face','揉脸',83,60],['belly','揉肚子',64,97],
    ].entries()){
      const m=new HandMotion(),ctl=new version.Controller(),anim='rub_'+zone+'_0';
      pet(ctl,m,0,{zone,x,y},anim);
      for(let j=0;j<2;j++){
        const [r,h]=pet(ctl,m,200+130*j,{zone,x:x+(j?3:-3),y},anim);
        cell(12+row*2+j,label+' · '+(j+1),r,h);
        if(row===0 && j===1)cell(23,'揉头 · 肤色',r,h,'skin');
      }
      if(zone==='face'){
        pet(ctl,m,400,undefined,'hiss');
        cell(22,'哈气 · 缩手',...pet(ctl,m,550,undefined,'hiss'));
      }
    }
    const ctl=new version.Controller(),m=new HandMotion();
    for(let i=0;i<45;i++){
      const x=64+14*Math.sin(i*Math.PI/10);
      const rub=i<39 ? {x,y:28,zone:x<64?'head_l':'head_r'} : undefined;
      gif(...pet(ctl,m,i*62.5,rub,rub?'rub_'+rub.zone+'_0':'idle'));
    }
    small.draw({t:0});
    const p=new GrabPlayer(data,findGrab(data,small,'waist'),0,{x:0,y:0},.36);
    let shift={x:0,y:0};
    for(let i=0;i<116;i++){
      const now=i*62.5,t=now/1000;
      const dx=t>2 && t<3 ? 35*Math.sin(t*Math.PI*4) : 0;
      const dy=-50*Math.min(1,t/.48);
      if(i===104){shift=p.release(now);m.shift(shift);}
      m.update(now,undefined,p.released?undefined:'waist',false,false);
      const r=p.render(wide,now,{x:dx,y:dy},false,light);
      gif(r,m.layout(data,wide,r.contacts),dx+shift.x,
        Math.min(0,dy+shift.y+Math.max(0,i-104)**2*1.1));
    }
    if(stats.handError>2 || stats.petSkin>40 || peak<18 || peak>25)throw Error(JSON.stringify(stats));
    const reviews=[1,2].map(k=>{
      const c=make(5*W*k,5*H*k);
      c.drawImage(sheet.canvas,0,0,c.canvas.width,c.canvas.height);
      return c.canvas.toDataURL();
    });
    return {stats,frames,reviews,sheet:sheet.canvas.toDataURL()};
  }
  return {sample,finish};
}
