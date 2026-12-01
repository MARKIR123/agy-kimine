import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  MASCOT_DATA_DIR,
  SERVER_INFO_FILE,
  SERVER_TOKEN_HEADER,
} from '../src/shared/config.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const tempDirs: string[] = [];

function makeTempHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mascot-hook-test-'));
  tempDirs.push(dir);
  return dir;
}

function writeServerJson(
  homeDir: string,
  info: { port: number; token: string; pid: number },
): void {
  const dir = path.join(homeDir, MASCOT_DATA_DIR);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, SERVER_INFO_FILE),
    JSON.stringify(info),
    'utf8',
  );
}

function writeBrainJson(homeDir: string, sessionId: string): void {
  const dir = path.join(homeDir, MASCOT_DATA_DIR);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'brain.json'),
    JSON.stringify({ sessionId }),
    'utf8',
  );
}

function runBridge(
  eventName: string,
  stdinText: string,
  homeDir: string,
): Promise<{ stdout: string; stderr: string; code: number | null; elapsedMs: number }> {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const child = spawn(
      'node',
      ['plugin/scripts/hook-bridge.mjs', eventName],
      {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          HOME: homeDir,
          USERPROFILE: homeDir,
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );

    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({
        stdout,
        stderr,
        code,
        elapsedMs: performance.now() - start,
      });
    });

    child.stdin.end(stdinText);
  });
}

async function getUnusedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to get ephemeral port')));
        return;
      }
      const { port } = addr;
      srv.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The bridge's own budget on top of bare Node startup. Spawning Node on Windows
// alone can take 0.5-0.9 s under load, so the budget is measured against a
// baseline `node -e 0` run instead of an absolute wall-clock number.
const BRIDGE_BUDGET_MS = 500;
let nodeStartupMs = 0;

describe('hook-bridge.mjs', () => {
  beforeAll(async () => {
    const t = performance.now();
    await new Promise((resolve) => spawn(process.execPath, ['-e', '0']).on('exit', resolve));
    nodeStartupMs = performance.now() - t;
  });

  const samplePreToolPayload = JSON.stringify({
    conversationId: 'conv-test-1',
    artifactDirectoryPath:
      'C:\\Users\\x\\.gemini\\antigravity\\brain\\conv-test-1',
    toolCall: {
      id: 'call-1',
      name: 'read_file',
      args: { Path: 'C:\\repo\\server.mjs' },
    },
  });

  it('replies allow within 500ms when server.json does not exist', async () => {
    const home = makeTempHome();
    const res = await runBridge('PreToolUse', samplePreToolPayload, home);

    expect(res.code).toBe(0);
    expect(JSON.parse(res.stdout)).toEqual({ decision: 'allow' });
    expect(res.elapsedMs).toBeLessThan(nodeStartupMs + BRIDGE_BUDGET_MS);
  });

  it('replies allow within 500ms when server.json points to an unlistening port', async () => {
    const home = makeTempHome();
    const deadPort = await getUnusedPort();
    writeServerJson(home, {
      port: deadPort,
      token: 'dead-token',
      pid: process.pid,
    });

    const res = await runBridge('PreToolUse', samplePreToolPayload, home);

    expect(res.code).toBe(0);
    expect(JSON.parse(res.stdout)).toEqual({ decision: 'allow' });
    expect(res.elapsedMs).toBeLessThan(nodeStartupMs + BRIDGE_BUDGET_MS);
  });

  it('POSTs BridgeEvent with auth token header to running local server', async () => {
    const home = makeTempHome();
    const received: {
      url?: string;
      method?: string;
      token?: string | string[];
      body?: Record<string, unknown>;
    }[] = [];

    const server = http.createServer((req, res) => {
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        received.push({
          url: req.url,
          method: req.method,
          token: req.headers[SERVER_TOKEN_HEADER],
          body: JSON.parse(body),
        });
        res.statusCode = 204;
        res.end();
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('No address');

      writeServerJson(home, {
        port: addr.port,
        token: 'secret-token-xyz',
        pid: process.pid,
      });

      const res = await runBridge('PreToolUse', samplePreToolPayload, home);

      expect(res.code).toBe(0);
      expect(JSON.parse(res.stdout)).toEqual({ decision: 'allow' });
      expect(received).toHaveLength(1);
      expect(received[0].method).toBe('POST');
      expect(received[0].url).toBe('/hook');
      expect(received[0].token).toBe('secret-token-xyz');
      expect(received[0].body).toMatchObject({
        ev: 'PreToolUse',
        conversationId: 'conv-test-1',
        store: 'desktop',
        tool: {
          id: 'call-1',
          name: 'read_file',
          label: '读 server.mjs',
        },
      });
      expect(typeof received[0].body?.t).toBe('number');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('still outputs valid reply and exits 0 when stdin is garbage', async () => {
    const home = makeTempHome();
    const res = await runBridge('PreToolUse', '{{{ not valid json !!!', home);

    expect(res.code).toBe(0);
    expect(JSON.parse(res.stdout)).toEqual({ decision: 'allow' });

    const stopRes = await runBridge('Stop', 'garbage', home);
    expect(stopRes.code).toBe(0);
    expect(JSON.parse(stopRes.stdout)).toEqual({ decision: 'stop' });
  });

  it('denies brain run_command within 500ms when brain.json matches, and allows pet-tools and other sessions', async () => {
    const home = makeTempHome();
    writeBrainJson(home, 'brain-conv-99');

    const brainRunCmdPayload = JSON.stringify({
      conversationId: 'brain-conv-99',
      artifactDirectoryPath:
        'C:\\Users\\x\\.gemini\\antigravity-cli\\brain\\brain-conv-99',
      toolCall: {
        id: 'call-deny-1',
        name: 'run_command',
        args: { CommandLine: 'dir' },
      },
    });

    const denyRes = await runBridge('PreToolUse', brainRunCmdPayload, home);
    expect(denyRes.code).toBe(0);
    expect(JSON.parse(denyRes.stdout)).toEqual({
      decision: 'deny',
      reason: '氖猫的大脑只能用桌宠工具',
    });
    expect(denyRes.elapsedMs).toBeLessThan(nodeStartupMs + BRIDGE_BUDGET_MS);

    const brainPetToolPayload = JSON.stringify({
      conversationId: 'brain-conv-99',
      artifactDirectoryPath:
        'C:\\Users\\x\\.gemini\\antigravity-cli\\brain\\brain-conv-99',
      toolCall: {
        id: 'call-allow-1',
        name: 'mcp_pet-tools_list_sessions',
        args: { toolSummary: 'List active pet sessions' },
      },
    });

    const allowPetRes = await runBridge('PreToolUse', brainPetToolPayload, home);
    expect(allowPetRes.code).toBe(0);
    expect(JSON.parse(allowPetRes.stdout)).toEqual({ decision: 'allow' });
    expect(allowPetRes.elapsedMs).toBeLessThan(nodeStartupMs + BRIDGE_BUDGET_MS);

    const otherRunCmdPayload = JSON.stringify({
      conversationId: 'other-conv-1',
      artifactDirectoryPath:
        'C:\\Users\\x\\.gemini\\antigravity-cli\\brain\\other-conv-1',
      toolCall: {
        id: 'call-allow-2',
        name: 'run_command',
        args: { CommandLine: 'dir' },
      },
    });

    const allowOtherRes = await runBridge('PreToolUse', otherRunCmdPayload, home);
    expect(allowOtherRes.code).toBe(0);
    expect(JSON.parse(allowOtherRes.stdout)).toEqual({ decision: 'allow' });
    expect(allowOtherRes.elapsedMs).toBeLessThan(nodeStartupMs + BRIDGE_BUDGET_MS);
  });
});
