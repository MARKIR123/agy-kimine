import shapes from './wrist-mesh.json';

function angle(value=0, limit) {
  return Math.max(-limit, Math.min(limit, value))*Math.PI/180;
}

// Columns are palm normal, direction along the fingers, thumb side.
// Mirror in forearm space before applying the solved bone transform.
export function wristBasis(fore, side, pose, out=new Array(9)) {
  let {twist:roll,bend:flex,side:lean}=pose;
  if(pose.shape==='wave'){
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
  const ca=cos(a),sa=sin(a),cb=cos(b),sb=sin(b),cc=cos(c),sc=sin(c);
  // Multiply each row by mirror, twist, bend and tilt in place.
  for(let i=0;i<9;i+=3){
    const x=fore[i]*ca-fore[i+2]*sa,y=side*fore[i+1],z=fore[i]*sa+fore[i+2]*ca;
    const along=x*sb+y*cb;
    out[i]=x*cb-y*sb;
    out[i+1]=along*cc+z*sc;
    out[i+2]=z*cc-along*sc;
  }
  return out;
}

function upload(gl,L,shape) {
  const vao=gl.createVertexArray();
  gl.bindVertexArray(vao);
  // Index the shared vertices so the GPU only skins each point once.
  const vertices=[],scale=L.px/(64*1.2);
  for(const [x,y,z,nx,ny,nz] of shape.points){
    vertices.push(x*scale,y*scale,z*scale,L.G.hand,nx/127,ny/127,nz/127);
  }
  const indices=new Uint16Array(shape.triangles.length*3);
  let k=0;
  for(const [a,b,c] of shape.triangles){
    indices[k++]=a;indices[k++]=b;indices[k++]=c;
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,indices,gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.STATIC_DRAW);
  for(const [attr,size,offset] of [[0,3,0],[1,1,3],[2,3,4]]){
    gl.enableVertexAttribArray(attr);
    gl.vertexAttribPointer(attr,size,gl.FLOAT,false,28,4*offset);
  }
  return {vao,count:indices.length};
}

// Reuse the body's skin shader, depth buffer, palette, vote and ink. All
// vertices carry weight 1 on the wrist joint, supplied as bone zero.
export function wristRenderer(gl,L,geo,skin) {
  const meshes=new Map(),r=new Array(9),zero=[0,0],textures={uT:skin};
  const uB=new Float32Array(12),uWrist=new Float32Array(4);
  const uniforms={uB,uWrist,uH:zero,uDrape:zero,uFists:zero,uAnkles:zero,
    uBristle:zero,uMesh:zero,uTidy:0};
  return (pose,side,fore,wrist,uH)=>{
    const {shape}=pose;
    if(!meshes.has(shape))meshes.set(shape,upload(gl,L,shapes[shape]));
    const {vao,count}=meshes.get(shape);
    wristBasis(fore,side,pose,r);
    for(let i=0;i<9;i++)r[i]*=pose.size??1;
    let [wx,wy,wz]=wrist;
    // Snap the tip row as a unit. Its one-dot dip should survive the
    // four subpixel samples even when the arm passes across the hair.
    if(shape==='wave'){
      const [c,s]=uH;
      const x=(wrist[1]*c-wrist[0]*s)/L.px+10*(r[4]*c-r[1]*s);
      const z=(wrist[2]-L.top)/L.px+10.6*r[7];
      const shift=(Math.floor(x)+.5-x)*L.px;
      wx-=s*shift;
      wy+=c*shift;
      wz+=(Math.round(z)-z)*L.px;
    }
    for(let i=0;i<3;i++){
      uB[4*i]=r[3*i];uB[4*i+1]=r[3*i+1];uB[4*i+2]=r[3*i+2];
      uWrist[i]=r[i+6];
    }
    uB[3]=wx;uB[7]=wy;uB[11]=wz;
    uWrist[3]=shape==='fist'?3.92:4.5;
    uniforms.uH=uH;
    geo.use(uniforms,textures);
    gl.bindVertexArray(vao);
    gl.vertexAttribI4ui(4,0,0,0,0);
    gl.vertexAttrib4f(5,1,0,0,0);
    gl.drawElements(gl.TRIANGLES,count,gl.UNSIGNED_SHORT,0);
  };
}
