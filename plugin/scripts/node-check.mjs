import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

export const nodeHelp='需要先安装 Node.js 20 或更高版本，装好后重启 Antigravity。https://nodejs.org';
export function supported(version){
  return Number(/^v?(\d+)\./.exec(version.trim())?.[1])>=20;
}
async function systemVersion(){
  const {stdout}=await promisify(execFile)('node',['--version'],{windowsHide:true,timeout:3000});
  return stdout;
}
export async function checkNode(version=systemVersion,warn=console.warn){
  try{if(supported(await version()))return;}catch{/* Missing from PATH. */}
  warn(nodeHelp);
}
