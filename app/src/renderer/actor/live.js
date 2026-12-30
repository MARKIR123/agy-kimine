import { wristRenderer } from './wrist-mesh.js';
import { stretchFace } from './stretch-face.js';
import { phoneRenderer, phoneGrip } from './phone-prop.js';
import { sleeveRenderer, sleeveSample } from './sleeves.js';
import { keepIrisWidth, thinkingEyes } from './think-eyes.js';
import { yawnHand, yawnLayers } from './yawn-face.js';
import { speechLayer } from './speech.js';
import { cuffRig, CuffSprings } from './cuffs.js';
import { Collision } from './collision.js';
import { bristleTarget } from './bristle.js';
import { composeBone, mul, reorient, foreshorten, scaleLayers, thickenSegment, transformNormal } from './rig.js';
/* An actor as a live 3D model; everything about one actor comes from its data (O.live), nothing here names a colour or a piece of a certain actor. 
   Each time the pose, heading or eyes change, the graphics card poses the bones, draws the body at four samples a dot,
   lets the samples vote for one palette colour, draws the outlines, and hands the room the same three pictures it always lit: colour, facing, material + depth. */
window.LiveModel=async(gl,O,prog,tex)=>{
const L=O.live,N_=L.lines,FC=L.face,CW=L.width||128,CH=L.height||144,SS=4,NB=L.names.length,DIRS=16,G=L.G,HX=L.hex,ci=h=>HX.indexOf(h),PX=L.px,TOP=L.top;
const raw=O.mesh?.raw??await new Response(new Blob([Uint8Array.from(atob(L.blob),c=>c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
// ---- programs
const arr=(a,t='float')=>`${t}[${a.length}](${a.map(v=>t==='float'?(+v).toFixed(4):v|0).join(',')})`,HAIR=['back','front','bun','side','ear','ahoge'].map(k=>G[k]);
const H=`#version 300 es
precision highp float;precision highp int;`,isin=(v,l)=>l.length?'('+l.map(k=>`${v}==${k}`).join('||')+')':'false';
// face.blush: colour that floats in front of the face and tints whatever is behind it, skin or hair {colour, mix: [faint, full], gap in dots, y, marks: [[first column, rows of 0 1 2], ...], but: moods without it, keep: colours it leaves alone, over: how many dots of hair in front it still lies over}
const BLU=FC.blush,TINT=BLU?BLU.mix.map(k=>HX.map((h,i)=>{const rgb=q=>[0,2,4].map(j=>parseInt(q.slice(j,j+2),16)),a=rgb(h),b=rgb(BLU.colour);if(a[0]+a[1]+a[2]<390||(BLU.keep||[]).includes(h))return i;const m=a.map((v,j)=>v*(1-k)+b[j]*k);let o=i,q=1e9;HX.forEach((x,j)=>{const e=rgb(x).reduce((s,v,l)=>s+(v-m[l])**2,0);if(e<q){q=e;o=j}});return o})):[];
// hair in front of an eye is see-through: lashes stay dark, the rest takes the colour between the eye and the hair (face.surface.through: {hair, mix, depth in dots})
const THRU=FC.surface&&FC.surface.through,rgb_=h=>[0,2,4].map(i=>parseInt(h.slice(i,i+2),16)),through=HX.map(h=>{if(!THRU||N_.skin.includes(h))return -1;if(h===N_.ink)return ci(h);const a=rgb_(h),b=rgb_(THRU.hair),m=a.map((v,i)=>v*(1-THRU.mix)+b[i]*THRU.mix);let k=0,q=1e9;HX.forEach((x,i)=>{const c=rgb_(x),e=.3*(c[0]-m[0])**2+.55*(c[1]-m[1])**2+.15*(c[2]-m[2])**2;if(e<q){q=e;k=i}});return k});
const FACE=N_.skin.map(ci);
const handDots={'.':-1,L:yawnHand.contour,S:FACE[1],s:FACE[0]};
const handPalette=Array.from([...yawnHand.cover,...yawnHand.rub].join(''),dot=>handDots[dot]);
const SKIN=`layout(location=0)in vec3 aP;layout(location=1)in float aK;layout(location=2)in vec3 aN;layout(location=3)in vec2 aT;layout(location=4)in uvec4 aI;layout(location=5)in vec4 aW;uniform vec4 uB[${(NB+2)*3}];
layout(location=6)in vec4 aOffset;
layout(location=7)in vec3 aNormalDelta;
uniform vec2 uBristle;
uniform vec2 uFists;
uniform vec2 uAnkles;
uniform float uPhone;
uniform vec2 uFold;
void pose(out vec3 p,out vec3 n){vec4 a=vec4(0),b=vec4(0),c=vec4(0);for(int i=0;i<4;i++){int k=int(aI[i])*3;float w=aW[i];a+=uB[k]*w;b+=uB[k+1]*w;c+=uB[k+2]*w;}
  float amount=mix(uBristle.x,uBristle.y,aOffset.w);
  vec3 bindNormal=aN+2.*amount*aNormalDelta;
  vec4 q=vec4(aP*1.2+amount*aOffset.xyz,1);p=vec3(dot(a,q),dot(b,q),dot(c,q));
  // Rotate the rigid shoe around the ankle, blending into the lower calf.
  // Both the visible mesh and its shadow use this same skinning function.
  float angle = q.y > 0. ? uAnkles.x : uAnkles.y;
  if(angle != 0. && (int(aK+.5)&31) == ${G.leg??-1} && q.z < -15.*${PX}){
    angle *= 1.-smoothstep(-21.,-15.,q.z/${PX});
    mat2 hinge=mat2(cos(angle),-sin(angle),sin(angle),cos(angle));
    vec2 pivot=vec2(8.25,-21.)*${PX};
    q.xz=pivot+hinge*(q.xz-pivot);
    bindNormal.xz=hinge*bindNormal.xz;
    p=vec3(dot(a,q),dot(b,q),dot(c,q));
  }
  // Cofactor rows of the blended matrix give inverse transpose up to det.
  // Normalization removes its magnitude. Degenerate blends use the old normal.
  vec3 x = cross(b.xyz,c.xyz), y = cross(c.xyz,a.xyz), z = cross(a.xyz,b.xyz);
  float det = dot(a.xyz,x);
  vec3 normal = abs(det) > 1e-6
    ? sign(det)*vec3(dot(x,bindNormal),dot(y,bindNormal),dot(z,bindNormal))
    : vec3(dot(a.xyz,bindNormal),dot(b.xyz,bindNormal),dot(c.xyz,bindNormal));
  n = normal * inversesqrt(max(dot(normal,normal),1e-12));
  // The palm shares the forearm joint. Round it in posed space so stretching
  // a sleeve cannot stretch the fist. Keep the wrist inside the cuff.
  float fist = aP.y > 0. ? uFists.x : uFists.y;
  if (fist > 0. && (int(aK+.5)&31) == ${G.hand??-1}) {
    vec3 dots = q.xyz/${PX};
    float side = sign(dots.y);
    mat3 basis = transpose(mat3(a.xyz,b.xyz,c.xyz));
    vec3 axis = normalize(basis[1])*side;
    vec3 cuff = basis*vec3(7.45,side*40.6,31.)*${PX}+vec3(a.w,b.w,c.w);
    vec3 r = (dots-vec3(7.45,side*44.,31.6))/vec3(5.,5.7,3.2);
    vec3 up = normalize(cross(basis[0],basis[1]));
    vec3 along = axis*side;
    vec3 radial = normalize(mat3(cross(along,up),along,up)*r);
    // Close the visible cuff with the palm when a sleeve points at the camera.
    float front = smoothstep(.24,.72,axis.x);
#ifdef CHIN_REST
    vec3 roundFist=axis*2.85+radial*mix(3.32,7.5,front);
    float fold=side>0.?uFold.x:uFold.y;
    vec3 palm=axis*(side>0.?5.8:3.75)+radial*(side>0.?vec3(3.3,5.6,4.5):vec3(4.8,5.35,4.1));
    // Roll the knuckles up and inward, keeping the wrist seated in its cuff.
    if(side<0.) palm+=vec3(.7,.95,.9)*smoothstep(-1.,.1,radial.z);
    if(uPhone>.5) palm=axis*3.4+radial*vec3(3.2,3.05,3.65);
    if(uPhone<-.5) palm=axis*3.4+radial*vec3(3.4,4.1,4.1);
    p = mix(p,cuff+mix(roundFist,palm,fold)*${PX},fist);
#else
    p = mix(p,cuff+(axis*2.85+radial*mix(3.32,7.5,front))*${PX},fist);
#endif
    n = normalize(mix(n,radial,fist));
  }
}`;
// Keep the original geometry program for all other poses. Changing its
// interpolation can change a palette sample at a triangle boundary.
const geometry=prefix=>prog(prefix+SKIN+`uniform vec2 uH;out vec2 vT;out vec4 vN;out vec3 vR;flat out int vK;void main(){vec3 p,n;pose(p,n);vR=aP*1.2;float x=p.y*uH.x-p.x*uH.y,d=p.x*uH.x+p.y*uH.y;vN=vec4(n.y*uH.x-n.x*uH.y,n.z,n.x*uH.x+n.y*uH.y,d);vT=aT;vK=int(aK+.5);
 gl_Position=vec4(x/${PX}/${CW/2}.,((${TOP}-p.z)/${PX}+11.)/${CH/2}.-1.,-d*.6,1);}`,
 prefix+`${sleeveSample}
uniform float uTidy;
uniform vec2 uDrape,uCurl,uMesh;
uniform vec4 uWrist;
precision highp sampler2DArray;uniform sampler2DArray uT;
#ifdef CHIN_REST
uniform vec2 uFold;
uniform float uPhone,uYawnHand;
#endif
in vec2 vT;in vec4 vN;in vec3 vR;flat in int vK;float hs(float x){return fract(sin(x*127.1+3.7)*43758.5453);}
layout(location=0)out vec4 oA;layout(location=1)out vec4 oN;const float LIM[20]=${arr(L.lim)};const int SH[${HX.length}]=${arr(L.shi,'int')};
void main(){int part=vK&31;int c;float s=vN.z<0.?-1.:1.;
 if(uWrist.w>0.){
   float height=dot(vR/${PX}-vec3(0.,uWrist.w,0.),uWrist.xyz);
   c=height+.65*vN.y*s<-.93 ? ${FACE[1]} : ${FACE[0]};
 }else{
   c=int(texture(uT,vec3(vT,float(vK>>5))).r*255.+.5);
   if(dot(vN.xyz,vec3(-.35,.72,.60))*s<LIM[part])c=SH[c];
 }
#ifdef CHIN_REST
 // The top mesh includes a skin-coloured inset behind the trim. A folded
 // sleeve exposes this strip on both arms. Continue the lining across it.
 float fold=vR.y>0.?uFold.x:uFold.y;
 // The phone pass and the native yawn hand each replace the folded mesh.
 if(part==${G.hand} && ((uPhone>.5 && fold>.5) || (uYawnHand>.5 && vR.y>0.)))discard;
 if((fold>.05 || uPhone>.5) && part==${G.top} && abs(vR.y)>22.*${PX} && ${isin('c',FACE)})
   c=dot(vN.xyz,vec3(-.35,.72,.6))*s>0.? ${ci(N_.skin_shade)}: ${L.shi[ci(N_.skin_shade)]};
 // The folds expose the dark piping baked into the inside of the shirt.
 // The left shoulder remains white as the arm crosses the body.
 float sleeve=vR.y/${PX};
 if(fold>.35 && part==${G.top} && sleeve>12. && sleeve<23.)
   c=dot(vN.xyz,vec3(-.35,.72,.6))*s>-.12 ? ${ci(N_.skin_shade)}: ${L.shi[ci(N_.skin_shade)]};
 // The white stocking turns into the shadow of the hem at the knee.
 if(fold>.35 && part==${G.leg} && sleeve<0. && c==${ci(N_.skin_shade)} &&
    (vN.x*s>.36 || (vR.z> -14.*${PX} && vN.y*s<.45))) c=${L.shi[ci(N_.skin_shade)]};
#endif
 // A low forward reach exposes the skin inset behind the sleeve lining.
 if(uTidy>.5 && part==${G.top} && abs(vR.y)>13.*${PX} && ${isin('c',FACE)})
   c=dot(vN.xyz,vec3(-.35,.72,.6))*s>0.? ${ci(N_.skin_shade)}: ${L.shi[ci(N_.skin_shade)]};
 // Exchange the skin, trim and sleeve together in the same depth buffer.
 if(part==${G.hand} && (vR.y>0.?uMesh.x:uMesh.y)>.5)discard;
 float coverage=vR.y>0.?uDrape.x:uDrape.y;
 // As the arm folds, the original gold piping on the upper sleeve
 // separates into specks. Keep the trim on the moving cuff alone.
 if(coverage>0. && part==${G.top} && abs(vR.y)>13.*${PX} && c==${ci(N_.gold[0])})c=${ci(N_.skin_shade)};
 if(coverage>sleeveSample()){
   float along=abs(vR.y)/${PX};
   float curl=vR.y>0.?uCurl.x:uCurl.y;
   if(part==${G.cuff} || (part==${G.hand} && curl>=0.) || (part==${G.top} && along>26.2))discard;
   if(along>13. && part==${G.top}){
     int white=${ci(N_.skin_shade)};
     float side=abs(vN.x);
     c=side>.86 ? SH[SH[white]] : side>.6 || vN.y*s<-.4 ? SH[white] : white;
   }
 }
 oA=vec4(float(c+1)/255.,float(part)/255.,0.,1);oN=vec4(vN.xyz*s,vN.w);}`);
const chinHeader=H+'\n#define CHIN_REST\n';
const P={geo:geometry(H),chin:geometry(chinHeader),
sil:prog(chinHeader+SKIN+`uniform float uYaw;out float vX;void main(){vec3 p,n;pose(p,n);float a=float(gl_InstanceID)*${(2*Math.PI/DIRS).toFixed(6)}-uYaw,c=cos(a),s=sin(a),x=(p.y*c-p.x*s)/${PX}/${CW/2}.;vX=x;gl_Position=vec4((x+1.+2.*float(gl_InstanceID))/${DIRS}.-1.,((${TOP}-p.z)/${PX}+11.)/${CH/2}.-1.,0,1);}`,H+`in float vX;out vec4 o;void main(){if(abs(vX)>.99)discard;o=vec4(1);}`),
vote:prog(null,H+`uniform sampler2D uA,uN;layout(location=0)out vec4 oA;layout(location=1)out vec4 oN;const float PW[20]=${arr(L.pw)},CW[${HX.length}]=${arr(L.cw)};
void main(){ivec2 P=ivec2(gl_FragCoord.xy)*${SS};float pc[20];float cc[${HX.length}];for(int i=0;i<20;i++)pc[i]=0.;for(int i=0;i<${HX.length};i++)cc[i]=0.;ivec2 s[16];int n=0;for(int i=0;i<16;i++){vec4 a=texelFetch(uA,P+ivec2(i&3,i>>2),0);s[i]=ivec2(a.rg*255.+.5);if(s[i].x>0){n++;pc[s[i].y]+=1.;}}
 if(n<8){oA=vec4(0);oN=vec4(0,0,0,-9);return;}int p=1;float b=0.;for(int i=1;i<20;i++)if(pc[i]*PW[i]>b){b=pc[i]*PW[i];p=i;}vec4 m=vec4(0);float k=0.,g_=0.;for(int i=0;i<16;i++)if(s[i].x>0&&s[i].y==p){cc[s[i].x-1]+=1.;m+=texelFetch(uN,P+ivec2(i&3,i>>2),0);g_=max(g_,0.)+texelFetch(uA,P+ivec2(i&3,i>>2),0).b;k+=1.;}
 int c=0;b=0.;for(int i=0;i<${HX.length};i++)if(cc[i]*CW[i]>b){b=cc[i]*CW[i];c=i;}oA=vec4(float(c+1)/255.,float(p)/255.,g_/k,1);oN=m/k;}`),
// pinholes close, loose dots go, a spot of one or two dots takes the colour around it
tidy:prog(null,H+`uniform sampler2D uA,uN;uniform int uFirst;uniform float uPhone;
uniform vec4 uPalm;
const int HAND[${handPalette.length}]=${arr(handPalette,'int')};
layout(location=0)out vec4 oA;layout(location=1)out vec4 oN;ivec2 g(ivec2 p){if(p.x<0||p.y<0||p.x>=${CW}||p.y>=${CH})return ivec2(0);return ivec2(texelFetch(uA,p,0).rg*255.+.5);}
const ivec2 D4[4]=ivec2[4](ivec2(1,0),ivec2(-1,0),ivec2(0,1),ivec2(0,-1));void main(){ivec2 P=ivec2(gl_FragCoord.xy),a=g(P),q=P;
 // Stamp after cleanup so a one-dot gap between knuckles stays open.
 if(uPalm.w>0.){
   ivec2 v=P-ivec2(uPalm.xy);
   bool rub=uPalm.w>1.5;
   if(v.x>=0 && v.x<8 && v.y>=0 && v.y<(rub?6:7)){
     int skin=HAND[(rub?${yawnHand.cover.length*8}:0)+v.y*8+v.x];
     vec2 xy=(vec2(v)-vec2(3.5,rub?2.5:3.)) * vec2(1.,-1.);
     float z=sqrt(max(1.,18.-dot(xy,xy)));
     float depth=uPalm.z+z*${PX};
     if(skin>=0 && depth>texelFetch(uN,P,0).w){
       oA=vec4(float(skin+1)/255.,float(${G.hand})/255.,0.,1.);
       oN=vec4(normalize(vec3(xy,z)),depth);
       return;
     }
   }
 }
 if(uFirst==1){int n=0,e=0;for(int i=0;i<4;i++)if(g(P+D4[i]).x>0){n++;q=P+D4[i];}for(int y=-1;y<2;y++)for(int x=-1;x<2;x++)if((x|y)!=0&&g(P+ivec2(x,y)).x>0)e++;if(a.x==0&&n<3)q=P;else if(a.x>0){q=P;if(e<2){oA=vec4(0);oN=vec4(0,0,0,-9);return;}}a=g(q);}
 else if(a.x>0&&!(uPhone>.5&&a.y==${G.hand})&&!${isin('a.x',N_.keep.map(h=>ci(h)+1))}&&!${isin('a.y',[G.face,G.pin,G.gem,G.star,G.cuff,19])}){int n=0;ivec2 o=P;for(int i=0;i<4;i++)if(g(P+D4[i])==a){n++;o=P+D4[i];}int m=0;if(n==1)for(int i=0;i<4;i++)if(o+D4[i]!=P&&g(o+D4[i])==a)m++;
  if(n==0||n==1&&m==0){int best=0,bc=a.x;for(int i=0;i<9;i++){ivec2 v=g(P+ivec2(i%3-1,i/3-1));if(i==4||v.y!=a.y||v.x==a.x)continue;int c=0;for(int j=0;j<9;j++)if(j!=4&&g(P+ivec2(j%3-1,j/3-1))==v)c++;if(c>best){best=c;bc=v.x;}}a.x=bc;}}
 oA=vec4(vec2(a)/255.,texelFetch(uA,q,0).b,1);oN=texelFetch(uN,q,0);}`),
ink:prog(null,H+`uniform sampler2D uA,uN,uE${L.stamps?',uK':''}${BLU?',uB':''};${BLU?`const int TI[${HX.length*2}]=${arr(TINT.flat(),'int')};`:''}${N_.edge_by?`const int EBY[${HX.length}]=${arr(HX.map(h=>h in N_.edge_by?ci(N_.edge_by[h]):-1),'int')};`:''}uniform float uOver,uTol,uRound,uYawnHand,uRaised;uniform vec2 uFold;uniform vec4 uCenters;layout(location=0)out vec4 oC;layout(location=1)out vec4 oN;layout(location=2)out vec4 oM;const int SH[${HX.length}]=${arr(L.shi,'int')};
ivec2 g(ivec2 p){if(p.x<0||p.y<0||p.x>=${CW}||p.y>=${CH})return ivec2(0);return ivec2(texelFetch(uA,p,0).rg*255.+.5);}float dp(ivec2 p){return g(p).x>0?texelFetch(uN,p,0).w:-9.;}const bool THR=${THRU?'true':'false'};const int TH[${HX.length}]=${arr(through,'int')};bool hr(int k){return ${isin('k',HAIR)};}
const ivec2 D4[4]=ivec2[4](ivec2(1,0),ivec2(-1,0),ivec2(0,1),ivec2(0,-1));
void main(){ivec2 P=ivec2(gl_FragCoord.xy),a=g(P);if(a.x==0){oC=vec4(0,0,0,1);oN=vec4(.498,.498,.498,1);oM=vec4(0,0,0,1);return;}if(uTol>0.&&${isin('a.y',[G.face,G.neck].filter(x=>x!==undefined))}){int n=0,h=-1;for(int i=0;i<9;i++)if(i!=4&&g(P+ivec2(i%3-1,i/3-1)).y==a.y)n++;for(int i=0;i<4;i++)if(hr(g(P+D4[i]).y))h=i;if(n==0&&h>=0)a=g(P+D4[h]);}int c=a.x-1,p=a.y;float d=dp(P);bool hair=hr(p),face=p==${G.face};
 if(hair&&(g(P+ivec2(1,0)).y==${G.face}||g(P-ivec2(1,0)).y==${G.face}||g(P+ivec2(0,1)).y==${G.face}))c=${N_.hair_on_skin?ci(N_.hair_on_skin):'SH[c]'};if(face&&hr(g(P-ivec2(0,1)).y)&&(uTol<=0.||(g(P+ivec2(1,0)).y==p&&hr(g(P+ivec2(1,-1)).y))||(g(P-ivec2(1,0)).y==p&&hr(g(P-ivec2(1,1)).y))))c=${ci(N_.skin_shade)};bool eye=false;if(uTol>0.?face||hair:face||uOver>.5&&p==${G.front}){vec2 E=texelFetch(uE,P,0).rg*255.;int e=int(E.r+.5);if(e>0&&(uTol<=0.||d/${PX}-(E.g-128.)*.5<(face?4.:${FC.surface&&FC.surface.window?'':`e-1==${ci(FC.smile.blush_on)}?-99.:`}${FC.surface&&FC.surface.window?`e-1==${ci(N_.skin[0])}||e-1==${ci(FC.smile.blush_on)}?${FC.surface.hair[1].toFixed(1)}:`:''}uTol))){c=e-1;eye=true;}else if(THR&&hair&&e>0&&TH[e-1]>=0&&d/${PX}-(E.g-128.)*.5<${(THRU?THRU.depth:0).toFixed(1)}){c=TH[e-1];eye=true;}}
 if(uTol>0.&&face&&!eye)for(int i=0;i<2;i++){ivec2 h=g(P+D4[i]),o=g(P-D4[i]);int e=int(texelFetch(uE,P-D4[i],0).r*255.+.5);if(hr(h.y)&&o.y==p&&e>0&&e-1!=${ci(FC.smile.blush_on)}${FC.surface&&FC.surface.window?`&&e-1!=${ci(N_.skin[0])}`:''})c=h.x-1;} // no single dot of skin between an eye and the hair
 bool st=false;${L.stamps?`{vec4 K=texelFetch(uK,P,0)*255.;int k=int(K.b+.5);if(p!=19&&K.r>.5&&(k==0?!hair&&!face:k==p)&&abs(d/${PX}-(K.g-128.)*.5)<4.){c=int(K.r+.5)-1;st=true;}}`:''}
 bool e=false,eh=false,out_=false;for(int i=0;i<4;i++){ivec2 q=P+D4[i],b=g(q);if(b.x==0){out_=true;continue;}float z=dp(q);bool hh=hr(b.y)&&hair;if(z-d>(b.y==p?.040:hh?.028:.016)){if(hh)eh=true;else e=true;}
  if(p==${G.skirt}){if((b.y==${G.cuff}||b.y==${G.hand})&&i!=2&&z>d-.01)e=true;if(b.y==${G.top}&&i!=3&&z>d+.004)e=true;}}
 if(!face&&!(eye&&${FC.surface&&FC.surface.window?'true':'uOver>.5'})){if(eh)c=${isin('c',N_.hair_light_on.map(ci))}?${ci(N_.hair_light)}:${ci(N_.hair)};if(e&&!st)c=${N_.edge_by?'EBY[c]>=0?EBY[c]:':''}c==${ci(N_.cloth)}?${ci(N_.ink)}:${N_.cloth_light?`(${isin('c',N_.cloth_light_on.map(ci))}&&${isin('p',[G.top,G.skirt,G.cuff,G.hand])})?${ci(N_.cloth_light)}:`:''}${Object.entries(N_.edge||{}).map(([k,h])=>`p==${G[k]}?${ci(h)}:`).join('')}${ci(N_.cloth)};}${BLU?`{vec2 F=texelFetch(uB,P,0).rg*255.;if(F.r>.5&&!e&&F.g>d/${PX}*2.+${(127-2*(BLU.over||0)).toFixed(1)})c=TI[c+(F.r>1.5?${HX.length}:0)];}`:''}if(out_)c=${ci(N_.ink)};
 if(uRaised>.5 && p==${G.cuff} && !out_)c=a.x-1;

 if(uRound<0. && (p==19 || (p==${G.cuff} && a.x-1==${ci(N_.cloth)})))c=a.x-1;
 if(uRound<0. && p!=${G.hand} && p!=19)for(int i=0;i<4;i++){
   ivec2 q=P+D4[i];
   if(g(q).y==${G.hand} && dp(q)>d-.008)c=${ci(N_.ink)};
 }

 if(p==${G.hand}) {
   vec2 l=gl_FragCoord.xy-uCenters.xy,r=gl_FragCoord.xy-uCenters.zw;
   bool left=dot(l,l)<dot(r,r);
   float curl=left?uFold.x:uFold.y;
   if((uRaised>.5 && uRound>.5 && uRound<1.5 && curl<.05) ||
      (uRound<0. && curl>.5) || (uYawnHand>.5 && left))c=a.x-1;
   else if(curl>.35){
     vec3 normal=texelFetch(uN,P,0).xyz;
     float light=dot(normal,vec3(-.4,.7,.5))*sign(normal.z);
     c=light>.24?${FACE[0]}:light>-.18?${FACE[1]}:${FACE[3]};
     // Two short creases on the back of the curled fingers.
     vec2 v=left?l:r;
     float line=abs(abs(v.x+v.y*.24)-(left?1.15:1.45));
     if(uRound>=0. && uRound<1.5 && line<.43 && abs(v.y-.4)<(left?1.5:1.65)*curl)c=${FACE[3]};
   }
   if(uYawnHand>.5 && left){
     for(int i=0;i<4;i++)if(g(P+D4[i]).y==${G.face})c=${yawnHand.contour};
   }else if(uRound>1.5 && left){
     // Keep the original round silhouette while the hand swings out.
     bool cheek=false,edge=false;
     for(int i=0;i<4;i++){
       int other=g(P+D4[i]).y;
       cheek=cheek || other==${G.face};
       edge=edge || other!=p;
     }
     if(edge)c=cheek && !out_ ? ${FACE[3]} : ${ci(N_.ink)};
   }else if((uRaised>.5 && uRound>=0. && uYawnHand<.5) || (uRound>.5 && uRound<1.5)){
     bool cheek=false,border=false;
     for(int i=0;i<4;i++){
       int other=g(P+D4[i]).y;
       cheek=cheek || other==${G.face};
       border=border || (other!=p && (other!=${G.cuff} || curl>.5));
     }
     if(border)c=cheek && !out_ ? ${yawnHand.contour} : ${ci(N_.ink)};
   }
 }
 // Keep the contour on the hand only, not a second dark line in the hair.
 if(hair && uRaised>.5 && !out_ && !eye && uRound>=0.)for(int i=0;i<4;i++)
   if(g(P+D4[i]).y==${G.hand})c=a.x-1;
 vec3 n=vec3(0);for(int y=-2;y<3;y++)for(int x=-2;x<3;x++){ivec2 q=P+ivec2(x,y);if(g(q).y==p&&g(q).x>0)n+=texelFetch(uN,q,0).xyz*exp(-float(x*x+y*y)/2.42);}n=normalize(n+vec3(0,0,1e-4));if(face)n=normalize(n*.62+vec3(0,.05,.55));
 int m=${isin('p',HAIR.filter(k=>k!==G.ear))}?1:p==${G.ear}?2:(face||p==${G.hand})?3:${isin('p',[G.pin,G.gem,G.star])}?4:p==${G.tail}?7:0;if(eye&&${isin('c',N_.iris.map(ci))})m=5;if(eye&&uOver>.5&&${isin('c',N_.skin.map(ci))})m=3;if(${isin('p',[G.top,G.skirt,G.cuff])}&&${isin('c',N_.gold.map(ci))})m=6;if(c==${ci(N_.ink)}&&!face)m=0;
 oC=vec4(vec3(float(c+1)/255.),1);oN=vec4(n*.5+.5,1);oM=vec4(float(255-m)/255.,out_||e||eh?0.:texelFetch(uA,P,0).b,clamp((d/${PX}*2.+128.)/255.,.004,1.),float(p)/255.);}`)};
const drawPhone=phoneRenderer(gl,prog,H,L,CW,CH,SS);
const drawSleeves=sleeveRenderer(gl,prog,H,L,CW,CH,SS);
let grip,drawWrist,wristGaps;
await prog.ready?.();
// ---- the body
const cuffs=cuffRig(L,raw), cuffSprings=new CuffSprings();
const vao=gl.createVertexArray();gl.bindVertexArray(vao);const vb=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,vb);gl.bufferData(gl.ARRAY_BUFFER,cuffs.verts,gl.STATIC_DRAW);for(let i=0;i<6;i++)gl.enableVertexAttribArray(i);
gl.vertexAttribPointer(0,3,gl.SHORT,true,24,0);gl.vertexAttribPointer(1,1,gl.UNSIGNED_SHORT,false,24,6);gl.vertexAttribPointer(2,3,gl.BYTE,true,24,8);gl.vertexAttribPointer(3,2,gl.UNSIGNED_SHORT,true,24,12);gl.vertexAttribIPointer(4,4,gl.UNSIGNED_BYTE,24,16);gl.vertexAttribPointer(5,4,gl.UNSIGNED_BYTE,true,24,20);
const morphStart=performance.now();
const morph=O.mesh?O.mesh.morph:bristleTarget(L,raw);
if(morph){
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,morph,gl.STATIC_DRAW);
  gl.enableVertexAttribArray(6);gl.vertexAttribPointer(6,4,gl.SHORT,true,16,0);
  gl.enableVertexAttribArray(7);gl.vertexAttribPointer(7,3,gl.SHORT,true,16,8);
}
const bristleMs=performance.now()-morphStart;
const ib=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ib);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint8Array(raw,L.nv*24,(L.nf+L.ns)*12),gl.STATIC_DRAW);gl.bindVertexArray(null);
if(O.pause)await O.pause();
const skin=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D_ARRAY,skin);gl.texStorage3D(gl.TEXTURE_2D_ARRAY,1,gl.R8,L.tex,L.tex,L.layers);gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,0,0,0,L.tex,L.tex,L.layers,gl.RED,gl.UNSIGNED_BYTE,new Uint8Array(raw,L.nv*24+(L.nf+L.ns)*12));for(const p of[gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D_ARRAY,p,gl.NEAREST);
const STM=L.stamps||[],stT=STM.length?tex(null):null,stB=new Uint8Array(STM.length?CW*CH*4:0);if(stT)gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA8,CW,CH);
const target=(w,h,f,depth)=>{const b=gl.createFramebuffer(),t=[];gl.bindFramebuffer(gl.FRAMEBUFFER,b);f.forEach((k,i)=>{const x=tex(null);gl.texStorage2D(gl.TEXTURE_2D,1,k,w,h);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0+i,gl.TEXTURE_2D,x,0);t.push(x)});if(depth){const r=gl.createRenderbuffer();gl.bindRenderbuffer(gl.RENDERBUFFER,r);gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,w,h);gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,r)}gl.drawBuffers(f.map((_,i)=>gl.COLOR_ATTACHMENT0+i));return{f:b,t,w,h}};
const B={g:target(CW*SS,CH*SS,[gl.RGBA8,gl.RGBA16F],true),a:target(CW,CH,[gl.RGBA8,gl.RGBA16F]),b:target(CW,CH,[gl.RGBA8,gl.RGBA16F]),o:target(CW,CH,[gl.RGBA8,gl.RGBA8,gl.RGBA8]),s:target(CW*DIRS,CH,[gl.R8])};
const eyeT=tex(null);gl.texStorage2D(gl.TEXTURE_2D,1,FC.surface?gl.RG8:gl.R8,CW,CH);const eyeB=new Uint8Array(CW*CH*(FC.surface?2:1));const bluT=BLU?tex(null):null,bluB=new Uint8Array(BLU?CW*CH*2:0);if(BLU)gl.texStorage2D(gl.TEXTURE_2D,1,gl.RG8,CW,CH);
// ---- bones. Every turn is about a fixed direction of the model: x front, y her left, z up
const id=Object.fromEntries(L.names.map((n,i)=>[n,i])),rot=[],mv=[],bone=new Float32Array((NB+2)*12),order=[...L.names.keys()].sort((a,b)=>depth(a)-depth(b));function depth(i){let n=0;while((i=L.parents[i])>=0)n++;return n}
const I3=()=>[1,0,0,0,1,0,0,0,1],RAD=Math.PI/180;
const axis=(k,d)=>{const c=Math.cos(d*RAD),s=Math.sin(d*RAD);return k===0?[1,0,0,0,c,-s,0,s,c]:k===1?[c,0,s,0,1,0,-s,0,c]:[c,-s,0,s,c,0,0,0,1]};
const turn=(b,k,d,z=0,x=0)=>{const i=id[b];if(i===undefined)return;if(d)rot[i]=mul(axis(k,d),rot[i]);mv[i][0]+=x;mv[i][2]+=z};
const X=0,Y=1,Z=2,sn=a=>Math.sin(a*2*Math.PI),cs=a=>Math.cos(a*2*Math.PI),TN=L.names.filter(n=>/^tail\d/.test(n)).length;
const OPEN=L.arms_open||0,stand=(l=63,r=63)=>{l-=OPEN;r-=OPEN;turn('foreL',X,-7);turn('armL',X,-l);turn('foreR',X,7);turn('armR',X,r);turn('armL',Y,-7);turn('armR',Y,-7)};
const tail=(t,a)=>{for(let k=1;k<=TN;k++){turn('tail'+k,Z,a*(3.2+.9*k)*sn(t-k*.075));turn('tail'+k,X,a*1.6*sn(2*t-k*.1))}};
const hair=(t,a,back=0)=>{['hairC','hairL','hairR'].forEach((b,i)=>{turn(b+'1',X,a*1.8*sn(t-.1-i*.07));turn(b+'2',X,a*3.4*sn(t-.24-i*.07));turn(b+'1',Y,back*.6);turn(b+'2',Y,back)});turn('lockL',X,a*1.6*sn(t-.2));turn('lockR',X,a*1.6*sn(t-.27));turn('ahoge',X,a*3.5*sn(t-.15))};
/* s: t idle clock 0..1, stride 0..1, walk 0..1, run 0..1, wave clock or null, air -1..1 (jump), crouch 0..1, look degrees, side / back / flare springs */
const pose=s=>{for(let i=0;i<NB;i++){rot[i]=I3();mv[i]=[0,0,0]}
 const w=s.ankles?0:s.walk||0,r=s.run||0;if(s.tpose)return finish(s);
 if(w){stand(61-9*r+OPEN*.6*r,61-9*r+OPEN*.6*r);const a=sn(s.stride),c=cs(s.stride),am=19+15*r;turn('hips',X,0,(1.4+1.6*r)*Math.abs(c)*PX);turn('chest',Y,3+9*r);turn('head',Y,-7*r);for(const[q,k]of[['L',1],['R',-1]]){turn('thigh'+q,Y,-am*a*k);turn('shin'+q,Y,Math.max(0,(32+34*r)*c*k)+8*r);turn('arm'+q,Y,(20+18*r)*a*k);turn('fore'+q,Y,-10-34*r)}
  tail(s.stride,.8);hair(s.stride,.9,6+3*Math.abs(a)+7*r);turn('skirtF',Y,-5*Math.abs(a)-4*r);turn('skirtB',Y,5*Math.abs(a)+7*r);turn('skirtL',X,2*a);turn('skirtR',X,2*a);turn('bow',Y,5*Math.abs(c)+6*r);turn('earL',Y,-8*r);turn('earR',Y,-8*r)}
 else{stand();const t=s.t;if(s.wave!=null){turn('ahoge',X,5*sn(s.wave*2));turn('earL',X,-4*sn(s.wave*2));turn('earR',X,4*sn(s.wave*2))}if((!s.walk&&!s.ankles)||s.chinRest||s.raisedSleeves||s.seated){tail(t,s.wave!=null?1.5:1);hair(t,s.wave!=null?1.2:1)}}
 if(s.write!=null&&'book'in id&&!w){ // the sketchbook comes up, opens, a few lines are written, and it goes back. 0..1 is the whole of it
  const t=s.write,e=(a,b)=>{const x=Math.max(0,Math.min(1,(t-a)/(b-a)));return x*x*(3-2*x)},up=e(0,.10)*(1-e(.90,1)),op=e(.10,.17)*(1-e(.83,.90)),pen=t>.20&&t<.80&&!(t>.46&&t<.56)?sn(t*46):0,q=WR;
  for(const[b,k,d]of q.arm){turn(b,k,d*up)}turn('foreR',Z,pen*3*op);turn('foreR',X,pen*2*op);turn('head',Y,(t>.46&&t<.56?2:11)*up);
  const B=id.book;for(const[k,d]of q.book)turn('book',k,d*up);mv[B][0]+=q.at[0]*up;mv[B][1]+=q.at[1]*up;mv[B][2]+=q.at[2]*up;turn('cover',q.hinge[0],q.hinge[1]*op);const C=id.pencil;mv[C][0]+=q.pen[0]*op;mv[C][1]+=q.pen[1]*op+pen*.012*op;mv[C][2]+=q.pen[2]*op;for(const[k,d]of q.tilt)turn('pencil',k,d*op)}
 if(s.crouch){const c=s.crouch;const[dn,th,sh]=L.face.crouch||[9,38,72];turn('hips',X,0,-dn*c*PX);for(const q of['L','R']){turn('thigh'+q,Y,-th*c);turn('shin'+q,Y,sh*c)}turn('chest',Y,10*c);turn('head',Y,-8*c)}
 if(s.air){const u=Math.max(0,s.air),d=Math.max(0,-s.air),q=Math.min(1,Math.abs(s.air)*2+.35);turn('thighL',Y,-26*q);turn('shinL',Y,44*q);turn('thighR',Y,8*q);turn('shinR',Y,30*q);for(const b of['skirtF','skirtB'])turn(b,Y,(b==='skirtF'?-1:1)*(14*d-3*u));turn('skirtL',X,14*d-3*u);turn('skirtR',X,-14*d+3*u);for(const b of['hairL','hairR'])turn(b+'2',X,(b==='hairL'?1:-1)*(18*d-4*u));turn('hairC2',Y,16*d);turn('earL',Y,-10*u);turn('earR',Y,-10*u);turn('ahoge',Y,-14*u+10*d)}
 const sd=s.side||0,bk=s.back||0,fl=s.flare||0;if(sd||bk||fl){for(const b of['hairC','hairL','hairR']){turn(b+'1',X,sd*.45);turn(b+'2',X,sd*.8);turn(b+'1',Y,bk*.4);turn(b+'2',Y,bk*.7)}turn('lockL',X,sd*.4);turn('lockR',X,sd*.4);turn('ahoge',X,-sd*.5);for(let k=1;k<=TN;k++)turn('tail'+k,Z,-sd*.30);turn('skirtL',X,fl+sd*.15);turn('skirtR',X,-fl+sd*.15);turn('skirtF',Y,-fl);turn('skirtB',Y,fl+bk*.3)}
 if(s.turns)for(const[b,k,d,z,x]of s.turns)turn(b,k,d,z||0,x||0);   // a move from outside: [bone, axis 0 x 1 y 2 z, degrees, up, forward]; see kit/moves.js
 if(s.look){turn('head',Z,s.look);for(const b of['hairC','hairL','hairR'])turn(b+'1',Z,-s.look*.62)}
 finish(s)};
const WR=window.WR||{arm:[['armL',Z,-38],['armR',Z,38],['foreL',Z,-52],['foreR',Z,52],['armL',Y,-14],['armR',Y,-14],['foreL',Y,-22],['foreR',Y,-24]],book:[[Z,18],[Y,-34]],at:[-.015,.145,.135],hinge:[Z,-150],pen:[.02,-.03,.10],tilt:[[X,25]]};
const M = [];
const collision = Collision.fit(L,raw);
collision.onReset=()=>cuffSprings.reset();
let folds;
let calibrating=true;
const finish = s => {
  const scales = s.scales?.length ? scaleLayers(s.scales) : null;
  const torso = scales && (scales.has('hips') || scales.has('chest'))
    ? mul(mul(rot[id.root],rot[id.hips]),rot[id.chest]) : null;
  for (const i of order) {
    const name = L.names[i], h = L.heads[i];
    let joint = composeBone(M[L.parents[i]], h, rot[i], mv[i], scales?.get(name));
    if(torso && (i===id.armL || i===id.armR))joint=reorient(joint,h,mul(torso,rot[i]));
    if(s.phone?.reach && (i===id.foreL || i===id.foreR)){
      const left=i===id.foreL;
      joint=foreshorten(joint,h,[7.45*PX,(left?44:-44)*PX,31*PX],s.phone.reach[left?0:1]);
    }
    M[i] = joint;
  }
  if(calibrating) { collision.calibrate(M); return; }
  const probe=s.probe;
  const forearms=cuffs.joints.map(j=>M[j.parent]);
  if (probe?.measure) probe.before=collision.inspect(M,s);
  if (probe?.matrices) {
    for(const i of order) M[i]=probe.matrices[i];
  } else if(!s.tpose && !probe?.skip) {
    const start=probe?.measure?performance.now():0;
    collision.solve(M,s);
    if(probe?.measure) {
      probe.ms=performance.now()-start;
      probe.after=collision.depths();
      probe.matrices=M.slice();
    }
  }
  // Solve may reset the springs on a seek. Keep the original cuff hinge
  // driven by the pre-contact pose, and drape over the corrected forearm.
  const angles=probe?.cuffs??cuffSprings.step(forearms,s.collision?.now,s.noPhysics);
  folds=cuffSprings.drape(cuffs.joints.map(j=>M[j.parent]),s.collision?.now,s.noPhysics);
  // Keep the knuckles until the fists actually open. Use the
  // same subpixel samples for the sleeve swap and the hand underneath.
  if(s.stretch)folds=folds.map((fold,i)=>({...fold,coverage:s.fists[i]}));
  if(probe?.measure){probe.cuffs=angles;probe.drape=folds;}
  if(probe?.dry)return;
  for(const [k,j] of cuffs.joints.entries()){
    M[NB+k]=composeBone(M[j.parent],j.head,axis(0,angles[k]),[0,(k?-1:1)*folds[k].travel*PX,0]);
  }
  for(const i of [...order,NB,NB+1]){
    const name=L.names[i],h=L.heads[i],joint=M[i];
    let skinMatrix = joint;
    if (s.tailWidth && /^tail[0-9]+$/.test(name)) {
      const next = id['tail' + (Number(name.slice(4)) + 1)];
      const end = L.heads[next] ?? L.heads[L.parents[i]];
      if (end) skinMatrix = thickenSegment(joint, h, end, s.tailWidth);
    }
    const { r, t } = skinMatrix;
    for (let k = 0; k < 3; k++) {
      const offset = (i * 3 + k) * 4;
      bone[offset] = r[k*3];
      bone[offset+1] = r[k*3+1];
      bone[offset+2] = r[k*3+2];
      bone[offset+3] = t[k];
    }
  }
};
pose({t:0});
calibrating=false;
const worldAt=(b,p)=>{const m=M[id[b]];return[0,1,2].map(k=>m.r[k*3]*p[0]+m.r[k*3+1]*p[1]+m.r[k*3+2]*p[2]+m.t[k])};
// ---- her eyes are always the artist's own dots; turning away takes columns out one at a time
// Eyes and blush are pixel art mapped onto the curved head. During a
// grab, rasterize in the head's upright YZ plane, then sample the mask
// with the inverse roll. Body geometry and lighting stay fully skinned.
let faceRoll = null;
const rotated = new Uint8Array(CW*CH*2);
function at(b, p) {
  const point = worldAt(b,p);
  if (faceRoll) {
    const { c, s, origin } = faceRoll;
    const y = point[1]-origin[1], z = point[2]-origin[2];
    point[1] = origin[1] + c*y + s*z;
    point[2] = origin[2] - s*y + c*z;
  }
  return point;
}
function faceMask(src) {
  if (!faceRoll) return src;
  const { c, s, origin } = faceRoll;
  const x0 = CW/2 + origin[1]/PX - .5, y0 = (TOP-origin[2])/PX + 10.5;
  rotated.fill(0);
  for (let y = Math.max(0,Math.floor(y0)-60); y < Math.min(CH,y0+60); y++) {
    for (let x = Math.max(0,Math.floor(x0)-60); x < Math.min(CW,x0+60); x++) {
      const u = Math.round(x0 + (x-x0)*c - (y-y0)*s);
      const v = Math.round(y0 + (x-x0)*s + (y-y0)*c);
      if (u<0 || v<0 || u>=CW || v>=CH) continue;
      const from = 2*(v*CW+u), to = 2*(y*CW+x);
      rotated[to] = src[from];
      rotated[to+1] = src[from+1];
    }
  }
  return rotated;
}
const terp=(x,a,b)=>{if(x<=a[0])return b[0];for(let i=1;i<a.length;i++)if(x<=a[i])return b[i-1]+(b[i]-b[i-1])*(x-a[i-1])/(a[i]-a[i-1]);return b.at(-1)},even=x=>{const f=Math.floor(x),d=x-f;return d>.5||d===.5&&f%2?f+1:f};
const MOODS=['open','shut','happy',...(FC.moods||[])],[R0,C0]=L.eye0,INK=ci(N_.ink),SM=FC.smile;
/* with face.surface the face is not a flat sticker: every drawn column sits on the real curve of the face, so it moves exactly as the skin does, narrows as it turns away, and hair in front of it covers it */
// The seated gaze with softer brows and a four-dot smile at this yaw.
const tidyFace=()=>{
 const base=FC.layers?.['sit-settled'];
 if(!base)return;
 const g=base.g.map(row=>row.slice());
 for(const i of [4,5])g[i].fill(-1);
 for(let i=0;i<34;i++){
   if(i>=2&&i<=11||i>=22&&i<=31)g[6][i]=INK;
   if(i>=4&&i<=10||i>=23&&i<=29)g[5][i]=INK;
 }
 const lip=10-base.y;
 g[lip].fill(-1);g[lip+1].fill(-1);
 g[lip][15]=g[lip][19]=ci('d06679');
 g[lip+1].fill(ci('d06679'),16,19);
 for(const i of [4,5,6,26,27,28])g[12][i]=ci('ffccd6');
 MOODS.push('tidy-focus');
 return {...base,g,m:[42,46]};
};
const focused=tidyFace();
const lowered=new Map();
function gazeLayer(glance,blink){
  const key=blink?2:Number(glance);
  if(!lowered.has(key))lowered.set(key,{y:0,g:thinkingEyes(FC.layers.open,C0,glance,blink?FC.layers.shut:undefined)});
  return lowered.get(key);
}
const yawning=FC.layers?.yawn && yawnLayers(FC.layers,C0);
const squeezed=stretchFace(C0,HX);
let sideGaze=false,speech,thinking,yawn,stretch;
const onFace=(mode,deg)=>{
 const base=MOODS[mode]==='tidy-focus'?focused:stretch && mode===1 ? squeezed : thinking ? gazeLayer(sideGaze,mode===1) :
   (mode===0 || MOODS[mode]==='yawn') && yawning?.[yawn] || FC.layers&&FC.layers[MOODS[mode]];
 const LY=base&&speech?speechLayer(FC.layers,base,base.g,C0,speech):base;
 const t=deg*RAD,E=LY?LY.g:L.eyes[MOODS[mode]]||L.eyes.open,F=FC.surface,cs=Math.cos(t),sn=Math.sin(t),HA=[...F.skip.map(ci),...FACE];
 const lay=(c0,c1,r0,r1,X,use,ends,fill)=>{const S=[],D=[];for(let q=c0-1;q<=c1+1;q++){const p=at('head',[X[q-C0]*PX,(q-F.middle+.5)*PX,F.z]);S.push((p[1]*cs-p[0]*sn)/PX+CW/2);D.push((p[0]*cs+p[1]*sn)/PX)}
  const col=new Map;for(let j=0;j+1<S.length;j++)if(S[j+1]>S[j])for(let x=Math.ceil(S[j]-.5);x+.5<S[j+1];x++){if(x<0||x>=CW)continue;const f=(x+.5-S[j])/(S[j+1]-S[j]),d=D[j]+(D[j+1]-D[j])*f,o=col.get(x);if(!o||o[1]<d)col.set(x,[c0-1+j+(f<.5?0:1),d])}
  if((thinking || yawn==='peek') && mode!==1 && X===F.eye && Math.abs(deg)<20)keepIrisWidth(col,sideGaze || yawn==='peek');
  if(ends){const v=[...col].filter(([,[q]])=>q>=ends[0]&&q<=ends[1]).sort((a,b)=>a[0]-b[0]);if(v.length>2)v.forEach(([,o],i)=>o[0]=i===0?ends[0]:i===v.length-1?ends[1]:Math.max(ends[0]+1,Math.min(ends[1]-1,o[0])))}   // a turned smile keeps both its corners
  const y0=Math.round((TOP-at('head',[X[(c0+c1>>1)-C0]*PX,0,F.z])[2])/PX-.02)+11+(LY?LY.y:0);for(const[x,[q,d]]of col)if(q>=c0&&q<=c1)for(let i=r0;i<r1;i++){let c=fill===undefined?E[i]?.[q-C0]:fill;const y=y0+i;if(CO&&fill===undefined&&use===eye&&lash.includes(q)&&c!==INK&&i>3)c=CO[i<7?0:1];else if(c===undefined||y<0||y>=CH||!use(c,q))continue;const k=(y*CW+x)*2;eyeB[k]=c+1;eyeB[k+1]=Math.max(1,Math.min(255,Math.round(d*2+128)))}};
 const lash=FC.eyes.flatMap(e=>e.lash),eye=(c,q)=>lash.includes(q)?c===INK:!HA.includes(c),CO=!LY&&mode!==1&&mode!==2&&F.corner?F.corner.map(ci):null,bl=ci(SM.blush_on);
 if(LY){ // the whole mood is one drawing: brows, eyes, tears, blush and mouth, each dot where it was drawn
  const n=E[0].length,r=Math.max(0,Math.min(E.length,FC.rows-LY.y)),on=c=>c>=0,m=LY.m;lay(C0,C0+n-1,0,r,F.eye,on);lay(C0,C0+n-1,r,E.length,F.mouth,(c,q)=>c>=0&&!(m&&q>=m[0]&&q<=m[1]));if(m)lay(m[0],m[1],r,E.length,F.mouth,on,m);gl.bindTexture(gl.TEXTURE_2D,eyeT);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,CW,CH,gl.RG,gl.UNSIGNED_BYTE,faceMask(eyeB));return}
 if(F.window)for(const w of F.window)if(Math.abs(((deg+180)%360+360)%360-180)>=w[4])lay(w[0],w[1],w[2],w[3],F.eye,()=>true,null,FACE[0]);/* cheek beside the eye that a side lock may not cover in profile */for(const[a,b]of F.eyes)lay(a,b,0,FC.rows,F.eye,eye);for(const[a,b]of F.blush)lay(a,b,FC.rows-2,SM.blush_rows+2,F.mouth,c=>c===bl);const M_=SM.mouth.map(ci);const mq=[];for(let q=SM.mouth_cols[0];q<=SM.mouth_cols[1];q++)for(let i=SM.rows[0]+1;i<SM.rows[1];i++)if(M_.includes(E[i]?.[q-C0])){mq.push(q);break}lay(SM.mouth_cols[0],SM.mouth_cols[1],SM.rows[0]+1,SM.rows[1],F.mouth,c=>M_.includes(c),mq.length?[mq[0],mq[mq.length-1]]:null);
 gl.bindTexture(gl.TEXTURE_2D,eyeT);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,CW,CH,gl.RG,gl.UNSIGNED_BYTE,faceMask(eyeB))};
const blush=(mode,deg)=>{bluB.fill(0);if(MOODS[mode]!=='tidy-focus' && !(BLU.but||[]).includes(MOODS[mode])){const t=deg*RAD,cs=Math.cos(t),sn=Math.sin(t),F=FC.surface,X=F.mouth,g=q=>X[Math.max(0,Math.min(X.length-1,q-C0))],y0=Math.round((TOP-at('head',[X[X.length>>1]*PX,0,F.z])[2])/PX-.02)+11+BLU.y;
 for(const[c0,G_]of BLU.marks){const n=G_[0].length,S=[],D=[],m=c0+(n-1)/2,s=(g(Math.round(m+2))-g(Math.round(m-2)))/4,l=Math.hypot(1,s),nx=1/l,ny=-s/l;for(let q=c0-1;q<=c0+n;q++){const p=at('head',[(g(q)+nx*BLU.gap)*PX,(q-F.middle+.5+ny*BLU.gap)*PX,F.z]);S.push((p[1]*cs-p[0]*sn)/PX+CW/2);D.push((p[0]*cs+p[1]*sn)/PX)}
  for(let j=0;j+1<S.length;j++)if(S[j+1]>S[j])for(let x=Math.ceil(S[j]-.5);x+.5<S[j+1];x++){if(x<0||x>=CW)continue;const f=(x+.5-S[j])/(S[j+1]-S[j]),q=j-1+(f<.5?0:1),d=D[j]+(D[j+1]-D[j])*f;if(q<0||q>=n)continue;G_.forEach((r,i)=>{const y=y0+i;if(r[q]&&y>=0&&y<CH){const k=(y*CW+x)*2;bluB[k]=r[q];bluB[k+1]=Math.max(1,Math.min(255,Math.round(d*2+128)))}})}}}
 gl.bindTexture(gl.TEXTURE_2D,bluT);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,CW,CH,gl.RG,gl.UNSIGNED_BYTE,faceMask(bluB))};
const eyes=(mode,deg,face)=>{eyeB.fill(0);if(FC.surface)return onFace(mode,deg);const t=deg*RAD,wrap=a=>((a+180)%360+360)%360-180,E=L.eyes,near=Math.abs(wrap(face))<(FC.near||30),put=(x,y,c)=>{if(x>=0&&y>=0&&x<CW&&y<CH)eyeB[y*CW+x]=c+1},px=p=>(p[1]*Math.cos(t)-p[0]*Math.sin(t))/PX+CW/2,row=p=>Math.round((TOP-p[2])/PX-.02)+11;
 for(const e of FC.eyes){const u=e.out<0?wrap(-face):-wrap(-face),wi=even(terp(u,...FC.iris_turn)),ww=even(terp(u,...FC.white_turn));if(wi<2)continue;const src=mode===0?E.open:mode===2&&near?E.happy:E.shut,wh=ww===0?[]:ww===1?[e.white[1]]:[...Array(ww-1).fill(e.white[0]),e.white[1]],ir=FC.keep[wi].map(i=>e.iris[i]),cols=[...(ww?e.lash:[]),...wh,...ir],nl=ww?2:0,s=[];
  cols.forEach((q,j)=>{const v=[];for(let i=0;i<FC.rows;i++){let c=src[i][q-C0];if(FC.whole){if(FACE.includes(c))c=-1}else if(mode===0){if(j<nl)c=i?-1:c;else{if(i===0)c=INK;if(j<nl+wh.length&&i>4)c=-1}}else if(FACE.includes(c))c=-1;v.push(c)}s.push(v)});if(mode===0&&wi>4&&!FC.whole)for(let n=0;n<e.nose;n++)s.push([INK,...Array(FC.rows-1).fill(-1)]);
  let o=nl+wh.length;if(e.out>0){s.reverse();o=s.length-o-wi}const c=at('head',e.at),x0=Math.floor(px(c)-wi/2+.5)-o+(FC.slide?Math.round(terp(u,...FC.slide))*e.out:0),y0=row(c);s.forEach((v,j)=>v.forEach((q,i)=>{if(q>=0)put(x0+j,y0+i,q)}))}
 if((mode===2||SM&&SM.always)&&near&&SM){const c=at('head',SM.at),dx=Math.round(px(c))-CW/2+SM.shift,y0=row(c),M_=SM.mouth.map(ci);for(let i=SM.rows[0];i<SM.rows[1];i++)for(let q=SM.cols[0];q<SM.cols[1];q++){const v=(mode===2?E.happy:mode===1?E.shut:E.open)[i]?.[q-C0];if(i<SM.blush_rows&&v===ci(SM.blush_on)&&(q<SM.blush_skip[0]||q>SM.blush_skip[1]))put(q+dx,y0+i,ci(SM.blush));if(i>SM.rows[0]&&q>=SM.mouth_cols[0]&&q<=SM.mouth_cols[1]&&M_.includes(v))put(q+dx,y0+i,v)}}
 gl.bindTexture(gl.TEXTURE_2D,eyeT);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,CW,CH,gl.RED,gl.UNSIGNED_BYTE,eyeB)};
/* stamps: small ornaments (flowers, suns, stars, laces) are drawn dot by dot like the eyes. Each hangs on one point of the body, lands on whole dots, loses columns evenly as it turns away, and whatever is in front covers it */
const stamps=(h,sideStars)=>{stB.fill(0);const cs=Math.cos(h),sn=Math.sin(h);for(const s of STM){const p=[0,0,0],blend=new Array(9).fill(0),t=[0,0,0],u=[0,0,0];for(let j=0;j<4;j++){const w=s.w[j];if(w)for(let k=0;k<3;k++){const o=(s.b[j]*3+k)*4,B=q=>bone[o]*q[0]+bone[o+1]*q[1]+bone[o+2]*q[2];p[k]+=w*(B(s.p)+bone[o+3]);
    for (let c = 0; c < 3; c++) blend[k*3+c] += w * bone[o+c];
    t[k]+=w*B(s.t);u[k]+=w*B(s.u)}}
  if(sideStars && s.b[0]===id.hips)for(let k=0;k<3;k++) [t[k],u[k]]=[-u[k],t[k]];
  const n = transformNormal(blend, s.n);
  if(n[0]*cs+n[1]*sn<.16)continue;const f=s.s[0].length*Math.max(0,t[1]*cs-t[0]*sn),S=s.v?[s.s,...s.v].reduce((a,b)=>Math.abs(b[0].length-f)<Math.abs(a[0].length-f)?b:a):s.s,W=S[0].length,H=S.length,odd=W&1,m=s.v?W:odd?2*Math.round((f-1)/2)+1:2*Math.round(f/2),sp=s.s[0].length/W;if(m<1||f<.6)continue;
  const X=(p[1]*cs-p[0]*sn)/PX+CW/2,Y=(TOP-p[2])/PX+11,D=(p[0]*cs+p[1]*sn)/PX,td=t[0]*cs+t[1]*sn,ud=(u[0]*cs+u[1]*sn)/Math.max(.3,Math.abs(u[2])),x0=Math.round(X-m/2),y0=Math.round(Y-s.r-.5);
  for(let i=0;i<m;i++){const a=i-(m-1)/2,b=m>1?a*(W-1)/(m-1):0,q=(W-1)/2+Math.sign(b)*(odd?Math.round(Math.abs(b)):Math.round(Math.abs(b)-.5)+.5);for(let r=0;r<H;r++){const c=S[r][q],x=x0+i,y=y0+r;if(c<0||x<0||y<0||x>=CW||y>=CH)continue;const k=(y*CW+x)*4,d=Math.max(1,Math.min(255,Math.round((D+(q-(W-1)/2)*sp*td+(s.r-r)*ud)*2+128)));if(stB[k]&&stB[k+1]>d)continue;stB[k]=c+1;stB[k+1]=d;stB[k+2]=s.g;stB[k+3]=255}}}
 gl.bindTexture(gl.TEXTURE_2D,stT);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,CW,CH,gl.RGBA,gl.UNSIGNED_BYTE,stB)};
// ---- one new picture
const empty=gl.createVertexArray(),full=(p,t,u,x)=>{p.use(u,x);gl.bindFramebuffer(gl.FRAMEBUFFER,t.f);gl.viewport(0,0,t.w,t.h);gl.bindVertexArray(empty);gl.drawArrays(gl.TRIANGLES,0,3)};
const pbo=gl.createBuffer();gl.bindBuffer(gl.PIXEL_PACK_BUFFER,pbo);gl.bufferData(gl.PIXEL_PACK_BUFFER,CW*CH*4,gl.STREAM_READ);gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null);let fence=null;const seen=new Uint8Array(CW*CH*4);
/* s: the pose above, plus yaw (which way she faces in the room, radians) and eye 0 open, 1 shut, 2 smile; mood: which open face (3 and up: face.moods, only with face.surface). deg: from which side the viewer sees her */
const render=(s,view,frameOnly=false)=>{pose(s);
 faceRoll = null;
 sideGaze=s.sideGaze>=.5;
 yawn=s.yawn;
 stretch=s.stretch;
 thinking=s.chinRest && s.downGaze>=.5 && !s.mood && FC.layers?.open;
 speech=s.speech??(s.phone?.smile?{mouth:0,fade:0}:undefined);
 if ((s.hanging || s.chinRest || s.seated) && FC.surface) {
   const r = M[id.head].r, angle = Math.atan2(-r[5], r[8]);
   faceRoll = { c: Math.cos(angle), s: Math.sin(angle), origin: worldAt('head', L.heads[id.head]) };
 }
 const h=view-s.yaw,deg=h/RAD;gl.disable(gl.BLEND);if(stT)stamps(h,s.sideStars);const md=s.eye===1&&(s.mood===2||(FC.still||[]).includes(MOODS[s.mood]))?s.mood:s.eye||s.mood||0;if(BLU)blush(md===1?s.mood||0:md,deg);eyes(md,deg,deg-(s.look||0));
 const uBristle=[s.bristle||0,s.tailBristle??s.bristle??0], uFists=s.fists||[0,0], uAnkles=s.ankles?s.ankles.map(d=>d*RAD):[0,0];
 const uFold=s.chinRest?uFists:[0,0];
 const uDrape=folds.map(f=>f.coverage);
 const raised=uDrape.some(v=>v>0);
 const wrists=!s.chinRest && !s.phone && s.yawn===undefined && s.wrists;
 // 1 for a mesh, -1 for fading sleeves without painted creases, 0 otherwise.
 const uMesh=wrists ? wrists.map(w=>w?1:-1) : [0,0];
 // Negative curl keeps the existing prop, chin-rest or face-contact hand.
 const uCurl=uFists.map((v,i)=>uFold[i]>.05?-1:v);
 const palms=[],cuffs=[];
 // Project the same palm centre as the folded mesh. Snap the whole hand,
 // never individual fingers, while the raised forearm points up and in.
 const noPalm=[0,0,0,0];
 let palm=noPalm;
 const uCenters=uFold[0]||uFold[1]?['foreL','foreR'].flatMap((name,i)=>{
   const r=M[id[name]].r,sign=i?-1:1;
   const point=worldAt(name,[7.45,sign*40.6,31].map(v=>v*PX));
   const reach=sign*(s.phone || s.yawn!==undefined ?3.4:i?3.75:5.8)*PX/Math.hypot(r[1],r[4],r[7]);
   const [x,y,z]=point.map((v,j)=>v+reach*r[3*j+1]);
   if(s.phone){
     palms.push([x/PX,y/PX,z/PX]);
     cuffs.push(point.map(v=>v/PX));
   }
   const roll=i && !s.phone ? uFold[i]*PX : 0;
   const cx=CW/2+((y+.95*roll)*Math.cos(h)-(x+.7*roll)*Math.sin(h))/PX,cy=(TOP-z-.9*roll)/PX+11;
   if(!i && !s.phone && yawn!==undefined && uFold[0]>.5 && r[4]<0 && r[7]>0){
     const rub=yawn==='rub';
     palm=[Math.round(cx-4),Math.round(cy-(rub?3:3.5)),x*Math.cos(h)+y*Math.sin(h),rub?2:1];
   }
   return [cx,cy];
 }):[0,0,0,0];
 (s.chinRest?P.chin:P.geo).use({uTidy:s.tidying?1:0,uWrist:[0,0,0,0],uMesh,uDrape,uCurl,uB:bone,uBristle,uFists,uFold,uAnkles,uYawnHand:palm[3],uPhone:s.phone?1:s.yawn!==undefined?-1:0,uH:[Math.cos(h),Math.sin(h)]},{uT:skin});gl.bindFramebuffer(gl.FRAMEBUFFER,B.g.f);gl.viewport(0,0,B.g.w,B.g.h);gl.clearBufferfv(gl.COLOR,0,[0,0,0,0]);gl.clearBufferfv(gl.COLOR,1,[0,0,0,-9]);gl.clearBufferfv(gl.DEPTH,0,[1]);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.bindVertexArray(vao);gl.drawElements(gl.TRIANGLES,L.nf*3,gl.UNSIGNED_INT,0);
 if(raised){
   gl.bindVertexArray(empty);
   drawSleeves(worldAt,h,folds,uCurl,eyeT,collision.support,stretch,uMesh);
 }
 wristGaps=null;
 if(wrists){
   wristGaps=[];
   drawWrist??=wristRenderer(gl,L,P.geo,skin);
   wrists.forEach((pose,i)=>{
     if(!pose)return;
     const side=i?-1:1,name=i?'foreR':'foreL';
     const wrist=worldAt(name,[7.45*PX,side*40.6*PX,31*PX]);
     wristGaps.push(...drawWrist(pose,side,M[id[name]].r,wrist,[Math.cos(h),Math.sin(h)]));
   });
 }
 const hands=s.phone && palms.length===2 ? phoneGrip(palms,s.phone) : undefined;
 grip=hands?.reveal>0 ? hands : undefined;
 if(hands){gl.bindVertexArray(empty);drawPhone(hands,[Math.cos(h),Math.sin(h)],uFold,cuffs,uDrape)}
 gl.disable(gl.DEPTH_TEST);
 full(P.vote,B.a,{},{uA:B.g.t[0],uN:B.g.t[1]});
 const keepHand=s.phone || (raised && !s.chinRest) ? 1 : 0;
 full(P.tidy,B.b,{uFirst:1,uPhone:keepHand,uPalm:noPalm},{uA:B.a.t[0],uN:B.a.t[1]});
 full(P.tidy,B.a,{uFirst:0,uPhone:keepHand,uPalm:noPalm},{uA:B.b.t[0],uN:B.b.t[1]});
 full(P.tidy,B.b,{uFirst:0,uPhone:keepHand,uPalm:palm},{uA:B.a.t[0],uN:B.a.t[1]});
 full(P.ink,B.o,{uFold,uCenters,uYawnHand:palm[3],uRaised:raised?1:0,uRound:s.phone?-1:s.yawn!==undefined && uFold[0]>.5?2:Math.max(...uFists),uTol:FC.surface?FC.surface.hair[0]+(FC.surface.hair[1]-FC.surface.hair[0])*Math.max(0,Math.min(1,(Math.abs(((deg-(s.look||0)+180)%360+360)%360-180)-45)/35)):0,uOver:FC.over&&Math.abs(((deg-(s.look||0)+180)%360+360)%360-180)>FC.over?1:0},{uA:B.b.t[0],uN:B.b.t[1],uE:eyeT,...(stT?{uK:stT}:{}),...(BLU?{uB:bluT}:{})});
 // ActorFrame reads this frame's colour and picking mask directly. The
 // delayed hit buffer and 16 room-light silhouettes are for scene users.
 if(frameOnly){gl.bindVertexArray(null);return}
 if(!fence){gl.bindFramebuffer(gl.FRAMEBUFFER,B.o.f);gl.readBuffer(gl.COLOR_ATTACHMENT2);gl.bindBuffer(gl.PIXEL_PACK_BUFFER,pbo);gl.readPixels(0,0,CW,CH,gl.RGBA,gl.UNSIGNED_BYTE,0);gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null);gl.readBuffer(gl.COLOR_ATTACHMENT0);fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0)}
 P.sil.use({uB:bone,uBristle,uFists,uFold,uAnkles,uYaw:s.yaw},{});gl.bindFramebuffer(gl.FRAMEBUFFER,B.s.f);gl.viewport(0,0,B.s.w,B.s.h);gl.clearBufferfv(gl.COLOR,0,[0,0,0,0]);gl.bindVertexArray(vao);gl.drawElementsInstanced(gl.TRIANGLES,L.ns*3,gl.UNSIGNED_INT,L.nf*12,DIRS);gl.bindVertexArray(null)};
// which dots are hers, a frame late, without waiting for the card
const poll=()=>{if(!fence)return;const r=gl.clientWaitSync(fence,0,0);if(r===gl.ALREADY_SIGNALED||r===gl.CONDITION_SATISFIED){gl.bindBuffer(gl.PIXEL_PACK_BUFFER,pbo);gl.getBufferSubData(gl.PIXEL_PACK_BUFFER,0,seen);gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null);gl.deleteSync(fence);fence=null}};
const wb=Uint8Array.from(atob(O.walk||''),c=>c.charCodeAt(0)),[WX,WY]=O.walkDim||[0,0],wall=(i,j)=>i<0||j<0||i>=WX||j>=WY||(wb[(j*WX+i)>>3]>>(7-((j*WX+i)&7))&1)===1;
return{get wristGaps(){return wristGaps},get sleevesRaised(){return folds?.some(f=>f.coverage>0)},get clothMoving(){return cuffSprings.moving},resetCuffs:()=>cuffSprings.reset(),get phoneGrip(){return grip},bristleMs,CW,MOODS,collision,pose,render,poll,wall,WX,WY,cast:B.o.t[0],nor:B.o.t[1],mask:B.o.t[2],sil:B.s.t[0],B,hits:(u,v)=>u>=0&&v>=0&&u<CW&&v<CH&&seen[(v*CW+u)*4]>0,bone}};
