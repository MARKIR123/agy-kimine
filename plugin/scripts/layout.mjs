import {copyFileSync,cpSync,existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,realpathSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {isAbsolute,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readData} from './local.mjs';

export const pluginRoot=fileURLToPath(new URL('../',import.meta.url));
// Installing straight from the source repository leaves out the built app and the artwork.
export const sourceOnly='这里只有源码，没有桌宠程序和图片，叫不出基米奈。请安装正式发布的插件包。';
export const runtime='electron-45.5.0-win32-x64';
const semver=/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const marker='.kimine-owner';
export function check(ok,message='安装路径无效，请检查基米奈的安装目录。'){
  if(!ok)throw Error(message);
}
export function atomic(file,value){
  const tmp=file+'.'+process.pid+'.tmp';
  writeFileSync(tmp,JSON.stringify(value),{flag:'wx',mode:0o600});
  renameSync(tmp,file);
}

// Walk every component, including runtime/ and app/. Checking only the real
// paths of their children would also accept a redirected parent directory.
export function plain(file,directory=false){
  const st=lstatSync(file);
  check(!st.isSymbolicLink() && (directory?st.isDirectory():st.isFile() && st.nlink===1));
  return file;
}
function tree(folder){
  plain(folder,true);
  for(const item of readdirSync(folder,{withFileTypes:true})){
    const file=join(folder,item.name);
    if(item.isDirectory())tree(file);else plain(file);
  }
}
export function version(value){
  check(typeof value==='string' && semver.test(value));
  return value;
}
export function bundle(root=pluginRoot){
  const app=join(root,'app');
  const pkg=readData('package.json',app);
  if(!pkg)return;
  const v=version(pkg.version);
  check(readData('plugin.json',root)?.version===v && pkg.name==='agy-mascot-app' && pkg.main==='./out/main/index.js');
  return {app,version:v};
}
export function parent(dir,kind){
  check(kind==='app'||kind==='runtime');
  plain(dir,true);
  const root=join(dir,kind);
  if(!existsSync(root))mkdirSync(root);
  return plain(root,true);
}
export function location(dir,kind,name){
  if(kind==='app')version(name);else check(name===runtime);
  return join(parent(dir,kind),name);
}
function owned(folder,name){
  plain(folder,true);
  check(readFileSync(plain(join(folder,marker)),'utf8')==='agy-kimine/'+name);
  return folder;
}
export function removeOwned(dir,kind,name,partial=false){
  const folder=location(dir,kind,name)+(partial?'.partial':'');
  if(!existsSync(folder))return;
  owned(folder,name);
  // rm on a directory never follows symlinks. Reject them before removal too.
  tree(folder);
  rmSync(folder,{recursive:true});
}
export function stage(dir,kind,name){
  const final=location(dir,kind,name),tmp=final+'.partial';
  removeOwned(dir,kind,name,true);
  mkdirSync(tmp);
  writeFileSync(join(tmp,marker),'agy-kimine/'+name,{flag:'wx'});
  return tmp;
}
export function runtimeExe(dir){
  const folder=location(dir,'runtime',runtime);
  if(!existsSync(folder))return;
  return plain(join(owned(folder,runtime),'electron.exe'));
}
function verifyApp(app,v){
  plain(app,true);
  const manifest=JSON.parse(readFileSync(plain(join(app,'package.json')),'utf8'));
  check(manifest.name==='agy-mascot-app' && manifest.main==='./out/main/index.js' && (!v||manifest.version===v));
  plain(join(app,'out'),true);
  plain(join(app,'out','main'),true);
  plain(join(app,manifest.main));
}
export function installed(dir,v){
  const exe=runtimeExe(dir);
  check(exe);
  const appDir=owned(location(dir,'app',v),v);
  tree(appDir);
  verifyApp(appDir,v);
  return {layout:'installed',version:v,exe,appDir};
}
export function copyApp(dir,source){
  const {app,version:v}=source;
  const final=location(dir,'app',v);
  if(!existsSync(final)){
    verifyApp(app,v);
    tree(join(app,'out'));
    const tmp=stage(dir,'app',v);
    copyFileSync(join(app,'package.json'),join(tmp,'package.json'));
    cpSync(join(app,'out'),join(tmp,'out'),{recursive:true,errorOnExist:true,force:false});
    verifyApp(tmp,v);
    renameSync(tmp,final);
  }
  return installed(dir,v);
}

export function validate(dir,record){
  const {exe,appDir,layout}=record??{};
  check(isAbsolute(exe) && isAbsolute(appDir));
  if(layout==='installed'){
    const safe=installed(dir,record.version);
    check(exe===safe.exe && appDir===safe.appDir);
    return safe;
  }
  // Only a manually started development app can register its checkout.
  // launch.json alone cannot designate a new development root.
  check(layout==='development'||layout===undefined);
  const pinned=readData('development.json',dir)?.appDir;
  check(appDir===(pinned??resolve(pluginRoot,'../app')));
  check(exe===join(appDir,'node_modules/electron/dist/electron.exe'));
  verifyApp(appDir);
  plain(exe);
  check(realpathSync.native(exe)===join(realpathSync.native(appDir),'node_modules/electron/dist/electron.exe'));
  return {layout:'development',appDir,exe};
}

export function prune(dir,keep){
  for(const name of readdirSync(parent(dir,'app'))){
    if(!semver.test(name)||keep.includes(name))continue;
    try{removeOwned(dir,'app',name);}catch{/* Leave foreign, linked or busy folders alone. */}
  }
}
export function cleanup(dir){
  prune(dir,[]);
  for(const name of readdirSync(parent(dir,'app'))){
    if(name.endsWith('.partial') && semver.test(name.slice(0,-8)))
      removeOwned(dir,'app',name.slice(0,-8),true);
  }
  removeOwned(dir,'runtime',runtime);
  removeOwned(dir,'runtime',runtime,true);
  const files=['versions.json','install-state.json','install-cancel.json'];
  if(readData('launch.json',dir)?.layout==='installed')files.push('launch.json');
  for(const name of files)rmSync(join(dir,name),{force:true});
  rmSync(join(parent(dir,'runtime'),runtime+'.zip.part'),{force:true});
}
