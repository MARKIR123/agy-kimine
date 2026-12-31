// Windows-only opt-in check. Use a private copy of the local ZIP. As in
// actor-preview/idle-cost.cjs the test must not create a tray or bind hotkeys.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,watch,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {electron,systemTool} from '../../plugin/scripts/download.mjs';

const cached=process.argv[3]==='--cached-archive'?process.argv[4]:undefined;
const agree=!!cached || process.argv[3]==='--agree-download';
const archive=resolve(process.argv[2]);
assert.match(archive,/agy-kimine-\d+\.\d+\.\d+-local\.zip$/);
assert.equal(createHash('sha256').update(readFileSync(archive)).digest('hex'),readFileSync(archive+'.sha256','utf8').split(' ')[0]);
const home=realpathSync.native(mkdtempSync(join(tmpdir(),'基米奈 smoke ')));
const root=join(home,'plugin'),data=join(home,'.agy-mascot'),profile=join(home,'userData');
console.log('临时目录',home);
mkdirSync(root);mkdirSync(profile);
execFileSync(systemTool('tar.exe'),['-xf',archive,'-C',root],{windowsHide:true});
const entry=join(root,'app/out/main/index.js');
const lock='if (!app.requestSingleInstanceLock())';
const ready='win.once("ready-to-show", () => {';
const instrument=readFileSync(entry,'utf8')
  .replace(/shortcutTaken = !shortcut\.bind\(stored[\s\S]*?const onDisplayChanged =/,'const devPreviewShortcut="";let devPreviewShortcutRegistered=false;const onDisplayChanged =')
  .replaceAll('c.win.showInactive()', 'void 0')
  .replace(lock,`
    if(os.homedir()!==${JSON.stringify(home)})throw Error("isolated user profile required");
    const log=(...args)=>fs.appendFileSync(${JSON.stringify(join(home,'smoke-trace.txt'))},Date.now()+" "+args.join(" ")+"\\n");
    process.on("uncaughtException",e=>{log(e.stack);app.exit(2)});
    process.on("unhandledRejection",e=>log(e.stack));
    app.on("web-contents-created",(_,wc)=>{
      wc.on("console-message",(_,details)=>log(details.message));
      wc.on("did-fail-load",(_,code,msg)=>log(code,msg));
      wc.on("preload-error",(_,file,e)=>log(file,e.message));
    });
    app.setPath("userData",${JSON.stringify(profile)});
    app.on("quit",(_,code)=>fs.writeFileSync(${JSON.stringify(join(home,'exit'))},String(code)));
    setTimeout(()=>app.quit(),22000).unref();
    ${lock}`)
  .replace(ready,`
    const strip=screen.getPrimaryDisplay().bounds;
    const place=win.setBounds.bind(win);
    const y=strip.y+strip.height-22;
    win.setBounds=rect=>place({...rect,x:strip.x+32,y});
    win.setBounds(win.getBounds());
    win.setTitle("基米奈 · 测试");
    win.webContents.once('dom-ready',()=>win.webContents.insertCSS("body::before{content:'测试';position:fixed;top:0;left:0;z-index:2147483647;background:#432960;color:white;padding:2px 8px;font:13px sans-serif}"));
    ${ready}
    if(win.getBounds().y!==y)throw Error('unexpected strip height');`);
assert(instrument.includes('isolated user profile required') && instrument.includes('unexpected strip height'));
assert(!/new Tray\(|globalShortcut\.register\(|shortcut\.bind\(stored/.test(instrument));
writeFileSync(entry,instrument);
writeFileSync(join(profile,'settings.json'),JSON.stringify({screenWatch:'off',reducedMotion:true,soundMuted:true}));
const env={...process.env,HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home};
delete env.ELECTRON_RENDERER_URL;
const mcp=spawn(process.execPath,[join(root,'scripts/pet-mcp.mjs')],{cwd:root,env,windowsHide:true,stdio:['pipe','pipe','inherit']});
const input=createInterface({input:mcp.stdout})[Symbol.asyncIterator]();
let seq=0;
async function call(action,extra={}){
  const id=++seq;
  mcp.stdin.write(JSON.stringify({id,jsonrpc:'2.0',method:'tools/call',params:{name:'kimine_pet_control',arguments:{action,...extra}}})+'\n');
  const {value}=await input.next();
  const response=JSON.parse(value);
  assert.equal(response.id,id);
  return response.result.structuredContent;
}
const started=Date.now();
let success=false;
try{
  let result=await call('summon');
  assert.equal(result.state,'consent');
  assert(!existsSync(join(data,'runtime')),'no download before consent');
  console.log(result.reason);
  if(agree){
    if(cached){
      console.log('同意安装，复用本地完整压缩包');
      assert.equal(createHash('sha256').update(readFileSync(cached)).digest('hex'),electron.sha256);
      mkdirSync(join(data,'runtime'),{recursive:true});
      copyFileSync(cached,join(data,'runtime','electron-45.5.0-win32-x64.zip.part'));
    }else console.log('已明确同意本次测试下载');
    result=await call('install',{confirmed:true});
    let downloadAt,verifyAt;
    while(result.state==='installing'){
      const t=Date.now();
      if(result.phase==='download')downloadAt??=t;
      if(result.phase==='verify')verifyAt??=t;
      console.log(((t-started)/1000).toFixed(2)+' s',result.phase,result.source??'',result.percent===undefined?'':result.percent+'%',result.speed===undefined?'':result.speed+' KB/s');
      result=await call('wait',{revision:result.revision});
    }
    if(downloadAt && verifyAt)console.log('下载阶段耗时',verifyAt-downloadAt,'ms');
    console.log('启动结果',result);
    assert.equal(result.state,'running');
    console.log('Electron SHA-256 通过',electron.sha256);
    const record=JSON.parse(readFileSync(join(data,'launch.json'),'utf8'));
    assert.equal(record.layout,'installed');
    assert.equal(record.appDir,join(data,'app',record.version));
    console.log('安装版本',record.version);
    const status=await call('status');
    console.log('实际状态',status);
    assert.equal(status.state,'running');
    const quit=await call('dismiss');
    console.log('退出状态',quit);
    assert.equal(quit.state,'off');
    await new Promise((ok,bad)=>{
      const timer=setTimeout(()=>{listener.close();bad(Error('exit timeout'));},8000);
      const listener=watch(home,check);
      function check(){
        if(!existsSync(join(home,'exit')))return;
        clearTimeout(timer);listener.close();ok();
      }
      check();
    });
    assert.equal(readFileSync(join(home,'exit'),'utf8'),'0');
    assert(!existsSync(join(data,'server.json')));
    if(existsSync(join(home,'smoke-trace.txt')))assert.doesNotMatch(readFileSync(join(home,'smoke-trace.txt'),'utf8'),/Error:/);
    assert(existsSync(join(data,'last-quit.json')));
    console.log('校验通过，正常退出 0，总耗时',Date.now()-started,'ms');
  }else console.log('仅检查询问流程，未下载');

  success=true;
}finally{
  mcp.stdin.end();
  if(!agree || success){
    await new Promise(r=>mcp.exitCode!==null?r():mcp.once('exit',r));
    rmSync(home,{recursive:true,force:true,maxRetries:10,retryDelay:300});
    console.log('已移除临时目录');
  }else console.log('未确认退出，保留本次临时目录以核查和续传');
}
