import {execFileSync,spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,rmSync,watch,writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readData} from './local.mjs';
import {consent,control,development,launchEnv} from './launch.mjs';
import {atomic,bundle,check,cleanup,installed,plain,runtimeExe,sourceOnly} from './layout.mjs';
import {download,systemTool} from './download.mjs';

const data=join(homedir(),'.agy-mascot');
const script=fileURLToPath(import.meta.url);
const progress='install-state.json',lock='install.lock',cancel='install-cancel.json';
const error=reason=>({state:'error',reason});
function publish(dir,state){
  const value={...state,revision:randomUUID()};
  atomic(join(dir,progress),value);
  return value;
}
function active(dir){
  const job=readData(lock,dir);
  if(!Number.isSafeInteger(job?.pid)||job.pid<1)return false;
  try{process.kill(job.pid,0);return true;}
  catch(e){
    if(e.code!=='ESRCH')return true;
    if(readData(lock,dir)?.id===job.id)rmSync(join(dir,lock),{force:true});
    return false;
  }
}
function claim(dir){
  const id=randomUUID();
  try{writeFileSync(join(dir,lock),JSON.stringify({id,pid:process.pid}),{flag:'wx',mode:0o600});}
  catch(e){if(e.code==='EEXIST')return;throw e;}
  return id;
}
function release(dir,id){
  if(readData(lock,dir)?.id===id)rmSync(join(dir,lock),{force:true});
}

export function shortcut(dir,on){
  const record=readData('launch.json',dir);
  const entry=installed(dir,record?.version);
  const root=join(process.env.APPDATA,'Microsoft/Windows/Start Menu/Programs');
  const file=join(root,'基米奈桌宠.lnk');
  const marker=join(dir,'shortcut.json');
  if(existsSync(file))plain(file);
  execFileSync(systemTool('cscript.exe'),['//NoLogo','//E:jscript',fileURLToPath(new URL('./shortcut.js',import.meta.url)),
    file,entry.exe,entry.appDir,on?'add':'remove'],{windowsHide:true,timeout:5000,stdio:'pipe',shell:false});
  if(on)atomic(marker,{version:entry.version});
  else rmSync(marker,{force:true});
}
function syncShortcut(dir){
  const saved=readData('shortcut.json',dir);
  if(saved && readData('launch.json',dir)?.version!==saved.version){
    try{shortcut(dir,true);}catch{/* Retry only on the next explicit action. */}
  }
}

function startWorker(id){
  const env=launchEnv();
  for(const [key,value] of Object.entries(process.env)){
    if(/^(https?_proxy|all_proxy|no_proxy)$/i.test(key))env[key]=value;
  }
  return spawn(process.execPath,[script,id],{env,cwd:data,windowsHide:true,detached:true,stdio:'ignore',shell:false});
}

export async function installWorker(dir,id,transfer=download,run=control){
  if(!id || readData(lock,dir)?.id!==id)return;
  atomic(join(dir,lock),{id,pid:process.pid});
  const abort=new AbortController();
  const inspect=()=>{if(readData(cancel,dir)?.id===id)abort.abort();};
  const watcher=watch(dir,(_,file)=>{if(!file || file===cancel)inspect();});
  watcher.on('error',()=>abort.abort());
  const report=step=>publish(dir,{state:'installing',...step});
  try{
    inspect();
    abort.signal.throwIfAborted();
    await transfer(dir,report,abort.signal);
    abort.signal.throwIfAborted();
    report({phase:'start'});
    const result=await run('summon');
    publish(dir,result);
  }catch(e){
    const reason=abort.signal.aborted?'已取消，下载进度已保留。':
      (e.code?'安装失败，请检查磁盘和目录权限。':e.message);
    publish(dir,error(reason));
  }finally{
    watcher.close();
    release(dir,id);
  }
}

// Subscribe before reading the revision so a fast worker cannot lose an update.
function waitForChange(dir,revision){
  return new Promise((resolve,reject)=>{
    const watcher=watch(dir,(_,file)=>{if(!file || file===progress || file===lock)inspect();});
    const timeout=setTimeout(()=>inspect(true),20000);
    function finish(){
      clearTimeout(timeout);
      watcher.close();
    }
    function inspect(expired=false){
      const state=readData(progress,dir);
      const running=active(dir);
      if(running && state?.revision===revision && !expired)return;
      finish();
      if(!state || (!running && state.state==='installing'))resolve(error('安装已中断，请重试。'));
      else resolve(state);
    }
    watcher.on('error',e=>{finish();reject(e);});
    inspect();
  });
}

export function manager(dir=data,run=control,start=startWorker,root=undefined){
  return async (action,args={})=>{
    try{
      if(action==='wait')return await waitForChange(dir,args.revision);
      if(active(dir)){
        const step=readData(progress,dir);
        if(action==='cancel')atomic(join(dir,cancel),{id:readData(lock,dir)?.id});
        return step??{state:'installing',phase:'prepare'};
      }
      const status=await run('status');
      if(status.state==='error')return status;
      const offline=status.state==='off';
      const dev=development(dir);
      const source=dev?null:bundle(root);
      const available=!!(source && existsSync(dir) && existsSync(join(dir,'runtime')) && runtimeExe(dir));
      // Never ask to download a runtime that would have nothing to run.
      if(!source && !dev && offline && (action==='install'||action==='summon') &&
        !(existsSync(join(dir,'runtime')) && runtimeExe(dir)))return error(sourceOnly);
      if(action==='install'){
        if(args.confirmed!==true)return consent;
        if(!offline || dev || available)return run('summon');
        if(!source)return error(sourceOnly);
        if(process.platform!=='win32'||process.arch!=='x64')return error('目前只支持 Windows x64。');
        mkdirSync(dir,{recursive:true});
        plain(dir,true);
        const id=claim(dir);
        if(!id)return readData(progress,dir)??{state:'installing',phase:'prepare'};
        try{
          const first=publish(dir,{state:'installing',phase:'prepare'});
          const child=start(id);
          child.once('error',()=>{
            if(readData(lock,dir)?.id===id){
              publish(dir,error('无法启动下载，请检查 Node.js。'));
              release(dir,id);
            }
          });
          child.unref();
          return first;
        }catch(e){release(dir,id);throw e;}
      }
      if(action==='cleanup'){
        if(!offline || existsSync(join(dir,'start.lock')))return error('请先送基米奈回窝再清理。');
        if(args.confirmed!==true)return error('请先确认清理。');
        const id=claim(dir);
        if(!id)return error('安装正在进行。');
        try{
          if(readData('shortcut.json',dir))shortcut(dir,false);
          cleanup(dir);
          return {state:'off',needsInstall:!!source,reason:'已清理，记忆、聊天记录和设置都保留了。'};
        }finally{release(dir,id);}
      }
      if(action==='shortcut')shortcut(dir,!readData('shortcut.json',dir));
      if(action==='summon' && offline && source && !available)return consent;
      const result=['status','shortcut','cancel'].includes(action)?status:await run(action);
      if(!source)return result;
      if(available && action==='summon')syncShortcut(dir);
      return {...result,needsInstall:!available,installed:available,shortcut:!!readData('shortcut.json',dir)};
    }catch{return error('安装目录或系统工具异常，请检查后重试。');}
  };
}

export const manage=manager();
if(process.argv[1]===script)await installWorker(data,process.argv[2]);
