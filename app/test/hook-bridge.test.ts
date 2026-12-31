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

function runBridge(
  eventName: string,
  stdinText: string,
  homeDir: string,
  preload?:string,
): Promise<{ stdout: string; stderr: string; code: number | null; elapsedMs: number }> {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const child = spawn(
      process.execPath,
      [...(preload?['--require',preload]:[]),'plugin/scripts/hook-bridge.mjs', eventName],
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
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

// The bridge's own budget on top of ESM Node startup. Under parallel vitest runs
// on Windows, per-spawn startup and scheduler jitter can spike 2-3x relative to
// a single beforeAll measurement, so allow relative headroom while still catching
// real hangs (e.g. missing HTTP or stdin timeouts).
const BRIDGE_BUDGET_MS = 500;
const TEST_TIMEOUT_MS = 15_000;
let nodeStartupMs = 0;

function measureNodeEsmStartup(): Promise<number> {
  return new Promise((resolve, reject) => {
    const t = performance.now();
    const child = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import 'node:fs'; import 'node:os'; import 'node:path'; process.stdin.resume(); process.stdin.on('end', () => process.stdout.write('{}'));",
      ],
      { stdio: ['pipe', 'pipe', 'pipe'] },
    );
    child.on('error', reject);
    child.on('close', () => resolve(performance.now() - t));
    child.stdin.end('{}');
  });
}

function bridgeElapsedCeiling(): number {
  return Math.max(nodeStartupMs * 3, nodeStartupMs + 2000) + BRIDGE_BUDGET_MS;
}

describe('hook-bridge.mjs', () => {
  beforeAll(async () => {
    nodeStartupMs = await measureNodeEsmStartup();
  }, TEST_TIMEOUT_MS);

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
    expect(res.elapsedMs).toBeLessThan(bridgeElapsedCeiling());
  }, TEST_TIMEOUT_MS);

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
    expect(res.elapsedMs).toBeLessThan(bridgeElapsedCeiling());
  }, TEST_TIMEOUT_MS);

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
  }, TEST_TIMEOUT_MS);

  it('still outputs valid reply and exits 0 when stdin is garbage', async () => {
    const home = makeTempHome();
    const res = await runBridge('PreToolUse', '{{{ not valid json !!!', home);

    expect(res.code).toBe(0);
    expect(JSON.parse(res.stdout)).toEqual({ decision: 'allow' });

    const stopRes = await runBridge('Stop', 'garbage', home);
    expect(stopRes.code).toBe(0);
    expect(JSON.parse(stopRes.stdout)).toEqual({ decision: 'stop' });
  }, TEST_TIMEOUT_MS);

});

it('submits a detached wake only on a missing or refused bound desktop bridge',async()=>{
  const home=makeTempHome();
  const dir=path.join(home,MASCOT_DATA_DIR);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir,'main-session.json'),JSON.stringify({conversationId:'a'}));
  const transcriptPath=path.join(home,'t.jsonl');
  fs.writeFileSync(transcriptPath,JSON.stringify({type:'USER_INPUT',content:'private text',step_index:1}));
  // Record a handoff instead of launching a real desktop in a unit test.
  const preload=path.join(home,'capture.cjs');
  const flag=path.join(home,'detached');
  fs.writeFileSync(preload,`
    require('node:child_process').spawn=(exe,args,opts)=>{
      if(opts.detached&&opts.windowsHide&&opts.stdio==='ignore')
        require('node:fs').writeFileSync(require('node:path').join(__dirname,'detached'),JSON.stringify(args));
      return {on(){},unref(){}};
    };
    require('node:module').syncBuiltinESMExports();
  `);
  async function check(wake:boolean,fields={},ev='PreInvocation'){
    const data={conversationId:'a',artifactDirectoryPath:'/user/.gemini/antigravity/brain/a',transcriptPath,...fields};
    const result=await runBridge(ev,JSON.stringify(data),home,preload);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toEqual({});
    expect(fs.existsSync(flag)).toBe(wake);
    if(wake){
      expect(fs.readFileSync(flag,'utf8')).not.toMatch(/private text|t\.jsonl/);
      fs.unlinkSync(flag);
    }
  }
  await check(true);
  await check(false,{conversationId:'child',rootConversationId:'a'});
  await check(false,{rootConversationId:'other'});
  await check(false,{artifactDirectoryPath:'/user/.gemini/antigravity-cli/brain/a'});
  await check(false,{artifactDirectoryPath:''});
  await check(false,{},'PostInvocation');
  await check(false,{transcriptPath:''});
  fs.writeFileSync(path.join(dir,'server.json'),'{');
  await check(false);
  writeServerJson(home,{port:await getUnusedPort(),pid:1,token:'x'});
  await check(true);
  const server=http.createServer((req,res)=>{req.resume();res.writeHead(401).end();});
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    writeServerJson(home,{port:(server.address() as import('node:net').AddressInfo).port,pid:1,token:'x'});
    await check(false);
  }finally{server.closeAllConnections();server.close();}
},15000);

it('keeps all six replies offline and limits a stalled main hook', async () => {
  const home = makeTempHome();
  const input = JSON.stringify({ conversationId: 'main' });
  for (const ev of ['PreInvocation', 'PostInvocation', 'PreToolUse', 'PostToolUse', 'Stop', 'SessionStart']) {
    expect(JSON.parse((await runBridge(ev, input, home)).stdout)).toEqual(
      ev === 'Stop' ? { decision: 'stop' } : ev === 'PreToolUse' ? { decision: 'allow' } : {});
  }
  const injectSteps = [{ userMessage: '文字' }];
  let stall = false;
  const server = http.createServer((req, res) => {
    req.resume();
    if (!stall) res.end(JSON.stringify({ injectSteps }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    writeServerJson(home, { port: (server.address() as import('node:net').AddressInfo).port, token: 'fake', pid: 1 });
    fs.writeFileSync(path.join(home, MASCOT_DATA_DIR, 'main-session.json'), input);
    expect(JSON.parse((await runBridge('PreInvocation', input, home)).stdout)).toEqual({ injectSteps });
    expect(JSON.parse((await runBridge('PreInvocation', '{"conversationId":"other"}', home)).stdout)).toEqual({});
    stall = true;
    const timed = await runBridge('PreInvocation', input, home);
    expect(JSON.parse(timed.stdout)).toEqual({});
    expect(timed.elapsedMs - nodeStartupMs).toBeLessThan(1000);
  } finally { server.closeAllConnections(); server.close(); }
}, TEST_TIMEOUT_MS);

it('still delivers the event when stdin arrives late', async () => {
  const home = makeTempHome();
  const got: string[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; }).on('end', () => { got.push(JSON.parse(body).ev); res.writeHead(204).end(); });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    writeServerJson(home, { port: (server.address() as import('node:net').AddressInfo).port, token: 'fake', pid: 1 });
    const child = spawn('node', [path.join(REPO_ROOT, 'plugin', 'scripts', 'hook-bridge.mjs'), 'Stop'],
      { env: { ...process.env, USERPROFILE: home, HOME: home } });
    const closed = new Promise(resolve => child.on('close', resolve));
    child.stdout.once('data', () => {});
    setTimeout(() => child.stdin.end(JSON.stringify({ conversationId: 'main' })), 700);
    await closed;
    expect(got).toEqual(['Stop']);
  } finally { server.closeAllConnections(); server.close(); }
}, TEST_TIMEOUT_MS);
