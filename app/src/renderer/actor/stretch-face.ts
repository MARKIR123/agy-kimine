// Native dots on the same curved surface as the resting eyes and mouth.
export function stretchFace(origin:number, palette:string[]) {
  const g=Array.from({length:14},()=>Array<number>(2*(44-origin)+1).fill(-1));
  const ink=palette.indexOf('1b142e'), pink=palette.indexOf('f07175');
  const dot=(x:number,y:number,c:number)=>{g[y][44-origin+x]=c;};
  for(const side of [-1,1]){
    for(const [y,row] of ['##.....','.###...','...###.','.....##','...###.','.###...','##.....'].entries()){
      for(const [x,v] of [...row].entries())if(v==='#')dot((12-x)*side,y+1,ink);
    }
    for(let x=10;x<14;x++)dot(x*side,9,palette.indexOf('fab4b7'));
    dot(2*side,11,pink);
  }
  for(let x=-1;x<=1;x++)dot(x,12,pink);
  return {y:0,g,m:[42,46]};
}
