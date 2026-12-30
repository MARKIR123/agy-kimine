import shapes from './wrist-mesh.json';
import { mul } from './rig.js';

function angle(value=0, limit) {
  return Math.max(-limit, Math.min(limit, value))*Math.PI/180;
}

// Columns are palm normal, direction along the fingers, thumb side.
// Mirror in forearm space before applying the solved bone transform.
export function wristBasis(fore, side, pose) {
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
  const twist=[cos(a),0,sin(a), 0,1,0, -sin(a),0,cos(a)];
  const bend=[cos(b),sin(b),0, -sin(b),cos(b),0, 0,0,1];
  const tilt=[1,0,0, 0,cos(c),-sin(c), 0,sin(c),cos(c)];
  const mirror=[1,0,0, 0,side,0, 0,0,1];
  return mul(fore,mul(mirror,mul(twist,mul(bend,tilt))));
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
  const meshes=new Map();
  return (pose,side,fore,wrist,uH)=>{
    const {shape}=pose;
    if(!meshes.has(shape))meshes.set(shape,upload(gl,L,shapes[shape]));
    const {vao,count}=meshes.get(shape);
    const r=wristBasis(fore,side,pose).map(v=>v*(pose.size??1));
    // Snap the tip row as a unit. Its one-dot dip should survive the
    // four subpixel samples even when the arm passes across the hair.
    if(shape==='wave'){
      const [c,s]=uH;
      const x=(wrist[1]*c-wrist[0]*s)/L.px+10*(r[4]*c-r[1]*s);
      const z=(wrist[2]-L.top)/L.px+10.6*r[7];
      const shift=(Math.floor(x)+.5-x)*L.px;
      wrist=[wrist[0]-s*shift,wrist[1]+c*shift,wrist[2]+(Math.round(z)-z)*L.px];
    }
    const uB=wrist.flatMap((t,i)=>[...r.slice(i*3,i*3+3),t]);

    const zero=[0,0];
    geo.use({uB,uH,uDrape:zero,uFists:zero,uAnkles:zero,uBristle:zero,
      uMesh:zero,uTidy:0,uWrist:[...r.slice(6),shape==='fist'?3.92:4.5]},{uT:skin});
    gl.bindVertexArray(vao);
    gl.vertexAttribI4ui(4,0,0,0,0);
    gl.vertexAttrib4f(5,1,0,0,0);
    gl.drawArrays(gl.TRIANGLES,0,count);
  };
}
