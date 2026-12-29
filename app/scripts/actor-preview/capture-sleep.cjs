// From app/: node scripts/actor-preview/capture-sleep.cjs
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const dest = path.resolve(__dirname, '../../../art/source/actor-live');
const nest = path.resolve(dest, '../nest');

if (!process.versions.electron) {
  execFileSync(require('electron'), [__filename, ...process.argv.slice(2)], { stdio:'inherit' });
} else {
  const { app, BrowserWindow } = require('electron');
  app.setPath('userData', path.resolve(__dirname, '../../out/sleep/profile'));
  app.whenReady().then(async () => {
    const { build } = await import('vite');
    const result = await build({
      configFile:false, logLevel:'warn', root:__dirname,
      build:{ write:false, minify:false, lib:{
        entry:path.join(__dirname,'sleep.js'), formats:['iife'], name:'Sleep',
      } },
    });
    const code = (Array.isArray(result) ? result[0] : result).output.find(o => o.type === 'chunk').code;
    const win = new BrowserWindow({ show:false, webPreferences:{ backgroundThrottling:false } });
    const wc = win.webContents;
    wc.on('console-message',event => console.log(event.message));
    await win.loadURL('about:blank');
    const actor = fs.readFileSync(path.resolve(__dirname,'../../src/renderer/actor/actor.json'),'utf8');
    const png = file => 'data:image/png;base64,'+fs.readFileSync(path.join(nest,file)).toString('base64');
    const complete = ['nest.json', 'nest_back.png', 'nest_front.png'].every(file => fs.existsSync(path.join(nest,file)));
    const layers = complete && !process.argv.includes('--placeholder')
      ? { ...JSON.parse(fs.readFileSync(path.join(nest,'nest.json'),'utf8')),
        back:png('nest_back.png'), front:png('nest_front.png') } : null;
    const images = await wc.executeJavaScript(code+'\nSleep.capture('+actor+','+JSON.stringify(layers)+')');
    for(const [name,url] of Object.entries(images)) {
      fs.writeFileSync(path.join(dest, name+'.png'),Buffer.from(url.split(',')[1],'base64'));
    }
    app.exit(0);
  }).catch(err => {console.error(err);app.exit(1);});
}
