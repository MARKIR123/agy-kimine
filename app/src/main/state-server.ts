import crypto from 'node:crypto';
import http from 'node:http';
import type { InjectStep } from './main-session/outbox.js';
import { DEFAULT_PORT, SERVER_TOKEN_HEADER } from '../shared/config.js';
import type { BrainHttpHandlers, BridgeEvent, Mood, PerformAction } from '../shared/types.js';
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
  main?: MainHandlers;
  port?: number;
  onHook(e: BridgeEvent): void;
  brain: BrainHttpHandlers;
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

async function handleBrainRoute(
  name: string,
  body: Record<string, unknown>,
  brain: BrainHttpHandlers,
  res: http.ServerResponse,
): Promise<void> {
  switch (name) {
    case 'perform': {
      const action = parsePerformAction(body);
      if (!action) {
        sendJson(res, 400, { error: '表演参数无效' });
        return;
      }
      sendJson(res, 200, await brain.perform(action));
      return;
    }
    case 'perform_catalog': {
      sendJson(res, 200, brain.getPerformCatalog());
      return;
    }
    case 'list_sessions': {
      sendJson(res, 200, brain.listSessions());
      return;
    }
    case 'read_progress': {
      if (typeof body.id !== 'string' || body.id.length === 0) {
        sendJson(res, 400, { error: 'Missing id' });
        return;
      }
      const progress = await brain.readProgress(body.id);
      sendJson(res, 200, progress);
      return;
    }
    case 'propose_send': {
      if (typeof body.id !== 'string' || typeof body.text !== 'string') {
        sendJson(res, 400, { error: 'Missing id or text' });
        return;
      }
      const proposal = brain.proposeSend(body.id, body.text);
      sendJson(res, 200, proposal);
      return;
    }
    case 'propose_new_session': {
      if (typeof body.cwd !== 'string' || typeof body.text !== 'string') {
        sendJson(res, 400, { error: 'Missing cwd or text' });
        return;
      }
      const proposal = brain.proposeNewSession(body.cwd, body.text);
      sendJson(res, 200, proposal);
      return;
    }
    case 'remember': {
      const kind = body.kind;
      if (
        (kind !== 'about_you' && kind !== 'diary' && kind !== 'self') ||
        typeof body.text !== 'string'
      ) {
        sendJson(res, 400, { error: 'Invalid kind or text' });
        return;
      }
      sendJson(res, 200, await brain.remember(kind, body.text));
      return;
    }
    case 'recall': {
      const { query, from, to } = body;
      if (
        (query !== undefined && typeof query !== 'string') ||
        (from !== undefined && typeof from !== 'string') ||
        (to !== undefined && typeof to !== 'string')
      ) {
        sendJson(res, 400, { error: 'Invalid recall parameters' });
        return;
      }
      sendJson(res, 200, await brain.recall({ query, from, to }));
      return;
    }
    case 'forget': {
      if (typeof body.id !== 'string' || body.id.length === 0) {
        sendJson(res, 400, { error: 'Missing id' });
        return;
      }
      sendJson(res, 200, await brain.forget(body.id));
      return;
    }
    case 'update_memory': {
      if (
        typeof body.id !== 'string' ||
        body.id.length === 0 ||
        typeof body.text !== 'string'
      ) {
        sendJson(res, 400, { error: 'Missing id or text' });
        return;
      }
      sendJson(res, 200, await brain.updateMemory(body.id, body.text));
      return;
    }
    default: {
      sendJson(res, 404, { error: 'Not found' });
    }
  }
}

function parsePerformAction(body: Record<string, unknown>): PerformAction | null {
  switch (body.kind) {
    case 'emote':
      return typeof body.face === 'string' ? { kind: 'emote', face: body.face } : null;
    case 'pose': {
      const { name, ms } = body;
      if (typeof name !== 'string') return null;
      if (ms === undefined) return { kind: 'pose', name };
      return typeof ms === 'number' && Number.isFinite(ms) && ms > 0
        ? { kind: 'pose', name, ms }
        : null;
    }
    case 'move': {
      const { to } = body;
      return to === 'home' || to === 'left' || to === 'right' || to === 'toward_cursor'
        ? { kind: 'move', to }
        : null;
    }
    case 'set_mood': {
      const { delta } = body;
      if (!delta || typeof delta !== 'object' || Array.isArray(delta)) return null;
      const values = delta as Record<string, unknown>;
      const changes: Partial<Mood> = {};
      for (const key of ['boredom', 'curiosity', 'energy', 'affection'] as const) {
        const value = values[key];
        if (value === undefined) continue;
        if (typeof value !== 'number' || !Number.isFinite(value)) return null;
        changes[key] = value;
      }
      return { kind: 'set_mood', delta: changes };
    }
    default:
      return null;
  }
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
    const isBrain = urlPath.startsWith('/brain/');

    const isMain = opts.main && ['/sidecar/next', '/sidecar/result', '/pet/say', '/pet/look'].includes(urlPath);
    if (!isHook && !isBrain && !isMain) {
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

    const brainAction = urlPath.slice('/brain/'.length);
    try {
      if (isHook) {
        const event = body as unknown as BridgeEvent;
        opts.onHook(event);
        if (event.ev === 'PreInvocation' && event.conversationId &&
          (event.rootConversationId === undefined || event.rootConversationId === event.conversationId)) {
          const injectSteps = opts.main?.takeInjection(event);
          if (injectSteps?.length) return sendJson(res, 200, { injectSteps });
        }
        res.writeHead(204).end();
        return;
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
      await handleBrainRoute(brainAction, body, opts.brain, res);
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
