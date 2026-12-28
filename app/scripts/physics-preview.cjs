// From app/: node scripts/physics-preview.cjs [baseline git revision]
// Requires local actor.json, Electron with WebGL2 and ffmpeg on PATH.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const tmp = path.resolve('out/physics-preview');
const dest = path.resolve('../art/source/actor-live');

async function prepare() {
  const { build } = await import('vite');
  fs.mkdirSync(tmp, { recursive: true });
  const bundle = await build({
    configFile: false,
    build: {
      lib: { entry: 'scripts/physics-scene.js', name: 'scene', formats: ['iife'] },
      minify: false, write: false,
    },
  });
  const { output } = Array.isArray(bundle) ? bundle[0] : bundle;
  const old = ['live', 'frame'].map(file => execFileSync('git', [
    'show', (process.argv[2] || '92b1589') + ':app/src/renderer/actor/' + file + '.js',
  ], { encoding: 'utf8' })).join('\n');
  const actor = fs.readFileSync('src/renderer/actor/actor.json', 'utf8');
  fs.writeFileSync(path.join(tmp, 'scene.js'), `(async () => {
    const data = ${actor};
    ${old}
    const baseline = await window.ActorFrame(data);
    ${output[0].code}
    return scene.capture(baseline, data);
  })()`);
  execFileSync(require('electron'), [__filename], { stdio: 'inherit' });
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', '16', '-i', path.join(tmp, 'turn%d.png'),
    '-filter_complex', 'split[a][b];[a]palettegen[p];[b][p]paletteuse=dither=none',
    '-loop', '0', path.join(dest, 'physics-turn.gif')], { stdio: 'inherit' });
}

if (!process.versions.electron) {
  prepare().catch(err => { console.error(err); process.exitCode = 1; });
} else {
  const { app, BrowserWindow } = require('electron');
  app.setPath('userData', path.join(tmp, 'profile'));
  app.whenReady().then(async () => {
    const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
    await win.loadURL('about:blank');
    const { sheet, frames, stats } = await win.webContents.executeJavaScript(
      fs.readFileSync(path.join(tmp, 'scene.js'), 'utf8'));
    fs.mkdirSync(dest, { recursive: true });
    const save = (file, png) => fs.writeFileSync(file, Buffer.from(png.split(',')[1], 'base64'));
    save(path.join(dest, 'physics-sheet.png'), sheet);
    frames.forEach((png, i) => save(path.join(tmp, 'turn' + i + '.png'), png));
    console.log(JSON.stringify(stats, null, 2));
    app.exit(0);
  }).catch(err => { console.error(err); app.exit(1); });
}
