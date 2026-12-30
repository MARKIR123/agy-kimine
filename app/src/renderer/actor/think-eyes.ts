type Layer = { y:number; g:number[][] };

// Sample the standing half-lidded expression in face coordinates. The
// coloured columns include the pupil and lower rim, so they move together.
export function thinkingEyes(src:Layer, origin:number, down:number, shut?:Layer) {
  const g=src.g.map(row=>row.map(()=>-1));
  if(shut) {
    for(let y=0;y<8;y++) {
      const line=shut.g[y-shut.y];
      if(line) g[y-src.y]=line.slice();
    }
  } else {
    const lid=src.g[1-src.y];
    for(const [start,iris,end] of [[29,34,39],[48,52,57]]) {
      const a=start-origin,b=iris-origin,c=end-origin;
      // The gold eye in the source is already looking to the side.
      // Return its white to the outer corner for the downward gaze.
      const shift=start===29 ? (down?0:1) : (down?-3:-1);
      const target=b+shift;
      const last=Math.max(c,target+c-b);
      for(let y=1;y<=2;y++) {
        const row=g[y-src.y];
        for(let x=a;x<=last;x++) row[x]=lid[x]>=0?lid[x]:lid[b];
        if(lid[c+1]>=0) row[c+1]=lid[c+1];
      }
      for(let y=2;y<=5;y++) {
        const line=src.g[y-src.y],row=g[y+1-src.y];
        for(let x=a;x<target;x++) row[x]=line[Math.min(x,b-1)];
        for(let x=b;x<=c;x++) row[target+x-b]=line[x];
        for(let x=0;x< -shift;x++) row[c-x]=line[target+x];
      }
    }
  }
  g[9-src.y].fill(44,43-origin,46-origin);
  return g;
}
