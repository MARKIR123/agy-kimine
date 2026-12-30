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
export function projectCreases(creases,r,origin,view,visible) {
  const [c,s]=view;
  const lines=[],occupied=[];
  const project=point=>{
    const [x,y,z]=[0,3,6].map(i=>r[i]*point[0]+r[i+1]*point[1]+r[i+2]*point[2]);
    return [Math.floor(origin[0]+y*c-x*s),Math.floor(origin[1]-z),origin[2]+x*c+y*s];
  };
  const gap=(a,b)=>Math.max(Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1]));
  creases.forEach(({anchors,normal,facing:threshold=.38},i)=>{
    const n=transformNormal(r,normal);
    const facing=n[0]*c+n[1]*s;
    visible[i]=facing>threshold-(visible[i] ? .09 : 0);
    if(!visible[i] || lines.length>=18)return;
    const [a,b]=anchors.map(project);
    if(!gap(a,b) || gap(a,b)>2)return;
    // At this scale a diagonal pair reads as two specks. Use a connected
    // elbow on diagonals and quantize shallower strokes to the major axis.
    const dx=b[0]-a[0],dy=b[1]-a[1];
    if(Math.abs(dx)>Math.abs(dy))b[1]=a[1];
    else if(Math.abs(dx)<Math.abs(dy))b[0]=a[0];
    else{
      b[0]=a[0]+Math.sign(dx);
      b[1]=a[1]+Math.sign(dy);
    }
    const dots=[a,b];
    if(gap(a,b)===2)dots.push([(a[0]+b[0])/2,(a[1]+b[1])/2]);
    else if(dx && dy && Math.abs(dx)===Math.abs(dy))dots.push([a[0],b[1]]);
    if(occupied.some(q=>dots.some(p=>gap(p,q)<2)))return;
    occupied.push(...dots);
    lines.push(...a,...b);
  });
  return lines;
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
    return projectCreases(shapes[shape].creases,r,origin,uH,history.get(key));
  };
}
