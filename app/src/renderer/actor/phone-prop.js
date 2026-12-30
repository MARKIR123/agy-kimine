// All points are in native rig dots, X toward viewer, Y right, Z up.
// Resolve the case from the two posed cuff bones *after* secondary motion.
const mix=(a,b,t)=>a.map((v,i)=>v+t*(b[i]-v));
const plus=(a,b)=>a.map((v,i)=>v+b[i]);
const radius=1.55;
const halfThickness=.78;

export function phoneGrip(palms,pose) {
  const {reveal,transfer,point,slide,tap}=pose;
  const [left,right]=palms;
  const hand=mix(right,left,transfer);
  const center=plus(hand,[-1.65,6.85*(1-2*transfer),2-4*(1-reveal)]);
  // Screen faces away from the camera. The distal phalanx curls around
  // the edge before the pad descends to the glass, never onto the back.
  const goal=plus(center,[-halfThickness-radius-(1-tap)*2.1,-2.3,-1.9+slide*6.6]);
  const hinge=plus(center,[-halfThickness-radius-1.45,-5.8,goal[2]-center[2]+.45]);
  // Round the left edge in depth before reaching across the hidden screen.
  const joint=mix(right,hinge,Math.min(1,point*2));
  const pad=mix(joint,goal,Math.max(0,point*2-1));
  return {center,left,right,joint,pad,point,transfer,reveal,radius,halfThickness,fade:pose.fade??1};
}

// Analytic rounded case and finger capsules in the same multisampled
// depth/material pass as the skin. Ortho rays use the actor's view angle.
export function phoneRenderer(gl,prog,H,L,W,height,ss) {
  const {G,px,top}=L;
  const id=h=>L.hex.indexOf(h);
  const program=prog(H+`
uniform vec3 uCenter;
uniform vec2 uH;
void main(){
  vec2 p=vec2(dot(uCenter.yx,vec2(uH.x,-uH.y))+${W/2}.,${top/px+11}-uCenter.z);
  vec2 corner=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);
  gl_Position=vec4((p+corner*vec2(18.,11.))/vec2(${W/2}.,${height/2}.)-1.,0.,1.);
}`,H+`
uniform vec3 uCenter,uLeft,uRight,uJoint,uPad;
uniform vec2 uH;
uniform vec3 uWeights;
uniform float uFade;
layout(location=0)out vec4 oA;
layout(location=1)out vec4 oN;
vec2 pixel;
vec3 normal;
float depth=-100.;
int color,part;
vec3 project(vec3 p){
  return vec3(p.y*uH.x-p.x*uH.y,p.z,p.x*uH.x+p.y*uH.y);
}
void finger(vec3 a,vec3 b,float r){
  a=project(a); b=project(b);
  vec3 v=b-a;
  vec3 c=a+v*clamp(dot(pixel-a.xy,v.xy)/max(.001,dot(v.xy,v.xy)),0.,1.);
  vec2 p=pixel-c.xy;
  float q=r*r-dot(p,p);
  if(q<0. || c.z+sqrt(q)<=depth)return;
  depth=c.z+sqrt(q); normal=normalize(vec3(p,sqrt(q)));
  part=${G.hand}; color=${id(L.lines.skin[0])};
}
void main(){
  // Interruptions dissolve into the current hand over a few frames.
  if(uFade<1. && fract(dot(floor(gl_FragCoord.xy/${ss}.),vec2(.38,.73)))>uFade)discard;
  pixel=gl_FragCoord.xy/${ss}.-vec2(${W/2}.,${top/px+11});
  pixel.y=-pixel.y;
  vec3 center=project(uCenter);
  float reveal=uWeights.x,transfer=uWeights.y,point=uWeights.z;
  // Intersect the bevel and back in case-local coordinates.
  vec2 p=pixel-center.xy;
  float t=${halfThickness};
  float lateral=clamp((p.x+t*uH.y)/max(.1,uH.x),-4.,4.);
  vec2 local=vec2(lateral,p.y);
  vec2 q=abs(local)-vec2(2.65,4.65);
  float bevel=length(max(q,0.))+min(max(q.x,q.y),0.)-1.35;
  float edge=4.*uH.x+t*abs(uH.y);
  if(bevel<=0. && abs(p.x)<=edge && p.y>=6.-12.*reveal){
    float back=clamp((lateral*uH.x-p.x)/(abs(uH.y)<.001?.001:uH.y),-t,t);
    if(abs(uH.y)<.001)back=t;
    depth=center.z+back*uH.x+lateral*uH.y;
    part=19;
    normal=normalize(vec3(-uH.y+max(q.x,0.)*sign(local.x),max(q.y,0.)*sign(local.y),uH.x));
    color=bevel>-.65 || back<t-.01 ? ${id(L.lines.ink)} : local.y>4.6 ? ${id(L.lines.cloth)} : ${id('29234e')};
    if(distance(local,vec2(-2.,3.95))<1.1)color=${id('76b2f8')};
  }
  if(reveal>.08){
    // Knuckles close over the two lower corners. Keep the middle of the
    // back clear and disengage the index hand before a tap.
    float l=clamp(transfer*2.,0.,1.);
    float r=1.-point;
    if(l>.04)finger(uLeft+vec3(1.,0.,0.),mix(uLeft,uCenter+vec3(2.25,3.,-2.3),l),1.45*l);
    if(r>.04)finger(uRight+vec3(1.,0.,0.),mix(uRight,uCenter+vec3(2.25,-3.,-2.3),r),1.45*r);
    if(point>.02){
      finger(uRight,uJoint,${radius});
      finger(uJoint,uPad,${radius});
    }
  }
  if(depth< -99.)discard;
  gl_FragDepth=.5-.3*depth*${px};
  oA=vec4(float(color+1)/255.,float(part)/255.,0.,1.);
  oN=vec4(normal,depth*${px});
}`);
  return (grip,uH)=>{
    const {center,left,right,joint,pad,reveal,transfer,point}=grip;
    program.use({uCenter:center,uH,uLeft:left,uRight:right,uJoint:joint,uPad:pad,
      uWeights:[reveal,transfer,point],uFade:grip.fade});
    gl.drawArrays(gl.TRIANGLES,0,3);
  };
}
