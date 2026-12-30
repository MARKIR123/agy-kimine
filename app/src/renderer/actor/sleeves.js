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
// corrections. Keep the turn-up and fingers in native dots: inheriting the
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
uniform float uSide,uCurl,uFloor,uStretch,uMesh;
uniform vec3 uFall;
uniform sampler2D uEyes;
${sleeveSample}
layout(location=0)out vec4 oA;
layout(location=1)out vec4 oN;
void main(){
  float sampleId=sleeveSample();
  if(sampleId>=uFall.x)discard;
  bool fist=uCurl>sampleId;
  vec2 origin=vec2(${width/2}.,${top/px+11});
  vec2 pixel=gl_FragCoord.xy/${ss}.-origin;
  if(-pixel.y<uFloor)discard;
  vec2 limb=uWrist.xy-uElbow.xy;
  float span=max(.01,length(limb));
  vec2 axis=span>.02?limb/span:vec2(uSide,0.);
  vec2 crossAxis=vec2(-axis.y,axis.x);
  float along=dot(pixel-uElbow.xy,axis);
  float across=dot(pixel-uElbow.xy,crossAxis);
  float t=clamp(along/span,0.,1.);
  float z=mix(uElbow.z,uWrist.z,t);
  // Let the palms touch at the brooch without interpenetrating, then
  // roll the knuckles slightly outwards as the wrists rise past the ears.
  float high=smoothstep(49.,70.,-uWrist.y);
  vec2 aim=normalize(axis+vec2(.16*uSide*high,0.));
  float extension=smoothstep(0.,6.,span);
  vec2 center=uWrist.xy+aim*(4.+.5*high)*extension;
  float contact=smoothstep(.76,.85,-axis.x*uSide)*smoothstep(-36.,-33.,uWrist.y)
    *(1.-smoothstep(-19.,-16.,uWrist.y))*(1.-smoothstep(9.6,12.6,uWrist.x*uSide));
  bool meet=contact>.95;
  center=round(center+origin)-origin;
  center.x=mix(center.x,uSide*3.5,contact);
  bool stretchFist=uStretch>.5 && fist;
  if(stretchFist)center=floor(uWrist.xy+aim*(2.8+min(0.,uFall.z))*extension+origin)+.5-origin;
  vec2 d=pixel-center;
  vec2 palm=vec2(dot(d,vec2(-aim.y,aim.x))*uSide,dot(d,aim));
  float depth;
  vec3 normal;
  int part,color;
  // The folded thumb rests on the inner side of the curled fingers.
  vec2 thumb=palm-vec2(-2.65,-.95);
  // Three rounded knuckles. Both divisions break the outer edge, then
  // follow it two native dots inward; no free-floating dots on the palm.
  float between=abs(abs(palm.x)-1.16);
  float ridge=1.-smoothstep(.17,.87,between);
  if(fist && !stretchFist && !meet && palm.y>3.68-.28*ridge)discard;
  // Knuckles face the viewer throughout the stretch. Snap the contour and
  // both creases together so wrist rotation cannot change the fist width.
  vec2 knuckle=floor(d+.5)*vec2(uSide,1.);
  bool folded=knuckle.x<=-2. && knuckle.y>=1. && knuckle.y<=2. && knuckle.x>=-4.;
  bool closed=stretchFist ? dot(knuckle,knuckle)<=17. || folded
                         : dot(palm,palm)<17.1 || dot(thumb,thumb)<2.45;
  if(uMesh<.5 && fist && closed){
    // Anchor the creases to a native pixel so the two fingers remain
    // distinct even when the view is nearly parallel to the cuff.
    vec2 v=floor(d)+.5;
    vec2 mark=vec2(dot(v,vec2(-aim.y,aim.x))*uSide,dot(v,aim));
    float crease=abs(abs(mark.x)-1.16);
    bool finger=crease<.55 && mark.y>1.12;
    bool joint=mark.x< -1.75 && abs(mark.y+.45+.15*mark.x)<.5;
    bool seam=meet && pixel.x>=0. && pixel.x<1.;
    float light=palm.y*.6-palm.x*.33;
    color=seam ? ${id('da8096')} : finger || joint ? ${L.shi[id(lines.skin[3])]} :
      light< -1.65 ? ${id(lines.skin[3])} :
      light<-.55 ? ${id(lines.skin[1])} : ${id(lines.skin[0])};
    if(stretchFist){
      bool split=abs(knuckle.x)==1. && knuckle.y<=-2.;
      color=split || (folded && knuckle.y==1.) ? ${id('da8096')} :
        folded ? ${id(lines.skin[0])} : knuckle.y>1. ? ${id(lines.skin[1])} : ${id(lines.skin[0])};
    }
    float n=sqrt(max(.1,18.-dot(d,d)));
    normal=normalize(vec3(d,n));
    depth=uWrist.z+4.6+.45*n;
    part=${G.hand};
  }else{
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
    if(stretchFist){
      // Weight gathers below the wrist as the forearm lifts.
      offset-=gravity*rise*(.9*belly+.65*(1.-t1));
      size-=rise*1.8*(1.-smoothstep(0.,.89,t1));
    }
    offset-=level*.38*belly;
    size-=level*1.68*(1.-smoothstep(0.,.89,t1));
    float slope=mix(gravity*.108,-.17-axis.y,level);
    if(stretchFist)slope-=.18*rise;
    float edge=along-end+slope*y+.008*y*y;
    float acrossEdge=abs(offset)+max(0.,edge+1.35)*.66;
    float cap=min(along,0.);
    float h=size*size-acrossEdge*acrossEdge-cap*cap;
    // Palm faces the viewer, with a lower thumb and four separate fingertips.
    float lift=-limb.y/max(.01,length(uWrist-uElbow));
    vec2 up=normalize(axis+smoothstep(.24,.65,lift)*vec2(-.5*uSide,-1.45));
    vec2 padCenter=round(uWrist.xy+(axis*3.8+up*1.45)*extension+origin)-origin;
    vec2 at=pixel-padCenter;
    vec2 pad=vec2(dot(at,vec2(-up.y,up.x))*uSide,dot(at,up));
    vec2 pl=max(abs(pad-vec2(0.,-.5))-vec2(1.8,1.22),0.);
    float palmD=length(pl)-2.3;
    vec2 base=vec2(-2.95,-1.45),tipThumb=vec2(-5.82,.84),dir=tipThumb-base;
    float thumbPad=length(pad-base-dir*clamp(dot(pad-base,dir)/dot(dir,dir),0.,1.))-1.33;
    float finger=9.;
    for(int i=0;i<4;i++){
      float cx=(float(i)-1.5)*(1.95+.10*max(0.,pad.y-1.));
      float tip=i==0?4.35:i==1?5.52:i==2?4.6:2.85;
      finger=min(finger,length(vec2(pad.x-cx,pad.y-clamp(pad.y,1.,tip)))-1.08);
    }
    if(uMesh<.5 && uCurl>=0. && !fist && min(min(palmD,thumbPad),finger)<0.){
      normal=normalize(vec3(pad,4.));
      depth=uWrist.z+5.35;
      color=pad.y< -1.5 || pad.x>2.95 ? ${id(lines.skin[1])} : ${id(lines.skin[0])};
      vec2 markPad=vec2(dot(floor(at)+.5,vec2(-up.y,up.x))*uSide,dot(floor(at)+.5,up));
      float split=abs(mod(markPad.x+1.1,2.2)-1.1);
      if((markPad.y>1.68 && abs(markPad.x)<2.8 && split<.53) || (abs(markPad.x+3.36+.45*markPad.y)<.53 && markPad.y<1.25 && markPad.y> -1.9))color=${id('da8096')};
      part=${G.hand};
    }else if(h<=0. || edge>0.){
      if(uMesh>.5 || stretchFist)discard;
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
  }
  if(uMesh<0. && part==${G.hand} && color==${id('da8096')})color=${id(lines.skin[0])};
  gl_FragDepth=.5-.3*depth*${px};
  oA=vec4(float(color+1)/255.,float(part)/255.,0.,1.);
  oN=vec4(normal,depth*${px});
}`);
  return (worldAt,angle,folds,curl,uEyes,support,stretch,mesh)=>{
    const uFloor=support?.floor??-1000;
    const c=Math.cos(angle),s=Math.sin(angle);
    for(const uSide of [1,-1]){
      const i=uSide===1?0:1;
      const {coverage,rise,travel}=folds[i];
      if(!coverage)continue;
      const bone=i?'foreR':'foreL';
      const project=p=>{
        const [x,y,z]=worldAt(bone,p).map(v=>v/px);
        return [y*c-x*s,-z,x*c+y*s];
      };
      const uElbow=project(L.heads[L.names.indexOf(bone)]);
      const uWrist=project([7.45*px,uSide*40.6*px,31*px]);
      program.use({uMesh:mesh[i],uStretch:stretch?1:0,uElbow,uWrist,uSide,uCurl:curl[i],uFall:[coverage,rise,travel],uFloor},{uEyes});
      gl.drawArrays(gl.TRIANGLES,0,3);
    }
  };
}
