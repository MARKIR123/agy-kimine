async function capture(oldFrame) {
  // Executed in the isolated preview. Use the same API as the mouse and buttons.
  S.pause = true;
  const version = VERSIONS[0].api;
  const { GrabPlayer, findGrab, names, size } = version.grab;
  const small = await version.createFrame(data);
  const wide = await version.createFrame(data,size);
  const stats = { pixelDiff:0, maxError:0, minHeadRise:Infinity, handMisses:0, clips:[], missed:0, maxSwing:{}, anchors:{} };
  const light = { ambient:.6,key:.5,dir:[-.35,.72,.60] };
  for (const p of [{t:0},{t:.31,look:15},{yaw:1.3,walk:1,stride:.4},{mood:4,t:.25}]) {
    const a = small.draw(p,light).data, b = oldFrame.draw(p,light).data;
    for(let i=0;i<a.length;i++) if(a[i]!==b[i]) stats.pixelDiff++;
  }
  small.draw({t:0});
  function make(w,h) {
    const cv=document.createElement('canvas');
    cv.width=w; cv.height=h;
    const c=cv.getContext('2d');
    c.imageSmoothingEnabled=false;
    c.fillStyle='#182031';
    c.fillRect(0,0,w,h);
    return c;
  }
  const W=510,H=537;
  const sheet=make(5*W,8*H), src=make(wide.W,wide.H), frames=[], costs=[];
  const show=(ctx,img,x,y,ax,ay,scale)=>{
    src.putImageData(img.image,0,0);
    ctx.drawImage(src.canvas,x+img.dx*scale,y+img.dy*scale,wide.W*scale,wide.H*scale);
    const u=x+ax*scale, v=y+ay*scale;
    ctx.beginPath();ctx.arc(u,v,7,0,Math.PI*2);
    ctx.strokeStyle='#0e1428';ctx.lineWidth=5;ctx.stroke();
    ctx.strokeStyle='#ffcc58';ctx.lineWidth=3;ctx.stroke();
    ctx.fillStyle='#ffcc58';ctx.fillRect(u-1.5,v-1.5,3,3);
  };
  for(const [row,kind] of Object.keys(names).slice(0,8).entries()) {
    console.log('抓取 '+names[kind]);
    const anchor=findGrab(data,small,kind);
    if(!anchor) throw Error('No visible '+kind);
    const {x,y}=anchor;
    stats.anchors[kind]=[x,y,anchor.rest];
    const player=new GrabPlayer(data,anchor,0,{x:0,y:0},.36);
    const samples=[];
    let peak=0;
    const record=['head','handL','tail'].includes(kind);
    for(let i=0;i<=112;i++) {
      const t=i/16, u=t-3.25;
      const swing=u<0 ? 0 : u<.5 ? -51*Math.sin(u*Math.PI*4) : 0;
      const dx=u>3 ? 56*Math.sin((u-3)*Math.PI*4) : swing;
      const r=player.render(wide,i*62.5,{x:dx,y:0},false,light);
      const b=r.bounds;
      if(b.x<=r.dx||b.y<=r.dy||b.x+b.w>=r.dx+wide.W||b.y+b.h>=r.dy+wide.H) stats.clips.push([kind,i]);
      const mat=wide.LM.bone, j=anchor.joint*12;
      const pos=[4,8].map(k=>mat[j+k+3]+anchor.bind.reduce((v,z,l)=>v+mat[j+k+l]*z,0));
      stats.maxError=Math.max(stats.maxError,Math.hypot(
        wide.W/2+pos[0]/data.px+r.dx-x,(wide.H-144)/2+11+(data.top-pos[1])/data.px+r.dy-y));
      const height=name=>{
        const i=data.names.indexOf(name), j=i*12+8;
        return mat[j+3]+data.heads[i].reduce((v,z,k)=>v+z*mat[j+k],0);
      };
      stats.minHeadRise=Math.min(stats.minHeadRise,(height('head')-height('hips'))/data.px);
      if(kind.startsWith('hand')){
        let attached=false;
        for(let a=-1;a<=1;a++) for(let b=-1;b<=1;b++){
          const part=wide.sample(x-r.dx+a,y-r.dy+b)?.part;
          attached ||= part===data.G.hand || part===data.G.cuff;
        }
        if(!attached)stats.handMisses++;
      }
      let on=false;
      for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++)on ||= wide.has(Math.floor(x)-r.dx+a,Math.floor(y)-r.dy+b);
      if(!on)stats.missed++;
      if(i===3 || i===13 || i===43 || (u>=0 && u<1 && Math.abs(player.swing.angle)>peak)){
        const col=i===3?0:i===13?1:i===43?2:3;
        if(col===3) peak=Math.abs(player.swing.angle);
        samples[col]={...r,image:new ImageData(r.image.data.slice(),wide.W,wide.H)};
      }
      if(record && i<100) {
        const gif=make(840,768);
        const cx=420+Math.round(dx*2),cy=kind==='handL'? Math.round(362-173*Math.min(1,t/.42)) :kind==='tail'?405:201;
        if (cx+(b.x-x)*3<0 || cx+(b.x+b.w-x)*3>=840 || cy+(b.y-y)*3<0 || cy+(b.y+b.h-y)*3>=768)
          stats.clips.push(['gif',kind,i]);
        show(gif,r,cx-x*3,cy-y*3,x,y,3);
        gif.font='bold 23px Microsoft YaHei';gif.fillStyle='#aae5db';
        gif.fillText(names[kind],26,40);
        frames.push(gif.canvas.toDataURL());
      }
      if(i>=52 && i<70) {
        const a=performance.now();
        wide.draw(r.pose,light);
        costs.push(performance.now()-a);
      }
    }
    stats.maxSwing[kind]=peak;
    // Continue shaking until dizzy, independent of the GIF's single impulse.
    for(let i=113;i<=154;i++) samples[4]=player.render(wide,i*62.5,{x:56*Math.sin((i/16-6.25)*Math.PI*4),y:0},false,light);
    if (!player.swing.dizzy) throw Error('shake threshold '+kind);
    samples.forEach((r,col)=>{
      const x0=col*W, y0=row*H, b=r.bounds;
      const left=Math.round(x0+W/2-(b.x+b.w/2)*3), top=Math.round(y0+H/2+18-(b.y+b.h/2)*3);
      show(sheet,r,left,top,x,y,3);
      sheet.fillStyle='#a7e8da';sheet.font='bold 23px Microsoft YaHei';
      sheet.fillText(names[kind]+'   /   '+['刚抓起','表演一','表演二','最大摆幅','晃久了'][col],x0+18,y0+35);
      sheet.fillStyle='#334059';sheet.fillRect(x0+12,y0+H-2,W-24,1);
    });
  }
  costs.sort((a,b)=>a-b);
  stats.ms=[costs[71],costs[136]];
  if(stats.pixelDiff || stats.maxError>2 || !Number.isFinite(stats.minHeadRise) || stats.minHeadRise<=0 || stats.clips.length || stats.missed || stats.handMisses)
    throw Error('Grab regression: '+JSON.stringify(stats));
  const thumb=make(5*W/2,8*H/2);
  thumb.drawImage(sheet.canvas,0,0,thumb.canvas.width,thumb.canvas.height);
  return {stats,frames,sheet:sheet.canvas.toDataURL(),review:thumb.canvas.toDataURL()};
}
