function make(w,h) {
  const cv=document.createElement('canvas');
  cv.width=w; cv.height=h;
  const c=cv.getContext('2d');
  c.imageSmoothingEnabled=false;
  c.fillStyle='#182031';
  c.fillRect(0,0,w,h);
  return c;
}
// Track the projected chest between the shoulders, from bow to waistband.
// Include both the lit palette and the unlit skin colours. Count diagonals.
const rgb=(r,g,b)=>(r<<16)|(g<<8)|b;
const skin=new Set(data.lines.skin.flatMap(h=>[
  parseInt(h,16), ...data.tones.map(t=>rgb(...t[data.hex.indexOf(h)])),
]));
function chestProjection(frame,yaw) {
  const m=frame.LM.bone, i=12*data.names.indexOf('chest');
  return (y,z)=>{
    const a=k=>m[i+k]*.18+m[i+k+1]*y+m[i+k+2]*z+m[i+k+3];
    return [frame.W/2+(Math.cos(yaw)*a(4)+Math.sin(yaw)*a(0))/data.px,
      (frame.H-144)/2+11+(data.top-a(8))/data.px];
  };
}
function bellySkin(img,yaw,frame) {
  // Include the whole bow-to-waist band plus a few rows on either side.
  // Count every skin-coloured dot, including disconnected cuff highlights.
  const project=chestProjection(frame,yaw);
  const cx=Math.round(project(0,.23)[0]);
  const top=Math.round(project(0,.31)[1]),bottom=Math.round(project(0,.15)[1]);
  let n=0;
  for(let y=top;y<=bottom;y++)for(let x=cx-6;x<=cx+6;x++){
    const k=(y*frame.W+x)*4,d=img.data;
    if(d[k+3] && skin.has(rgb(d[k],d[k+1],d[k+2])))n++;
  }
  return n;
}
