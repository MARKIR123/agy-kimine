// From app/, after build.mjs: node scripts/actor-preview/capture.cjs
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const dest = path.resolve('../art/source/actor-live');
const pet = process.argv.includes('--pet');
const collisions = process.argv.includes('--collision');
const sleep = collisions || process.argv.includes('--sleep');
const effects = process.argv.includes('--fx');
const bristle = process.argv.includes('--bristle');
const merged = process.argv.includes('--merged');
const hands = merged || process.argv.includes('--hands');
const tmp = path.resolve(sleep ? 'out/sleep' : pet ? 'out/petting' : effects ? 'out/fx' : bristle ? 'out/bristle' : merged ? 'out/merged' : hands ? 'out/hands' : 'out/grab');
fs.mkdirSync(tmp,{ recursive:true });
if (!process.versions.electron) {
  execFileSync(require('electron'),[__filename,...process.argv.slice(2)],{stdio:'inherit'});
  if (!merged && !sleep) execFileSync('ffmpeg',['-y','-v','error','-framerate',pet?'17':'16','-i',path.join(tmp,'f%d.png'),
    '-filter_complex','split[a][b];[a]palettegen[p];[b][p]paletteuse=dither=none',
    '-loop','0',path.join(dest,pet ? 'petting.gif' : effects ? 'fx.gif' : bristle ? 'bristle.gif' : hands ? 'hands.gif' : 'grab-swing.gif')],{stdio:'inherit'});
} else {
  const { app, BrowserWindow } = require('electron');
  app.setPath('userData',path.join(tmp,'profile'));
  app.whenReady().then(async()=>{
    const win = new BrowserWindow({show:false,width:1400,height:900,webPreferences:{backgroundThrottling:false}});
    const wc = win.webContents;
    wc.on('console-message',event=>console.log(event.message));
    await win.loadFile(path.join(dest,process.argv.includes('--next')?'preview-next.html':'preview.html'));
    if(collisions) {
      const scene=fs.readFileSync(path.join(__dirname,'capture-collision.js'),'utf8');
      const result=await wc.executeJavaScript(`(async()=>{await ready; S.pause=true; ${scene}
        return captureCollision();})()`);
      fs.writeFileSync(path.join(dest,'collision-compare.png'),Buffer.from(result.sheet.split(',')[1],'base64'));
      fs.writeFileSync(path.join(dest,'collision-remaining.png'),Buffer.from(result.remaining.split(',')[1],'base64'));
      fs.writeFileSync(path.join(dest,'collision-report.json'),JSON.stringify(result.report,null,2));
      const {timing,actions,fps}=result.report;
      const rows=['# 碰撞扫描','',
        `每秒 ${fps} 帧，共 ${timing.frames} 帧。比较同一帧进入碰撞层前后的最大穿入深度，单位为原生点。已扣除绑定和站立时的正常重叠。`,
        `求解耗时平均 ${timing.mean.toFixed(3)} ms，P95 为 ${timing.p95.toFixed(2)} ms，P99 为 ${timing.p99.toFixed(2)} ms，最高 ${timing.max.toFixed(2)} ms。`,
        '','首次扫描最慢的五帧以及同一动作从头重放三次的用时（毫秒）。各动作从第 0 帧开始，帧号按 16 帧每秒计。',
        '','|动作|帧号|首轮|复测 1|复测 2|复测 3|','|---|---:|---:|---:|---:|---:|',
        ...result.report.peaks.slice(0,5).map(p=>'|'+[p.label,p.frame,...[p.first,...p.repeats].map(v=>v.toFixed(2))].join('|')+'|'),
        '','末列列出超限部位、最大深度和超限帧数。窝与头部接触限 3 点，其余限 2 点。gaze 表示遮挡脸部的投影。',
        '','|动作|总帧数|修正前最大|前 >2 帧数|修正后最大|后 >2 帧数|P99 (ms)|仍超限|','|---|---:|---:|---:|---:|---:|---:|---|'];
      for (const r of actions) {
        const failures=Object.keys(r.exceed).sort((a,b)=>r.worst[b]-r.worst[a])
          .map(k=>`${k} ${r.worst[k].toFixed(2)}（${r.exceed[k]} 帧）`);
        rows.push('|'+[r.label,r.frames,r.before.toFixed(2),r.beforeOver2,r.after.toFixed(2),r.afterOver2,
          r.p99.toFixed(2),failures.join('、')||'—'].join('|')+'|');
      }
      const total=actions.reduce((sum,r)=>sum+r.failures.length,0);
      rows.push('','## 逐帧超限记录','');
      if(total){
        rows.push(`共 ${total} 帧超限，对应画面见 [超限帧图](collision-remaining.png)。帧号除以 16 得到秒数。`,'',
          '|动作|帧号|部位和深度|','|---|---:|---|');
      }else rows.push('本次扫描中，所有动作均在各自的接触限值内。');
      for(const r of actions)for(const f of r.failures)rows.push('|'+[r.label,f.frame,
        Object.entries(f.violations).map(([k,d])=>k+' '+d.toFixed(3)).join('、')].join('|')+'|');
      fs.writeFileSync(path.join(dest,'collision-report.md'),rows.join('\n')+'\n');
      app.exit(process.argv.includes('--verify') && total ? 1 : 0);
      return;
    }
    if(sleep) {
      const scene = fs.readFileSync(path.join(__dirname,'capture-sleep-motion.js'),'utf8');
      const result = await wc.executeJavaScript(`(async()=>{await ready; S.pause=true; ${scene}
        return captureSleep();})()`);
      for(const [name,url] of Object.entries(result)) {
        fs.writeFileSync(path.join(dest,'sleep-'+name+'.png'),Buffer.from(url.split(',')[1],'base64'));
      }
      app.exit(0);
      return;
    }
    // Use the pre-morph baseline for both bristle sizes and the pre-grab baseline elsewhere.
    const old = pet || effects ? '' : ['rig','live','frame'].map(file => execFileSync('git',
      ['show',(bristle?'a116a9c':'f9a1852')+':app/src/renderer/actor/'+file+'.js'],{encoding:'utf8'})
      .replace(/^import .*$/gm,'').replaceAll('export function','function')).join('\n');
    const ref = merged || bristle ? {
      atlas: JSON.parse(fs.readFileSync('src/renderer/sprites/neon/big.json','utf8')),
      png: 'data:image/png;base64,'+fs.readFileSync('src/renderer/sprites/neon/big.png','base64'),
    } : null;
    const scene = (pet ? ['capture-petting.js'] : effects ? ['capture-fx.js'] : bristle ? ['capture-bristle.js'] : ['capture-utils.js','capture.js',...(hands?['capture-hands.js']:[]),...(merged?['capture-merged.js']:[])])
      .map(file=>fs.readFileSync(path.join(__dirname,file),'utf8')).join('\n');
    const result = pet ? await wc.executeJavaScript(`(async()=>{
      await ready;
      S.pause=true;
      ${fs.readFileSync(path.join(__dirname,'capture-utils.js'),'utf8')}
      ${scene}
      return capturePetting();
    })()`) : await wc.executeJavaScript(`(async()=>{
      await ready;
      S.pause = true;
      const oldFrame = ${effects} ? null : await (async()=>{
        const backup = [window.LiveModel,window.ActorFrame];
        ${old}
        const before = ${bristle ? '{small:await window.ActorFrame(data),wide:await window.ActorFrame(data,{width:224,height:224})}' : 'await window.ActorFrame(data)'};
        [window.LiveModel,window.ActorFrame] = backup;
        return before;
      })();
      ${scene}
      const reference = ${JSON.stringify(ref)};
      return ${effects ? 'captureFx()' : bristle ? 'captureBristle(oldFrame, reference)' : 'capture(oldFrame,'+hands+',reference)'};
    })()`);
    const save = (file,png)=>fs.writeFileSync(file,Buffer.from(png.split(',')[1],'base64'));
    if (pet) {
      for (const name of ['zones','release','leave']) save(path.join(dest,'petting-'+name+'.png'),result[name]);
    } else save(path.join(dest,effects ? 'fx-sheet.png' : bristle ? 'bristle-sheet.png' : merged ? 'merged-sheet.png' : hands ? 'hands-sheet.png' : 'grab-sheet.png'),result.sheet);
    if(merged) save(path.join(dest,'belly-sheet.png'),result.belly);
    result.reviews?.forEach((png,i)=>save(path.join(tmp,'review'+(i+1)+'.png'),png));
    result.frames.forEach((png,i)=>save(path.join(tmp,'f'+i+'.png'),png));
    console.log(JSON.stringify(result.stats));
    if(effects && (result.stats.missing.length || result.stats.clipped || result.stats.overlap ||
      result.stats.swings.some(v=>Math.abs(v)<49)))throw Error('FX visibility regression');
    if(bristle && (result.stats.pixelDiff || !result.stats.newTailHits || result.stats.clips.length ||
      result.stats.bristleMs>150 || Object.values(result.stats.timings).some(t=>t.change>10 || t.zero>1.1*t.base)))
      throw Error('Bristle rendering regression');
    if(merged && Object.values(result.stats.belly).some(byYaw=>Object.values(byYaw).some(([n])=>n>4)))
      throw Error('Belly centre exceeds four skin pixels '+JSON.stringify(result.stats.belly));
    if(merged && Object.values(result.stats.torso).some(([n])=>n>40))
      throw Error('Merged torso regression');
    app.exit(0);
  }).catch(err=>{console.error(err);app.exit(1);});
}
