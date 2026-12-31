import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { mkdirSync, watch } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import {checkNode} from '../../scripts/node-check.mjs';
import { post } from '../../scripts/local.mjs';
import { arrive } from '../../scripts/auto-start.mjs';

const run = promisify(execFile);
const knock = '[pet] knock. If no new content follows, reply only with 。';
const options = { windowsHide: true, timeout: 15000 };

async function locate() {
  const { stdout } = await run(process.platform === 'win32' ? 'where' : 'which', ['agentapi'], options);
  return stdout.split(/\r?\n/)[0].trim();
}

/** @param {string} dir @param {()=>Promise<string>} [find] @param {AbortSignal} [signal] */
export async function pollOnce(dir, find = locate, signal = undefined) {
  const job = await post('/sidecar/next', {}, 30000, dir, signal);
  if (!job || signal?.aborted) return;
  const { id, conversationId } = job;
  let ok = false;
  if (typeof conversationId === 'string' && /^[0-9a-f-]{36}$/i.test(conversationId)) {
    try {
      const file = await find();
      if (/\.(bat|cmd)$/i.test(file)) {
        if (/["%\r\n]/.test(file)) throw Error();
        const command = '""' + file + '" send-message ' + conversationId + ' "' + knock + '""';
        await run('cmd.exe', ['/d', '/c', command], { ...options, windowsVerbatimArguments: true });
      } else {
        await run(file, ['send-message', conversationId, knock], options);
      }
      ok = true;
    } catch { /* 不转发命令输出。 */ }
  }
  if(!signal?.aborted)await post('/sidecar/result', { id, ok }, 3000, dir, signal);
}

// Arm before the first read. A rotated token cancels an old long poll, even
// if the old server is still alive. Failed reads sleep until the next change.
export async function serve(dir=join(homedir(),'.agy-mascot'),stop=new AbortController().signal,poll=pollOnce){
  mkdirSync(dir,{recursive:true});
  let current=new AbortController(),wake;
  function changed(){
    current.abort();
    wake?.();
  }
  const watcher=watch(dir,(_,file)=>{
    if(!file || file==='server.json')changed();
  });
  let failure;
  watcher.on('error',error=>{failure=error;changed();});
  stop.addEventListener('abort',changed);
  try{
    while(!stop.aborted && !failure){
      current=new AbortController();
      try{await poll(dir,locate,current.signal);}
      catch(error){
        if(!current.signal.aborted && error.name!=='TimeoutError'){
          await new Promise(resolve=>{wake=resolve;});
          wake=undefined;
        }
      }
    }
    if(failure)throw failure;
  }finally{
    stop.removeEventListener('abort',changed);
    watcher.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href){
  void checkNode();
  arrive();
  await serve();
}
