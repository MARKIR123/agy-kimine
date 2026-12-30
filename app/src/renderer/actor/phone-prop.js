// All points are in native rig dots, X toward viewer, Y right, Z up.
// Resolve the case from the two posed cuff bones *after* secondary motion.
const mix=(a,b,t)=>a.map((v,i)=>v+t*(b[i]-v));
const plus=(a,b)=>a.map((v,i)=>v+b[i]);
const radius=1.02;
const halfThickness=.78;

export function phoneGrip(palms,pose) {
  const {reveal,transfer,point,slide,tap}=pose;
  const [left,right]=palms;
  const hand=mix(right,left,transfer);
  const center=plus(hand,[-1.65,7.4*(1-2*transfer),2.25-5.25*(1-reveal)]);
  // Lift the knuckle beside the phone before curling the tip behind the rim.
  const base=plus(right,[0,1.55,1.35]);
  const raised=plus(right,[0,3.4,6.25]);
  const touch=plus(center,[-halfThickness-radius,-4.65,3.05+(slide-.5)*4.8]);
  const joint=mix(base,plus(right,[-.3,2.6,3.45]),point);
  const pad=mix(base,mix(raised,touch,tap),point);
  return {center,left,right,joint,pad,point,transfer,reveal,radius,halfThickness,fade:pose.fade??1};
}

// Analytic rounded case and finger capsules in the same multisampled
// depth/material pass as the skin. Ortho rays use the actor's view angle.
export function phoneRenderer(gl,prog,H,L,W,height,ss,omitCreases) {
  const {G,px,top}=L;
  const id=h=>L.hex.indexOf(h);
  const program=prog(H+`
uniform vec3 uLeft,uRight;
uniform vec2 uH;
void main(){
  vec2 l=vec2(dot(uLeft.yx,vec2(uH.x,-uH.y)),-uLeft.z);
  vec2 r=vec2(dot(uRight.yx,vec2(uH.x,-uH.y)),-uRight.z);
  vec2 p=(l+r)*.5+vec2(${W/2}.,${top/px+11});
  vec2 corner=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);
  gl_Position=vec4((p+corner*(abs(l-r)*.5+vec2(15.,12.)))/vec2(${W/2}.,${height/2}.)-1.,0.,1.);
}`,H+`
uniform vec3 uCenter,uLeft,uRight,uJoint,uPad,uCuffL,uCuffR;
uniform vec2 uH;
uniform vec3 uWeights;
uniform vec2 uFold,uDrape;
uniform float uFade;
layout(location=0)out vec4 oA;
layout(location=1)out vec4 oN;
vec2 pixel;
vec3 normal;
float depth=-100.;
int color=0,part=0;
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
  part=${G.hand};
  color=normal.y<-.45 ? ${id(L.lines.skin[1])} : ${id(L.lines.skin[0])};
}
// Round knuckles and short pads wrapping around the lower corner.
// Shade the two shallow finger creases in the palm's own coordinates.
void fist(vec3 hand,vec3 cuff,float side,float hold){
  vec3 center=project(hand);
  // Align the knuckle contour to whole native dots. This keeps the
  // bottom arc from alternating between a flat edge and a single spike.
  vec2 origin=vec2(0.,${top/px+11});
  center.xy=round(center.xy-origin)+origin;
  vec2 v=pixel-center.xy;
  v.x*=side;
  // Follow the wrist even when the arm points down toward the pocket.
  // Only the sleeve side has lining. The fingertip side stays open.
  vec2 axis=normalize(project(cuff).xy-project(hand).xy);
  vec2 delta=pixel-center.xy;
  float along=dot(delta,axis),across=dot(delta,vec2(-axis.y,axis.x));
  if((side>0.?uDrape.x:uDrape.y)<.5 && along>1.4 && along<5.9 && abs(across)<3.8 && center.z+.8>depth){
    depth=center.z+.8;
    part=${G.cuff};
    normal=vec3(0.,0.,1.);
    color=${id(L.lines.cloth)};
  }
  float d=dot(v,v);
  if(d<9.3){
    float z=sqrt(9.3-d);
    if(center.z+z+1.15>depth){
      depth=center.z+z+1.15;
      normal=normalize(vec3(v.x*side,v.y,z));
      part=${G.hand};
      color=v.y-.3*v.x< -2.15 ? ${id(L.lines.skin[3])} : v.y-.3*v.x< -1. ? ${id(L.lines.skin[1])} : ${id(L.lines.skin[0])};
    }
  }
  if(hold>.05){
    vec3 base=hand+vec3(.5,-side*1.35,0.);
    // Keep the pads two dots over the edge as the cuff settles.
    vec3 tip=hand+vec3(.65,-side*1.5,0.);
    tip.y=mix(tip.y,uCenter.y+side*3.6,hold);
    for(int i=-1;i<=1;i++){
      vec3 off=vec3(0.,0.,float(i)*1.5);
      finger(base+off,tip+off+vec3(0.,abs(float(i))*.45*side,0.),.95);
    }
    float row=floor(v.y);
    float edge=side*(floor(pixel.x)+.5-project(uCenter).x);
    if(${omitCreases?'false':'true'} && hold>.45 && part==${G.hand} && edge>=3.5 && edge<5.5 && (row==0. || row==-2.))
      color=${id(L.lines.skin[3])};
  }
}
void main(){
  // Fade only the case. The wrists keep moving during interruptions.
  bool visible=fract(dot(floor(gl_FragCoord.xy/${ss}.),vec2(.38,.73)))<=uFade;
  pixel=gl_FragCoord.xy/${ss}.-vec2(${W/2}.,${top/px+11});
  pixel.y=-pixel.y;
  vec3 center=project(uCenter);
  float reveal=uWeights.x,transfer=uWeights.y,point=uWeights.z;
  // Intersect the bevel and back in case-local coordinates.
  vec2 p=pixel-center.xy;
  float t=${halfThickness};
  float lateral=clamp((p.x+t*uH.y)/max(.1,uH.x),-5.,5.);
  vec2 local=vec2(lateral,p.y);
  vec2 q=abs(local)-vec2(3.65,5.65);
  float bevel=length(max(q,0.))+min(max(q.x,q.y),0.)-1.35;
  float edge=5.*uH.x+t*abs(uH.y);
  if(visible && reveal>0. && bevel<=0. && abs(p.x)<=edge && p.y>=7.-14.*reveal){
    float back=clamp((lateral*uH.x-p.x)/(abs(uH.y)<.001?.001:uH.y),-t,t);
    if(abs(uH.y)<.001)back=t;
    depth=center.z+back*uH.x+lateral*uH.y;
    part=19;
    normal=normalize(vec3(-uH.y+max(q.x,0.)*sign(local.x),max(q.y,0.)*sign(local.y),uH.x));
    color=bevel>-.95 || back<t-.01 ? ${id('544c8e')} : ${id('29234e')};
    if(distance(local,vec2(-2.5,4.5))<1.1)color=${id('76b2f8')};
  }
  if(uFold.x>.5)fist(uLeft,uCuffL,1.,smoothstep(0.,.8,transfer));
  if(uFold.y>.5){
    fist(uRight,uCuffR,-1.,smoothstep(.05,.6,reveal)*(1.-smoothstep(0.,.55,point)));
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
  return (grip,uH,uFold,[uCuffL,uCuffR],uDrape)=>{
    const {center,left,right,joint,pad,reveal,transfer,point}=grip;
    program.use({uDrape,uCenter:center,uH,uFold,uCuffL,uCuffR,uLeft:left,uRight:right,uJoint:joint,uPad:pad,
      uWeights:[reveal,transfer,point],uFade:grip.fade});
    gl.drawArrays(gl.TRIANGLES,0,3);
  };
}
