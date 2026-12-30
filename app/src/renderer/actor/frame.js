import { inkFingerGaps } from './wrist-mesh.js';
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
 return{use(o={},t={}){gl.useProgram(p);let k=0;for(const n in t)if(u[n]){gl.activeTexture(gl.TEXTURE0+k);gl.bindTexture(u[n][1]===gl.SAMPLER_2D_ARRAY?gl.TEXTURE_2D_ARRAY:gl.TEXTURE_2D,t[n]);gl.uniform1i(u[n][0],k++)}for(const n in o){const q=u[n];if(!q)continue;const v=o[n];({[gl.FLOAT]:()=>gl.uniform1f(q[0],v),[gl.INT]:()=>gl.uniform1i(q[0],v),[gl.FLOAT_VEC2]:()=>gl.uniform2fv(q[0],v),[gl.FLOAT_VEC3]:()=>gl.uniform3fv(q[0],v),[gl.FLOAT_VEC4]:()=>gl.uniform4fv(q[0],v)})[q[1]]?.()}}}};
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
   u[a.name.replace('[0]','')]=[gl.getUniformLocation(p,a.name),a.type];
  }
 }
};
if(signal)await pause();
const L=actor,LM=await LiveModel(gl,{live:L,mesh,pause:signal && pause},prog,tex),W=LM.CW,H=L.height||144,C=new Uint8Array(W*H*4),N=new Uint8Array(W*H*4),M=new Uint8Array(W*H*4),image=new ImageData(W,H);
check();
if(signal){
  await pause();
  LM.render({t:0,yaw:0},0,true);
  await drain();
}
let maskReady = false, yaw = 0;
const read=(k,a)=>{gl.readBuffer(gl.COLOR_ATTACHMENT0+k);gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,a)};
// Retain only unlit, settled phases. A cached pixel needs one palette index,
// one part and one depth byte. Bound storage independently for each canvas.
const loop=new Map();
const limit=Math.floor(6*1024*1024/(W*H*3+LM.bone.byteLength));
function draw(s,light){
 check();
 yaw=s.yaw||0;
 const key=!s.wrists && !light && !LM.clothMoving && !LM.sleevesRaised && s.loopKey;
 const hit=key && loop.get(key);
 if(hit){
   LM.bone.set(hit.bone);
   for(let i=0,j=0;i<C.length;i+=4){
     C[i]=hit.raster[j++];
     M[i+2]=hit.raster[j++];
     M[i+3]=hit.raster[j++];
   }
   maskReady=true;
   return colorize();
 }
 LM.render({t:0,yaw:0,...s},0,true);
 gl.bindFramebuffer(gl.FRAMEBUFFER,LM.B.o.f);
 read(0,C);
 if(light)read(1,N);
 maskReady=Boolean(light || key || LM.wristGaps);
 if(maskReady)read(2,M);
 if(LM.wristGaps)inkFingerGaps(LM.wristGaps,L,W,C,M);
 gl.readBuffer(gl.COLOR_ATTACHMENT0);
 gl.bindFramebuffer(gl.FRAMEBUFFER,null);
 if(key && limit && !LM.clothMoving){
   if(loop.size>=limit)loop.delete(loop.keys().next().value);
   const raster=new Uint8Array(W*H*3);
   for(let i=0,j=0;i<C.length;i+=4){
     raster[j++]=C[i];
     raster[j++]=M[i+2];
     raster[j++]=M[i+3];
   }
   loop.set(key,{bone:LM.bone.slice(),raster});
 }
 return colorize(light);
};
function colorize(light){
 const o=image.data,d=light&&light.dir,q=d?Math.hypot(...d):1;for(let i=0;i<o.length;i+=4){const c=C[i];if(!c){o[i]=o[i+1]=o[i+2]=o[i+3]=0;continue}let b=0;
  if(light){const m=255-M[i],n=[N[i]/127.5-1,N[i+1]/127.5-1,N[i+2]/127.5-1],w=m===3?.30:.08,k=light.key*Math.max((n[0]*d[0]+n[1]*d[1]+n[2]*d[2])/q+w,0)/(1+w),r=.72+.28*n[1]+.12*n[2]+k/light.ambient;b=m===5?0:r<(m===3?.40:.62)?1:r<(m===1||m===7?1.62:1.36)?0:r<4?2:3}
  const v=L.tones[b][c-1];o[i]=v[0];o[i+1]=v[1];o[i+2]=v[2];o[i+3]=255}
 return image;
}

// Keep the displayed joints and hit mask intact while the GPU writes the next
// frame. Read both attachments in one transfer on the following animation tick.
const pack=gl.PIXEL_PACK_BUFFER;
const pixels=new Uint8Array(C.length+M.length);
const displayed=LM.bone.slice(), next=LM.bone.slice();
let buffer, nextYaw, nextGaps;
function queue(s) {
  check();
  if(!buffer){
    buffer=gl.createBuffer();
    if(!buffer)throw Error('Cannot allocate actor readback');
    gl.bindBuffer(pack,buffer);
    gl.bufferData(pack,pixels.length,gl.STREAM_READ);
    gl.bindBuffer(pack,null);
  }
  // Resolve the first synchronous frame's lazy mask before replacing the FBO.
  if(!maskReady)readMask();
  displayed.set(LM.bone);
  LM.render({t:0,yaw:0,...s},0,true);
  next.set(LM.bone);
  LM.bone.set(displayed);
  nextYaw=s.yaw||0;
 nextGaps=LM.wristGaps;
  gl.bindFramebuffer(gl.FRAMEBUFFER,LM.B.o.f);
  gl.bindBuffer(pack,buffer);
  read(0,0);
  read(2,C.length);
  gl.bindBuffer(pack,null);
  gl.readBuffer(gl.COLOR_ATTACHMENT0);
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  gl.flush();
}
function present() {
  check();
  gl.bindBuffer(pack,buffer);
  gl.getBufferSubData(pack,0,pixels);
  gl.bindBuffer(pack,null);
  C.set(pixels.subarray(0,C.length));
  M.set(pixels.subarray(C.length));
 if(nextGaps)inkFingerGaps(nextGaps,L,W,C,M);
  maskReady=true;
  LM.bone.set(next);
  yaw=nextYaw;
  return colorize();
}
function readMask(){
  gl.bindFramebuffer(gl.FRAMEBUFFER,LM.B.o.f);
  read(2,M);
  gl.readBuffer(gl.COLOR_ATTACHMENT0);
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  maskReady=true;
}
// Picking only needs a readback on pointer down. The mask's A channel
// is the visible part after voting, B is front depth in half-dot units.
function sample(x,y) {
  x = Math.floor(x); y = Math.floor(y);
  const i = 4*(y*W+x);
  if (x<0 || y<0 || x>=W || y>=H || !C[i]) return null;
  if(!maskReady)readMask();
  return { part:M[i+3], depth:(M[i+2]-128)*.5, yaw };
}
signal?.removeEventListener('abort',dispose);
return{W,H,draw,queue,present,dispose,LM,get yaw(){return yaw},sample,moods:LM.MOODS,names:L.names,has:(x,y)=>x>=0&&y>=0&&x<W&&y<H&&C[(y*W+x)*4]>0};
} catch(error){
  dispose();
  throw error;
}
};
