// From app/, after build.mjs: node scripts/actor-preview/capture.cjs
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const dest = path.resolve('../art/source/actor-live');
const merged = process.argv.includes('--merged');
const hands = merged || process.argv.includes('--hands');
const tmp = path.resolve(merged ? 'out/merged' : hands ? 'out/hands' : 'out/grab');
fs.mkdirSync(tmp,{ recursive:true });
if (!process.versions.electron) {
  execFileSync(require('electron'),[__filename,...process.argv.slice(2)],{stdio:'inherit'});
  if (!merged) execFileSync('ffmpeg',['-y','-v','error','-framerate','16','-i',path.join(tmp,'f%d.png'),
    '-filter_complex','split[a][b];[a]palettegen[p];[b][p]paletteuse=dither=none',
    '-loop','0',path.join(dest,hands ? 'hands.gif' : 'grab-swing.gif')],{stdio:'inherit'});
} else {
  const { app, BrowserWindow } = require('electron');
  app.setPath('userData',path.join(tmp,'profile'));
  app.whenReady().then(async()=>{
    const win = new BrowserWindow({show:false,width:1400,height:900,webPreferences:{backgroundThrottling:false}});
    const wc = win.webContents;
    wc.on('console-message',event=>console.log(event.message));
    await win.loadFile(path.join(dest,'preview.html'));
    // Compare real, lit 128x144 pixels to the pre-grab renderer.
    const old = ['rig','live','frame'].map(file => execFileSync('git',
      ['show','f9a1852:app/src/renderer/actor/'+file+'.js'],{encoding:'utf8'})
      .replace(/^import .*$/gm,'').replaceAll('export function','function')).join('\n');
    const ref = merged ? {
      atlas: JSON.parse(fs.readFileSync('src/renderer/sprites/neon/big.json','utf8')),
      png: 'data:image/png;base64,'+fs.readFileSync('src/renderer/sprites/neon/big.png','base64'),
    } : null;
    const scene = ['capture.js',...(hands?['capture-hands.js']:[]),...(merged?['capture-merged.js']:[])]
      .map(file=>fs.readFileSync(path.join(__dirname,file),'utf8')).join('\n');
    const result = await wc.executeJavaScript(`(async()=>{
      const oldFrame = await (async()=>{
        const backup = [window.LiveModel,window.ActorFrame];
        ${old}
        const before = await window.ActorFrame(data);
        [window.LiveModel,window.ActorFrame] = backup;
        return before;
      })();
      ${scene}
      return capture(oldFrame,${hands},${JSON.stringify(ref)});
    })()`);
    const save = (file,png)=>fs.writeFileSync(file,Buffer.from(png.split(',')[1],'base64'));
    save(path.join(dest,merged ? 'merged-sheet.png' : hands ? 'hands-sheet.png' : 'grab-sheet.png'),result.sheet);
    if(merged) save(path.join(dest,'belly-sheet.png'),result.belly);
    result.reviews.forEach((png,i)=>save(path.join(tmp,'review'+(i+1)+'.png'),png));
    result.frames.forEach((png,i)=>save(path.join(tmp,'f'+i+'.png'),png));
    console.log(JSON.stringify(result.stats));
    if(merged && Object.values(result.stats.belly).some(byYaw=>Object.values(byYaw).some(([n])=>n>4)))
      throw Error('Belly centre exceeds four skin pixels '+JSON.stringify(result.stats.belly));
    if(merged && (result.stats.contactErrors || Object.values(result.stats.torso).some(([n])=>n>40)))
      throw Error('Merged contact or torso regression');
    app.exit(0);
  }).catch(err=>{console.error(err);app.exit(1);});
}
