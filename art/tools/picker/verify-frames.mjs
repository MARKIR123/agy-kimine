import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { repoRoot } from './server.mjs';

function rgb(file, frame = null) {
  const select = frame === null ? 'format=rgb24' : `select=eq(n\\,${frame}),format=rgb24`;
  const result = spawnSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-i', file, '-map', '0:v:0',
    '-vf', select, '-vsync', '0', '-frames:v', '1', '-f', 'rawvideo', 'pipe:1'], { maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0 || !result.stdout.length) {
    throw new Error(`${file} 取帧失败：${result.stderr.toString().trim()}`);
  }
  return result.stdout;
}

function psnr(actual, expected) {
  if (actual.length !== expected.length) throw new Error(`RGB 数据长度不同（${actual.length} / ${expected.length}）`);
  let squareError = 0;
  for (let i = 0; i < actual.length; i += 1) squareError += (actual[i] - expected[i]) ** 2;
  return 10 * Math.log10(255 ** 2 / (squareError / actual.length));
}

try {
  const [videos = 'art/source/videos', out = 'art/source/catalog/manual', ...ids] = process.argv.slice(2);
  const videosDir = path.resolve(repoRoot, videos);
  const manifest = path.resolve(repoRoot, out, 'manual.json');
  const { segments } = JSON.parse(await fs.readFile(manifest, 'utf8'));
  const samples = segments.filter((entry) => entry.kind === 'video' && (!ids.length || ids.includes(entry.id)));
  if (!samples.length || ids.some((id) => !samples.some((sample) => sample.id === id))) {
    throw new Error('找不到待对比的视频条目');
  }
  for (const entry of samples) {
    try {
      const actual = rgb(path.resolve(repoRoot, entry.full_path));
      const expected = rgb(path.join(videosDir, `${entry.bv}.mp4`), entry.rep_f);
      const score = psnr(actual, expected);
      const passed = score > 35;
      if (!passed) process.exitCode = 1;
      console.log(`${passed ? 'PASS' : 'FAIL'} ${entry.id} ${entry.bv} 帧 ${entry.rep_f} (${entry.rep_t} s) PSNR ${score.toFixed(2)} dB`);
    } catch (error) {
      console.error(`FAIL ${entry.id} ${error.message}`);
      process.exitCode = 1;
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
