// Run after build.mjs with node scripts/actor-preview/capture.cjs --hands.
// All measurements are on native actor pixels, before either glove layer.
async function handPreview({version,small,wide,stats,make,light,chestPatch}) {
  const {HandMotion,drawHands,loadHands,handRect}=version.hands;
  const {GrabPlayer,findGrab,names}=version.grab;
  await loadHands();
  const W=156,H=202;
  const sheet=make(5*W*3,5*H*3), src=make(wide.W,wide.H), frames=[];
  stats.handError=0;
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
    motion.update(i*62.5,kind,false);
    const hands=motion.layout(r.contacts);
    if(i>=2)hands.forEach((h,j)=>{
      const p=r.contacts[j];
      stats.handError=Math.max(stats.handError,Math.hypot(p.x-h.x,p.y-h.y));
    });
    if(hands.length===2 && i>=2){
      // Measure laterally in the tilted chest frame. No front glove pixel
      // should reach the central strip containing the bow.
      const a=(r.pose.turns.find(([n])=>n==='hips')?.[2]??0)*Math.PI/180;
      const [l,right]=r.contacts;
      for(const h of hands)for(const [u,v] of frontPixels(h)){
        const x=h.x+u-(l.x+right.x)/2, y=h.y+v-(l.y+right.y)/2;
        const gap=(h.mirror?1:-1)*(x*Math.cos(a)-y*Math.sin(a));
        stats.thumbClearance=Math.min(stats.thumbClearance??Infinity,gap);
        const part=wide.sample(h.x+u-r.dx,h.y+v-r.dy)?.part;
        if(part===data.G.bow || part===data.G.gem || part===data.G.hand)
          throw Error('Lift covers bow or fingers '+[kind,i,h.mirror,part]);
        // The cuff fades diagonally towards the outer corner of the sprite.
        // In anchor-relative coordinates its dotted edge starts at v-u=40.
        if(part===data.G.skirt && v-(h.mirror?-u:u)>=40)
          throw Error('Wrist fade on skirt '+[kind,i,h.mirror,u,v]);
      }
    }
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

  // Inspect the foreground sprite itself at native resolution. The web between
  // fingers isn't the point of contact; use the closest opaque fingertip.
  const masks=new Map();
  function frontPixels(hand){
    const key=[hand.pose,hand.frame,hand.mirror,hand.cheek].join('/');
    if(!masks.has(key)){
      const {x,y,w,h}=handRect(hand), c=make(w,h);
      c.clearRect(0,0,w,h);
      drawHands(c,[hand],'front',-x,-y,1);
      const pixels=c.getImageData(0,0,w,h).data;
      const dots=[];
      for(let i=0;i<w*h;i++)if(pixels[i*4+3])dots.push([i%w+x-hand.x,Math.floor(i/w)+y-hand.y]);
      masks.set(key,dots);
    }
    return masks.get(key);
  }
  function finish(){
    console.log('Hand contacts and release');
    small.draw({t:0});
    const p=new GrabPlayer(data,findGrab(data,small,'waist'),0,{x:0,y:0},.36),m=new HandMotion();
    let shift={x:0,y:0};
    for(let i=0;i<116;i++){
      const now=i*62.5,t=now/1000;
      const dx=t>2 && t<3 ? 35*Math.sin(t*Math.PI*4) : 0;
      const dy=-50*Math.min(1,t/.48);
      if(i===104){shift=p.release(now);m.shift(shift);}
      m.update(now,p.released?undefined:'waist',false);
      const r=p.render(wide,now,{x:dx,y:dy},false,light);
      gif(r,m.layout(r.contacts),dx+shift.x,
        Math.min(0,dy+shift.y+Math.max(0,i-104)**2*1.1));
    }
    if(stats.thumbClearance<9 || stats.handError>2 || peak<18 || peak>25)throw Error(JSON.stringify(stats));
    const reviews=[1,2].map(k=>{
      const c=make(5*W*k,5*H*k);
      c.drawImage(sheet.canvas,0,0,c.canvas.width,c.canvas.height);
      return c.canvas.toDataURL();
    });
    return {stats,frames,reviews,sheet:sheet.canvas.toDataURL()};
  }
  return {sample,finish};
}
