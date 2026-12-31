// Run from app/ after building preview-full.html. Exercise the live WebGL
// renderer and the actual foreground glove sprite at native resolution.
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
if(!process.versions.electron){
  const tmp=fs.mkdtempDisposableSync(path.join(os.tmpdir(),'grab-hands-'));
  try{
    require('node:child_process').execFileSync(require('electron'),
      [__filename,tmp.path,'--user-data-dir='+tmp.path],{stdio:'inherit',windowsHide:true,timeout:180000});
  }finally{tmp.remove()}
  return;
}
const {app,BrowserWindow}=require('electron');
app.setPath('userData',process.argv[2]);

async function verify(){
  await ready;
  S.pause=true;
  Math.random=()=>.5;
  const {GrabPlayer,findGrab}=api.grab;
  const {HandMotion,drawHands,loadHands}=api.hands;
  await loadHands();
  const {names,heads,px,top,G}=data;
  const zero={x:0,y:0};
  const distance=(a,b)=>Math.hypot(...a.map((v,j)=>v-b[j]));
  const at=(name,v)=>{
    const j=names.indexOf(name),bind=v||heads[j].map(x=>x/px),m=wide.LM.bone;
    const p=[0,4,8].map(i=>m[12*j+i+3]/px+bind.reduce((a,x,k)=>a+x*m[12*j+i+k],0));
    return [wide.W/2+p[1],(wide.H-144)/2+11+top/px-p[2],p[0]];
  };
  const armLength=s=>{
    const a=at('arm'+s),b=at('fore'+s),c=at('fore'+s,[7.45,s==='L'?44:-44,31]);
    return distance(a,b)+distance(b,c);
  };
  const canvas=(width,height)=>Object.assign(document.createElement('canvas'),{width,height});
  const glove=canvas(wide.W,wide.H).getContext('2d',{willReadFrequently:true});
  const stats={frames:0,maxLength:0,maxDistance:0,minOverlap:999,minAngle:90,maxAngle:0,worstRise:100,minHand:100};

  // Picking the moving fist must reuse the colour readback.
  const proto=WebGL2RenderingContext.prototype,read=proto.readPixels;
  let reads=0;
  proto.readPixels=function(...args){reads++;return read.apply(this,args)};
  her.draw({t:0});
  for(const kind of ['handL','handR','earL','earR','ahoge','waist']){
    const anchor=findGrab(data,her,kind),player=new GrabPlayer(data,anchor,0,zero,.5);
    const hands=new HandMotion(),s=kind.at(-1),sign=s==='L'?1:-1;
    wide.LM.collision.reset();
    const hand=kind.startsWith('hand');
    for(let i=0;i<=(hand?300:90);i++){
      const ms=i*1000/60,shake=Math.max(0,ms/1000-1);
      const point={x:sign*65*Math.sin(shake*4*Math.PI),y:-80*Math.min(1,ms/500)+12*Math.sin(shake*6*Math.PI)};
      hands.update(ms,kind,false);
      reads=0;
      const r=player.render(wide,ms,point);
      if(reads>1)throw Error(`${kind} frame ${i} used ${reads} readbacks`);
      const stamps=hands.layout(r.contacts);
      stats.frames++;
      stats.maxLength=Math.max(stats.maxLength,armLength('L'),armLength('R'));
      if(!hand)continue;
      const b=at('fore'+s),p=at('fore'+s,[7.45,sign*44,31]);
      const roll=sign*player.swing.angle;
      if(i>=30){
        stats.maxAngle=Math.max(stats.maxAngle,roll);
        stats.minAngle=Math.min(stats.minAngle,roll);
        stats.worstRise=Math.min(stats.worstRise,b[1]-p[1]);
      }
      if(ms>=api.hands.slideMs){
        // Use the full rendered hand material independently of the pin.
        const h=stamps[0],x=h.x-r.dx,y=h.y-r.dy;
        glove.clearRect(0,0,wide.W,wide.H);
        drawHands(glove,stamps,'front',-r.dx,-r.dy,1);
        const l=Math.floor(p[0])-10,t=Math.floor(p[1])-10;
        const ink=glove.getImageData(l,t,21,21).data;
        let n=0,sx=0,sy=0,overlap=0;
        for(let u=0;u<21;u++)for(let v=0;v<21;v++){
          if(wide.sample(l+u,t+v)?.part!==G.hand)continue;
          sx+=l+u+.5;sy+=t+v+.5;n++;
          if(ink[(v*21+u)*4+3])overlap++;
        }
        const error=n?Math.hypot(Math.round(x)-sx/n,Math.round(y)-sy/n):99;
        stats.maxDistance=Math.max(error,stats.maxDistance);
        stats.minOverlap=Math.min(overlap,stats.minOverlap);
        stats.minHand=Math.min(n,stats.minHand);
        if(!(error<1 && overlap>=8 && n>=24))throw Error(`${kind} frame ${i}: ${error} dots from ${n} hand pixels, overlaps ${overlap}`);
      }
      if(i===300){
        const before=[stamps[0].x-r.dx,stamps[0].y-r.dy];
        const shift=player.release(ms);
        hands.shift(shift);hands.update(ms,undefined,false);
        const release=player.render(wide,ms,point);
        const [h]=hands.layout(release.contacts);
        if(distance(before,[h.x-release.dx,h.y-release.dy])>1e-5)throw Error('glove moved on release');
        if(wide.sample(before[0],before[1])?.part!==G.hand)throw Error('lost fist at release');
        hands.update(ms+101,undefined,false);
        if(hands.visible || !player.swing.dizzy)throw Error('release or shake missing');
      }
    }
  }
  proto.readPixels=read;
  wide.queue=undefined;
  stats.minFist=Infinity;
  for(const pose of ['curl','side','prone']){
    const stage=new api.SleepStage(data,wide,bedLayer);
    stage.jump('waking',pose);
    wide.LM.collision.reset();
    for(let i=0;i<=119;i++){
      if(i)stage.advance(1000/24);
      const {image}=stage.draw(zero,false);
      stats.maxLength=Math.max(stats.maxLength,armLength('L'),armLength('R'));
      if(i!==61 && i!==83)continue;
      for(const s of ['L','R']){
        const sign=s==='L'?1:-1;
        const [x,y]=at('fore'+s,[7.45,sign*44,31]);
        const [ex]=at('fore'+s);
        const xs=[],ys=[];
        for(let j=Math.floor(y)-9;j<=y+9;j++)for(let k=Math.floor(x)-9;k<=x+9;k++){
          if(wide.sample(k,j)?.part!==G.hand)continue;
          // Measure the visible skin, excluding the dark outline.
          const pixel=4*(j*wide.W+k);
          if(image.data[pixel]>160){xs.push(k);ys.push(j);}
        }
        const span=v=>Math.max(...v)-Math.min(...v)+1;
        const size=span(xs);
        if(!(sign*(x-ex)>8 && size>=6 && span(ys)>=5))throw Error(`${pose} frame ${i}: fist ${s} ${size}x${span(ys)}`);
        stats.minFist=Math.min(stats.minFist,size);
      }
    }
  }
  if(!(stats.maxLength<=35 && stats.worstRise>0 && stats.minAngle<0 && stats.maxAngle>45)){
    throw Error(JSON.stringify(stats));
  }
  return stats;
}
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});
  await win.loadFile(path.resolve('../art/source/actor-live/preview-full.html'),{query:{capture:'1'}});
  console.log(await win.webContents.executeJavaScript('('+verify.toString()+')()'));
  app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});
