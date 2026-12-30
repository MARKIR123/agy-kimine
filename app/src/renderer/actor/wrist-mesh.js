import shapes from './wrist-mesh.json';
import { mul } from './rig.js';

function angle(value=0, limit) {
  return Math.max(-limit, Math.min(limit, value))*Math.PI/180;
}

// Columns are palm normal, direction along the fingers, thumb side.
// Mirror in forearm space before applying the solved bone transform.
export function wristBasis(fore, side, pose) {
  const a=angle(pose.twist,90), b=angle(pose.bend,50), c=angle(pose.side,25);
  const {cos,sin}=Math;
  const twist=[cos(a),0,sin(a), 0,1,0, -sin(a),0,cos(a)];
  const bend=[cos(b),sin(b),0, -sin(b),cos(b),0, 0,0,1];
  const tilt=[1,0,0, 0,cos(c),-sin(c), 0,sin(c),cos(c)];
  const mirror=[1,0,0, 0,side,0, 0,0,1];
  return mul(fore,mul(mirror,mul(twist,mul(bend,tilt))));
}

// Each layer is a 16-dot patch at two texels per dot. UVs are fixed to
// the mesh. Swap to plain skin as the marked surface turns edge-on.
function material(gl,L,marks) {
  const [skin,shadow]=L.lines.skin.map(h=>L.hex.indexOf(h));
  const data=new Uint8Array(5*32*32);
  data.fill(skin);
  data.fill(shadow,3*1024,4*1024);
  const line=L.hex.indexOf('da8096');
  if(marks){
    for(let i=0;i<1024;i++){
      const z=(i%32+.5)/2-8, y=(Math.floor(i/32)+.5)/2-4;
      if(y>5.5 && Math.abs(Math.abs(z)-1.5)<.5)data[1024+i]=line;
      if(z>-.35 && y>3.22-.4*z && y<4.4-.4*z)data[1024+i]=shadow;
      if(y>4.5-.44*z)data[2048+i]=line;
      if(y>6.0 && y<10.5 && Math.abs(z)<3.2 && Math.abs(z-2.5*Math.round(z/2.5))<.55)data[4096+i]=line;
      if(z>2.25 && z<4.2 && Math.abs(y-1.05*z)<.52)data[4096+i]=line;
    }
  }
  const texture=gl.createTexture(), t=gl.TEXTURE_2D_ARRAY;
  gl.bindTexture(t,texture);
  gl.texStorage3D(t,1,gl.R8,32,32,5);
  gl.texSubImage3D(t,0,0,0,0,32,32,5,gl.RED,gl.UNSIGNED_BYTE,data);
  gl.texParameteri(t,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
  gl.texParameteri(t,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
  return texture;
}

function upload(gl,L,shape) {
  const vao=gl.createVertexArray();
  gl.bindVertexArray(vao);
  const vertices=[];
  for(const [a,b,c,layer] of shape.triangles)for(const index of [a,b,c]){
    const [x,y,z,nx,ny,nz]=shape.points[index], scale=L.px/(64*1.2);
    vertices.push(x*scale,y*scale,z*scale,L.G.hand+32*layer,
      nx/127,ny/127,nz/127,(z/64+8)/16,(y/64+4)/16);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.STATIC_DRAW);
  for(const [attr,size,offset] of [[0,3,0],[1,1,3],[2,3,4],[3,2,7]]){
    gl.enableVertexAttribArray(attr);
    gl.vertexAttribPointer(attr,size,gl.FLOAT,false,36,4*offset);
  }
  return {vao,count:vertices.length/9};
}

// Reuse the body's skin shader, depth buffer, palette, vote and ink. All
// vertices carry weight 1 on the wrist joint, supplied as bone zero.
export function wristRenderer(gl,L,geo) {
  const textures=[material(gl,L,false),material(gl,L,true)];
  const meshes=new Map();
  return (pose,side,fore,wrist,uH)=>{
    const {shape}=pose;
    if(!meshes.has(shape))meshes.set(shape,upload(gl,L,shapes[shape]));
    const {vao,count}=meshes.get(shape);
    const r=wristBasis(fore,side,pose);
    const uB=wrist.flatMap((t,i)=>[...r.slice(i*3,i*3+3),t]);
    const facing=r[0]*uH[0]+r[3]*uH[1];
    const zero=[0,0];
    geo.use({uB,uH,uDrape:zero,uCurl:zero,uFists:zero,uAnkles:zero,uBristle:zero,
      uMesh:zero},{uT:textures[+(facing>.63)]});
    gl.bindVertexArray(vao);
    gl.vertexAttribI4ui(4,0,0,0,0);
    gl.vertexAttrib4f(5,1,0,0,0);
    gl.drawArrays(gl.TRIANGLES,0,count);
  };
}
