import {createHash} from 'node:crypto';
import {createReadStream,existsSync,renameSync,rmSync,statSync,statfsSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {join} from 'node:path';
import {check,location,parent,plain,removeOwned,runtime,runtimeExe,stage} from './layout.mjs';

export const electron=Object.freeze({
  size:158528093,
  sha256:'20155c8b8aa5b1f575f3757bdf21490e0bac2f19a65a26ce9ba99bcf9f2c69bd',
  urls:Object.freeze([
    'https://github.com/electron/electron/releases/download/v45.5.0/electron-v45.5.0-win32-x64.zip',
    'https://npmmirror.com/mirrors/electron/45.5.0/electron-v45.5.0-win32-x64.zip',
  ]),
});

export function systemTool(name){
  const path=join(process.env.SystemRoot??'C:\\Windows','System32',name);
  check(existsSync(path),'系统缺少 '+name+'，请检查 Windows 安装。');
  return path;
}
function execute(exe,args,signal,meter){
  return new Promise((resolve,reject)=>{
    const proc=spawn(exe,args,{shell:false,windowsHide:true,stdio:['ignore','ignore','pipe']});
    const stop=()=>proc.kill();
    signal.addEventListener('abort',stop,{once:true});
    if(signal.aborted)stop();
    proc.stderr.on('data',()=>meter?.());
    proc.once('error',reject);
    proc.once('close',code=>{
      signal.removeEventListener('abort',stop);
      if(code===0)resolve();else reject(Error('exit '+code));
    });
  });
}

export function freeBytes(dir){
  const stat=statfsSync(dir);
  return stat.bavail*stat.bsize;
}

// Production never takes URLs, digests or executables from MCP or local records.
// Tests supply a loopback archive directly to this function.
export async function download(dir,report,signal,archive=electron,space=freeBytes){
  if(runtimeExe(dir))return;
  const curl=systemTool('curl.exe'),tar=systemTool('tar.exe');
  const folder=parent(dir,'runtime');
  check(space(folder)>=700*1024*1024,'可用空间不足，请至少留出 700 MB。');
  const part=join(folder,runtime+'.zip.part');
  if(existsSync(part))plain(part);
  const size=()=>statSync(part,{throwIfNoEntry:false})?.size??0;
  const protocol=archive===electron?'=https':'=http';
  if(archive!==electron)check(archive.urls.every(s=>new URL(s).hostname==='127.0.0.1'));
  if(size()>archive.size)rmSync(part);
  for(const [i,url] of archive.urls.entries()){
    signal.throwIfAborted();
    if(size()===archive.size)break;
    // Leave a slow first source, but stay with the last one unless it stalls.
    const limit=i===archive.urls.length-1?'1024':'204800';
    const start=Date.now(),base=size();
    const meter=()=>{
      const bytes=size();
      report({phase:'download',source:i?'npmmirror':'GitHub',percent:Math.min(99,Math.floor(bytes*100/archive.size)),
        speed:Math.max(0,Math.round((bytes-base)/Math.max(1,(Date.now()-start)/1000)/1024))});
    };
    meter();
    try{
      await execute(curl,['-q','--fail','--location','--proto',protocol,'--proto-redir',protocol,
        '--connect-timeout','10','--speed-time','15','--speed-limit',limit,'--max-filesize',String(archive.size),
        '--continue-at','-','--output',part,url],signal,meter);
      break;
    }catch(error){
      signal.throwIfAborted();
      if(error.message==='exit 33')rmSync(part,{force:true});
      if(i===archive.urls.length-1)throw Error('下载失败，请检查网络后重试。');
    }
  }
  signal.throwIfAborted();
  report({phase:'verify'});
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(plain(part),{signal}))hash.update(chunk);
  if(hash.digest('hex')!==archive.sha256 || size()!==archive.size){
    rmSync(part);
    throw Error('SHA-256 校验失败，已删除下载文件。');
  }
  signal.throwIfAborted();
  report({phase:'extract'});
  const tmp=stage(dir,'runtime',runtime);
  try{
    await execute(tar,['-xf',part,'-C',tmp],signal);
    signal.throwIfAborted();
    plain(join(tmp,'electron.exe'));
    renameSync(tmp,location(dir,'runtime',runtime));
    rmSync(part);
  }catch{
    removeOwned(dir,'runtime',runtime,true);
    signal.throwIfAborted();
    throw Error('解压失败，已保留校验通过的文件，请重试。');
  }
}
