// A single half-lowered lash line. The coloured part starts one row
// below it when looking down. Move both irises together for a side glance.
export function thinkingEyes(src:number[][], origin:number, down:number, blink=false) {
  const rows=src.map(row=>row.map(()=>-1));
  function draw(start:number, line:number, pattern:string, colours:number[]) {
    for(let j=0;j<pattern.length;j++) {
      const v=pattern[j];
      if(v!=='.') rows[line+2][start-origin+j]=colours[Number(v)];
    }
  }
  for(const [x,red] of [[29,true],[48,false]] as const) {
    if(blink) {
      draw(x,3,'00........00',[0]);
      draw(x,4,'..00000000..',[0]);
      continue;
    }
    const palette=red?[0,6,18,29,31,34]:[0,11,26,38,49,34];
    draw(x,0,'000000000000',palette);
    draw(x,1,'055555555550',palette);
    draw(x,2,'05555555555.',palette);
    draw(x,3,'.5555555555.',palette);
    draw(x,4,'..55555555..',palette);
    draw(x,5,'...555555...',palette);
    const iris=x+(down?2:4);
    ['0111110','0121520','0122220','0233332','.44444.'].forEach((row,i)=>draw(iris,1+i+down,row,palette));
  }
  draw(43,9,'000',[44]);
  return rows;
}
