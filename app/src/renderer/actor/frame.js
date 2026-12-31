/* An actor as plain pictures: one call gives her as RGBA dots on clear ground, for any program that draws 2D pixels itself.
   Needs live.js before it. const f=await ActorFrame(actor); const image=f.draw({yaw:0,t:0});  -> ImageData, 128 x 144 dots, one dot = one pixel.
   s: the pose of live.js (t, stride, walk, run, wave, air, crouch, look, side, back, flare, turns, yaw, eye, mood). s.yaw 0 looks at the viewer, positive turns her to the viewer's right.
   light (optional): {ambient:.6, key:.5, dir:[right, up, toward the viewer]}. Light only chooses one of the four tones of a colour, it never mixes a new one. */
window.ActorFrame=async (actor, size, {signal,mesh}={})=>{
// Preserve the native coordinate system, adding symmetric space for rolls.
if (size) actor = { ...actor, width: size.width, height: size.height,
  top: actor.top + (size.height-144)*actor.px/2 };

signal?.throwIfAborted();
const cv=document.createElement('canvas'),gl=cv.getContext('webgl2',{antialias:false});
if(!gl)throw Error('ActorFrame needs WebGL 2');
const release=gl.getExtension('WEBGL_lose_context');
function dispose(){
  signal?.removeEventListener('abort',dispose);
  if(!gl.isContextLost())release?.loseContext();
}
signal?.addEventListener('abort',dispose,{once:true});
try {
if(!gl.getExtension('EXT_color_buffer_float'))throw Error('ActorFrame needs float pictures');
const check=()=>{
  signal?.throwIfAborted();
  if(gl.isContextLost())throw Error('Lost WebGL context');
};
const pause=async()=>{
  await new Promise(resolve=>setTimeout(resolve,5));
  check();
};
// Flush without waiting for driver compilation in readPixels. On some
// adapters the first real draw is more expensive than linking all programs.
async function drain(){
  const fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
  if(!fence)throw Error('Cannot fence WebGL commands');
  gl.flush();
  try {
    for(;;){
      await pause();
      const status=gl.clientWaitSync(fence,0,0);
      if(status===gl.WAIT_FAILED)throw Error('Cannot finish WebGL warmup');
      if(status!==gl.TIMEOUT_EXPIRED)return;
    }
  } finally {
    gl.deleteSync(fence);
  }
}
const VS=`#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}`;
const tex=()=>{const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);for(const[k,v]of[[gl.TEXTURE_MIN_FILTER,gl.NEAREST],[gl.TEXTURE_MAG_FILTER,gl.NEAREST],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,k,v);return t};
// Queue all links before inspecting any shader or uniform. Asking for
// COMPILE_STATUS here serializes the GPU process and renderer.
const pending=[];
const parallel=gl.getExtension('KHR_parallel_shader_compile');
const prog=(v,f)=>{
 const p=gl.createProgram(),u={};
 for(const [t,s] of [[gl.VERTEX_SHADER,v||VS],[gl.FRAGMENT_SHADER,f]]){
  const h=gl.createShader(t);
  gl.shaderSource(h,s);
  gl.compileShader(h);
  gl.attachShader(p,h);
  gl.deleteShader(h);
 }
 gl.linkProgram(p);
 pending.push([p,u]);
 return {use(values={},textures={}){
   gl.useProgram(p);
   let unit=0;
   for(const name in textures){
     const q=u[name];
     if(!q)continue;
     gl.activeTexture(gl.TEXTURE0+unit);
     gl.bindTexture(q.type===gl.SAMPLER_2D_ARRAY?gl.TEXTURE_2D_ARRAY:gl.TEXTURE_2D,textures[name]);
     if(q.last!==unit)gl.uniform1i(q.location,q.last=unit);
     unit++;
   }
   for(const name in values){
     const q=u[name];
     if(!q)continue;
     const value=values[name];
     // The bone palette changes in place. Small vectors are copied so
     // callers can also reuse their storage between draws.
     if(q.size>1){gl.uniform4fv(q.location,value);continue}
     if(q.type===gl.FLOAT || q.type===gl.INT){
       if(q.last===value)continue;
       q.last=value;
       if(q.type===gl.FLOAT)gl.uniform1f(q.location,value);
       else gl.uniform1i(q.location,value);
     }else{
       const a=q.vector;
       if(a[0]===value[0] && a[1]===value[1] && a[2]===value[2] && a[3]===value[3])continue;
       a[0]=value[0];a[1]=value[1];a[2]=value[2];a[3]=value[3];
       if(q.type===gl.FLOAT_VEC2)gl.uniform2fv(q.location,value);
       else if(q.type===gl.FLOAT_VEC3)gl.uniform3fv(q.location,value);
       else gl.uniform4fv(q.location,value);
     }
   }
 }};
};
prog.ready=async()=>{
 check();
 if(parallel){
  gl.flush();
  while(pending.some(([p])=>!gl.getProgramParameter(p,parallel.COMPLETION_STATUS_KHR)))await pause();
 }else{
  await drain();
 }
 for(const [p,u] of pending){
  if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error('Link: '+gl.getProgramInfoLog(p));
  const count=gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);
  for(let i=0;i<count;i++){
   const a=gl.getActiveUniform(p,i);
   u[a.name.replace('[0]','')]={location:gl.getUniformLocation(p,a.name),type:a.type,size:a.size,vector:[]};
  }
 }
};
if(signal)await pause();
const L=actor,LM=await LiveModel(gl,{live:L,mesh,packPicking:true,pause:signal && pause},prog,tex),W=LM.CW,H=L.height||144,C=new Uint8Array(W*H*4),N=new Uint8Array(W*H*4),image=new ImageData(W,H);
check();
if(signal){
  await pause();
  LM.render({t:0,yaw:0},0,true);
  await drain();
}
// C stores palette index, depth, part and material in one readback.
let yaw = 0;
const read=(k,a)=>{gl.readBuffer(gl.COLOR_ATTACHMENT0+k);gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,a)};
// Retain only unlit, settled phases. A cached pixel needs one palette index,
// one part and one depth byte. Bound storage independently for each canvas.
const loop=new Map();
const limit=Math.floor(6*1024*1024/(W*H*3+LM.bone.byteLength));
function draw(s,light){
 check();
 yaw=s.yaw||0;
 const key=s.loopKey && !s.wrists && !light && !LM.clothMoving && !LM.sleevesRaised ? s.loopKey : undefined;
 const hit=key && loop.get(key);
 if(hit){
   LM.bone.set(hit.bone);
   for(let i=0,j=0;i<C.length;i+=4){
     C[i]=hit.raster[j++];
     rgba[i/4]=palette[C[i]];
     C[i+1]=hit.raster[j++];
     C[i+2]=hit.raster[j++];
   }
   return image;
 }
 LM.render({t:0,yaw:0,...s},0,true);
 gl.bindFramebuffer(gl.FRAMEBUFFER,LM.B.o.f);
 read(0,C);
 if(light)read(1,N);
 gl.readBuffer(gl.COLOR_ATTACHMENT0);
 gl.bindFramebuffer(gl.FRAMEBUFFER,null);
 if(key && limit && !LM.clothMoving){
   if(loop.size>=limit)loop.delete(loop.keys().next().value);
   const raster=new Uint8Array(W*H*3);
   for(let i=0,j=0;i<C.length;i+=4){
     raster[j++]=C[i];
     raster[j++]=C[i+1];
     raster[j++]=C[i+2];
   }
   loop.set(key,{bone:LM.bone.slice(),raster});
 }
 return colorize(light);
};
// The unlit path is one palette lookup per pixel, including transparent
// pixels. Build the lookup using the same byte order as ImageData.
const rgba=new Uint32Array(image.data.buffer);
const palette=new Uint32Array(256);
const bytes=new Uint8Array(palette.buffer);
L.tones[0].forEach(([r,g,b],i)=>bytes.set([r,g,b,255],4*(i+1)));
function colorize(light){
 if(!light){
   for(let i=0;i<rgba.length;i++)rgba[i]=palette[C[4*i]];
   return image;
 }
 const o=image.data,d=light.dir,q=Math.hypot(...d);
 for(let i=0;i<o.length;i+=4){
   const c=C[i];
   if(!c){rgba[i/4]=0;continue}
   const m=255-C[i+3],x=N[i]/127.5-1,y=N[i+1]/127.5-1,z=N[i+2]/127.5-1;
   const w=m===3?.30:.08,k=light.key*Math.max((x*d[0]+y*d[1]+z*d[2])/q+w,0)/(1+w);
   const r=.72+.28*y+.12*z+k/light.ambient;
   const b=m===5?0:r<(m===3?.40:.62)?1:r<(m===1||m===7?1.62:1.36)?0:r<4?2:3;
   const v=L.tones[b][c-1];
   o[i]=v[0];o[i+1]=v[1];o[i+2]=v[2];o[i+3]=255;
 }
 return image;
}

// Keep the displayed joints and hit mask intact while the GPU writes the next
// frame. Transfer the packed pixels on the following animation tick.
const pack=gl.PIXEL_PACK_BUFFER;
const displayed=LM.bone.slice(), next=LM.bone.slice();
let buffer, nextYaw;
function queue(s) {
  check();
  if(!buffer){
    buffer=gl.createBuffer();
    if(!buffer)throw Error('Cannot allocate actor readback');
    gl.bindBuffer(pack,buffer);
    gl.bufferData(pack,C.length,gl.STREAM_READ);
    gl.bindBuffer(pack,null);
  }
  displayed.set(LM.bone);
  LM.render({t:0,yaw:0,...s},0,true);
  next.set(LM.bone);
  LM.bone.set(displayed);
  nextYaw=s.yaw||0;
  gl.bindFramebuffer(gl.FRAMEBUFFER,LM.B.o.f);
  gl.bindBuffer(pack,buffer);
  read(0,0);
  gl.bindBuffer(pack,null);
  gl.readBuffer(gl.COLOR_ATTACHMENT0);
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  gl.flush();
}
function present() {
  check();
  gl.bindBuffer(pack,buffer);
  gl.getBufferSubData(pack,0,C);
  gl.bindBuffer(pack,null);
  LM.bone.set(next);
  yaw=nextYaw;
  return colorize();
}
// Front depth is encoded in half-dot units around 128.
function sample(x,y) {
  x = Math.floor(x); y = Math.floor(y);
  const i = 4*(y*W+x);
  if (x<0 || y<0 || x>=W || y>=H || !C[i]) return null;
  return { part:C[i+2], depth:(C[i+1]-128)*.5, yaw };
}
signal?.removeEventListener('abort',dispose);
return{W,H,draw,queue,present,dispose,LM,get yaw(){return yaw},sample,moods:LM.MOODS,names:L.names,has:(x,y)=>x>=0&&y>=0&&x<W&&y<H&&C[(y*W+x)*4]>0};
} catch(error){
  dispose();
  throw error;
}
};
