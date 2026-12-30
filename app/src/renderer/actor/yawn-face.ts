import { thinkingEyes } from './think-eyes.js';

type Layer = { y:number; g:number[][]; m?:number[] };
export type YawnFace = 0 | 1 | 2 | 3 | 'covered' | 'rub' | 'peek';

// One native dot per character. The fingers close toward the left at
// the mouth, then turn upright at the eye. The wrist stays open.
export const yawnHand = {
  contour:44, // same rose-brown as the resting mouth
  cover:[
    '..LLLL..',
    '.LssssL.',
    'LLLsssS.',
    'LsssssS.',
    'LLLsssSS',
    'LssssSSS',
    '.LLLSS..',
  ],
  rub:[
    '.LL.LL..',
    'LssLssL.',
    'LssLssLL',
    'LsssssSS',
    'LssssSSS',
    '.LLLSS..',
  ],
};

// All variants use the existing palette and face surface. Keep the painted
// contours and move only the iris, closed lid or mouth that changes.
export function yawnLayers(layers:Record<string,Layer>, origin:number) {
  const {open,shut,yawn}=layers;
  function mouth(rows:number[],cols:number[]):Layer {
    const g=yawn.g.map(r=>r.slice());
    for(let i=11;i<g.length;i++)g[i].fill(-1,41-origin,48-origin);
    const start=44-(cols.length>>1);
    rows.forEach((row,i)=>cols.forEach((q,j)=>{
      g[15-(rows.length>>1)+i][start+j-origin]=yawn.g[row][q-origin];
    }));
    return {y:yawn.y,g,m:cols.length?[start,start+cols.length-1]:undefined};
  }
  const rub=open.g.map((line,i)=>{
    const split=44-origin;
    const lid=shut.g[i+open.y-shut.y];
    // Only the short central curve of the closed lid lies under the fist.
    return line.map((v,j)=>j<split?v:Math.abs(j+origin-53)<=2 ? lid?.[j]??-1 : -1);
  });
  // Undo the one-dot downward shift used for thinking. Keep its small,
  // flat mouth and the ordinary standing cheek tint.
  const glance=thinkingEyes(open,origin,true);
  const peek=[open.g[0].slice(),...glance.slice(2,8),glance[8].slice(),...glance.slice(8)];
  return {
    1:mouth([12,15,18],[42,44,46]),
    2:mouth([11,13,14,16,18],[41,43,44,45,47]),
    covered:mouth([],[]),
    rub:{y:open.y,g:rub},
    peek:{y:open.y,g:peek},
  };
}
