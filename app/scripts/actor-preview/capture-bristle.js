// Real GPU rendering and timing against the last pre-morph build.
// Run locally with capture.cjs --bristle, keeping all output under ignored paths.
async function captureBristle(before,reference) {
  S.pause=true;
  const version=VERSIONS[0].api, {GrabPlayer,findGrab,pick,names}=version.grab;
  const small=her,wide=wides[0];
  const light={ambient:.6,key:.5,dir:[-.35,.72,.60]};
  const stats={bristleMs:small.LM.bristleMs,cachedMs:wide.LM.bristleMs,pixelDiff:0,clips:[],timings:{}};
  const median=a=>a.sort((x,y)=>x-y)[a.length>>1];
  for(const [frame,old] of [[small,before.small],[wide,before.wide]]){
    console.log('Benchmark '+frame.W);
    const times=[[],[],[]];
    const measure=(f,p,list)=>{
      const start=performance.now();
      const image=f.draw(p,light);
      list.push(performance.now()-start);
      return image;
    };
    for(let i=-12;i<81;i++){
      const p={t:(i+12)%32/32,yaw:Math.sin(i*.35)*.55,look:i%9,walk:i%2===0?1:0,stride:i*.11};
      let a,b;
      for(let step=0;step<3;step++){
        const k=(i+12+step)%3;
        const im=measure(k===0?old:frame,{...p,bristle:k===2?1:0},i<0?[]:times[k]);
        if(k===0)a=im.data;
        if(k===1)b=im.data.slice();
      }
      for(let j=0;j<a.length;j++)if(a[j]!==b[j])stats.pixelDiff++;
    }
    const [base,zero,full]=times.map(median);
    stats.timings[frame.W]={base,zero,full,change:100*(full/base-1)};
    console.log(JSON.stringify(stats.timings[frame.W]));
  }
  function canvas(w,h){
    const node=document.createElement('canvas');
    node.width=w;node.height=h;
    const c=node.getContext('2d');c.imageSmoothingEnabled=false;
    c.fillStyle='#182031';c.fillRect(0,0,w,h);
    return c;
  }
  const W=152,H=176,sheet=canvas(4*W*4,6*H*4),src=canvas(wide.W,wide.H);
  const frames=[];
  let index=0;
  function cell(label,image){
    const x=index%4*W*4,y=Math.floor(index/4)*H*4;
    index++;
    src.putImageData(image,0,0);
    const u=x+(W-image.width)*2,v=y+80;
    sheet.drawImage(src.canvas,0,0,image.width,image.height,u,v,image.width*4,image.height*4);
    sheet.font='bold 28px Microsoft YaHei';sheet.fillStyle='#a7e8da';sheet.fillText(label,x+24,y+48);
    sheet.fillStyle='#334059';sheet.fillRect(x+16,y+H*4-4,W*4-32,2);
  }
  function bounds(image,label){
    const {width:w,height:h,data:d}=image;
    let x0=w,x1=0,y0=h,y1=0;
    for(let j=3;j<d.length;j+=4)if(d[j]){
      const x=(j>>2)%w,y=Math.floor((j>>2)/w);
      x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
    }
    if(!x0||x1===w-1||!y0||y1===h-1)stats.clips.push(label);
    return [x0,y0,x1-x0+1,y1-y0+1];
  }
  console.log('Static shapes and picking');
  const blank=small.draw({bristle:0}).data.slice();
  let picked=0;
  for(const deg of [0,-30,30,180])for(const bristle of [0,.3,.6,1]){
    const image=small.draw({yaw:deg*Math.PI/180,bristle});
    bounds(image,[deg,bristle]);
    cell(deg+'°   ·   '+bristle.toFixed(1),image);
    if(deg===0&&bristle===1){
      for(let y=0;y<144;y++)for(let x=0;x<128;x++){
        if(blank[4*(128*y+x)+3] || small.sample(x,y)?.part!==data.G.tail)continue;
        if(pick(data,small,{x:x+.5,y:y+.5})?.kind!=='tail')throw Error('Missed brush tip');
        picked++;
      }
    }
  }
  stats.newTailHits=picked;
  function perform(anim){
    console.log('Pose '+anim);
    const ctl=new version.Controller({random:()=>.42});
    const end=version.getSpec(anim).durationMs;
    let p;
    for(let i=0;i<=60;i++){
      const now=i*62.5;
      const r=ctl.render({draw:q=>{p=q;return small.draw(q)}},{
        anim:now<end?anim:'idle',now,moods:small.moods,px:data.px,cursor:null,light:{mode:'off'},
        bigNativeSize:big,bigLightPad:{x:0,top:0},reducedMotion:false,
      });
      bounds(r.image,[anim,now]);
      if(anim==='hiss'){
        if([1,2,12,26,44].includes(i))cell('哈气  ·  '+now+' ms',r.image);
        src.putImageData(r.image,0,0);
        const c=canvas(128*4,144*4);
        c.drawImage(src.canvas,0,0,128,144,0,0,128*4,144*4);
        frames.push(c.canvas.toDataURL());
      }
      if(i%3===0)for(const deg of [-30,30,180]){
        bounds(small.draw({...p,yaw:(p.yaw||0)+deg*Math.PI/180}),[anim,now,deg]);
      }
    }
  }
  for(const anim of ['hiss','hiss@1','hiss@2','hiss@3','hiss@4','shocked'])perform(anim);
  small.draw({t:0});
  await version.hands.loadHands();
  for(const kind of Object.keys(names)){
    console.log('Check swing '+kind);
    const anchor=findGrab(data,small,kind),player=new GrabPlayer(data,anchor,0,{x:0,y:0},.36);
    const hand=new version.hands.HandMotion();
    for(let i=0;i<48;i++){
      const now=i*62.5;
      const r=player.render(wide,now,{x:i<16?0:60*Math.sin(i*.79),y:0});
      bounds(r.image,[kind,i]);
      hand.update(now,undefined,kind,false,false);
      if(kind==='tail'){
        if(r.pose.bristle!==1)throw Error('Tail grip relaxed');
        if(i===11){
          const c=canvas(144,150),[x,y,w,h]=bounds(r.image,kind);
          const dx=Math.floor((144-w)/2)-x,dy=Math.floor((150-h)/2)-y;
          const stamps=hand.layout(data,wide,r.contacts);
          version.hands.drawHands(c,stamps,'back',dx-r.dx,dy-r.dy,1);
          src.putImageData(r.image,0,0);c.drawImage(src.canvas,dx,dy);
          version.hands.drawHands(c,stamps,'front',dx-r.dx,dy-r.dy,1);
          cell('拎尾巴',c.getImageData(0,0,144,150));
        }
      }
    }
  }
  const pic=new Image();pic.src=reference.png;await pic.decode();
  const {frames:atlas,puppet:{rig,anims}}=reference.atlas;
  for(const t of [375,1000]){
    const c=canvas(128,144);
    for(const item of version.evalPuppet(rig,anims.hiss,t,Math.floor(t/rig.base.idle.ms))){
      const f=atlas[item.frame];
      c.drawImage(pic,f.x,f.y,f.w,f.h,20+item.x+(f.ox??0),12+item.y+(f.oy??0),f.w,f.h);
    }
    cell('旧版 2D 哈气  ·  '+t+' ms',c.getImageData(0,0,128,144));
  }
  const reviews=[1,2].map(scale=>{
    const c=canvas(W*4*scale,H*6*scale);
    c.drawImage(sheet.canvas,0,0,c.canvas.width,c.canvas.height);
    return c.canvas.toDataURL();
  });
  return {stats,frames,reviews,sheet:sheet.canvas.toDataURL()};
}
