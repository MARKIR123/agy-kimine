/* An actor as plain pictures: one call gives her as RGBA dots on clear ground, for any program that draws 2D pixels itself.
   Needs live.js before it. const f=await ActorFrame(actor); const image=f.draw({yaw:0,t:0});  -> ImageData, 128 x 144 dots, one dot = one pixel.
   s: the pose of live.js (t, stride, walk, run, wave, air, crouch, look, side, back, flare, turns, yaw, eye, mood). s.yaw 0 looks at the viewer, positive turns her to the viewer's right.
   light (optional): {ambient:.6, key:.5, dir:[right, up, toward the viewer]}. Light only chooses one of the four tones of a colour, it never mixes a new one. */
window.ActorFrame=async (actor, size)=>{
// Preserve the native coordinate system, adding symmetric space for rolls.
if (size) actor = { ...actor, width: size.width, height: size.height,
  top: actor.top + (size.height-144)*actor.px/2 };

const cv=document.createElement('canvas'),gl=cv.getContext('webgl2',{antialias:false});if(!gl||!gl.getExtension('EXT_color_buffer_float'))throw Error('ActorFrame needs WebGL 2 with float pictures');
const VS=`#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}`;
const tex=()=>{const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);for(const[k,v]of[[gl.TEXTURE_MIN_FILTER,gl.NEAREST],[gl.TEXTURE_MAG_FILTER,gl.NEAREST],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,k,v);return t};
const prog=(v,f)=>{const p=gl.createProgram();for(const[t,s]of[[gl.VERTEX_SHADER,v||VS],[gl.FRAGMENT_SHADER,f]]){const h=gl.createShader(t);gl.shaderSource(h,s);gl.compileShader(h);if(!gl.getShaderParameter(h,gl.COMPILE_STATUS))throw Error('Shader: '+gl.getShaderInfoLog(h));gl.attachShader(p,h)}gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error('Link: '+gl.getProgramInfoLog(p));
 const u={};for(let i=0;i<gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);i++){const a=gl.getActiveUniform(p,i);u[a.name.replace('[0]','')]=[gl.getUniformLocation(p,a.name),a.type]}
 return{use(o={},t={}){gl.useProgram(p);let k=0;for(const n in t)if(u[n]){gl.activeTexture(gl.TEXTURE0+k);gl.bindTexture(u[n][1]===gl.SAMPLER_2D_ARRAY?gl.TEXTURE_2D_ARRAY:gl.TEXTURE_2D,t[n]);gl.uniform1i(u[n][0],k++)}for(const n in o){const q=u[n];if(!q)continue;const v=o[n];({[gl.FLOAT]:()=>gl.uniform1f(q[0],v),[gl.INT]:()=>gl.uniform1i(q[0],v),[gl.FLOAT_VEC2]:()=>gl.uniform2fv(q[0],v),[gl.FLOAT_VEC3]:()=>gl.uniform3fv(q[0],v),[gl.FLOAT_VEC4]:()=>gl.uniform4fv(q[0],v)})[q[1]]?.()}}}};
const L=actor,LM=await LiveModel(gl,{live:L},prog,tex),W=LM.CW,H=L.height||144,C=new Uint8Array(W*H*4),N=new Uint8Array(W*H*4),M=new Uint8Array(W*H*4),image=new ImageData(W,H);
let maskReady = false, yaw = 0;
const read=(k,a)=>{gl.readBuffer(gl.COLOR_ATTACHMENT0+k);gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,a)};
const draw=(s,light)=>{yaw = s.yaw || 0; maskReady = Boolean(light); LM.render({t:0,yaw:0,...s},0,true);gl.bindFramebuffer(gl.FRAMEBUFFER,LM.B.o.f);read(0,C);if(light){read(1,N);read(2,M)}gl.readBuffer(gl.COLOR_ATTACHMENT0);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
 const o=image.data,d=light&&light.dir,q=d?Math.hypot(...d):1;for(let i=0;i<o.length;i+=4){const c=C[i];if(!c){o[i]=o[i+1]=o[i+2]=o[i+3]=0;continue}let b=0;
  if(light){const m=255-M[i],n=[N[i]/127.5-1,N[i+1]/127.5-1,N[i+2]/127.5-1],w=m===3?.30:.08,k=light.key*Math.max((n[0]*d[0]+n[1]*d[1]+n[2]*d[2])/q+w,0)/(1+w),r=.72+.28*n[1]+.12*n[2]+k/light.ambient;b=m===5?0:r<(m===3?.40:.62)?1:r<(m===1||m===7?1.62:1.36)?0:r<4?2:3}
  const v=L.tones[b][c-1];o[i]=v[0];o[i+1]=v[1];o[i+2]=v[2];o[i+3]=255}
 return image};
// Picking only needs a readback on pointer down. The mask's A channel
// is the visible part after voting, B is front depth in half-dot units.
function sample(x,y) {
  x = Math.floor(x); y = Math.floor(y);
  const i = 4*(y*W+x);
  if (x<0 || y<0 || x>=W || y>=H || !C[i]) return null;
  if (!maskReady) {
    gl.bindFramebuffer(gl.FRAMEBUFFER,LM.B.o.f);
    read(2,M);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    maskReady = true;
  }
  return { part:M[i+3], depth:(M[i+2]-128)*.5, yaw };
}
return{W,H,draw,LM,get yaw(){return yaw},sample,moods:LM.MOODS,names:L.names,has:(x,y)=>x>=0&&y>=0&&x<W&&y<H&&C[(y*W+x)*4]>0}};
