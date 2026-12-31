import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, statSync, watch, writeFileSync, unlinkSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {atomic,bundle,copyApp,installed,prune,runtimeExe,validate} from './layout.mjs';
import {post,readData} from './local.mjs';

const delays=[5000,30000,120000];
const offline={state:'off'};
const failure=reason=>({state:'error',reason});
const invalid=failure('安装路径或文件异常，请检查基米奈的安装。');

export function launchEnv(env=process.env){
  const keep=/^(SystemRoot|windir|USERPROFILE|HOMEDRIVE|HOMEPATH|TEMP|TMP|APPDATA|LOCALAPPDATA|ProgramData|HOME|LANG|DISPLAY|XDG_RUNTIME_DIR)$/i;
  return Object.fromEntries(Object.entries(env).filter(([key])=>keep.test(key)));
}

export function startCommand(dir,env=process.env,record=readData('launch.json',dir)){
  const {exe,appDir}=validate(dir,record);
  return [exe,[appDir],{cwd:appDir,shell:false,detached:true,windowsHide:true,stdio:'ignore',env:launchEnv(env)}];
}

export const consent={state:'consent',reason:'第一次见面要先下载 158 MB，占用约 400 MB。要下载并叫基米奈出来吗？'};
export function development(dir){
  const record=readData('launch.json',dir);
  if(record && record.layout!=='installed')return validate(dir,record);
}

/** @param {string} [dir] @param {{request?:Function,start?:Function,now?:()=>number,allowAutoStart?:()=>boolean,root?:string}} [options] */
export function launcher(dir=join(homedir(),'.agy-mascot'),{request=post,start=spawn,now=Date.now,allowAutoStart,root}={}){
  const lock=join(dir,'start.lock');
  const record=join(dir,'start-failures.json');
  async function call(action){
    const status=action==='status';
    try{
      if(status)statSync(join(dir,'server.json'));
      const data=await request(status?'/pet/status':'/pet/control',status?{}:{action},action==='dismiss'?25000:500,dir);
      if(data?.service!=='agy-mascot' || data.version!==1 ||
        !['starting','running','hidden','returning',...(action==='dismiss'?['off']:[])].includes(data.state))return invalid;
      return {state:data.state,...(data.already===true && {already:true}),
        ...(data.stayed===true && {reason:'她被你留下来了，还在桌面上。'})};
    }catch(e){
      if(status && (e.code==='ENOENT' || e.cause?.code==='ECONNREFUSED'))return offline;
      return e.status===404 ? failure('请更新桌面上的基米奈。') : failure('桌宠没有回应，请检查连接后重试。');
    }
  }

  // Subscribe before spawning or rechecking the lock. No polling while starting or idle.
  function waitReady(command){
    return new Promise(resolve=>{
      // A newly extracted Windows runtime can take over 8s on first launch.
      const timer=setTimeout(()=>finish(failure('启动超时，请检查桌宠。')),20000);
      let checking=false,dirty=false,done=false,watcher,child;
      function finish(value){
        if(done)return;
        done=true;
        clearTimeout(timer);
        watcher?.close();
        child?.off('exit',crashed);
        resolve(value);
      }
      function crashed(){finish({...failure('桌宠启动失败，请检查安装。'),crashed:true})}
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
      if(existsSync(lock) && now()-statSync(lock).mtimeMs>30000)unlinkSync(lock);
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
      const dev=development(dir);
      const source=dev?null:bundle(root);
      if(!dev && !runtimeExe(dir))return allowAutoStart?offline:consent;
      const history=readData('versions.json',dir)??{};
      const saved=readData('launch.json',dir);
      const previous=history.current??(saved?.layout==='installed'?saved.version:undefined);
      let target=dev;
      let fallback=false;
      if(!dev){
        if(saved && !history.failed)validate(dir,saved);
        if(!source || history.failed===source.version)target=installed(dir,previous);
        else{
          try{target=copyApp(dir,source);}
          catch(error){
            if(!previous || previous===source.version)throw error;
            target=installed(dir,previous);
            fallback=true;
          }
        }
      }
      const command=startCommand(dir,process.env,target);
      const count=Math.min((last?.count||0)+1,3);
      // A normal exit or 30s of stable operation clears the provisional failure.
      const mark=()=>writeFileSync(record,JSON.stringify({count,until:now()+delays[count-1]}));
      mark();
      let result=await waitReady(command);
      // Never start an older build on top of an unresponsive live process.
      if(!dev && previous && previous!==target.version && result.state==='error' &&
         (await call('status')).state==='off' && result.crashed){
        target=installed(dir,previous);
        fallback=true;
        result=await waitReady(startCommand(dir,process.env,target));
      }
      if(result.state==='error'){mark();return failure(result.reason);}
      if(!dev && ['running','hidden'].includes(result.state)){
        const current=target.version;
        const prior=previous===current?history.previous:previous;
        const failed=fallback?source.version:history.failed===source?.version?history.failed:undefined;
        atomic(join(dir,'versions.json'),{current,previous:prior,failed});
        atomic(join(dir,'launch.json'),target);
        prune(dir,[current,prior]);
        if(fallback)return {...result,reason:'新版启动失败，已退回上一个版本。'};
      }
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
