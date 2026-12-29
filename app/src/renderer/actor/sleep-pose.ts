import type { ActorData, ActorPose, ActorScale, ActorTurn } from './types.js';

type Rotation = [axis: 0 | 1 | 2, angle: number];
const x = (a: number): Rotation => [0, a];
const y = (a: number): Rotation => [1, a];
const z = (a: number): Rotation => [2, a];

/** Static poses for the preview only. X is towards us, Y screen right and Z up. */
export function sleepPose(data: ActorData, kind: 'side' | 'prone'): ActorPose {
  const side = kind === 'side';
  const turns: ActorTurn[] = [];
  const scales: ActorScale[] = [];
  function turn(bone: string, ...rotation: Rotation[]) {
    for (const [axis, degrees] of rotation) turns.push([bone, axis, degrees]);
  }
  // live.js pre-multiplies successive turns, then applies the parent.
  // Undo the parent's rotation so the target is in camera space.
  function aim(bone: string, parent: Rotation[], ...target: Rotation[]) {
    turn(bone, ...target);
    for (const [axis, degrees] of parent.slice().reverse()) turns.push([bone, axis, -degrees]);
    return target;
  }

  const hips = side ? [x(95), z(27)] : [y(97), z(-46)];
  turn('hips', ...hips);
  const chest = side ? aim('chest', hips, x(83), z(30)) : aim('chest', hips, y(84), z(-31));
  aim('head', chest, z(side ? 4 : 3), y(3), x(side ? 51 : 18));
  for (const s of [1, -1]) {
    const k = s === 1 ? 'L' : 'R';
    turn('ear'+k, x((side && s < 0 ? -6 : -14)*s), y(-6));
    turn('thigh'+k, y(side ? (s === 1 ? -145 : -147) : -14));
    turn('shin'+k, y(side ? (s === 1 ? 129 : 121) : 37));
    turn('lock'+k, x(9*s));
    // Fold the long curls back into the cushion, clear of the face.
    turn('hair'+k+'1', x(side ? (s === 1 ? -27 : 41) : 16*s), y(side ? (s === 1 ? 22 : 62) : 46));
    turn('hair'+k+'2', x(side ? (s === 1 ? 18 : -50) : 42*s), y(42));
    scales.push(['hair'+k+'2', [1,1,.55]]);
    // Cancel the standing sleeve angles at idle phase zero.
    turn('arm'+k, y(7), x(63*s));
    turn('fore'+k, x(7*s));
  }
  turn('hairC1', x(side ? 15 : -9), y(55));
  if (side) {
    // Wrap the skirt around both knees. Rest the cheek on the lower sleeve.
    turn('skirtL', y(8));
    turn('skirtB', y(-15));
    turn('skirtR', y(-27));
    turn('skirtF', y(-102));
    scales.push(['skirtF', [1,1,1.24]], ['hairR1', [1,1,.77]]);
    const upper = aim('armL', chest, x(-32), z(-72));
    aim('foreL', upper, x(-37), z(-135));
    const lower = aim('armR', chest, x(-8), z(70));
    aim('foreR', lower, x(6), z(24));
  } else {
    // Extend the sleeves past the cheeks and cross them over the rim.
    turn('skirtF', y(-2));
    scales.push(['foreL', [1,1.2,1]], ['armR', [1,1.25,1]], ['foreR', [1,1.458,1]]);
    const left = aim('armL', chest, x(-18), z(-54));
    aim('foreL', left, x(-7), z(-173));
    const right = aim('armR', chest, x(34), z(59));
    aim('foreR', right, x(17), z(145));
    turn('foreR', z(7));
    turn('foreL', z(3));
  }

  // Sweep out, towards the viewer, then down. Each pair gives heading
  // from the camera towards screen right and elevation above the cushion.
  const path = side
    ? [[78,14], [76,17], [68,3], [39,-23], [4,-42], [-48,-64], [-79,-47]]
    : [[76,12], [79,15], [67,10], [46,-20], [19,-38], [-22,-60], [-64,-55]];
  let parent = hips;
  const deg = 180 / Math.PI;
  path.forEach(([heading, elevation], i) => {
    const name = 'tail'+(i+1);
    const h = data.heads[data.names.indexOf(name)];
    const next = data.heads[data.names.indexOf('tail'+(i+2))];
    // The final tuft has no child pivot. Its bind tangent points almost straight up.
    const [a,b,c] = next ? next.map((v,j) => v-h[j]) : [-1,1,8];
    parent = aim(name, parent, z(-Math.atan2(b,a)*deg),
      y(Math.atan2(c,Math.hypot(a,b))*deg-elevation), z(heading));
  });
  // hanging enables the renderer's roll correction for the eyes and blush.
  return { hanging:true, turns, scales, eye:1, tailWidth:1.13, t:0 };
}
