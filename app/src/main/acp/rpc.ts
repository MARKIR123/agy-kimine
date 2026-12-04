import type { Readable, Writable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import type { BrainRpcSummary } from '../../shared/types.js';

export class JsonRpcError extends Error {
  readonly code: number;
  readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = 'JsonRpcError';
    this.code = code;
    this.data = data;
  }
}

interface PendingRequest {
  method: string;
  sessionId?: string;
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
}

function extractSessionId(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const sid = (value as Record<string, unknown>).sessionId;
  return typeof sid === 'string' && sid.length > 0 ? sid : undefined;
}

function shortSessionId(sessionId?: string): string | undefined {
  if (!sessionId) return undefined;
  return sessionId.slice(0, 8);
}

type RequestHandler = (
  params: unknown,
  id: string | number,
) => Promise<unknown> | unknown;

type NotificationHandler = (params: unknown) => void;

interface RawJsonRpcMessage {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
}

interface RpcObserver {
  onStdout(line: string): void;
  onMessage(summary: BrainRpcSummary): void;
}

export class JsonRpcPeer {
  private readonly stdin: Writable;
  private readonly stdout: Readable;
  private readonly decoder = new StringDecoder('utf8');
  private readonly pending = new Map<string | number, PendingRequest>();
  private readonly requestHandlers = new Map<string, RequestHandler>();
  private readonly notificationHandlers = new Map<string, NotificationHandler>();

  private buffer = '';
  private nextId = 1;
  private closedError: Error | null = null;

  private readonly onData: (chunk: Buffer | string) => void;
  private readonly onEnd: () => void;
  private readonly onStdoutError: (err: Error) => void;
  private readonly onStdinError: (err: Error) => void;

  constructor(stdin: Writable, stdout: Readable, private readonly observer?: RpcObserver) {
    this.stdin = stdin;
    this.stdout = stdout;

    this.onData = (chunk: Buffer | string) => {
      if (typeof chunk === 'string') {
        this.buffer += chunk;
      } else {
        this.buffer += this.decoder.write(chunk);
      }
      this.drainBuffer();
    };

    this.onEnd = () => {
      const rest = this.buffer + this.decoder.end();
      this.buffer = '';
      if (rest.trim().length > 0) {
        this.handleLine(rest);
      }
      this.close(new Error('JSON-RPC stream ended'));
      this.stdout.off('data', this.onData);
      this.stdout.off('error', this.onStdoutError);
    };

    this.onStdoutError = (err: Error) => {
      this.close(err);
    };

    this.onStdinError = (err: Error) => {
      this.close(err);
    };

    this.stdout.on('data', this.onData);
    this.stdout.on('end', this.onEnd);
    this.stdout.on('error', this.onStdoutError);
    this.stdin.on('error', this.onStdinError);
  }

  get isClosed(): boolean {
    return this.closedError !== null;
  }

  request<T = unknown>(method: string, params?: unknown): Promise<T> {
    if (this.closedError) {
      return Promise.reject(this.closedError);
    }

    const id = this.nextId++;
    const payload: RawJsonRpcMessage = {
      jsonrpc: '2.0',
      id,
      method,
    };
    if (params !== undefined) {
      payload.params = params;
    }

    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        method,
        sessionId: extractSessionId(params),
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      try {
        this.writeMessage(payload);
      } catch (err) {
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  notify(method: string, params?: unknown): void {
    if (this.closedError) return;
    const payload: RawJsonRpcMessage = {
      jsonrpc: '2.0',
      method,
    };
    if (params !== undefined) {
      payload.params = params;
    }
    try {
      this.writeMessage(payload);
    } catch {
      // Ignore write failures on notifications after stream close
    }
  }

  onRequest(method: string, handler: RequestHandler): void {
    this.requestHandlers.set(method, handler);
  }

  onNotification(method: string, handler: NotificationHandler): void {
    this.notificationHandlers.set(method, handler);
  }

  close(reason: Error): void {
    if (this.closedError) return;
    this.closedError = reason;

    if (!this.observer) {
      this.stdout.off('data', this.onData);
      this.stdout.off('end', this.onEnd);
      this.stdout.off('error', this.onStdoutError);
    }

    const pendingEntries = Array.from(this.pending.values());
    this.pending.clear();
    for (const entry of pendingEntries) {
      entry.reject(reason);
    }
  }

  private writeMessage(
    msg: RawJsonRpcMessage,
    responseMethod?: string,
    fallbackSessionId?: string,
  ): void {
    if (this.closedError) {
      throw this.closedError;
    }
    this.stdin.write(JSON.stringify(msg) + '\n');
    this.observeMessage('send', msg, responseMethod, fallbackSessionId);
  }

  private observeMessage(
    direction: BrainRpcSummary['direction'],
    msg: RawJsonRpcMessage,
    responseMethod?: string,
    fallbackSessionId?: string,
  ): void {
    const sid = shortSessionId(
      extractSessionId(msg.params) ?? extractSessionId(msg.result) ?? fallbackSessionId,
    );
    this.observer?.onMessage({
      direction,
      method: msg.method ?? responseMethod ?? null,
      id: msg.id ?? null,
      ...(sid ? { sessionId: sid } : {}),
      error: msg.error != null,
      ...(typeof msg.error?.message === 'string' ? { errorMessage: msg.error.message } : {}),
    });
  }

  private drainBuffer(): void {
    let idx: number;
    while ((idx = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 1);
      this.handleLine(line);
    }
  }

  private handleLine(line: string): void {
    const trimmed = line.trim();
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      // Treat a non-RPC line as process output.
    }
    const msg = parsed && typeof parsed === 'object' ? parsed as RawJsonRpcMessage : null;
    const hasMethod = typeof msg?.method === 'string';
    const hasId = typeof msg?.id === 'string' || typeof msg?.id === 'number';
    const isResponse = msg && !hasMethod && (hasId || msg.id === null) &&
      ('result' in msg || 'error' in msg);
    if (!msg || (msg.jsonrpc !== '2.0' && !hasMethod && !isResponse)) {
      this.observer?.onStdout(line.replace(/\r$/, ''));
      return;
    }

    const entry = hasId && !hasMethod ? this.pending.get(msg.id!) : undefined;
    this.observeMessage('receive', msg, entry?.method, entry?.sessionId);
    if (this.closedError) return;

    if (isResponse) {
      if (!entry) return;
      this.pending.delete(msg.id!);
      if (msg.error !== undefined && msg.error !== null) {
        entry.reject(
          new JsonRpcError(
            typeof msg.error.code === 'number' ? msg.error.code : -32603,
            typeof msg.error.message === 'string'
              ? msg.error.message
              : 'JSON-RPC error',
            msg.error.data,
          ),
        );
      } else {
        entry.resolve(msg.result);
      }
      return;
    }

    if (hasMethod && hasId) {
      const reqId = msg.id!;
      const reqSessionId = extractSessionId(msg.params);
      const handler = this.requestHandlers.get(msg.method!);
      if (!handler) {
        this.safeWrite({
          jsonrpc: '2.0',
          id: reqId,
          error: { code: -32601, message: `Method not found: ${msg.method}` },
        }, msg.method, reqSessionId);
        return;
      }

      Promise.resolve()
        .then(() => {
          if (!this.closedError) return handler(msg.params, reqId);
        })
        .then((result) => {
          if (this.closedError) return;
          this.safeWrite({
            jsonrpc: '2.0',
            id: reqId,
            result: result === undefined ? null : result,
          }, msg.method, reqSessionId);
        })
        .catch((err: unknown) => {
          if (this.closedError) return;
          const code = err instanceof JsonRpcError ? err.code : -32603;
          const message = err instanceof Error ? err.message : String(err);
          this.safeWrite({
            jsonrpc: '2.0',
            id: reqId,
            error: { code, message },
          }, msg.method, reqSessionId);
        });
      return;
    }

    if (hasMethod && !hasId) {
      const handler = this.notificationHandlers.get(msg.method!);
      if (!handler) return;
      try {
        handler(msg.params);
      } catch {
        // Isolate notification handler errors from the transport loop
      }
    }
  }

  private safeWrite(
    msg: RawJsonRpcMessage,
    responseMethod?: string,
    fallbackSessionId?: string,
  ): void {
    try {
      this.writeMessage(msg, responseMethod, fallbackSessionId);
    } catch {
      // Ignore write failures if stream closed mid-flight
    }
  }
}
