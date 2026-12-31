import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startStateServer } from '../src/main/state-server.js';
import {
  MASCOT_DATA_DIR,
  SERVER_INFO_FILE,
  SERVER_TOKEN_HEADER,
} from '../src/shared/config.js';
import type {
  BridgeEvent,
} from '../src/shared/types.js';

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

// Windows can assign ephemeral ports blocked by fetch. Let the server
// select an available port in the same range as the collision test.
function testPort(){return 20000+Math.floor(Math.random()*11000)}

function makeTempHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mascot-state-test-'));
  tempDirs.push(dir);
  return dir;
}

/**
 * Reserve a blocked basePort whose next port (basePort + 1) is verified free
 * and lies outside both Linux (32768-60999) and Windows (49152-65535) ephemeral
 * ranges, preventing parallel `listen(0)` workers from grabbing basePort + 1.
 */
async function bindAdjacentTestPort(): Promise<{ basePort: number; blocker: http.Server }> {
  const minPort = 20_000;
  const span = 11_000;
  for (let attempt = 0; attempt < 50; attempt++) {
    const candidate = minPort + Math.floor(Math.random() * span);
    let blocker: http.Server | null = null;
    try {
      blocker = await bindPort(candidate, '127.0.0.1');
      const probeNext = await bindPort(candidate + 1, '127.0.0.1');
      await closeHttpServer(probeNext);
      return { basePort: candidate, blocker };
    } catch {
      if (blocker) {
        await closeHttpServer(blocker);
      }
    }
  }
  throw new Error('Failed to find an adjacent free port pair for fallback test');
}

function bindPort(port: number, host = '127.0.0.1'): Promise<http.Server> {
  return new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.on('error', reject);
    srv.listen(port, host, () => resolve(srv));
  });
}

function closeHttpServer(srv: http.Server): Promise<void> {
  return new Promise((resolve) => {
    srv.close(() => resolve());
  });
}

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) await fn();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

describe('state-server', () => {
  it('returns 401 and does not call onHook when token is missing or wrong', async () => {
    const homeDir = makeTempHome();
    const onHook = vi.fn();

    const srv = await startStateServer({
      port: testPort(),
      onHook,

      homeDir,
    });
    cleanups.push(() => srv.close());

    const event: BridgeEvent = {
      ev: 'SessionStart',
      conversationId: 'c1',
      t: 123,
      store: 'cli',
    };

    const resMissing = await fetch(`http://127.0.0.1:${srv.port}/hook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(event),
    });
    expect(resMissing.status).toBe(401);

    const resWrong = await fetch(`http://127.0.0.1:${srv.port}/hook`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [SERVER_TOKEN_HEADER]: 'wrong-token',
      },
      body: JSON.stringify(event),
    });
    expect(resWrong.status).toBe(401);
    expect(onHook).not.toHaveBeenCalled();
  });

  it('returns 204 and passes BridgeEvent to onHook when token matches', async () => {
    const homeDir = makeTempHome();
    const onHook = vi.fn();

    const srv = await startStateServer({
      port: testPort(),
      onHook,

      homeDir,
    });
    cleanups.push(() => srv.close());

    const event: BridgeEvent = {
      ev: 'PostToolUse',
      conversationId: 'c1',
      t: 456,
      store: 'desktop',
      tool: { id: 't1', name: 'read_file', label: '读 server.ts' },
    };

    const res = await fetch(`http://127.0.0.1:${srv.port}/hook`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [SERVER_TOKEN_HEADER]: srv.token,
      },
      body: JSON.stringify(event),
    });

    expect(res.status).toBe(204);
    expect(onHook).toHaveBeenCalledTimes(1);
    expect(onHook).toHaveBeenCalledWith(event);
  });

  it('listens only on 127.0.0.1 and writes server.json', async () => {
    const homeDir = makeTempHome();

    const srv = await startStateServer({
      port: testPort(),
      onHook: () => {},

      homeDir,
    });
    cleanups.push(() => srv.close());

    const infoPath = path.join(homeDir, MASCOT_DATA_DIR, SERVER_INFO_FILE);
    expect(fs.existsSync(infoPath)).toBe(true);
    const info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
    expect(info).toEqual({
      port: srv.port,
      token: srv.token,
      pid: process.pid,
    });
    expect(srv.token).toMatch(/^[0-9a-f]{48}$/);

    // Verify 127.0.0.1 is occupied by our server (cannot bind 127.0.0.1:srv.port again)
    await expect(bindPort(srv.port, '127.0.0.1')).rejects.toThrow();
  });

  it('falls back to the next port when the requested port is in use', async () => {
    const homeDir = makeTempHome();
    const { basePort, blocker } = await bindAdjacentTestPort();
    cleanups.push(() => closeHttpServer(blocker));

    const srv = await startStateServer({
      port: basePort,
      onHook: () => {},

      homeDir,
    });
    cleanups.push(() => srv.close());

    expect(srv.port).toBe(basePort + 1);
  });

  it('returns 413 when request body exceeds 64 KB', async () => {
    const homeDir = makeTempHome();
    const onHook = vi.fn();

    const srv = await startStateServer({
      port: testPort(),
      onHook,

      homeDir,
    });
    cleanups.push(() => srv.close());

    const oversized = JSON.stringify({
      ev: 'SessionStart',
      conversationId: 'c1',
      t: 1,
      store: 'cli',
      lastUserInput: 'a'.repeat(70 * 1024),
    });

    const res = await fetch(`http://127.0.0.1:${srv.port}/hook`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [SERVER_TOKEN_HEADER]: srv.token,
      },
      body: oversized,
    });

    expect(res.status).toBe(413);
    expect(onHook).not.toHaveBeenCalled();
  });

  it('removes server.json on close() only when pid matches', async () => {
    const homeDir = makeTempHome();

    const srv = await startStateServer({
      port: testPort(),
      onHook: () => {},

      homeDir,
    });

    const infoPath = path.join(homeDir, MASCOT_DATA_DIR, SERVER_INFO_FILE);
    expect(fs.existsSync(infoPath)).toBe(true);

    await srv.close();
    expect(fs.existsSync(infoPath)).toBe(false);

    // Now start another server, overwrite server.json with a different pid, and close()
    const srv2 = await startStateServer({
      port: testPort(),
      onHook: () => {},

      homeDir,
    });
    fs.writeFileSync(
      infoPath,
      JSON.stringify({ port: srv2.port, token: 'other', pid: process.pid + 99999 }),
      'utf8',
    );
    await srv2.close();
    expect(fs.existsSync(infoPath)).toBe(true);
  });
});

it('authenticates main routes, injects only at root, and cancels disconnected polls', async () => {
  const steps = [{ userMessage: '测试' }];
  const takeInjection = vi.fn((e: BridgeEvent) => e.conversationId === 'a' ? steps : []);
  const say = vi.fn();
  const knockResult = vi.fn();
  let aborted = false;
  const nextKnock = vi.fn((signal: AbortSignal) => new Promise<null>(resolve => {
    signal.addEventListener('abort', () => { aborted = true; resolve(null); });
  }));
  const srv = await startStateServer({
    port: testPort(), homeDir: makeTempHome(), onHook: vi.fn(),
    main: { takeInjection, say, knockResult, nextKnock,
      look: async () => ({ ok: true, png: Buffer.from('abc'), app: 'a', title: 't' }) },
  });
  cleanups.push(() => srv.close());
  const post = (route: string, data = {}, token = srv.token, signal?: AbortSignal) =>
    fetch('http://127.0.0.1:' + srv.port + route, {
      method: 'POST', headers: token ? { [SERVER_TOKEN_HEADER]: token } : {},
      body: JSON.stringify(data), signal,
    });
  for (const url of ['/hook', '/sidecar/next', '/sidecar/result', '/pet/say', '/pet/look', '/pet/memory']) {
    expect((await post(url, {}, '')).status).toBe(401);
  }
  const e = { ev: 'PreInvocation', conversationId: 'a' };
  expect((await post('/hook', { ...e, rootConversationId: 'b' })).status).toBe(204);
  expect((await post('/hook', { ...e, ev: 'Stop' })).status).toBe(204);
  expect(takeInjection).not.toHaveBeenCalled();
  expect((await post('/hook', { ...e, conversationId: 'b' })).status).toBe(204);
  expect(await (await post('/hook', e)).json()).toEqual({ injectSteps: steps });
  expect((await post('/pet/say', { kind: 'bad', text: 'x' })).status).toBe(400);
  expect((await post('/pet/say', { kind: 'os', text: '猫'.repeat(125) })).ok).toBe(true);
  expect(say).toHaveBeenCalledWith({ kind: 'os', text: '猫'.repeat(120) });
  expect(await (await post('/pet/look')).json()).toEqual({ ok: true, app: 'a', title: 't', png: 'YWJj' });
  await post('/sidecar/result', { id: '1', ok: true });
  expect(knockResult).toHaveBeenCalledWith({ id: '1', ok: true });
  const ac = new AbortController();
  const poll = post('/sidecar/next', {}, srv.token, ac.signal).catch(() => null);
  await vi.waitFor(() => expect(nextKnock).toHaveBeenCalled());
  ac.abort();
  await poll;
  await vi.waitFor(() => expect(aborted).toBe(true));
});

it('accepts a memory call only once for the selected desktop root and the exact arguments',async()=>{
  const dir=makeTempHome();
  const {MemoryStore}=await import('../src/main/memory-store.js');
  const {MemoryTools}=await import('../src/main/main-session/memory-tools.js');
  const {toBridgeEvent}=await import('../../plugin/scripts/bridge-core.mjs');
  let selected:{conversationId:string}|null=null;
  const memory=new MemoryTools(new MemoryStore({dir,git:null}),()=>selected);
  const main={say:vi.fn(),look:vi.fn(async()=>({ok:false as const,reason:'不可见'})),
    knockResult:vi.fn(),takeInjection:vi.fn(),nextKnock:vi.fn()};
  const srv=await startStateServer({port: testPort(),homeDir:dir,onHook:vi.fn(),memory,main});
  cleanups.push(()=>srv.close());
  const post=async(route:string,data:unknown)=>{
    const r=await fetch('http://127.0.0.1:'+srv.port+route,{method:'POST',
      headers:{[SERVER_TOKEN_HEADER]:srv.token},body:JSON.stringify(data)});
    return r.status===204?null:r.json();
  };
  const authorize=(name:string,args:object,conversationId='a',rootConversationId='a')=>
    post('/hook',toBridgeEvent('PreToolUse',{conversationId,rootConversationId,
      toolCall:{name:'mcp_agy-kimine_pet_'+name,args}},Date.now()));
  const call=(name:string,args:object)=>post('/pet/memory',{name,args});
  const create='kimine_remember', args={kind:'about_you',text:'喜欢烤布蕾'};
  await authorize(create,args);
  selected={conversationId:'a'};
  const speech={kind:'say',text:'早上好'};
  await authorize('kimine_pet_control',{action:'ping'});
  await authorize('kimine_look',{},'b','b');
  expect(await post('/pet/look',{})).toHaveProperty('error');
  expect(await post('/pet/say',speech)).toHaveProperty('error');
  expect(main.look).not.toHaveBeenCalled();
  expect(main.say).not.toHaveBeenCalled();
  await authorize('kimine_look',{});
  await authorize('kimine_say',speech);
  expect(await post('/pet/say',{...speech,text:'换掉'})).toHaveProperty('error');
  await post('/pet/look',{});
  await post('/pet/say',speech);
  expect(main.look).toHaveBeenCalledOnce();
  expect(main.say).toHaveBeenCalledOnce();
  expect(await post('/pet/look',{})).toHaveProperty('error');
  expect(await post('/pet/say',speech)).toHaveProperty('error');
  // Step 1 plugins report a tool label but no memory operation or arguments.
  await post('/hook',{ev:'PreToolUse',conversationId:'a',store:'desktop',
    tool:{name:'mcp_agy-kimine_pet_kimine_remember',label:'remember'},t:Date.now()});
  expect(await call(create,args)).toMatchObject({ok:false});
  await authorize(create,args,'b','b');
  await authorize(create,args,'child');
  await authorize(create,args,'a','b');
  expect(await call(create,args)).toMatchObject({ok:false});
  await authorize(create,args);
  expect(await call(create,{...args,text:'换掉'})).toMatchObject({ok:false});
  const {id}=await call(create,args);
  expect(id).toBeTruthy();
  expect(await call(create,args)).toMatchObject({ok:false});
  await authorize('kimine_recall',{});
  expect(await call('kimine_recall',{})).toMatchObject([{id,text:args.text}]);
  const update={id,text:'喜欢果冻'};
  await authorize('kimine_update_memory',update);
  expect(await call('kimine_update_memory',update)).toMatchObject({id});
  await authorize('kimine_forget',{id});
  selected={conversationId:'b'};
  expect(await call('kimine_forget',{id})).toMatchObject({ok:false});
  await authorize('kimine_forget',{id},'b','b');
  expect(await call('kimine_forget',{id})).toMatchObject({ok:true});
  await authorize('kimine_recall',{},'b','b');
  expect(await call('kimine_recall',{})).toEqual([]);
});

describe('MemoryTools grant whitelist and strict enforcement', () => {
  it('authorizes all 6 tools with host-injected fields in both direct and wrapped formats', async () => {
    const dir = makeTempHome();
    const { MemoryStore } = await import('../src/main/memory-store.js');
    const { MemoryTools } = await import('../src/main/main-session/memory-tools.js');
    const { toBridgeEvent } = await import('../../plugin/scripts/bridge-core.mjs');
    const selected: { conversationId: string } = { conversationId: 'main' };
    const memory = new MemoryTools(new MemoryStore({ dir, git: null }), () => selected);
    const main = {
      say: vi.fn(),
      look: vi.fn(async () => ({ ok: false as const, reason: '不可见' })),
      knockResult: vi.fn(),
      takeInjection: vi.fn(),
      nextKnock: vi.fn(),
    };
    const srv = await startStateServer({ port: testPort(), homeDir: dir, onHook: vi.fn(), memory, main });
    cleanups.push(() => srv.close());

    const post = async (route: string, data: unknown) => {
      const r = await fetch('http://127.0.0.1:' + srv.port + route, {
        method: 'POST',
        headers: { [SERVER_TOKEN_HEADER]: srv.token },
        body: JSON.stringify(data),
      });
      return { status: r.status, body: r.status === 204 ? null : await r.json() };
    };

    const hostNoise = { toolSummary: '宿主摘要', hostMeta: { traceId: 'abc' }, extraFlag: true };
    let createdId = '';

    for (const mode of ['direct', 'wrapped'] as const) {
      const auth = (name: string, args: Record<string, unknown>) => {
        const toolCall = mode === 'direct'
          ? { name: 'mcp_agy-kimine_pet_' + name, args: { ...args, ...hostNoise } }
          : { name: 'call_mcp_tool', args: { ServerName: 'agy-kimine_pet', ToolName: name, Arguments: { ...args, ...hostNoise } } };
        return post('/hook', toBridgeEvent('PreToolUse', { conversationId: 'main', rootConversationId: 'main', toolCall }, Date.now()));
      };

      // 1. kimine_say
      const sayArgs = { kind: 'say', text: '嗨', face: 'smile' };
      await auth('kimine_say', sayArgs);
      expect((await post('/pet/say', sayArgs)).status).toBe(204);

      // 2. kimine_look
      await auth('kimine_look', {});
      expect((await post('/pet/look', {})).status).toBe(200);

      // 3. kimine_remember
      const remArgs = { kind: 'about_you', text: `喜欢抹茶-${mode}` };
      await auth('kimine_remember', remArgs);
      const remRes = await post('/pet/memory', { name: 'kimine_remember', args: remArgs });
      expect(remRes.status).toBe(200);
      expect(remRes.body.ok).toBe(true);
      createdId = remRes.body.id;

      // 4. kimine_recall
      const recArgs = { query: `抹茶-${mode}` };
      await auth('kimine_recall', { ...recArgs, from: undefined, to: undefined });
      const recRes = await post('/pet/memory', { name: 'kimine_recall', args: recArgs });
      expect(recRes.status).toBe(200);
      expect(recRes.body).toMatchObject([{ id: createdId }]);

      // 5. kimine_update_memory
      const updArgs = { id: createdId, text: `喜欢拿铁-${mode}` };
      await auth('kimine_update_memory', updArgs);
      const updRes = await post('/pet/memory', { name: 'kimine_update_memory', args: updArgs });
      expect(updRes.status).toBe(200);
      expect(updRes.body).toMatchObject({ ok: true, id: createdId });

      // 6. kimine_forget
      const fgtArgs = { id: createdId };
      await auth('kimine_forget', fgtArgs);
      const fgtRes = await post('/pet/memory', { name: 'kimine_forget', args: fgtArgs });
      expect(fgtRes.status).toBe(200);
      expect(fgtRes.body).toMatchObject({ ok: true, id: createdId });
    }
  });

  it('strips host fields in MemoryTools.authorize directly and enforces strict consume, identity, replay, and TTL', async () => {
    const dir = makeTempHome();
    const { MemoryStore } = await import('../src/main/memory-store.js');
    const { MemoryTools } = await import('../src/main/main-session/memory-tools.js');
    const selected: { conversationId: string } = { conversationId: 'main' };
    const memory = new MemoryTools(new MemoryStore({ dir, git: null }), () => selected);
    const main = {
      say: vi.fn(),
      look: vi.fn(async () => ({ ok: false as const, reason: '不可见' })),
      knockResult: vi.fn(),
      takeInjection: vi.fn(),
      nextKnock: vi.fn(),
    };
    const srv = await startStateServer({ port: testPort(), homeDir: dir, onHook: vi.fn(), memory, main });
    cleanups.push(() => srv.close());

    const post = async (route: string, data: unknown) => {
      const r = await fetch('http://127.0.0.1:' + srv.port + route, {
        method: 'POST',
        headers: { [SERVER_TOKEN_HEADER]: srv.token },
        body: JSON.stringify(data),
      });
      return { status: r.status, body: r.status === 204 ? null : await r.json() };
    };

    const rawAuth = (name: string, args: unknown, extra: Partial<BridgeEvent> = {}) => {
      memory.authorize({
        ev: 'PreToolUse',
        conversationId: 'main',
        rootConversationId: 'main',
        store: 'desktop',
        t: Date.now(),
        memoryCall: { name, args: args as Record<string, unknown> },
        ...extra,
      });
    };

    // Unknown tool names & non-plain objects are ignored
    for (const badTool of ['unknown', 'kimine_pet_control', 'toString', 'constructor', '__proto__']) {
      rawAuth(badTool, {});
      expect(memory.consume({ name: badTool, args: {} })).toBeUndefined();
    }
    for (const badArgs of [null, undefined, [], 'str', 123, true, new Date(), new Map()]) {
      rawAuth('kimine_look', badArgs);
      expect(memory.consume({ name: 'kimine_look', args: badArgs })).toBeUndefined();
      expect(memory.consume({ name: 'kimine_look', args: {} })).toBeUndefined();
    }
    memory.authorize({
      ev: 'PreToolUse',
      conversationId: 'main',
      rootConversationId: 'main',
      store: 'desktop',
      t: Date.now(),
      memoryCall: 'bad' as unknown as BridgeEvent['memoryCall'],
    });

    // Authorize directly with dirty host fields (simulating unstripped event)
    rawAuth('kimine_say', { kind: 'say', text: '测试', face: undefined, toolSummary: 's', hostMeta: 1 });
    // Extra field in consume body is rejected (403)
    expect((await post('/pet/say', { kind: 'say', text: '测试', toolSummary: 's' })).status).toBe(403);
    // Different text is rejected (403)
    expect((await post('/pet/say', { kind: 'say', text: '篡改' })).status).toBe(403);
    // Extra declared field not in grant is rejected (403)
    expect((await post('/pet/say', { kind: 'say', text: '测试', face: 'cry' })).status).toBe(403);
    // Exact clean args succeed (face: undefined matched omitted face)
    expect((await post('/pet/say', { kind: 'say', text: '测试' })).status).toBe(204);
    // Replay is rejected (403)
    expect((await post('/pet/say', { kind: 'say', text: '测试' })).status).toBe(403);

    // Non-matching declared field variants
    rawAuth('kimine_remember', { kind: 'diary', text: '记一条', toolSummary: 's', extra: 1 });
    expect(memory.consume({ name: 'kimine_remember', args: { kind: 'self', text: '记一条' } })).toBeUndefined();
    expect(memory.consume({ name: 'kimine_remember', args: { kind: 'diary', text: '记两条' } })).toBeUndefined();
    expect(memory.consume({ name: 'kimine_remember', args: { kind: 'diary', text: '记一条' } })).toEqual({
      name: 'kimine_remember',
      args: { kind: 'diary', text: '记一条' },
    });

    rawAuth('kimine_recall', { query: '猫', from: '2026-01-01', toolSummary: 's', extra: 2 });
    expect(memory.consume({ name: 'kimine_recall', args: { query: '猫' } })).toBeUndefined();
    expect(memory.consume({ name: 'kimine_recall', args: { query: '狗', from: '2026-01-01' } })).toBeUndefined();
    expect(memory.consume({ name: 'kimine_recall', args: { query: '猫', from: '2026-01-01' } })).toEqual({
      name: 'kimine_recall',
      args: { query: '猫', from: '2026-01-01' },
    });

    rawAuth('kimine_forget', { id: 'abc', toolSummary: 's', extra: 3 });
    expect(memory.consume({ name: 'kimine_forget', args: { id: 'xyz' } })).toBeUndefined();
    expect(memory.consume({ name: 'kimine_forget', args: { id: 'abc' } })).toEqual({
      name: 'kimine_forget',
      args: { id: 'abc' },
    });

    // Non-main session, subagent, cli store rejected
    rawAuth('kimine_look', { toolSummary: 's' }, { conversationId: 'other', rootConversationId: 'other' });
    rawAuth('kimine_look', { toolSummary: 's' }, { conversationId: 'child', rootConversationId: 'main' });
    rawAuth('kimine_look', { toolSummary: 's' }, { conversationId: 'main', rootConversationId: 'other' });
    rawAuth('kimine_look', { toolSummary: 's' }, { store: 'cli' });
    expect((await post('/pet/look', {})).status).toBe(403);

    // TTL expiration (> 15s) rejected
    const baseNow = Date.now();
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(baseNow);
    try {
      rawAuth('kimine_look', { toolSummary: 's', extra: 1 });
      nowSpy.mockReturnValue(baseNow + 15_001);
      expect((await post('/pet/look', {})).status).toBe(403);
    } finally {
      nowSpy.mockRestore();
    }
  });
});

it('pairs the hook with /pet/bind and persists only its desktop conversation',async()=>{
  const {BindTool}=await import('../src/main/main-session/bind-tool.js');
  const {MainSessionBinding}=await import('../src/main/main-session/binding.js');
  const dir=makeTempHome();
  const file=path.join(dir,'binding.json');
  const db=new MainSessionBinding(file);
  const binding=new BindTool((conversationId,title)=>{db.set({conversationId,title});return true});
  const srv=await startStateServer({port:testPort(),homeDir:dir,onHook:vi.fn(),binding});
  cleanups.push(()=>srv.close());
  const post=(route:string,data:unknown)=>fetch('http://127.0.0.1:'+srv.port+route,{
    method:'POST',headers:{[SERVER_TOKEN_HEADER]:srv.token},body:JSON.stringify(data)});
  const nickname='项目';
  await post('/hook',{ev:'PreToolUse',conversationId:'from-hook',store:'desktop',bindCall:{nickname}});
  const invalid=await post('/pet/bind',{nickname,conversationId:'from-model'});
  expect(await invalid.json()).toMatchObject({state:'error'});
  expect(db.get()).toBe(null);
  const valid=await post('/pet/bind',{nickname});
  expect(await valid.json()).toMatchObject({state:'running'});
  expect(new MainSessionBinding(file).get()).toMatchObject({conversationId:'from-hook',title:nickname});
});
