import { copyFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const name = 'agy-mascot';
const plugin = fileURLToPath(new URL('../../plugin', import.meta.url));
const run = promisify(execFile);

// Same two approved frames as the local demo. Keep generated plugin copies out of git.
export function prepareCard(){
  for(const image of ['sleep.png','rise.png']){
    copyFileSync(new URL('../../plugin-probe/ui/'+image,import.meta.url),new URL('../../plugin/ui/'+image,import.meta.url));
  }
}

async function agy(args) {
  const { stdout } = await run('agy', args, { windowsHide: true, encoding: 'utf8' });
  return stdout;
}

/** @param {string} action
 * @param {{ execute?: (args: string[]) => Promise<string>, wait?: (ms: number) => Promise<void>,
 *   warn?: (message: string) => void }} [options]
 */
export async function pluginLocal(action, { execute = agy, wait = delay, warn = console.warn } = {}) {
  const disable = async () => {
    await execute(['plugin', 'disable', name]);
    await wait(4000);
  };
  if (action === 'install') {
    prepareCard();
    const installed = JSON.parse(await execute(['plugin', 'list', '--json']));
    if (!Array.isArray(installed)) throw Error('插件列表格式无效');
    if (installed.some(entry => entry?.name === name)) await disable();
    await execute(['plugin', 'install', plugin]);
    return;
  }
  if (action !== 'uninstall') throw Error('仅支持安装或卸载氖猫插件');
  await disable();
  for (let attempt = 0; ; attempt++) {
    try {
      await execute(['plugin', 'uninstall', name]);
      return;
    } catch {
      if (attempt === 3) throw Error('卸载失败，请稍等再试');
      warn('卸载失败，稍等再试');
      await wait(4000);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const action = process.argv[2];
  try {
    await pluginLocal(action);
    console.log(action === 'install' ? '氖猫插件已安装' : '氖猫插件已卸载');
  } catch {
    console.error('氖猫插件操作失败，请稍等再试');
    process.exitCode = 1;
  }
}
