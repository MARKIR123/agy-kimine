type Layer = { y:number; g:number[][] };

// Keep the standing lids and drooping lashes. Move each seven-column iris
// with its outline and lower rim, exposing white on the trailing side.
export function thinkingEyes(open:Layer, origin:number, glance:boolean, shut?:Layer) {
  const src=shut??open;
  const g=Array.from({length:10},()=>Array<number>(open.g[0].length).fill(-1));
  for(let y=0;y<8;y++) {
    const line=src.g[y-src.y-(shut?0:1)];
    if(!line) continue;
    const row=g[y]=line.slice();
    if(!glance||shut) continue;
    for(const [start,top] of [[32,3],[49,1]]) {
      const left=start-origin;
      if(y<=top) {
        if(start===32) row[left+7]=line[left+6];
        continue;
      }
      for(let x=left;x<left+7;x++) row[x+1]=line[x];
      row[left]=line[left-1];
    }
  }
  g[9].fill(44,43-origin,46-origin);
  return g;
}

// In the nearly frontal pose the curved face can skip a column of the
// seven-dot iris. Keep the projected centre and depth of every sample.
export function keepIrisWidth(columns:Map<number,[number,number]>, glance:boolean) {
  for(const centre of [35,52]) {
    const middle=centre+Number(glance);
    let x0:number|undefined;
    for(const [x,[q]] of columns) {
      if(q>=middle) { x0=x-(q-middle); break; }
    }
    if(x0===undefined) continue;
    for(let dx=-3;dx<=3;dx++) {
      const sample=columns.get(x0+dx);
      if(sample) sample[0]=middle+dx;
    }
  }
}
