// One character per physical dot in the original menu artwork.
const colors:Record<string,string>={k:'var(--ink)',w:'#fff6e9',v:'#a6a4fe',d:'#4a3f8f',p:'#ff8fc4',y:'#ffd257'};
const icons={
  hide:'............|.kk......kk.|.kpk....kpk.|.kpvkkkkvpk.|.kvvvvvvvvk.|.kvkvvvvkvk.|.kvkvvvvkvk.|.kvvvvvvvvk.|kkkkkkkkkkkk|kwwwwwwwwwwk|kkkkkkkkkkkk|............',
  eye:'............|............|............|k..........k|kk........kk|.kkk....kkk.|..kkkkkkkk..|.k..k..k..k.|k...k..k...k|............|............|............',
  open:'............|............|...kkkkkk...|..kwwwwwwk..|.kwwkvvkwwk.|kwwkvvwvkwwk|kwwkvvvvkwwk|.kwwkvvkwwk.|..kwwwwwwk..|...kkkkkk...|............|............',
  chat:'.kkkkkkkkkk.|kwwwwwwwwwwk|kwwppwwppwwk|kwppppppppwk|kwwppppppwwk|kwwwppppwwwk|kwwwwppwwwwk|kwwwwwwwwwwk|.kkkwwkkkkk.|...kwk......|...kk.......|............',
  note:'.kkkkkkkkkk.|.kvkwwwwwwk.|kkvkwwwwwwk.|.kvkwdwwdwk.|.kvkwwwwwwk.|kkvkwwddwwk.|.kvkwddddwk.|.kvkwddddwk.|kkvkwwwwwwk.|.kvkwwwwwwk.|.kkkkkkkkkk.|............',
  bind:'kkk......kkk|kvvkk..kkvvk|kvvvvkkvvvvk|kvvvvkkvvvvk|kvvkkyykkvvk|kkkkyyyykkkk|...kyyyyk...|..kyyyyyyk..|..kkkkkkkk..|....kddk....|.....kk.....|............',
  gear:'....kkkk....|.kkkkvvkkkk.|.kvvvvvvvvk.|.kvvvvvvvvk.|kkvvkkkkvvkk|kvvvkwwkvvvk|kvvvkwwkvvvk|kkvvkkkkvvkk|.kvvvvvvvvk.|.kvvvvvvvvk.|.kkkkvvkkkk.|....kkkk....',
  nest:'.k........k.|kpk......kpk|kpwkkkkkkwpk|kwddddddddwk|kwwddddddwwk|kwwwwwwwwwwk|kdddddddddddk|kdyddyyddydk|kdddddddddddk|kwwwwwwwwwwk|.kkkkkkkkkk.|............',
  voice:'............|.....kk.....|....kvk..k..|.kkkvvk...k.|kvvvvvk.k..k|kvvvvvk..k.k|kvvvvvk..k.k|kvvvvvk.k..k|.kkkvvk...k.|....kvk..k..|.....kk.....|............',
  x:'............|............|..kk....kk..|...kk..kk...|....kkkk....|.....kk.....|....kkkk....|...kk..kk...|..kk....kk..|............|............|............',
  paw:'............|...pp..pp...|...pp..pp...|.p.pp..pp.p.|pp........pp|pp..pppp..pp|...pppppp...|..pppppppp..|..pppppppp..|..pppppppp..|...pp..pp...|............',
  chat2:'............|.kkkkkkkkkk.|kwppwwwwppwk|kppppwwppppk|kppppppppppk|kwppppppppwk|kwwppppppwwk|kwwwppppwwwk|.kkkwppkkkk.|...kwk......|...kk.......|............',
  bind2:'kkk......kkk|kvvkk..kkvvk|kvvvvkkvvvvk|kvvvvkkvvvvk|kvvkkyykkvvk|kkkkyyyykkkk|..kyyyyk....|.kyyyyyyk...|.kkkkkkkk...|..kddk......|...kk.......|............',
  gear2:'............|..kk....kk..|.kvvkkkkvvk.|.kvvvvvvvvk.|..kvkkkkvk..|..kvkwwkvk..|..kvkwwkvk..|..kvkkkkvk..|.kvvvvvvvvk.|.kvvkkkkvvk.|..kk....kk..|............',
  hide2:'............|............|............|.kk......kk.|.kpk....kpk.|.kpvkkkkvpk.|.kvvvvvvvvk.|.kvkvvvvkvk.|kkkkkkkkkkkk|kwwwwwwwwwwk|kkkkkkkkkkkk|............',
  note2:'.kkkkkkkkkk.|.kvkwwwwwwk.|kkvkwwwwwwk.|.kvkwpwwpwk.|.kvkwwwwwwk.|kkvkwwppwwk.|.kvkwppppwk.|.kvkwppppwk.|kkvkwwwwwwk.|.kvkwwwwwwk.|.kkkkkkkkkk.|............',
  nest2:'.k...yyy..k.|kpk...y..kpk|kpwkkyyykwpk|kwddddddddwk|kwwddddddwwk|kwwwwwwwwwwk|kdddddddddddk|kdyddyyddydk|kdddddddddddk|kwwwwwwwwwwk|.kkkkkkkkkk.|............',
};
export type IconName=keyof typeof icons;
export function icon(name:IconName){
  const paths=new Map<string,string>();
  icons[name].split('|').forEach((row,y)=>[...row].forEach((c,x)=>{
    if(colors[c])paths.set(c,(paths.get(c)??'')+`M${x} ${y}h1v1h-1z`);
  }));
  const shapes=[...paths].map(([c,d])=>`<path d="${d}" fill="${colors[c]}"/>`).join('');
  return `<svg aria-hidden="true" viewBox="0 0 12 12">${shapes}</svg>`;
}
export function pair(name:IconName){
  const next=name==='eye'?'open':name==='open'?'eye':(name+'2') as IconName;
  return `<span class="pair">${icon(name)}${icon(next)}</span>`;
}
export function wallpaper(){
  // A repeating 48-dot tile. The background stays still.
  const tile=document.createElement('canvas');
  tile.width=tile.height=48;
  const ctx=tile.getContext('2d')!;
  ctx.fillStyle='#fff';
  icons.paw.split('|').forEach((row,y)=>[...row].forEach((c,x)=>{
    if(c==='p')for(const offset of [6,30])ctx.fillRect(x+offset,y+offset,1,1);
  }));
  return 'url('+tile.toDataURL()+')';
}
