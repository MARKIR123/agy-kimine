import {spawn} from 'node:child_process';
import {openSync,closeSync,fstatSync,readSync,readFileSync,writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {isAbsolute,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {launcher,launchEnv} from './launch.mjs';
import {readData} from './local.mjs';

const script=fileURLToPath(import.meta.url);
const dataDir=join(homedir(),'.agy-mascot');
const cooldown=10*60_000;

// Mirror turnBoundary's USER_INPUT / PLANNER_RESPONSE ordering without
// reading the full turn. Never return, save or forward transcript content.
export function newInput(file){
  if(typeof file!=='string' || !isAbsolute(file) || /^[\\/]{2}/.test(file))return false;
  let fd;
  try{
    fd=openSync(file,'r');
    const stat=fstatSync(fd);
    if(!stat.isFile())return false;
    const bytes=Buffer.alloc(Math.min(65536,stat.size));
    const offset=stat.size-bytes.length;
    if(readSync(fd,bytes,0,bytes.length,offset)!==bytes.length)return false;
    const start=offset?bytes.indexOf(10)+1:0;
    if(offset && !start)return false;
    let input=-1,response=-1,user=false;
    for(const line of bytes.toString('utf8',start).split('\n')){
      if(!line.trim())continue;
      const row=JSON.parse(line);
      if(!Number.isInteger(row?.step_index))continue;
      if(row.type==='PLANNER_RESPONSE')response=row.step_index;
      if(row.type!=='USER_INPUT')continue;
      input=row.step_index;
      const content=typeof row.content==='string'?row.content:'';
      const text=(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(content)?.[1]??content).trim();
      user=!!text && row.source!=='SYSTEM_SDK' && !text.startsWith('[pet] knock');
    }
    return user && input>response;
  }catch{return false;}
  finally{if(fd!==undefined)closeSync(fd);}
}

function optional(file,fallback){
  try{return JSON.parse(readFileSync(file,'utf8'));}
  catch(error){if(error.code==='ENOENT')return fallback;throw error;}
}

export function allowed(dir,now=Date.now()){
  try{
    if(optional(join(dir,'auto-start.json'),{enabled:true}).enabled!==true)return false;
    const file=join(dir,'last-quit.json');
    const last=optional(file,null);
    if(last===null)return true;
    if(!Number.isFinite(last.at))return false;
    // If the clock moves back, restart just one cooldown on the new clock.
    if(now<last.at)writeFileSync(file,JSON.stringify({at:now}));
    return now-last.at>=cooldown;
  }catch{return false;}
}

// Called only on a confirmed offline hook. A short-lived detached Node
// process owns the lock, readiness wait and crash handling instead of the hook.
export function submit(event,dir=dataDir,start=spawn){
  if(!allowed(dir) || !newInput(event.transcriptPath))return;
  const child=start(process.execPath,[script,event.conversationId],{
    env:launchEnv(),detached:true,windowsHide:true,stdio:'ignore',shell:false,
  });
  child.on('error',()=>{});
  child.unref();
}

// The sidecar starts with Antigravity and runs on its built-in Node, so use the
// system one here. The short-lived process keeps her out of the sidecar's tree.
export function arrive(dir=dataDir,start=spawn){
  if(!allowed(dir))return;
  const child=start('node',[script,'--with-host'],{
    env:{...launchEnv(),PATH:process.env.PATH},detached:true,windowsHide:true,stdio:'ignore',shell:false,
  });
  child.on('error',()=>{});
  child.unref();
}

// Antigravity may reopen while she is still walking home. Let her finish first.
export async function meet(summon,wait=()=>new Promise(resolve=>setTimeout(resolve,5000))){
  let result=await summon();
  for(let i=0;i<6 && result.state==='returning';i++){
    await wait();
    result=await summon();
  }
  return result;
}

if(process.argv[1]===script && process.argv[2]==='--with-host'){
  const summon=launcher(dataDir,{allowAutoStart:()=>allowed(dataDir)});
  await meet(()=>summon('summon'));
}else if(process.argv[1]===script && process.argv[2]){
  const allowAutoStart=()=>allowed(dataDir) &&
    readData('main-session.json',dataDir)?.conversationId===process.argv[2];
  await launcher(dataDir,{allowAutoStart})('summon');
}
