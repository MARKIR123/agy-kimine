import { join } from 'node:path';
import { copyFileSync, mkdirSync, statSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const name = 'agy-kimine';
// Its hooks would answer every event a second time.
const legacy = 'agy-mascot';
const plugin = fileURLToPath(new URL('../../plugin', import.meta.url));
const run = promisify(execFile);

const art=fileURLToPath(new URL('../../art/source/summon/',import.meta.url));
const images={'sleep.png':'ui','rise.png':'ui','logo.png':'assets'};
export function prepareArt(source=art,destination=plugin){
  for(const image in images){
    if(!statSync(join(source,image),{throwIfNoEntry:false})?.isFile())
      throw Error('缺少插件图片 '+image+'，请把 '+Object.keys(images).join('、')+' 放到 '+source+' 后再安装。');
  }
  for(const [image,folder] of Object.entries(images)){
    mkdirSync(join(destination,folder),{recursive:true});
    copyFileSync(join(source,image),join(destination,folder,image));
  }
}

async function agy(args) {
  const { stdout } = await run('agy', args, { windowsHide: true, encoding: 'utf8' });
  return stdout;
}

/** @param {string} action
 * @param {{ execute?: (args: string[]) => Promise<string>, wait?: (ms: number) => Promise<void>,
 *   prepare?: () => void, warn?: (message: string) => void }} [options]
 */
export async function pluginLocal(action, { execute = agy, wait = delay, warn = console.warn, prepare = prepareArt } = {}) {
  const disable = async (target = name) => {
    await execute(['plugin', 'disable', target]);
    await wait(4000);
  };
  const uninstall = async target => {
    for (let attempt = 0; ; attempt++) {
      try {
        await execute(['plugin', 'uninstall', target]);
        return;
      } catch {
        if (attempt === 3) throw Error('卸载失败，请稍等再试');
        warn('卸载失败，稍等再试');
        await wait(4000);
      }
    }
  };
  if (action === 'install') {
    prepare();
    const installed = JSON.parse(await execute(['plugin', 'list', '--json']));
    if (!Array.isArray(installed)) throw Error('插件列表格式无效');
    const has = target => installed.some(entry => entry?.name === target);
    if (has(name)) await disable();
    if (has(legacy)) await disable(legacy);
    await execute(['plugin', 'install', plugin]);
    // Installing over a disabled plugin keeps it disabled.
    await execute(['plugin', 'enable', name]);
    // The old copy stays until the new one is in place.
    if (has(legacy)) await uninstall(legacy);
    return;
  }
  if (action !== 'uninstall') throw Error('仅支持安装或卸载基米奈插件');
  await disable();
  await uninstall(name);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const action = process.argv[2];
  try {
    await pluginLocal(action);
    console.log(action === 'install' ? '基米奈插件已安装' : '基米奈插件已卸载');
  } catch (error) {
    console.error(error.message?.startsWith('缺少插件图片') ? error.message : '基米奈插件操作失败，请稍等再试');
    process.exitCode = 1;
  }
}
