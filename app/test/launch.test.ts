import {it,expect,vi,afterEach} from 'vitest';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {EventEmitter} from 'node:events';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {launcher,startCommand} from '../../plugin/scripts/launch.mjs';
const roots:string[]=[];
afterEach(()=>{for(const root of roots.splice(0))rmSync(root,{recursive:true,force:true})});
function setup(){
  const dir=mkdtempSync(join(tmpdir(),'neon-launch-'));
  roots.push(dir);
  const exe=join(dir,'node_modules/electron/dist/electron.exe');
  mkdirSync(join(dir,'node_modules/electron/dist'),{recursive:true});
  mkdirSync(join(dir,'out/main'),{recursive:true});
  writeFileSync(exe,'');
  writeFileSync(join(dir,'out/main/index.js'),'');
  writeFileSync(join(dir,'package.json'),JSON.stringify({name:'agy-mascot-app',main:'./out/main/index.js'}));
  writeFileSync(join(dir,'development.json'),JSON.stringify({appDir:dir}));
  writeFileSync(join(dir,'launch.json'),JSON.stringify({exe,appDir:dir}));
  return dir;
}
const child=()=>Object.assign(new EventEmitter(),{unref:vi.fn()});
it('uses a fixed executable, app name and minimal environment',()=>{
  const dir=setup();
  const env={USERPROFILE:dir,ANTIGRAVITY_API_KEY:'x',NODE_OPTIONS:'x',ELECTRON_RUN_AS_NODE:'1',TOKEN:'x'};
  expect(startCommand(dir,env)[2]).toEqual({cwd:dir,windowsHide:true,stdio:'ignore',detached:true,shell:false,env:{USERPROFILE:dir}});
  writeFileSync(join(dir,'package.json'),'{}');
  expect(()=>startCommand(dir)).toThrow();
});
it('checks the auto-start policy inside the lock and lets explicit summons ignore it',async()=>{
  const dir=setup();
  const policy=vi.fn(()=>false);
  const start=vi.fn(()=>{
    setImmediate(()=>writeFileSync(join(dir,'server.json'),'{}'));
    return child();
  });
  const request=async()=>({service:'agy-mascot',version:1,state:'running'});
  expect(await launcher(dir,{start,request,allowAutoStart:policy})('summon')).toEqual({state:'off'});
  expect(policy).toHaveBeenCalledOnce();
  expect(start).not.toHaveBeenCalled();
  expect(await launcher(dir,{start,request})('summon')).toEqual({state:'running'});
  expect(start).toHaveBeenCalledOnce();
});

it('two launchers share a single start and ignore fields from the server',async()=>{
  const dir=setup();
  const start=vi.fn(()=>{
    setImmediate(()=>writeFileSync(join(dir,'server.json'),'{}'));
    return child();
  });
  const request=async()=>({service:'agy-mascot',version:1,state:'running',token:'secret'});
  const both=await Promise.all([launcher(dir,{start,request})('summon'),launcher(dir,{start,request})('summon')]);
  expect(both).toEqual([{state:'running'},{state:'running'}]);
  expect(start).toHaveBeenCalledOnce();
});
it('stale refused server allows a launch, crashes back off for 5,30,120s',async()=>{
  const dir=setup();
  writeFileSync(join(dir,'server.json'),'{}');
  let at=Date.now();
  const request=async()=>{throw Error('offline',{cause:{code:'ECONNREFUSED'}})};
  const start=vi.fn(()=>{const p=child();setImmediate(()=>p.emit('exit',1));return p;});
  const run=launcher(dir,{request,start,now:()=>at});
  for(const seconds of [5,30,120]){
    expect((await run('summon')).state).toBe('error');
    expect(await run('summon')).toMatchObject({reason:expect.stringContaining(seconds+' 秒')});
    at+=seconds*1000;
  }
  expect(start).toHaveBeenCalledTimes(3);
});
it.each([404,401,408])('never launches on ambiguous status %s',async status=>{
  const dir=setup();
  writeFileSync(join(dir,'server.json'),'{}');
  const start=vi.fn();
  const request=async()=>{throw {status}};
  expect((await launcher(dir,{request,start})('summon')).state).toBe('error');
  expect(start).not.toHaveBeenCalled();
});

it('asks a visible pet to greet, but never right after starting her',async()=>{
  const dir=setup();
  const actions:unknown[]=[];
  const request=async(path:string,body:{action?:string})=>{
    if(path==='/pet/control')actions.push(body.action);
    return {service:'agy-mascot',version:1,state:'running',already:path==='/pet/control'};
  };
  const start=vi.fn(()=>{setImmediate(()=>writeFileSync(join(dir,'server.json'),'{}'));return child();});
  const run=launcher(dir,{start,request});
  expect(await run('summon')).toEqual({state:'running'});
  expect(actions).toEqual([]);
  expect(await run('summon')).toEqual({state:'running',already:true});
  expect(actions).toEqual(['summon']);
});
