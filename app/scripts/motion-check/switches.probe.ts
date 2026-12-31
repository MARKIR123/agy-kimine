import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { Actor3dController, type Actor3dFrameInput } from '../../src/renderer/actor/controller.js';
import { BODY } from '../../src/renderer/actor/clip.js';
import { identity, inverse, product, rotations, type Quat } from '../../src/renderer/actor/rotation.js';
import type { ActorPose } from '../../src/renderer/actor/types.js';

// Interrupt every motion with every other one at 25, 50 and 75 % and measure the
// first frame after the cut: how far a joint jumps, and whether it keeps its speed.
const LENGTH: Record<string, number> = {
  idle: 4000, walk_r: 3000, think: 5400, listen: 3000, cheer: 2500, wave_oh: 2000, phone: 7500,
  idle_act_stretch: 3750, idle_act_yawn: 4500, idle_act_look_back: 2500, idle_act_look_up: 2500,
  idle_act_scratch: 2500, shocked: 1200, cry: 3000, sulk: 3000, pet_annoyed: 1500, hiss: 1750, farewell: 2800,
};
const STEP = 1000 / 60;
const SNAP = 12; // degrees in one 60 fps frame

const input = (anim: string, now: number): Actor3dFrameInput => ({
  anim, now, reducedMotion: false, cursor: null, light: { mode: 'off', hour: 12 },
  bigNativeSize: { w: 89, h: 130 }, bigLightPad: { x: 0, top: 0 }, walkDeltaNative: anim === 'walk_r' ? 1 : 0,
});
function arc(a: Quat, b: Quat) {
  const d = product(inverse(a), b);
  return Math.atan2(Math.hypot(d[0], d[1], d[2]), Math.abs(d[3])) * 360 / Math.PI;
}
type Shown = { rot: Map<string, Quat>; yaw: number };
const read = (p: ActorPose): Shown => ({ rot: rotations(p.turns), yaw: p.yaw ?? 0 });
function moved(a: Shown, b: Shown) {
  const list = BODY.map(n => [n, arc(a.rot.get(n) ?? identity, b.rot.get(n) ?? identity)] as [string, number]);
  const yaw = Math.abs(((b.yaw - a.yaw + 540) % 360) - 180);
  return [...list, ['yaw', yaw] as [string, number]].sort((x, y) => y[1] - x[1])[0];
}

it('measures every switch', () => {
  const rows: { from: string; to: string; at: number; bone: string; jump: number; before: number; after: number }[] = [];
  for (const from of Object.keys(LENGTH)) for (const to of Object.keys(LENGTH)) {
    if (from === to) continue;
    for (const at of [.25, .5, .75]) {
      let shown: Shown | undefined;
      const c = new Actor3dController({ random: () => .4 });
      const frame = { draw(pose: ActorPose) { shown = read(pose); return {} as ImageData; } };
      const cut = LENGTH[from] * at;
      const poses: Shown[] = [];
      let n = 0;
      for (let t = 0; t < cut; t += STEP, n++) { c.render(frame, input(from, t)); if (shown) poses.push(shown); }
      const last = poses.length - 1;
      for (let i = 0; i < 4; i++, n++) { c.render(frame, input(to, n * STEP)); poses.push(shown!); }
      const [bone, jump] = moved(poses[last], poses[last + 1]);
      rows.push({ from, to, at, bone, jump, before: moved(poses[last - 1], poses[last])[1], after: moved(poses[last + 1], poses[last + 2])[1] });
    }
  }
  const snaps = rows.filter(r => r.jump > SNAP && r.jump > 2 * r.before);
  const stalls = rows.filter(r => r.before > 1 && r.jump < .25 * r.before);
  const by = (key: 'from' | 'to') => Object.keys(LENGTH).map(n => [n, snaps.filter(r => r[key] === n).length] as const).filter(x => x[1]).sort((a, b) => b[1] - a[1]);
  const lines = [
    `switches ${rows.length}  snaps ${snaps.length}  stalls ${stalls.length} of ${rows.filter(r => r.before > 1).length} cut while moving`,
    'snaps by outgoing: ' + by('from').map(x => x.join(' ')).join(', '),
    'snaps by incoming: ' + by('to').map(x => x.join(' ')).join(', '),
    ...[...snaps].sort((a, b) => b.jump - a.jump).slice(0, 25).map(r => `${r.from} -> ${r.to} @${r.at}  ${r.bone} ${r.jump.toFixed(1)} deg in one frame (before ${r.before.toFixed(1)})`),
  ];
  writeFileSync(process.env.MOTION_REPORT ?? 'out/motion-switches.txt', lines.join('\n') + '\n');
  if (process.env.MOTION_ROWS) writeFileSync(process.env.MOTION_ROWS, JSON.stringify(rows));
});
