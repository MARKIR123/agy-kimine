import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, describe, expect, it } from 'vitest';
import { SERVER_TOKEN_HEADER } from '../src/shared/config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..');
const PET_TOOLS_SCRIPT = path.resolve(APP_ROOT, 'mcp', 'pet-tools.mjs');

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) await fn();
  }
});

interface RecordedRequest {
  method?: string;
  url?: string;
  token?: string | string[];
  body: unknown;
}

async function startFakeBrainServer(
  handler: (req: RecordedRequest) => { status: number; body: unknown },
): Promise<{ port: number; requests: RecordedRequest[]; close: () => Promise<void> }> {
  const requests: RecordedRequest[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      const record: RecordedRequest = {
        method: req.method,
        url: req.url,
        token: req.headers[SERVER_TOKEN_HEADER],
        body: raw.trim() ? JSON.parse(raw) : {},
      };
      requests.push(record);
      const reply = handler(record);
      const payload = JSON.stringify(reply.body);
      res.writeHead(reply.status, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': Buffer.byteLength(payload),
      });
      res.end(payload);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral port');
  }

  return {
    port: addr.port,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}

describe('mcp/pet-tools.mjs', () => {
  it('forwards session tool calls with auth token to local HTTP server', async () => {
    const expectedToken = 'test-pet-tools-token-123';
    const fakeServer = await startFakeBrainServer((req) => {
      if (req.url === '/brain/list_sessions') {
        return {
          status: 200,
          body: [
            {
              id: 's1',
              source: 'hosted',
              title: '写单测',
              status: 'working',
              label: '运行 vitest',
              startedAt: 100,
              updatedAt: 200,
              unread: false,
              commandable: true,
            },
          ],
        };
      }
      if (req.url === '/brain/read_progress') {
        return {
          status: 200,
          body: {
            id: (req.body as { id?: string }).id,
            title: '写单测',
            status: 'working',
            recent: [{ role: 'agent', text: '正在跑 vitest' }],
          },
        };
      }
      if (req.url === '/brain/propose_send') {
        const b = req.body as { id?: string; text?: string };
        return {
          status: 200,
          body: {
            id: 'prop-send-1',
            kind: 'send',
            targetId: b.id,
            text: b.text,
            state: 'pending',
          },
        };
      }
      if (req.url === '/brain/propose_new_session') {
        const b = req.body as { cwd?: string; text?: string };
        return {
          status: 200,
          body: {
            id: 'prop-new-1',
            kind: 'new',
            cwd: b.cwd,
            text: b.text,
            state: 'pending',
          },
        };
      }
      return { status: 404, body: { error: 'Not found' } };
    });
    cleanups.push(fakeServer.close);

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [PET_TOOLS_SCRIPT],
      cwd: APP_ROOT,
      env: {
        ...process.env,
        AGY_MASCOT_PORT: String(fakeServer.port),
        AGY_MASCOT_TOKEN: expectedToken,
      } as Record<string, string>,
    });

    const client = new Client({
      name: 'pet-tools-test-client',
      version: '0.1.0',
    });

    await client.connect(transport);
    cleanups.push(async () => {
      await client.close();
    });

    const listResult = await client.callTool({
      name: 'list_sessions',
      arguments: {},
    });
    expect(listResult.isError).toBeFalsy();
    const listText = (listResult.content as Array<{ type: string; text: string }>)[0]
      ?.text;
    expect(JSON.parse(listText)).toEqual([
      expect.objectContaining({ id: 's1', title: '写单测' }),
    ]);

    const progResult = await client.callTool({
      name: 'read_progress',
      arguments: { id: 's1' },
    });
    expect(progResult.isError).toBeFalsy();
    const progText = (progResult.content as Array<{ type: string; text: string }>)[0]
      ?.text;
    expect(JSON.parse(progText)).toEqual({
      id: 's1',
      title: '写单测',
      status: 'working',
      recent: [{ role: 'agent', text: '正在跑 vitest' }],
    });

    const sendResult = await client.callTool({
      name: 'propose_send',
      arguments: { id: 's1', text: '继续修剩下的' },
    });
    expect(sendResult.isError).toBeFalsy();
    const sendText = (sendResult.content as Array<{ type: string; text: string }>)[0]
      ?.text;
    expect(JSON.parse(sendText)).toMatchObject({
      id: 'prop-send-1',
      kind: 'send',
      targetId: 's1',
      text: '继续修剩下的',
      state: 'pending',
    });

    const newResult = await client.callTool({
      name: 'propose_new_session',
      arguments: { cwd: 'C:\\repo\\a', text: '检查 lint' },
    });
    expect(newResult.isError).toBeFalsy();
    const newText = (newResult.content as Array<{ type: string; text: string }>)[0]
      ?.text;
    expect(JSON.parse(newText)).toMatchObject({
      id: 'prop-new-1',
      kind: 'new',
      cwd: 'C:\\repo\\a',
      text: '检查 lint',
      state: 'pending',
    });

    expect(fakeServer.requests).toHaveLength(4);
    for (const req of fakeServer.requests) {
      expect(req.method).toBe('POST');
      expect(req.token).toBe(expectedToken);
    }
    expect(fakeServer.requests.map((r) => r.url)).toEqual([
      '/brain/list_sessions',
      '/brain/read_progress',
      '/brain/propose_send',
      '/brain/propose_new_session',
    ]);
  });

  it('lists emote, pose, move, set_mood', async () => {
    const fakeServer = await startFakeBrainServer((req) => {
      if (req.url === '/brain/perform_catalog') {
        return { status: 200, body: { faces: ['happy', 'smug'], poses: ['idle'] } };
      }
      if (req.url === '/brain/perform') {
        return { status: 200, body: { ok: false, error: '没有这个姿势：跳跃' } };
      }
      return { status: 404, body: {} };
    });
    cleanups.push(fakeServer.close);
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [PET_TOOLS_SCRIPT],
      cwd: APP_ROOT,
      env: {
        ...process.env,
        AGY_MASCOT_PORT: String(fakeServer.port),
        AGY_MASCOT_TOKEN: 'tok',
      } as Record<string, string>,
    });
    const client = new Client({ name: 'performance-test-client', version: '0.1.0' });
    await client.connect(transport);
    cleanups.push(() => client.close());

    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'emote', 'list_sessions', 'move', 'pose', 'propose_new_session',
      'propose_send', 'read_progress', 'set_mood',
    ]);
    expect(tools.find((tool) => tool.name === 'emote')).toMatchObject({
      description: expect.stringContaining('happy、smug'),
      inputSchema: { properties: { face: { enum: ['happy', 'smug'] } } },
    });
    expect(tools.find((tool) => tool.name === 'pose')).toMatchObject({
      description: expect.stringContaining('idle'),
      inputSchema: { properties: { name: { enum: ['idle'] } } },
    });
    const result = await client.callTool({ name: 'pose', arguments: { name: '跳跃' } });
    expect(result).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: '没有这个姿势：跳跃' }],
    });
    expect(fakeServer.requests.at(-1)).toMatchObject({
      method: 'POST',
      token: 'tok',
      url: '/brain/perform',
      body: { kind: 'pose', name: '跳跃' },
    });
  });

  it('returns isError=true with server error text when state server returns HTTP error', async () => {
    const fakeServer = await startFakeBrainServer(() => ({
      status: 400,
      body: { error: '这个对话只能去看看，不能直接发送消息' },
    }));
    cleanups.push(fakeServer.close);

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [PET_TOOLS_SCRIPT],
      cwd: APP_ROOT,
      env: {
        ...process.env,
        AGY_MASCOT_PORT: String(fakeServer.port),
        AGY_MASCOT_TOKEN: 'tok',
      } as Record<string, string>,
    });

    const client = new Client({
      name: 'pet-tools-err-client',
      version: '0.1.0',
    });

    await client.connect(transport);
    cleanups.push(async () => {
      await client.close();
    });

    const res = await client.callTool({
      name: 'propose_send',
      arguments: { id: 'desk-1', text: 'hi' },
    });
    expect(res.isError).toBe(true);
    const errText = (res.content as Array<{ type: string; text: string }>)[0]?.text;
    expect(errText).toContain('这个对话只能去看看');
  });
});
