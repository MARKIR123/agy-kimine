import { it, expect, vi } from 'vitest';
import { resolve } from 'node:path';
import { pluginLocal } from '../scripts/plugin-local.mjs';

function fake(installed: boolean, failures = 0) {
  const calls: (string[] | number)[] = [];
  const warn = vi.fn();
  const execute = async (args: string[]) => {
    calls.push(args);
    if (args[1] === 'uninstall' && failures-- > 0) throw Error('目录被占用');
    return JSON.stringify([{ name: installed ? 'agy-mascot' : 'agy-mascot-other' }]);
  };
  const wait = async (ms: number) => { calls.push(ms); };
  return { calls, warn, options: { execute, wait, warn, prepare:vi.fn() } };
}

const list = ['plugin', 'list', '--json'];
const disable = ['plugin', 'disable', 'agy-mascot'];
const install = ['plugin', 'install', resolve(import.meta.dirname, '../../plugin')];
const uninstall = ['plugin', 'uninstall', 'agy-mascot'];
const enable = ['plugin', 'enable', 'agy-mascot'];

it('installs only the repository plugin and waits after disabling an existing copy', async () => {
  const fresh = fake(false);
  await pluginLocal('install', fresh.options);
  expect(fresh.calls).toEqual([list, install, enable]);
  const upgrade = fake(true);
  await pluginLocal('install', upgrade.options);
  expect(upgrade.calls).toEqual([list, disable, 4000, install, enable]);
});

it('disables before uninstall and waits between retries', async () => {
  const f = fake(true, 2);
  await pluginLocal('uninstall', f.options);
  expect(f.calls).toEqual([disable, 4000, uninstall, 4000, uninstall, 4000, uninstall]);
  expect(f.warn).toHaveBeenCalledWith(expect.stringContaining('稍等再试'));
});

it('stops after three retries and rejects unexpected operations', async () => {
  const f = fake(true, 20);
  await expect(pluginLocal('uninstall', f.options)).rejects.toThrow('稍等再试');
  expect(f.calls.filter(c => Array.isArray(c) && c[1] === 'uninstall')).toHaveLength(4);
  const bad = fake(false);
  await expect(pluginLocal('other', bad.options)).rejects.toThrow();
  expect(bad.calls).toEqual([]);
});
