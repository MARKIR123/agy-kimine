import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

export function readData(file, dir = join(homedir(), '.agy-mascot')) {
  try { return JSON.parse(readFileSync(join(dir, file), 'utf8')); }
  catch { return null; }
}

export function readServer(dir = join(homedir(), '.agy-mascot')) {
  const info = JSON.parse(readFileSync(join(dir,'server.json'),'utf8'));
  if (!Number.isInteger(info?.port) || info.port < 1 || info.port > 65535 ||
      typeof info.token !== 'string' || !info.token) throw Error('offline');
  return info;
}

export async function post(route, data, timeout = 5000, dir = undefined, signal = undefined) {
  return postTo(readServer(dir),route,data,timeout,signal);
}

export async function postTo(info, route, data, timeout = 5000, signal = undefined) {
  const response = await fetch('http://127.0.0.1:' + info.port + route, {
    method: 'POST', redirect: 'error', signal: signal ? AbortSignal.any([signal,AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout),
    headers: { 'content-type': 'application/json', 'x-agy-mascot-token': info.token },
    body: JSON.stringify(data),
  });
  if (!response.ok) throw Object.assign(Error('request failed'),{status:response.status});
  return response.status === 204 ? null : response.json();
}
