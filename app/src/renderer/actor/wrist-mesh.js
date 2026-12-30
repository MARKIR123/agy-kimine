import { yawnHand } from './yawn-face.js';
import shapes from './wrist-mesh.json';
import { mul, transformNormal } from './rig.js';

function angle(value=0, limit) {
  return Math.max(-limit, Math.min(limit, value))*Math.PI/180;
}

// Columns are palm normal, direction along the fingers, thumb side.
// Mirror in forearm space before applying the solved bone transform.
export function wristBasis(fore, side, pose) {
  let {twist:roll,bend:flex,side:lean}=pose;
  if(pose.wave){
    // Aim the palm along the actor's forward axis. Keep half the arm's
    // sideways swing, even as the forearm rolls across the face.
    const deg=180/Math.PI;
    roll=deg*Math.atan2(-fore[2],fore[0]);
    flex=-deg*Math.atan2(side*fore[1],Math.hypot(fore[0],fore[2]));
    const tilt=deg*Math.atan2(fore[4],side*fore[7]);
    lean=tilt<0 ? tilt : .62*tilt;
  }
  const a=angle(roll,90), b=angle(flex,50), c=angle(lean,25);
  const {cos,sin}=Math;
  const twist=[cos(a),0,sin(a), 0,1,0, -sin(a),0,cos(a)];
  const bend=[cos(b),sin(b),0, -sin(b),cos(b),0, 0,0,1];
  const tilt=[1,0,0, 0,cos(c),-sin(c), 0,sin(c),cos(c)];
  const mirror=[1,0,0, 0,side,0, 0,0,1];
  return mul(fore,mul(mirror,mul(twist,mul(bend,tilt))));
}

// Project with the same joint, camera and dot scale as the vertex shader.
// Visibility belongs to a particular hand and shape, never to the other arm.
export function projectCreases(creases,r,origin,view,visible,open=false) {
  const [c,s]=view;
  const project=point=>{
    const [x,y,z]=[0,3,6].map(i=>r[i]*point[0]+r[i+1]*point[1]+r[i+2]*point[2]);
    return [origin[0]+y*c-x*s,origin[1]-z,origin[2]+x*c+y*s];
  };
  const gaps=[];
  creases.forEach(({anchors,normal,facing,thumb},i)=>{
    const n=transformNormal(r,normal);
    visible[i]=n[0]*c+n[1]*s>facing-(visible[i] ? .09 : 0);
    if(!visible[i])return;
    const [[x,y,z],[u,v]]=anchors.map(project);
    if(Math.hypot(u-x,v-y)<.7)return;
    const a=Math.round(Math.atan2(v-y,u-x)*4/Math.PI)*Math.PI/4;
    gaps.push({x:Math.floor(x),y:Math.floor(y),z,open,thumb,
      dx:Math.round(Math.cos(a)),dy:Math.round(Math.sin(a)),vertical:Math.abs(v-y)>Math.abs(u-x)});
  });
  return gaps;
}

// The native palette and part/depth buffers include the final outline.
// Reserve whole strokes, fingers first, so a thumb can never join a gap.
export function inkFingerGaps(gaps,L,width,color,mask) {
  const ink=L.hex.indexOf(L.lines.ink)+1, line=L.hex.indexOf('da8096')+1;
  const hand=p=>color[p] && mask[p+3]===L.G.hand;
  const outline=p=>hand(p) && (color[p]===ink || color[p]===yawnHand.contour+1);
  const skin=p=>hand(p) && !outline(p) && color[p]!==line;
  const row=4*width;
  const clear=p=>{
    for(let y=-row;y<=row;y+=row)for(let x=-4;x<=4;x+=4)
      if(hand(p+x+y) && color[p+x+y]===line)return false;
    return true;
  };
  for(const {x,y,z,dx,dy,vertical,thumb,open} of gaps){
    const step=4*dx+row*dy;
    let edge=4*(y*width+x);
    if(!hand(edge) || Math.abs((mask[edge+2]-128)*.5-z)>2.35)continue;
    for(let i=0;i<3 && skin(edge);i++)edge-=step;
    if(!outline(edge) && !(thumb && mask[edge+3]===L.G.cuff))continue;
    // Diagonal rays hit a staircase. Use the better of its two inward
    // normals for a straight, four-connected stroke without an elbow.
    const axes=vertical ? [row*dy,4*dx] : [4*dx,row*dy];
    for(const d of axes){
      if(!d)continue;
      const a=edge+d,b=a+d,c=b+d,across=Math.abs(d)===4 ? row : 4;
      if(!skin(a) || !skin(b) || !clear(a) || !clear(b))continue;
      // Only inset an exposed, flat silhouette. Never punch through
      // cheek, sleeve or hair, or deepen an existing notch.
      const notch=!thumb && !color[edge-d] && outline(edge-across) && outline(edge+across)
        && skin(c) && clear(c);
      const third=notch || (open && skin(c) && clear(c));
      if(notch){
        color[edge]=0;
        mask.fill(0,edge,edge+4);
        color[a]=ink;
        mask[a]=255;
      }else color[a]=line;
      color[b]=line;
      if(third)color[c]=line;
      break;
    }
  }
}

function upload(gl,L,shape) {
  const vao=gl.createVertexArray();
  gl.bindVertexArray(vao);
  const vertices=[];
  for(const [a,b,c] of shape.triangles)for(const index of [a,b,c]){
    const [x,y,z,nx,ny,nz]=shape.points[index], scale=L.px/(64*1.2);
    vertices.push(x*scale,y*scale,z*scale,L.G.hand,
      nx/127,ny/127,nz/127);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.STATIC_DRAW);
  for(const [attr,size,offset] of [[0,3,0],[1,1,3],[2,3,4]]){
    gl.enableVertexAttribArray(attr);
    gl.vertexAttribPointer(attr,size,gl.FLOAT,false,28,4*offset);
  }
  return {vao,count:shape.triangles.length*3};
}

// Reuse the body's skin shader, depth buffer, palette, vote and ink. All
// vertices carry weight 1 on the wrist joint, supplied as bone zero.
export function wristRenderer(gl,L,geo,skin) {
  const history=new Map();
  const meshes=new Map();
  return (pose,side,fore,wrist,uH)=>{
    const {shape}=pose;
    if(!meshes.has(shape))meshes.set(shape,upload(gl,L,shapes[shape]));
    const {vao,count}=meshes.get(shape);
    const r=wristBasis(fore,side,pose);
    // Lock the finger row to the pixel grid as the wrist travels. Apply
    // one sub-dot correction to the joint, including all its anchors.
    if(pose.wave){
      const [c,s]=uH;
      const x=(wrist[1]*c-wrist[0]*s)/L.px+8*(r[4]*c-r[1]*s);
      const shift=(Math.floor(x)+.5-x)*L.px;
      wrist=[wrist[0]-s*shift,wrist[1]+c*shift,wrist[2]];
    }
    const uB=wrist.flatMap((t,i)=>[...r.slice(i*3,i*3+3),t]);

    const zero=[0,0];
    geo.use({uB,uH,uDrape:zero,uCurl:zero,uFists:zero,uAnkles:zero,uBristle:zero,
      uMesh:zero,uWrist:[...r.slice(6),shape==='fist'?3.92:4.5]},{uT:skin});
    gl.bindVertexArray(vao);
    gl.vertexAttribI4ui(4,0,0,0,0);
    gl.vertexAttrib4f(5,1,0,0,0);
    gl.drawArrays(gl.TRIANGLES,0,count);
    const [x,y,z]=wrist.map(t=>t/L.px), [c,s]=uH;
    const origin=[(L.width||128)/2+y*c-x*s,L.top/L.px+11-z,x*c+y*s];
    const key=shape+side;
    if(!history.has(key))history.set(key,[]);
    return projectCreases(shapes[shape].creases,r,origin,uH,history.get(key),shape==='open');
  };
}
