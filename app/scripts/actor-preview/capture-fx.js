// Local GPU review. Run capture.cjs --fx after building the standalone preview.
async function captureFx(){
  const {FxLayer,fxInput,FX_NAMES}=api.fx;
  const {GrabPlayer,findGrab}=api.grab;
  const W=192,H=188,cols=6,rows=5;
  const stats={missing:[],detail:{},overlap:0,clipped:0,swings:[],sequence:[]};
  function canvas(w,h){
    const cv=document.createElement('canvas');
    cv.width=w;cv.height=h;
    const c=cv.getContext('2d',{willReadFrequently:true});c.imageSmoothingEnabled=false;
    c.fillStyle='#202439';c.fillRect(0,0,w,h);
    return c;
  }
  const sheet=canvas(W*cols*3,H*rows*3),src=canvas(wide.W,wide.H);
  let index=0;
  const frames=[];
  function show(label,shot){
    const x=index%cols*W*3,y=Math.floor(index/cols)*H*3;
    sheet.drawImage(shot.canvas,x,y,W*3,H*3);
    sheet.fillStyle='#bee8f3';sheet.font='bold 23px Microsoft YaHei';
    sheet.fillText(label,x+20,y+36);
    sheet.fillStyle='#414664';sheet.fillRect(x+12,y+H*3-4,W*3-24,2);
    index++;
  }
  function scene(force){
    const ctl=new api.Controller({random:()=>.08}),layer=new FxLayer(),press=new api.hands.HeadPress();
    if(force)layer.preview(force,0);
    const hand=new api.hands.HandMotion();
    return (now,anim,yaw=0,player=null,point=null)=>{
      const target=player?wide:her;
      const rubbing=anim.startsWith('pet')||anim.startsWith('rub');
      const touch=press.update(now,rubbing&&anim==='pet_enjoy'?{zone:'head_m',x:64+8*Math.sin(now/170),y:30}:undefined,false);
      const r=player?player.render(wide,now,point):ctl.render({
        draw:(p,l)=>her.draw({...p,yaw:(p.yaw||0)+yaw*Math.PI/180},l)
      },{now,anim,touch,moods:her.moods,px:data.px,cursor:rubbing?{x:yaw>0?25:55,y:34}:null,
        light:{mode:'off'},bigNativeSize:big,bigLightPad:{x:0,top:0},reducedMotion:false,
        impatience:anim==='pet_annoyed'?.9:0});
      hand.update(now,player?.anchor.kind,false);
      const stamps=hand.layout(r.contacts);
      const c=canvas(W,H),dx=r.dx??0,dy=r.dy??0;
      let x=32,y=29;
      if(player){
        x=Math.round((W-r.bounds.w)/2)-r.bounds.x;
        y=20+Math.round((H-20-r.bounds.h)/2)-r.bounds.y;
      }
      src.putImageData(r.image,0,0);
      api.hands.drawHands(c,stamps,'back',x,y,1);
      c.drawImage(src.canvas,0,0,target.W,target.H,x+dx,y+dy,target.W,target.H);
      api.hands.drawHands(c,stamps,'front',x,y,1);
      const input={...fxInput(now,ctl,player),rubbing};
      // Compare each draw separately. A puff can cross the transparent
      // edge of a blush sprite's rectangle without touching her cheek.
      const snapshots=[c.getImageData(0,0,W,H).data];
      const drawImage=c.drawImage.bind(c);
      c.drawImage=(...args)=>{
        drawImage(...args);
        snapshots.push(c.getImageData(0,0,W,H).data);
      };
      layer.draw(c,data,target,r.image,input,stamps,x,y,1,dx,dy);
      delete c.drawImage;
      if(snapshots.length!==1+layer.marks.length)throw Error('Missing FX draw');
      const seen=new Set();
      for(const [i,m] of layer.marks.entries()){
        const before=snapshots[i],after=snapshots[i+1];
        let changed=0;
        for(let v=m.y;v<m.y+m.h;v++)for(let u=m.x;u<m.x+m.w;u++){
          const sx=x+dx+u,sy=y+dy+v;
          if(sx<0||sx>=W||sy<0||sy>=H){stats.clipped++;continue;}
          const k=(sy*W+sx)*4;
          if(before[k]===after[k]&&before[k+1]===after[k+1]&&before[k+2]===after[k+2])continue;
          changed++;
          const p=target.sample(u,v)?.part;
          if(m.name==='blush'?p!==data.G.face:[data.G.face,data.G.pin,data.G.ahoge].includes(p)){
            stats.overlap++;
            const key=m.name+' '+p+' '+anim;
            stats.detail[key]=(stats.detail[key]||0)+1;
          }
        }
        if(changed)seen.add(m.name);
      }
      if(anim==='pet_annoyed' && yaw && seen.has('puff') &&
          layer.marks.find(m=>m.name==='puff').mirror!==(yaw>0))throw Error('Puff orientation '+yaw);
      return {c,seen};
    };
  }
  const cases=[
    ['exclaim','shocked',125,375],['shock','hiss',62.5,187.5],
    ['anger','hiss',625,1125],['puff','pet_annoyed',312.5,500],
    ['sweat','rub_belly_shy_0',250,875],['blush','rub_ear_shy_0',437.5,875],
    ['flower','pet_enjoy',1812.5,2250],['heart','pet_enjoy',6687.5,7000],
    ['star','dizzy',250,875],['gloom','rub_belly_guard_0',375,875],
    ['question','think',437.5,937.5],['zzz','doze',687.5,1500],
    ['blush','rub_belly_shy_0',625,625],['puff','pet_annoyed',375,375],
  ];
  for(const [i,[name,anim,a,b]] of cases.entries()){
    console.log('FX '+name);
    for(const [j,t] of [a,b].entries()){
      const yaw=i<12?0:j?30:-30;
      const draw=scene(name==='gloom'?name:null);
      draw(0,anim,yaw);
      for(let n=500;n<t;n+=500)draw(n,anim,yaw);
      const {c,seen}=draw(t,anim,yaw);
      if(!seen.has(name))stats.missing.push([name,t,yaw]);
      show((name==='gloom'?'手动 · ':'')+FX_NAMES[name]+'   '+t+' ms'+(yaw?'   '+yaw+'°':''),c);
    }
  }
  for(const [kind,sign] of [['earL',1],['earR',-1]]){
    const draw=scene();
    her.draw({t:0});
    const player=new GrabPlayer(data,findGrab(data,her,kind),0,{x:0,y:0},.36);
    let best=-Infinity,shot;
    for(let i=0;i<25;i++){
      const {c,seen}=draw(i*62.5,'dragged',0,player,{x:sign*86*Math.sin(i*.79),y:0});
      const angle=player.swing.angle*sign;
      if(seen.has('sweat')&&angle>best){best=angle;shot=c;}
    }
    stats.swings.push(best*sign);
    show('拎耳朵  '+Math.round(best*sign)+'°',shot);
  }
  console.log('Petting sequence');
  const draw=scene();
  for(let i=0;i<=184;i++){
    const t=i*62.5,anim=t<7875?'pet_enjoy':t<9250?'pet_annoyed':t<11000?'hiss':'idle';
    const {c,seen}=draw(t,anim);
    const k=[...seen].join('+');
    if(k && stats.sequence.at(-1)!==k)stats.sequence.push(k);
    const frame=canvas(432,486);
    frame.drawImage(c.canvas,24,18,144,162,0,0,432,486);
    frames.push(frame.canvas.toDataURL());
  }
  const reviews=[1,2].map(k=>{
    const c=canvas(W*cols*k,H*rows*k);
    c.drawImage(sheet.canvas,0,0,c.canvas.width,c.canvas.height);
    return c.canvas.toDataURL();
  });
  if(index!==cols*rows)throw Error('FX coverage '+index);
  return {stats,frames,reviews,sheet:sheet.canvas.toDataURL()};
}
