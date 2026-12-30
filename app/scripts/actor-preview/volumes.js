export function drawVolumes(ctx,frame,data,x,y,z) {
  const {volumes,depths,yaw,body}=frame.LM.collision.snapshot();
  const hot=new Set(Object.keys(depths).flatMap(k=>k.split('/')));
  const c=Math.cos(yaw),s=Math.sin(yaw);
  ctx.save();
  ctx.translate(x+frame.W*z/2,y+((frame.H-144)/2+11+data.top/data.px)*z);
  ctx.scale(z,z);
  const point=p=>[p[1]*c+p[0]*s,-p[2]];
  ctx.lineWidth=1.5/z;
  for(const v of volumes){
    const a=point(v.a),b=point(v.b);
    ctx.strokeStyle=hot.has(v.name)?'#ff3449':'#00e2bf';
    ctx.beginPath();
    if(v.axes){
      const m=v.basis;
      let xx=0,yy=0,xy=0;
      for(let i=0;i<3;i++){
        const u=(s*m[i]+c*m[3+i])*v.axes[i],w=-m[6+i]*v.axes[i];
        xx+=u*u;yy+=w*w;xy+=u*w;
      }
      const d=Math.hypot(xx-yy,2*xy);
      ctx.ellipse(...a,Math.sqrt((xx+yy+d)/2),Math.sqrt(Math.max(0,(xx+yy-d)/2)),.5*Math.atan2(2*xy,xx-yy),0,Math.PI*2);
    }else{
      const r=Math.atan2(b[1]-a[1],b[0]-a[0])+Math.PI/2;
      ctx.arc(...a,v.radius,r,r+Math.PI);
      ctx.arc(...b,v.radius,r-Math.PI,r);
      ctx.closePath();
    }
    ctx.stroke();
  }
  if(body){
    ctx.strokeStyle=hot.has(body.rim?'nest':'floor')?'#ff3449':'#00e2bf';
    ctx.beginPath();
    ctx.moveTo(-64,-body.floor);ctx.lineTo(64,-body.floor);
    if(body.rim){
      const {y,z,scale}=body.rim;
      ctx.roundRect(y-58,-z-7*scale,116,14*scale,7*scale);
    }
    ctx.stroke();
  }
  ctx.restore();
}
