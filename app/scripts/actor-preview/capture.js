async function capture(oldFrame, withHands, reference) {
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
  // Track the projected chest between the shoulders, from bow to waistband.
  // Include both the lit palette and the unlit skin colours. Count diagonals.
  const rgb=(r,g,b)=>(r<<16)|(g<<8)|b;
  const skin=new Set(data.lines.skin.flatMap(h=>[
    parseInt(h,16), ...data.tones.map(t=>rgb(...t[data.hex.indexOf(h)])),
  ]));
  function chestProjection(frame,yaw) {
    const m=frame.LM.bone, i=12*data.names.indexOf('chest');
    return (y,z)=>{
      const a=k=>m[i+k]*.18+m[i+k+1]*y+m[i+k+2]*z+m[i+k+3];
      return [frame.W/2+(Math.cos(yaw)*a(4)+Math.sin(yaw)*a(0))/data.px,
        (frame.H-144)/2+11+(data.top-a(8))/data.px];
    };
  }
  function bellySkin(img,yaw,frame) {
    // Include the whole bow-to-waist band plus a few rows on either side.
    // Count every skin-coloured dot, including disconnected cuff highlights.
    const project=chestProjection(frame,yaw);
    const cx=Math.round(project(0,.23)[0]);
    const top=Math.round(project(0,.31)[1]),bottom=Math.round(project(0,.15)[1]);
    let n=0;
    for(let y=top;y<=bottom;y++)for(let x=cx-6;x<=cx+6;x++){
      const k=(y*frame.W+x)*4,d=img.data;
      if(d[k+3] && skin.has(rgb(d[k],d[k+1],d[k+2])))n++;
    }
    return n;
  }
  function chestPatch(img,yaw,frame=wide) {
    const project=chestProjection(frame,yaw);
    const [x0,y0]=project(0,.28);
    const [x1,y1]=project(.135,.28), [x2,y2]=project(0,.36);
    const u=x1-x0,v=y1-y0,w=x2-x0,h=y2-y0, area=Math.abs(u*h-v*w);
    const pixels=new Set();
    for(let y=Math.floor(y0)-18;y<=y0+18;y++)for(let x=Math.floor(x0)-18;x<=x0+18;x++){
      const dx=x+.5-x0,dy=y+.5-y0;
      if(Math.abs(dx*h-dy*w)>area || Math.abs(u*dy-v*dx)>area)continue;
      const j=y*frame.W+x, k=j*4;
      if(img.data[k+3] && skin.has(rgb(img.data[k],img.data[k+1],img.data[k+2])))pixels.add(j);
    }
    let max=0;
    for(const first of pixels){
      const queue=[first];
      pixels.delete(first);
      for(const j of queue)for(const row of [-frame.W,0,frame.W])for(const d of [-1,0,1]){
        const next=j+row+d;
        if(pixels.delete(next))queue.push(next);
      }
      max=Math.max(max,queue.length);
    }
    return max;
  }
  const hands=withHands ? await handPreview({version,small,wide,stats,make,light,chestPatch}) : null;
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
  stats.checks={};
  for(const [row,kind] of Object.keys(names).entries()) {
    console.log('Grab '+kind);
    const anchor=findGrab(data,small,kind);
    if(!anchor) throw Error('No visible '+kind);
    const {x,y}=anchor;
    stats.anchors[kind]=[x,y,anchor.rest];
    const player=new GrabPlayer(data,anchor,0,{x:0,y:0},.36);
    const samples=[], poses=new Map();
    const check=stats.checks[kind]={skin:0,kick:0};
    function inspect(img,i,deg,roll){
      const n=chestPatch(img,deg*Math.PI/180);
      if(n>check.skin){
        check.skin=n;
        check.worst=[i,deg,Math.round(roll)];
      }
    }
    const first={head:14,ahoge:11,earL:15,earR:14,handL:16,handR:16,waist:11,tail:11}[kind];
    const second={head:40,ahoge:14,earL:27,earR:27,handL:26,handR:26,waist:14,tail:19}[kind];
    let peak=0;
    const record=!hands && ['head','handL','tail'].includes(kind);
    for(let i=0;i<=112;i++) {
      const t=i/16, u=t-3.25;
      const head=kind==='head';
      const swing=u>=0 && u<(head ? 1 : .5) ? -(head ? 63 : 51)*Math.sin(u*Math.PI*4) : 0;
      const dx=u>3 ? 56*Math.sin((u-3)*Math.PI*4) : swing;
      const r=player.render(wide,i*62.5,{x:dx,y:0},false,light);
      inspect(r.image,i,0,player.swing.angle);
      if(i<48 || i===55 || i===58 || i===66)poses.set(i,r.pose);
      const b=r.bounds;
      if(b.x<=r.dx||b.y<=r.dy||b.x+b.w>=r.dx+wide.W||b.y+b.h>=r.dy+wide.H) stats.clips.push([kind,i]);
      hands?.sample(kind,i,r,player);
      const lifting=r.contacts?.length===2;
      const mat=wide.LM.bone, j=anchor.joint*12;
      const pos=[4,8].map(k=>mat[j+k+3]+anchor.bind.reduce((v,z,l)=>v+mat[j+k+l]*z,0));
      if(lifting){
        if(i>=3){
          const [l,rhs]=r.contacts;
          stats.maxError=Math.max(stats.maxError,Math.hypot((l.x+rhs.x)/2-x,(l.y+rhs.y)/2-y));
        }
      }else stats.maxError=Math.max(stats.maxError,Math.hypot(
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
      if(!on && (!lifting || i>=3))stats.missed++;
      if(i===3 || i===first || i===second || (u>=0 && u<1 && Math.abs(player.swing.angle)>peak)){
        const col=i===3?0:i===first?1:i===second?2:3;
        if(col===3) peak=Math.abs(player.swing.angle);
        samples[col]={...r,image:new ImageData(r.image.data.slice(),wide.W,wide.H)};
      }
      if(record && i<100) {
        const width=1008, gif=make(width,768);
        const cx=width/2+Math.round(dx*(head ? 2.75 : 2)),cy=kind==='handL'? Math.round(362-173*Math.min(1,t/.42)) :kind==='tail'?405:201;
        if (cx+(b.x-x)*3<0 || cx+(b.x+b.w-x)*3>=width || cy+(b.y-y)*3<0 || cy+(b.y+b.h-y)*3>=768)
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
    for(let i=113;i<=154;i++){
      samples[4]=player.render(wide,i*62.5,{x:56*Math.sin((i/16-6.25)*Math.PI*4),y:0},false,light);
      hands?.sample(kind,i,samples[4],player);
    }
    if (!player.swing.dizzy) throw Error('shake threshold '+kind);
    poses.set(154,samples[4].pose);
    if(!hands && row<8)samples.forEach((r,col)=>{
      const x0=col*W, y0=row*H, b=r.bounds;
      const left=Math.round(x0+W/2-(b.x+b.w/2)*3), top=Math.round(y0+H/2+18-(b.y+b.h/2)*3);
      show(sheet,r,left,top,x,y,3);
      sheet.fillStyle='#a7e8da';sheet.font='bold 23px Microsoft YaHei';
      sheet.fillText(names[kind]+'   /   '+['刚抓起','表演一','表演二','最大摆幅','晃久了'][col],x0+18,y0+35);
      sheet.fillStyle='#334059';sheet.fillRect(x0+12,y0+H-2,W-24,1);
    });
    // Replay without affecting the live player's cached image or picking buffer.
    // Measure boot heights upright, so rotation alone cannot pass the kick check.
    for(const [i,p] of poses){
      const turns=p.turns.filter(([bone])=>bone!=='hips');
      const angles=i<=7 || [10,13,17,25,43,55,58,66,154].includes(i);
      for(const deg of angles ? [-30,-15,0,15,30] : [0]){
        const yaw=deg*Math.PI/180;
        for(const roll of angles ? [-50,-25,0,25,50] : [0]){
          const img=wide.draw({...p,yaw,turns:[['hips',0,roll],...turns]},light);
          inspect(img,i,deg,roll);
          if(!deg && !roll && i>=7 && i<48){
            const foot=[0,0];
            for(let y=wide.H-1;y>=140 && !foot.every(Boolean);y--){
              for(let x=wide.W/2-36;x<wide.W/2+36;x++){
                const j=Number(x>=wide.W/2);
                if(!foot[j] && wide.sample(x,y)?.part===data.G.leg)foot[j]=y;
              }
            }
            if(foot.every(Boolean))check.kick=Math.max(check.kick,Math.abs(foot[0]-foot[1]));
          }
        }
      }
    }
    console.log(kind+' '+JSON.stringify(check));
  }
  costs.sort((a,b)=>a-b);
  stats.ms=[costs[71],costs[136]];
  if(Object.values(stats.checks).some(v=>v.skin>40 || v.kick<6) ||
    stats.pixelDiff || stats.maxError>2 || !Number.isFinite(stats.minHeadRise) || stats.minHeadRise<=0 || stats.clips.length || stats.missed || stats.handMisses)
    throw Error('Grab regression: '+JSON.stringify(stats));
  if(reference)return captureMerged({version,small,wide,stats,make,chestPatch,bellySkin},reference);
  if(hands)return hands.finish();
  const reviews=[1,2].map(scale=>{
    const c=make(5*W*scale/3,8*H*scale/3);
    c.drawImage(sheet.canvas,0,0,c.canvas.width,c.canvas.height);
    return c.canvas.toDataURL();
  });
  return {stats,frames,sheet:sheet.canvas.toDataURL(),reviews};
}
