import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MASCOT_DATA_DIR, SERVER_INFO_FILE } from '../shared/config.js';
import type { ServerInfo } from '../shared/types.js';

export function getServerInfoPath(homeDir: string = os.homedir()): string {
  return path.join(homeDir, MASCOT_DATA_DIR, SERVER_INFO_FILE);
}

export function writeServerInfo(
  info: ServerInfo,
  homeDir: string = os.homedir(),
): void {
  const filePath = getServerInfoPath(homeDir);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  writeRecord(filePath, info);
}

export function writeRecord(filePath:string, data:unknown) {
  const tmp=filePath+'.'+process.pid+'.tmp';
  fs.writeFileSync(tmp,JSON.stringify(data),{mode:0o600});
  fs.renameSync(tmp,filePath);
}

export function readServerInfo(
  homeDir: string = os.homedir(),
): ServerInfo | null {
  try {
    const raw = fs.readFileSync(getServerInfoPath(homeDir), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === 'object' &&
      'port' in parsed &&
      'token' in parsed &&
      'pid' in parsed &&
      typeof parsed.port === 'number' &&
      typeof parsed.token === 'string' &&
      typeof parsed.pid === 'number'
    ) {
      return { port: parsed.port, token: parsed.token, pid: parsed.pid };
    }
  } catch {
    // Missing or invalid server.json
  }
  return null;
}

export function removeServerInfoIfPidMatches(
  pid: number,
  homeDir: string = os.homedir(),
): boolean {
  const current = readServerInfo(homeDir);
  if (!current || current.pid !== pid) {
    return false;
  }
  try {
    fs.unlinkSync(getServerInfoPath(homeDir));
    return true;
  } catch {
    return false;
  }
}
