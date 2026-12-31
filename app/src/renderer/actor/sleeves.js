// Use complementary samples of the same 4x4 pixel footprint in the mesh
// and cloth passes. Neither pass changes the palette or adds alpha.
export const sleeveSample=`
float sleeveSample(){
  ivec2 p=ivec2(gl_FragCoord.xy)&3;
  const int order[16]=int[16](0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5);
  return (float(order[p.y*4+p.x])+.5)/16.;
}
`;

// Elbow and cuff pivots come from the final posed arm, including collision
// corrections. Keep the turn-up in native dots: inheriting the
// upper arm's scale here would stretch the opening across the knuckles.
export function sleeveRenderer(gl,prog,H,L,width,height,ss) {
  const {G,px,top,lines}=L;
  const id=h=>L.hex.indexOf(h);
  const white=id(lines.skin_shade);
  const program=prog(H+`
uniform vec3 uElbow,uWrist;
void main(){
  vec2 p=(uElbow.xy+uWrist.xy)*.5+vec2(${width/2}.,${top/px+11});
  vec2 corner=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);
  gl_Position=vec4((p+corner*(abs(uElbow.xy-uWrist.xy)*.5+12.))/vec2(${width/2}.,${height/2}.)-1.,0.,1.);
}`,H+`
uniform vec3 uElbow,uWrist;
uniform float uSide,uFloor,uStretch,uFolded;
uniform vec3 uFall;
uniform sampler2D uEyes;
${sleeveSample}
layout(location=0)out vec4 oA;
layout(location=1)out vec4 oN;
void main(){
  float sampleId=sleeveSample();
  if(sampleId>=uFall.x)discard;
  vec2 origin=vec2(${width/2}.,${top/px+11});
  vec2 pixel=gl_FragCoord.xy/${ss}.-origin;
  if(-pixel.y<uFloor)discard;
  vec2 limb=uWrist.xy-uElbow.xy;
  float span=max(.01,length(limb));
  vec2 axis=span>.02?limb/span:vec2(uSide,0.);
  vec2 crossAxis=vec2(-axis.y,axis.x);
  float along=dot(pixel-uElbow.xy,axis);
  float t=clamp(along/span,0.,1.);
  float z=mix(uElbow.z,uWrist.z,t);
  float depth;
  vec3 normal;
  int part,color;
  // The upper seam stays taut. Horizontal arms carry the full weight
  // across the seam. A vertical arm gathers fabric toward the elbow.
  float rise=uFall.y;
  vec2 normalOut=crossAxis*uSide;
  float side=2.*smoothstep(-.03,.03,normalOut.y)-1.;
  float y=dot(pixel-uElbow.xy,normalOut);
  float gravity=mix(normalOut.y,1.,smoothstep(.84,.995,rise));
  float slide=.22+.77*rise;
  float end=max(.4,span+.86-slide+uFall.z);
  float t1=clamp(along/max(end,.1),0.,1.);
  float belly=sin(3.14159*t1);
  float freeEdge=smoothstep(-4.,8.,along);
  float hang=.74;
  float mid=gravity*hang*(.54+.46*freeEdge+.18*belly);
  float size=mix(4.96,5.24,freeEdge)+hang*(.33+.51*freeEdge+.47*belly);
  float offset=y-mid;
  // Taper only an outward, nearly level forearm. Keep the lower
  // corner of the cuff about two dots farther out than the upper.
  float level=smoothstep(.5,.9,axis.x*uSide)*(1.-smoothstep(.18,.54,abs(axis.y)));
  if(uStretch>.5){
    // Weight gathers below the wrist as the forearm lifts.
    offset-=gravity*rise*(.9*belly+.65*(1.-t1));
    size-=rise*1.8*(1.-smoothstep(0.,.89,t1));
  }
  offset-=level*.38*belly;
  size-=level*1.68*(1.-smoothstep(0.,.89,t1));
  float slope=mix(gravity*.108,-.17-axis.y,level);
  if(uStretch>.5)slope-=.18*rise;
  float edge=along-end+slope*y+.008*y*y;
  float acrossEdge=abs(offset)+max(0.,edge+1.35)*.66;
  float cap=min(along,0.);
  float h=size*size-acrossEdge*acrossEdge-cap*cap;
  if(h<=0. || edge>0.){
    // Bridge the rolled cuff to the original chin and phone grips.
    if(uFolded<.5)discard;
    float across=dot(pixel-uElbow.xy,crossAxis);
    float toward=1.-smoothstep(8.,12.,span);
    float wristRadius=mix(3.62,3.02,toward)-.85*smoothstep(.2,1.6,along-span);
    if(along<end-1. || along>span+1.6+max(0.,uFall.z) || abs(across)>wristRadius)discard;
    float zSkin=sqrt(max(0.,13.1-across*across));
    normal=normalize(vec3(crossAxis*across,zSkin));
    depth=uWrist.z+zSkin+.28;
    color=zSkin<1.65 ? ${id(lines.skin[3])} : zSkin<2.4 ? ${id(lines.skin[1])} : ${id(lines.skin[0])};
    part=${G.hand};
  }else{
    float n=sqrt(h);
    normal=normalize(vec3(normalOut*offset+axis*cap,n));
    depth=z+.72*n+1.5;
    part=${G.top};
    float fold=abs(along-1.2-.45*y*side);
    float shade=normal.y+.26*abs(normal.x);
    color=shade>.90 ? ${L.shi[L.shi[white]]} :
       shade>.5 || (fold<.9 && y*side>0. && y*side<6.5) ? ${L.shi[white]} : ${white};
    if(edge> -4.6){
      part=${G.cuff};
      color=edge> -3.25 ? ${id(lines.cloth)} : ${id(lines.gold[0])};
    }
    // The hair sits in front of the shoulder. Protect the face texture
    // even when a foreshortened forearm swings toward the camera.
    if(texelFetch(uEyes,ivec2(gl_FragCoord.xy/${ss}.),0).r>0.)discard;
  }
  gl_FragDepth=.5-.3*depth*${px};
  oA=vec4(float(color+1)/255.,float(part)/255.,0.,1.);
  oN=vec4(normal,depth*${px});
}`);
  const names=['foreL','foreR'],heads=names.map(name=>L.heads[L.names.indexOf(name)]);
  const elbow=[],uElbow=[],uWrist=[],uFall=[];
  function project(point,out,c,s){
    const x=point[0]/px,y=point[1]/px;
    out[0]=y*c-x*s;
    out[1]=-point[2]/px;
    out[2]=x*c+y*s;
  }
  return (worldAt,pivots,uH,folds,uEyes,support,stretch,folded)=>{
    const uFloor=support?.floor??-1000;
    for(let i=0;i<2;i++){
      const {coverage,rise,travel}=folds[i];
      if(!coverage)continue;
      worldAt(names[i],heads[i],elbow);
      project(elbow,uElbow,uH[0],uH[1]);
      project(pivots[i],uWrist,uH[0],uH[1]);
      uFall[0]=coverage;uFall[1]=rise;uFall[2]=travel;
      program.use({uFolded:folded?1:0,uStretch:stretch?1:0,uElbow,uWrist,uSide:i?-1:1,uFall,uFloor},{uEyes});
      gl.drawArrays(gl.TRIANGLES,0,3);
    }
  };
}
