// The annoyed layer has a fixed four-row aperture beneath the lashes.
// Its irises normally sit two columns right of centre. Bring both back
// over the elbow, then lower them together, preserving the mouth and brows.
export function thinkingEyes(src:number[][], origin:number, down:number) {
  if(!down)return src;
  const rows=src.map(row=>row.slice());
  for(const [start,end] of [[31,39],[49,57]]){
    for(let y=4;y<=7;y++){
      const row=src[y];
      const white=row.slice(start-origin,end-origin+1).find(c=>c>=0);
      if(white===undefined)continue;
      for(let x=start;x<=end;x++){
        const col=x-origin;
        if(row[col]<0)continue;
        const iris=y-down>=4 && x+2<=end ? src[y-down][col+2] : -1;
        rows[y][col]=iris<0 ? white : iris;
      }
    }
  }
  return rows;
}
