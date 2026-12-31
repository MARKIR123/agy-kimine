import crypto from 'node:crypto';
import http from 'node:http';
import type { InjectStep } from './main-session/outbox.js';
import { DEFAULT_PORT, SERVER_TOKEN_HEADER } from '../shared/config.js';
import type { BridgeEvent } from '../shared/types.js';
import type { MemoryTools } from './main-session/memory-tools.js';
import {
  removeServerInfoIfPidMatches,
  writeServerInfo,
} from './server-info.js';

const HOST = '127.0.0.1';
const MAX_BODY_BYTES = 64 * 1024;
const PORT_ATTEMPTS = 10; // basePort .. basePort + 9

class PayloadTooLargeError extends Error {
  constructor() {
    super('Payload too large');
  }
}

class InvalidJsonError extends Error {
  constructor() {
    super('Invalid JSON');
  }
}

export type LookResult = { ok: true; png: Buffer; app: string; title: string } | { ok: false; reason: string };
export type Knock = { id: string; conversationId: string };
export type PetSpeech = { kind: 'os' | 'say'; text: string; face?: string };

export interface MainHandlers {
  takeInjection(e: BridgeEvent): InjectStep[];
  nextKnock(signal: AbortSignal): Promise<Knock | null>;
  knockResult(r: { id: string; ok: boolean; error?: string }): void;
  say(m: PetSpeech): void;
  look(): Promise<LookResult>;
}

export interface StateServerOptions {
  controls?: import('./pet-controls.js').PetControls;
  main?: MainHandlers;
  port?: number;
  onHook(e: BridgeEvent): void;
  memory?: MemoryTools;
  binding?: import('./main-session/bind-tool.js').BindTool;
  homeDir?: string;
}

export interface StateServerHandle {
  port: number;
  token: string;
  close(): Promise<void>;
}

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  data: unknown,
): void {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function tokensEqual(expected: string, provided: string | string[] | undefined): boolean {
  if (typeof provided !== 'string') return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const contentLengthHeader = req.headers['content-length'];
    if (contentLengthHeader !== undefined) {
      const declared = Number(contentLengthHeader);
      if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
        req.resume();
        reject(new PayloadTooLargeError());
        return;
      }
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const cleanup = () => {
      req.removeListener('data', onData);
      req.removeListener('end', onEnd);
      req.removeListener('error', onError);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onData = (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      totalBytes += buf.length;
      if (totalBytes > MAX_BODY_BYTES) {
        req.resume();
        fail(new PayloadTooLargeError());
        return;
      }
      chunks.push(buf);
    };

    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (raw.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new InvalidJsonError());
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch {
        reject(new InvalidJsonError());
      }
    };

    const onError = (err: Error) => fail(err);

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });
}

function listenOnPort(server: http.Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      server.removeListener('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, HOST);
  });
}

export async function startStateServer(
  opts: StateServerOptions,
): Promise<StateServerHandle> {
  const token = crypto.randomBytes(24).toString('hex');
  const basePort = opts.port ?? DEFAULT_PORT;

  const server = http.createServer(async (req, res) => {
    if (!tokensEqual(token, req.headers[SERVER_TOKEN_HEADER])) {
      req.resume();
      sendJson(res, 401, { error: 'Unauthorized' });
      return;
    }

    const urlPath = (req.url ?? '/').split('?')[0];
    const isHook = urlPath === '/hook';
    const isBind = opts.binding && urlPath==='/pet/bind';
    const isMemory = opts.memory && urlPath === '/pet/memory';

    const isMain = opts.main && ['/sidecar/next', '/sidecar/result', '/pet/say', '/pet/look'].includes(urlPath);
    const isControl = opts.controls && (urlPath==='/pet/status' || urlPath==='/pet/control');
    if (!isBind && !isControl && !isHook && !isMemory && !isMain) {
      req.resume();
      sendJson(res, 404, { error: 'Not found' });
      return;
    }

    if (req.method !== 'POST') {
      req.resume();
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }

    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      if (!res.headersSent) {
        if (err instanceof PayloadTooLargeError) {
          sendJson(res, 413, { error: 'Payload too large' });
        } else if (err instanceof InvalidJsonError) {
          sendJson(res, 400, { error: 'Invalid JSON' });
        } else {
          sendJson(res, 400, { error: 'Bad request' });
        }
      }
      return;
    }

    try {
      if(isControl && opts.controls){
        const status=urlPath==='/pet/status' ? opts.controls.status() : await opts.controls.control(body.action);
        return sendJson(res,200,status);
      }
      if (isHook) {
        const event = body as unknown as BridgeEvent;
        opts.onHook(event);
        opts.memory?.authorize(event);
        opts.binding?.authorize(event);
        if (event.ev === 'PreInvocation' && event.conversationId &&
          (event.rootConversationId === undefined || event.rootConversationId === event.conversationId)) {
          const injectSteps = opts.main?.takeInjection(event);
          if (injectSteps?.length) return sendJson(res, 200, { injectSteps });
        }
        res.writeHead(204).end();
        return;
      }
      if (isBind && opts.binding)return sendJson(res,200,await opts.binding.call(body));
      if (isMemory && opts.memory) {
        return sendJson(res,200,await opts.memory.call(body));
      }
      if (isMain && opts.main) {
        const main = opts.main;
        if (urlPath === '/sidecar/next') {
          const poll = new AbortController();
          res.once('close', () => poll.abort());
          const result = await main.nextKnock(poll.signal);
          if (!res.destroyed) sendJson(res, 200, result);
          return;
        }
        const name=urlPath==='/pet/look'?'kimine_look':'kimine_say';
        if((urlPath==='/pet/look'||urlPath==='/pet/say') && opts.memory && !opts.memory.consume({name,args:body})){
          return sendJson(res,403,{error:'请在已绑定的主会话中调用'});
        }
        if (urlPath === '/pet/look') {
          const result = await main.look();
          return sendJson(res, 200, result.ok ? { ...result, png: result.png.toString('base64') } : result);
        }
        if (urlPath === '/pet/say') {
          const { kind, text, face } = body;
          if ((kind !== 'os' && kind !== 'say') || typeof text !== 'string' || !text.trim()) {
            return sendJson(res, 400, { error: '说话参数无效' });
          }
          main.say({ kind, text: Array.from(text).slice(0, 120).join(''), face: typeof face === 'string' ? face : undefined });
        } else {
          const { id, ok, error } = body;
          if (typeof id !== 'string' || !id || typeof ok !== 'boolean') {
            return sendJson(res, 400, { error: '敲门结果无效' });
          }
          main.knockResult({ id, ok, error: typeof error === 'string' ? error : undefined });
        }
        res.writeHead(204).end();
        return;
      }
    } catch (err) {
      if (!res.headersSent) {
        sendJson(res, 400, {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  });

  let boundPort: number | null = null;
  let lastError: unknown;

  const maxAttempts = basePort === 0 ? 1 : PORT_ATTEMPTS;
  for (let offset = 0; offset < maxAttempts; offset++) {
    const candidate = basePort === 0 ? 0 : basePort + offset;
    try {
      await listenOnPort(server, candidate);
      const addr = server.address();
      boundPort = addr && typeof addr !== 'string' ? addr.port : candidate;
      break;
    } catch (err) {
      lastError = err;
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EADDRINUSE') {
        throw err;
      }
    }
  }

  if (boundPort === null) {
    throw lastError instanceof Error
      ? lastError
      : new Error('Failed to bind state server port');
  }

  writeServerInfo({ port: boundPort, token, pid: process.pid }, opts.homeDir);

  let closed = false;
  return {
    port: boundPort,
    token,
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      removeServerInfoIfPidMatches(process.pid, opts.homeDir);
      await new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
        server.closeAllConnections?.();
      });
    },
  };
}
