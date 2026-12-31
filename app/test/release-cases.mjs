import {afterEach,expect,it,vi} from 'vitest';
import {EventEmitter,once} from 'node:events';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,renameSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {download,electron,systemTool} from '../../plugin/scripts/download.mjs';
import {installWorker,manager,shortcut} from '../../plugin/scripts/install.mjs';
import {launcher,startCommand} from '../../plugin/scripts/launch.mjs';
import {atomic,bundle,cleanup,copyApp,installed,location,prune,runtime,runtimeExe,stage} from '../../plugin/scripts/layout.mjs';

const roots=[],servers=[];
afterEach(()=>{
  for(const s of servers.splice(0)){s.closeAllConnections();s.close();}
  for(const path of roots.splice(0))rmSync(path,{recursive:true,force:true,maxRetries:4});
});
function temp(){
  const path=mkdtempSync(join(tmpdir(),'基米奈 release '));roots.push(path);return path;
}
function app(root,v='0.4.0'){
  const at=join(root,'app');
  mkdirSync(join(at,'out/main'),{recursive:true});
  atomic(join(at,'package.json'),{version:v,name:'agy-mascot-app',main:'./out/main/index.js'});
  atomic(join(root,'plugin.json'),{version:v});
  writeFileSync(join(at,'out/main/index.js'),v);
  return bundle(root);
}
function runtimeFixture(dir){
  const folder=stage(dir,'runtime',runtime);
  writeFileSync(join(folder,'electron.exe'),'fake');
  renameSync(folder,location(dir,'runtime',runtime));
}
async function fixture(){
  const root=temp(),dir=temp(),out=join(root,'tiny.zip');
  writeFileSync(join(root,'electron.exe'),'fake executable');
  execFileSync(systemTool('tar.exe'),['-a','-cf',out,'-C',root,'electron.exe'],{windowsHide:true});
  const zip=readFileSync(out);
  const requests=[];
  const s=createServer((req,res)=>{
    const range=req.headers.range;
    requests.push([req.url,range]);
    if(req.url==='/down'){res.writeHead(503).end();return;}
    const start=Number(range?.match(/\d+/)?.[0]??0);
    if(start)res.writeHead(206,{'Content-Range':'bytes '+start+'-'+(zip.length-1)+'/'+zip.length,'Content-Length':zip.length-start});
    if(req.url==='/slow'){res.write(zip.subarray(0,16));return;}
    res.end(zip.subarray(start));
  });
  servers.push(s);s.listen(0,'127.0.0.1');await once(s,'listening');
  const url='http://127.0.0.1:'+s.address().port;
  const archive={size:zip.length,sha256:createHash('sha256').update(zip).digest('hex'),urls:[url+'/down',url+'/zip']};
  const part=join(dir,'runtime',runtime+'.zip.part');
  return {dir,archive,part,requests,zip,url,s};
}
const room=()=>1024**3;
const signal=()=>new AbortController().signal;
it('pins the production sources and digest and resumes after a source fails',async()=>{
  expect(electron.urls.map(s=>new URL(s).host)).toEqual(['github.com','npmmirror.com']);
  expect(electron.sha256).toBe(JSON.parse(readFileSync('node_modules/electron/checksums.json'))['electron-v45.5.0-win32-x64.zip']);
  const {dir,archive,part,requests,zip}=await fixture();
  mkdirSync(join(dir,'runtime'));
  writeFileSync(part,zip.subarray(0,17));
  const phases=[];
  await download(dir,step=>phases.push(step.phase),signal(),archive,room);
  expect(requests).toEqual([['/down','bytes=17-'],['/zip','bytes=17-']]);
  expect(phases.slice(-2)).toEqual(['verify','extract']);
  expect(readFileSync(runtimeExe(dir),'utf8')).toBe('fake executable');
  await download(dir,vi.fn(),signal(),archive,room);
  expect(requests).toHaveLength(2);
});
it('refuses insufficient space, offline sources and an invalid digest before extraction',async()=>{
  const {dir,archive,part,requests}=await fixture();
  const report=vi.fn();
  await expect(download(dir,report,signal(),archive,()=>0)).rejects.toThrow('700 MB');
  expect(requests).toHaveLength(0);
  await expect(download(dir,report,signal(),{...archive,urls:[archive.urls[0]]},room)).rejects.toThrow('下载失败');
  await expect(download(dir,report,signal(),{...archive,sha256:'x'},room)).rejects.toThrow('SHA-256');
  expect(report).not.toHaveBeenCalledWith({phase:'extract'});
  expect(existsSync(part)).toBe(false);
  expect(runtimeExe(dir)).toBeUndefined();
});
it('cancels a live transfer and cannot mistake an interrupted extraction for an installation',async()=>{
  const {dir,archive,part,url,s}=await fixture();
  const kill=new AbortController();
  s.once('request',()=>setTimeout(()=>kill.abort(),50));
  await expect(download(dir,vi.fn(),kill.signal,{...archive,urls:[url+'/slow']},room)).rejects.toThrow();
  expect(runtimeExe(dir)).toBeUndefined();
  rmSync(part,{force:true});
  const stop=new AbortController();
  await expect(download(dir,p=>{if(p.phase==='extract')stop.abort();},stop.signal,archive,room)).rejects.toThrow();
  expect(runtimeExe(dir)).toBeUndefined();
  expect(existsSync(part)).toBe(true);
  await download(dir,vi.fn(),signal(),archive,room);
  expect(runtimeExe(dir)).toBeTruthy();
});
it('requires consent, merges concurrent handoffs and wakes a suspended progress request on cancellation',async()=>{
  const dir=temp(),root=temp();
  app(root);
  const start=vi.fn(()=>Object.assign(new EventEmitter(),{unref(){}}));
  const run=launcher(dir,{root,start});
  const control=manager(dir,run,start,root);
  expect((await control('summon')).state).toBe('consent');
  expect((await control('install')).state).toBe('consent');
  expect((await launcher(dir,{root,start,allowAutoStart:()=>true})('summon')).state).toBe('off');
  expect(start).not.toHaveBeenCalled();
  const results=await Promise.all([control('install',{confirmed:true}),control('install',{confirmed:true})]);
  expect(start).toHaveBeenCalledOnce();
  const id=start.mock.calls[0][0];
  const transfer=vi.fn(async(_,report,abort)=>{
    report({phase:'download',percent:5});
    await once(abort,'abort');
    abort.throwIfAborted();
  });
  const change=control('wait',results[0]);
  const task=installWorker(dir,id,transfer,run);
  expect(await change).toMatchObject({phase:'download',percent:5});
  await control('cancel');
  await task;
  expect(transfer).toHaveBeenCalledOnce();
  expect(existsSync(join(dir,'install.lock'))).toBe(false);
});
it('defers updates until exit, falls back once and keeps only the two managed versions',async()=>{
  const dir=temp(),root=temp(),info=join(dir,'server.json');
  runtimeFixture(dir);
  const started=[];
  const quit=()=>{rmSync(info);rmSync(join(dir,'start-failures.json'),{force:true});};
  const run=launcher(dir,{root,request:async()=>({service:'agy-mascot',version:1,state:'running'}),
    start:(_,args)=>{
      const p=Object.assign(new EventEmitter(),{unref(){}});
      const v=JSON.parse(readFileSync(join(args[0],'package.json'))).version;
      started.push(v);
      setImmediate(()=>v==='0.5.0'?p.emit('exit',1):writeFileSync(info,'{}'));
      return p;
    }});
  app(root);expect((await run('summon')).state).toBe('running');
  app(root,'0.5.0');await run('summon');
  expect(started).toEqual(['0.4.0']);
  quit();
  expect(await run('summon')).toMatchObject({state:'running',reason:expect.stringContaining('退回')});
  quit();
  expect(await run('summon')).toEqual({state:'running'});
  expect(started).toEqual(['0.4.0','0.5.0','0.4.0','0.4.0']);
  for(const v of ['0.6.0','0.7.0']){
    quit();app(root,v);await run('summon');
    expect(installed(dir,v).appDir).toBe(join(dir,'app',v));
  }
  expect(existsSync(join(dir,'app','0.4.0'))).toBe(false);
});
it('blocks redirected applications, executable substitution and directory junctions',()=>{
  const dir=temp(),root=temp();
  runtimeFixture(dir);
  const record=copyApp(dir,app(root));
  expect(startCommand(dir,{},record)[0]).toBe(record.exe);
  for(const bad of [{version:'../app'},{appDir:root},{exe:process.execPath},{layout:'development'},{layout:'other'}]){
    atomic(join(dir,'launch.json'),{...record,...bad});
    expect(()=>startCommand(dir)).toThrow();
  }
  const outside=temp();
  for(const folder of [join(dir,'runtime'),record.appDir,join(record.appDir,'out')]){
    renameSync(folder,folder+'.safe');
    symlinkSync(outside,folder,'junction');
    expect(()=>startCommand(dir,{},record)).toThrow();
    rmSync(folder,{recursive:true});renameSync(folder+'.safe',folder);
  }
});
it('cleans owned versions only, preserving settings, memory, chat and foreign version folders',()=>{
  const dir=temp();
  runtimeFixture(dir);
  const entry=copyApp(dir,app(temp()));
  atomic(join(dir,'launch.json'),entry);
  const keep=['memory','main-chat.jsonl','settings.json','app/1.2.3','app/not-a-version'];
  for(const item of keep)mkdirSync(join(dir,item),{recursive:true});
  cleanup(dir);
  for(const item of keep)expect(existsSync(join(dir,item))).toBe(true);
  expect(existsSync(entry.exe)).toBe(false);
  expect(existsSync(entry.appDir)).toBe(false);
});
it('adds and removes the shortcut only in an isolated start menu',()=>{
  const dir=temp(),root=temp(),dest=join(root,'Microsoft/Windows/Start Menu/Programs');
  mkdirSync(dest,{recursive:true});
  runtimeFixture(dir);
  atomic(join(dir,'launch.json'),copyApp(dir,app(temp())));
  vi.stubEnv('APPDATA',root);
  try{
    shortcut(dir,true);
    expect(existsSync(join(dest,'基米奈桌宠.lnk'))).toBe(true);
    shortcut(dir,false);
    expect(existsSync(join(dest,'基米奈桌宠.lnk'))).toBe(false);
  }finally{vi.unstubAllEnvs();}
});
it('says it is a source checkout before asking for any download',async()=>{
  const dir=temp(),root=temp(),start=vi.fn();
  atomic(join(root,'plugin.json'),{version:'0.4.0'});
  const run=vi.fn(async action=>action==='status'?{state:'off'}:{state:'consent',reason:'下载'});
  const control=manager(dir,run,start,root);
  for(const [action,args] of [['summon'],['install',{confirmed:false}],['install',{confirmed:true}]]){
    const result=await control(action,args);
    expect(result).toEqual({state:'error',reason:expect.stringContaining('只有源码')});
  }
  expect(start).not.toHaveBeenCalled();
  expect((await control('status')).state).toBe('off');
});
