// Elbow and cuff pivots come from the final posed arm, including collision
// corrections. Keep the turn-up and fingers in native dots: inheriting the
// upper arm's scale here would stretch the opening across the knuckles.
export function stretchHandRenderer(gl,prog,H,L,width,height,ss) {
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
uniform float uSide;
layout(location=0)out vec4 oA;
layout(location=1)out vec4 oN;
void main(){
  vec2 origin=vec2(${width/2}.,${top/px+11});
  vec2 pixel=gl_FragCoord.xy/${ss}.-origin;
  vec2 limb=uWrist.xy-uElbow.xy;
  float span=max(.01,length(limb));
  vec2 axis=limb/span;
  vec2 crossAxis=vec2(-axis.y,axis.x);
  float along=dot(pixel-uElbow.xy,axis);
  float across=dot(pixel-uElbow.xy,crossAxis);
  float t=clamp(along/span,0.,1.);
  float z=mix(uElbow.z,uWrist.z,t);
  // Let the palms touch at the brooch without interpenetrating, then
  // roll the knuckles slightly outwards as the wrists rise past the ears.
  float high=smoothstep(49.,70.,-uWrist.y);
  vec2 aim=normalize(axis+vec2(.16*uSide*high,0.));
  vec2 center=uWrist.xy+aim*(4.+.5*high);
  bool meet=axis.x*uSide<-.85 && uWrist.y> -33. && uWrist.y< -19. && uWrist.x*uSide<9.6;
  center=round(center+origin)-origin;
  if(meet)center.x=uSide*3.5;
  vec2 d=pixel-center;
  vec2 palm=vec2(dot(d,vec2(-aim.y,aim.x))*uSide,dot(d,aim));
  vec2 corner=max(abs(palm)-vec2(1.15,1.35),0.);
  float depth;
  vec3 normal;
  int part,color;
  // The folded thumb rests on the inner side of the curled fingers.
  vec2 thumb=palm-vec2(-2.65,-.95);
  // Three rounded knuckles. Both divisions break the outer edge, then
  // follow it two native dots inward; no free-floating dots on the palm.
  float between=abs(abs(palm.x)-1.16);
  float ridge=1.-smoothstep(.17,.87,between);
  if(!meet && palm.y>3.96-ridge)discard;
  if(dot(corner,corner)<7.7 || dot(thumb,thumb)<3.75){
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
    float n=sqrt(max(.1,18.-dot(d,d)));
    normal=normalize(vec3(d,n));
    depth=uWrist.z+4.6+.45*n;
    part=${G.hand};
  }else{
    // Round the elbow, leave a short fold on the inside, and taper the
    // white sleeve into a flat navy turn-up with clipped outer corners.
    float radius=mix(4.2,5.25,smoothstep(.1,.8,t))+.7*(1.-smoothstep(0.,4.,along));
    float edge=along-span+(meet ? abs(uWrist.x)-7.5 : 0.);
    if(edge>1.45 || (abs(across)+max(0.,edge-.2))>radius) discard;
    float cap=min(along,0.);
    float h=radius*radius-across*across-cap*cap;
    if(h<=0.)discard;
    float n=sqrt(h);
    normal=normalize(vec3(across*crossAxis+cap*axis,n));
    depth=z+n+.9*(1.-smoothstep(0.,6.,along));
    part=${G.top};
    float inner=across*uSide;
    bool fold=(inner<.8 && abs(along-2.2+.52*inner)<.78) ||
      (inner>1. && abs(along-.65-.32*inner)<.7);
    float shade=normal.y+.35*abs(normal.x);
    color=shade>.91 || (fold && inner<-.9) ? ${L.shi[L.shi[white]]} : fold || shade>.38 ? ${L.shi[white]} : ${white};
    if(edge> -3.35){
      part=${G.cuff};
      color=edge> -2.15 ? ${id(lines.cloth)} : ${id(lines.gold[0])};
    }
  }
  gl_FragDepth=.5-.3*depth*${px};
  oA=vec4(float(color+1)/255.,float(part)/255.,0.,1.);
  oN=vec4(normal,depth*${px});
}`);
  return (worldAt,angle)=>{
    const c=Math.cos(angle),s=Math.sin(angle);
    for(const uSide of [1,-1]){
      const bone=uSide===1?'foreL':'foreR';
      const project=p=>{
        const [x,y,z]=worldAt(bone,p).map(v=>v/px);
        return [y*c-x*s,-z,x*c+y*s];
      };
      const uElbow=project(L.heads[L.names.indexOf(bone)]);
      const uWrist=project([7.45*px,uSide*40.6*px,31*px]);
      program.use({uElbow,uWrist,uSide});
      gl.drawArrays(gl.TRIANGLES,0,3);
    }
  };
}
