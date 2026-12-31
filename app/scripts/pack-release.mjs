import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync,existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename,dirname,join,relative} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {prepareArt} from './plugin-local.mjs';
import {check,plain,version} from '../../plugin/scripts/layout.mjs';
import {systemTool} from '../../plugin/scripts/download.mjs';

const app=fileURLToPath(new URL('../',import.meta.url));
const root=fileURLToPath(new URL('../../',import.meta.url));
const read=file=>readFileSync(file,'utf8');
const hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const copy=(from,to)=>{
  plain(from);
  mkdirSync(dirname(to),{recursive:true});
  copyFileSync(from,to);
};
function visit(dir,fn){
  plain(dir,true);
  for(const file of readdirSync(dir)){
    const path=join(dir,file);
    if(lstatSync(path).isDirectory())visit(path,fn);else fn(plain(path));
  }
}

export function metadata(plugin,application,license,readme,local){
  check(version(plugin.version)===application.version && application.name==='agy-mascot-app' &&
    application.main==='./out/main/index.js' && plugin.name==='agy-kimine','插件和应用名称、版本或入口不一致。');
  if(local)return;
  const text=JSON.stringify(plugin)+'\n'+license+'\n'+readme;
  check(!/待填写|待发布|待补充|待确认|待用户|占位[:：]|TBD|TODO|DRAFT|NOT FINAL|github\.com\/OWNER|example\.com|\[YEAR\]/i.test(text),'发布信息仍有占位内容，请核对 plugin.json、LICENSE 和 README。');
  check(/^角色美术授权依据[：:]\s*\S.{12,}$/m.test(license) && !/未授权|未获授权|尚未授权|待授权|未经授权不得发布/.test(license),
    'LICENSE 缺少明确的角色美术授权依据（含模型和图标）。');
}

const textFiles=new Set([
  'plugin.json','hooks.json','mcp_config.json','README.md','LICENSE',
  'skills/kimine/SKILL.md','sidecars/pet/main.mjs','sidecars/pet/sidecar.json',
  'ui/panel.html','ui/view.js','ui/style.css','scripts/shortcut.js',
  ...['auto-start','bridge-core','download','hook-bridge','install','launch',
    'layout','local','node-check','pet-mcp'].map(name=>'scripts/'+name+'.mjs'),
  'app/package.json','app/out/main/index.js','app/out/preload/index.cjs',
  'app/out/preload/mini.cjs','app/out/preload/settings.cjs',
  'app/out/renderer/index.html','app/out/renderer/mini.html','app/out/renderer/settings.html',
]);

export function inspect(file,data){
  check(!/(^|\/)(?:tests?|fixtures?|node_modules|art|src|\.git|\.env)(?:\/|\.|$)|\.(?:map|ts|psd|blend|zip|pem|key)$|\.(?:test|spec)\.|(?:actor|launch|server)\.json$|tray\.png$/i.test(file),'禁止打包 '+file);
  if(/\.(?:png|woff2)$/.test(file)){
    check(/^(?:assets\/logo\.png|ui\/(?:sleep|rise)\.png|app\/out\/renderer\/assets\/(?:(?:big|mini)-[\w-]+\.png|[\w.-]+\.woff2))$/.test(file),'非发布素材 '+file);
    return;
  }
  check(textFiles.has(file) || /^app\/out\/renderer\/assets\/[\w.-]+\.(?:css|js)$/.test(file),'非发布文件 '+file);
  const text=data.toString('utf8');
  check(!/(?:\b[a-z]:[\\/](?![\\/]*windows\b)|file:\/\/\/[a-z]:\/|\/(?:Users|home)\/[^/]+)/i.test(text),'发现本机路径 '+file);
  check(!/(?:["']?(?:token|api[_-]?key|password|authorization)["']?\s*[:=]\s*["'][\w.-]{12,}|(?:gh[pousr]_|github_pat_|sk-proj-)[\w-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i.test(text),'发现疑似令牌 '+file);
}

// Rebuild in place only when the previous directory still matches our ZIP.
function replaceable(dest){
  const zip=dest+'.zip',sum=zip+'.sha256';
  if(![dest,zip,sum].some(p=>existsSync(p)))return;
  const message='目标目录或旧产物有改动，请先移走。';
  check(hash(plain(zip))+'  '+basename(zip)===read(plain(sum)).trim(),message);
  const tar=systemTool('tar.exe');
  const names=execFileSync(tar,['-tf',zip],{windowsHide:true,encoding:'utf8'}).trim().split(/\r?\n/);
  const files=new Map();
  visit(dest,path=>files.set('./'+relative(dest,path).replaceAll('\\','/'),path));
  const expected=names.filter(name=>!name.endsWith('/'));
  check(files.size===expected.length && expected.every(name=>files.has(name)),message);
  const original=execFileSync(tar,['-xOf',zip],{windowsHide:true,maxBuffer:32*1024*1024});
  check(Buffer.concat(expected.map(name=>readFileSync(files.get(name)))).equals(original),message);
  rmSync(dest,{recursive:true});
}

export function pack(local=false){
  const plugin=join(root,'plugin');
  const manifest=JSON.parse(read(join(plugin,'plugin.json')));
  const pkg=JSON.parse(read(join(app,'package.json')));
  metadata(manifest,pkg,read(join(root,'LICENSE')),read(join(root,'README.md')),local);
  const name='agy-kimine-'+version(pkg.version)+(local?'-local':'');
  const dist=join(root,'dist');
  mkdirSync(dist,{recursive:true});
  plain(dist,true);
  const stage=mkdtempSync(join(dist,'.'+name+'-'));
  const out=join(stage,name);
  const zip=join(stage,name+'.zip');
  const home=mkdtempSync(join(tmpdir(),'kimine-validate-'));
  try{
    execFileSync(process.execPath,[join(app,'node_modules/electron-vite/bin/electron-vite.js'),'build'],
      {cwd:app,windowsHide:true,stdio:'pipe'});
    for(const file of ['plugin.json','hooks.json','mcp_config.json'])copy(join(plugin,file),join(out,file));
    for(const item of ['scripts','skills','sidecars','ui']){
      visit(join(plugin,item),path=>{
        if(!path.endsWith('.png'))copy(path,join(out,relative(plugin,path)));
      });
    }
    prepareArt(join(root,'art/source/summon'),out);
    for(const file of ['README.md','LICENSE'])copy(join(root,file),join(out,file));
    visit(join(app,'out'),path=>copy(path,join(out,'app',relative(app,path))));
    const {version:v,type,main}=pkg;
    writeFileSync(join(out,'app/package.json'),JSON.stringify({name:pkg.name,version:v,type,main},null,2)+'\n');
    for(const file of ['main/index.js','renderer/index.html','preload/index.cjs'])plain(join(out,'app/out',file));
    visit(out,path=>inspect(relative(out,path).replaceAll('\\','/'),readFileSync(path)));
    execFileSync('agy.exe',['plugin','validate',out,'--strict'],{cwd:stage,windowsHide:true,stdio:'inherit',
      env:{...process.env,USERPROFILE:home,HOME:home,APPDATA:home,LOCALAPPDATA:home}});
    execFileSync(systemTool('tar.exe'),['-a','-cf',zip,'-C',out,'.'],{windowsHide:true,stdio:'inherit'});
    const sha=hash(zip);
    writeFileSync(zip+'.sha256',sha+'  '+basename(zip)+'\n');
    const dest=join(dist,name);
    replaceable(dest);
    for(const suffix of ['','.zip','.zip.sha256'])renameSync(out+suffix,dest+suffix);
    console.log(local?'本地测试包，不可发布。':'发布包已生成。',dest+'.zip',lstatSync(dest+'.zip').size,'bytes',sha);
  }finally{
    rmSync(stage,{recursive:true,force:true,maxRetries:3});
    rmSync(home,{recursive:true,force:true,maxRetries:3});
  }
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
  try{
    const args=process.argv.slice(2);
    check(!args.length || (args.length===1&&args[0]==='--local'),'仅支持 --local。');
    pack(args.length===1);
  }catch(e){console.error(e.stderr?.toString()||e.message);process.exitCode=1;}
}
