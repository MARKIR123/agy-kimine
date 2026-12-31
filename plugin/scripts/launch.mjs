import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, statSync, watch, writeFileSync, unlinkSync} from 'node:fs';
import {homedir} from 'node:os';
import {isAbsolute, join, resolve} from 'node:path';
import {post,readData} from './local.mjs';

const delays=[5000,30000,120000];
const offline={state:'off'};
const failure=reason=>({state:'error',reason});
const invalid=failure('请先手动打开一次新版基米奈，或检查安装。');

export function launchEnv(env=process.env){
  const keep=/^(SystemRoot|windir|USERPROFILE|HOMEDRIVE|HOMEPATH|TEMP|TMP|APPDATA|LOCALAPPDATA|ProgramData|HOME|LANG|DISPLAY|XDG_RUNTIME_DIR)$/i;
  return Object.fromEntries(Object.entries(env).filter(([key])=>keep.test(key)));
}

export function startCommand(dir,env=process.env){
  const {exe,appDir}=readData('launch.json',dir)??{};
  if(!isAbsolute(exe) || !isAbsolute(appDir) || resolve(exe)!==join(appDir,'node_modules/electron/dist/electron.exe') ||
    !statSync(exe).isFile())throw Error();
  const manifest=readData('package.json',appDir);
  if(manifest?.name!=='agy-mascot-app' || manifest.main!=='./out/main/index.js' ||
    !statSync(join(appDir,manifest.main)).isFile())throw Error();
  return [exe,[appDir],{cwd:appDir,shell:false,detached:true,windowsHide:true,stdio:'ignore',env:launchEnv(env)}];
}

/** @param {string} [dir] @param {{request?:Function,start?:Function,now?:()=>number,allowAutoStart?:()=>boolean}} [options] */
export function launcher(dir=join(homedir(),'.agy-mascot'),{request=post,start=spawn,now=Date.now,allowAutoStart}={}){
  const lock=join(dir,'start.lock');
  const record=join(dir,'start-failures.json');
  async function call(action){
    const status=action==='status';
    try{
      if(status)statSync(join(dir,'server.json'));
      const data=await request(status?'/pet/status':'/pet/control',status?{}:{action},action==='dismiss'?25000:500,dir);
      if(data?.service!=='agy-mascot' || data.version!==1 ||
        !['starting','running','hidden','returning',...(action==='dismiss'?['off']:[])].includes(data.state))return invalid;
      return {state:data.state,...(data.already===true && {already:true})};
    }catch(e){
      if(status && (e.code==='ENOENT' || e.cause?.code==='ECONNREFUSED'))return offline;
      return e.status===404 ? failure('请更新桌面上的基米奈。') : failure('桌宠没有回应，请检查连接后重试。');
    }
  }

  // Subscribe before spawning or rechecking the lock. No polling while starting or idle.
  function waitReady(command){
    return new Promise(resolve=>{
      const timer=setTimeout(()=>finish(failure('启动超时，请检查桌宠。')),8000);
      let checking=false,dirty=false,done=false,watcher,child;
      function finish(value){
        if(done)return;
        done=true;
        clearTimeout(timer);
        watcher?.close();
        child?.off('exit',crashed);
        resolve(value);
      }
      function crashed(){finish(failure('桌宠启动失败，请检查安装。'))}
      async function inspect(){
        if(checking){dirty=true;return;}
        checking=true;
        do{
          dirty=false;
          const result=await call('status');
          if(dirty)continue;
          if(result.state!=='off' && result.state!=='starting')finish(result);
          else if(!command && !existsSync(lock))finish(failure('未能叫出基米奈，请重试。'));
        }while(dirty && !done);
        checking=false;
      }
      try{
        watcher=watch(dir,(_,file)=>{
          if(!file || ['server.json','launch.json','start.lock'].includes(file))void inspect();
        }).on('error',crashed);
        if(command){
          child=start(...command);
          child.once('error',crashed).once('exit',crashed);
          child.unref();
        }
        void inspect();
      }catch{crashed();}
    });
  }

  async function launch(){
    mkdirSync(dir,{recursive:true});
    try{
      if(existsSync(lock) && now()-statSync(lock).mtimeMs>15000)unlinkSync(lock);
      writeFileSync(lock,String(process.pid),{flag:'wx'});
    }catch(e){
      if(e.code==='EEXIST')return waitReady();
      throw e;
    }
    try{
      const check=await call('status');
      if(check.state!=='off')return check;
      if(allowAutoStart && !allowAutoStart())return offline;
      const last=readData('start-failures.json',dir);
      if(last?.until>now())return failure('请过 '+Math.ceil((last.until-now())/1000)+' 秒再试。'+(last.count>=3?'请检查安装。':''));
      const command=startCommand(dir);
      const count=Math.min((last?.count||0)+1,3);
      // A normal exit or 30s of stable operation clears the provisional failure.
      const mark=()=>writeFileSync(record,JSON.stringify({count,until:now()+delays[count-1]}));
      mark();
      const result=await waitReady(command);
      if(result.state==='error')mark();
      return result;
    }finally{unlinkSync(lock);}
  }
  return async action=>{
    if(!['status','summon','ping','dismiss'].includes(action))return failure('操作无效。');
    try{
      let current=await call('status');
      if(action==='status' || current.state==='error' || current.state==='returning')return current;
      if(current.state==='off'){
        if(action!=='summon')return current;
        current=await launch();
        // She has only just arrived, so a second summon would greet her twice.
        if(current.state!=='hidden')return current;
      }
      if(allowAutoStart || !['hidden','running'].includes(current.state))return current;
      return call(action);
    }catch{return invalid;}
  };
}

export const control=launcher();
