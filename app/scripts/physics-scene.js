import '../src/renderer/actor/live.js';
import '../src/renderer/actor/frame.js';
import { Actor3dController, buildActorPose } from '../src/renderer/actor/controller.ts';
import { BoneSprings } from '../src/renderer/actor/physics.ts';

const light = { ambient: .6, key: .5, dir: [-.35, .72, .60] };
const W = 384, H = 480;
function canvas(w, h) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#182031';
  ctx.fillRect(0, 0, w, h);
  return ctx;
}

export async function capture(baseline, data) {
  const her = await window.ActorFrame(data);
  const stats = { bounds: {} };
  const sheet = canvas(W * 4, H * 4);
  const sprite = canvas(128, 144);
  const label = (ctx, str, x, y, size = 22, colour = '#a7e8da') => {
    ctx.fillStyle = colour;
    ctx.font = '600 ' + size + 'px "Microsoft YaHei", sans-serif';
    ctx.fillText(str, x, y);
  };
  label(sheet, '基米奈   /   骨骼与弹簧', 36, 173, 39);
  label(sheet, '128 × 144     ·     3 倍像素     ·     灰线为脚底基准', 38, 234, 23, '#bac8df');
  label(sheet, '物理 120 Hz     /     转身与急停 16 fps', 38, 287, 23, '#bac8df');

  function paint(ctx, pose, title, i = 0) {
    const x = i % 4 * W, y = Math.floor(i / 4) * H;
    const img = her.draw(pose, light);
    sprite.putImageData(img, 0, 0);
    if (title) {
      const rows = [];
      for (let k = 3; k < img.data.length; k += 4) {
        if (img.data[k]) rows.push(Math.floor(k / 512));
      }
      stats.bounds[title] = [rows[0], rows.at(-1)];
      label(ctx, title, x + 25, y + 33);
    }
    const top = y + (title ? 44 : 0);
    ctx.fillStyle = '#576479';
    ctx.fillRect(x + 12, top + 142 * 3, W - 24, 2);
    ctx.drawImage(sprite.canvas, x, top, W, 432);
  }

  const poses = [];
  for (const [name, time, title] of [
    ['cheer', 88, '起跳前   /   0.90×'], ['cheer', 290, '腾空   /   1.08×'],
    ['cheer', 490, '落地   /   0.90×'], ['dragged', 235, '拎起   /   1.10×'],
    ['shocked', 115, '惊讶   /   耳朵 1.20×'], ['hiss', 260, '哈气   /   尾巴 1.40×'],
  ]) {
    const controller = new Actor3dController({ random: () => .5 });
    const step = now => controller.step({ now, anim: name, px: data.px, moods: her.moods,
      reducedMotion: false, light: { mode: 'off' }, bigNativeSize: { w: 89, h: 130 },
      bigLightPad: { x: 0, top: 0 }, cursor: null });
    for (let tick = 0; tick / .12 < time; tick++) step(tick / .12);
    const pose = buildActorPose(step(time));
    poses.push(pose);
    paint(sheet, pose, title, poses.length + 1);
  }

  const springs = new BoneSprings();
  const frames = [];
  for (let i = 0; i < 48; i++) {
    const t = (i - 4) / 16;
    const forward = Math.max(0, Math.min(1, t / .25));
    const reverse = Math.max(0, Math.min(1, (t - 1.25) / .25));
    const yaw = -45 + 180 * (forward - reverse);
    const turns = springs.step(1/16, { yaw, x: 0, up: 0 });
    const pose = { yaw: yaw * Math.PI / 180, t: .125, turns };
    const frame = canvas(W, 432);
    paint(frame, pose);
    frames.push(frame.canvas.toDataURL());
    if (i >= 5 && i <= 12) {
      const at = i <= 8 ? '转身   ' + t*1000 : '急停后   +' + (t-.25)*1000;
      paint(sheet, pose, at + ' ms', i + 3);
      poses.push(pose);
    }
  }
  // Check the entire active part of each clip for pixels touching a crop edge.
  stats.clipping = [];
  for (const anim of ['cheer', 'wave_oh', 'shocked', 'dragged', 'float_0', 'hiss']) {
    const ctrl = new Actor3dController({ random: () => .5 });
    for (let now = 0; now < 1200; now += 1000 / 16) {
      const q = ctrl.step({ now, anim, px: data.px, moods: her.moods, reducedMotion: false,
        light: { mode: 'off' }, bigNativeSize: { w: 89, h: 130 }, bigLightPad: { x: 0, top: 0 },
        cursor: null });
      const img = her.draw(buildActorPose(q), light);
      const opaque = i => img.data[4*i + 3];
      for (let i = 0; i < 144; i++) {
        if (opaque(i*128) || opaque(i*128+127) || (i < 128 && (opaque(i) || opaque(143*128+i)))) {
          stats.clipping.push([anim,now,opaque(i) ? "top" : opaque(143*128+i) ? "bottom" : "side"]);
          break;
        }
      }
    }
  }

  const before = [], after = [];
  const measure = (actor, pose, result) => {
    const start = performance.now();
    actor.draw(pose, light);
    result.push(performance.now() - start);
  };
  // Interleave matching poses and alternate order to reduce drift.
  for (let i = 0; i < 144; i++) {
    const pose = poses[i % poses.length];
    if (i % 2) measure(her, pose, after);
    measure(baseline, pose, before);
    if (!(i % 2)) measure(her, pose, after);
  }
  for (const [name, list] of Object.entries({ before, after })) {
    const sorted = list.slice(24).sort((a,b) => a-b);
    stats[name] = [sorted[59], sorted[113]];
  }
  return { sheet: sheet.canvas.toDataURL(), frames, stats };
}
