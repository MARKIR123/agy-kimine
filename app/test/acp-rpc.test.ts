import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { JsonRpcPeer } from '../src/main/acp/rpc.js';

function createPipePair() {
  const clientToServer = new PassThrough();
  const serverToClient = new PassThrough();
  return {
    clientToServer,
    serverToClient,
    peer: new JsonRpcPeer(clientToServer, serverToClient),
  };
}

function collectLines(stream: PassThrough): string[] {
  const lines: string[] = [];
  let buf = '';
  stream.on('data', (chunk: Buffer) => {
    buf += chunk.toString('utf8');
    let idx: number;
    while ((idx = buf.indexOf('\n')) !== -1) {
      lines.push(buf.slice(0, idx));
      buf = buf.slice(idx + 1);
    }
  });
  return lines;
}

describe('JsonRpcPeer', () => {
  it('pairs outgoing requests and responses by id even out of order', async () => {
    const { clientToServer, serverToClient, peer } = createPipePair();
    const sent = collectLines(clientToServer);

    const p1 = peer.request<{ val: string }>('first', { n: 1 });
    const p2 = peer.request<{ val: string }>('second', { n: 2 });

    expect(sent).toHaveLength(2);
    const req1 = JSON.parse(sent[0]);
    const req2 = JSON.parse(sent[1]);
    expect(req1.method).toBe('first');
    expect(req2.method).toBe('second');
    expect(req1.id).not.toBe(req2.id);

    // Respond to req2 before req1.
    serverToClient.write(
      JSON.stringify({ jsonrpc: '2.0', id: req2.id, result: { val: 'two' } }) + '\n',
    );
    serverToClient.write(
      JSON.stringify({ jsonrpc: '2.0', id: req1.id, result: { val: 'one' } }) + '\n',
    );

    await expect(p1).resolves.toEqual({ val: 'one' });
    await expect(p2).resolves.toEqual({ val: 'two' });
  });

  it('rejects request when peer responds with a JSON-RPC error', async () => {
    const { clientToServer, serverToClient, peer } = createPipePair();
    const sent = collectLines(clientToServer);

    const p = peer.request('session/load', { sessionId: 'bad' });
    const req = JSON.parse(sent[0]);

    serverToClient.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: req.id,
        error: { code: -32002, message: 'Session not found' },
      }) + '\n',
    );

    await expect(p).rejects.toThrow('Session not found');
  });

  it('dispatches incoming peer requests to onRequest and writes back the return value', async () => {
    const { clientToServer, serverToClient, peer } = createPipePair();
    const sent = collectLines(clientToServer);

    peer.onRequest('session/request_permission', async (params) => {
      const p = params as { sessionId: string };
      return { outcome: { outcome: 'selected', optionId: `ok-${p.sessionId}` } };
    });

    serverToClient.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 'srv-42',
        method: 'session/request_permission',
        params: { sessionId: 's1' },
      }) + '\n',
    );

    await new Promise((r) => setTimeout(r, 20));
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0])).toEqual({
      jsonrpc: '2.0',
      id: 'srv-42',
      result: { outcome: { outcome: 'selected', optionId: 'ok-s1' } },
    });
  });

  it('handles notifications and UTF-8 messages split across chunks', async () => {
    const { clientToServer, serverToClient, peer } = createPipePair();
    const sent = collectLines(clientToServer);
    const received: unknown[] = [];

    peer.onNotification('session/update', (params) => {
      received.push(params);
    });

    peer.notify('ping', { ok: true });
    expect(JSON.parse(sent[0])).toEqual({
      jsonrpc: '2.0',
      method: 'ping',
      params: { ok: true },
    });

    const payload = Buffer.from(
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'session/update',
        params: { text: '氖猫喵喵喵' },
      }) + '\n',
      'utf8',
    );
    // Split right in the middle of a multi-byte UTF-8 character.
    const splitAt = payload.indexOf(Buffer.from('氖', 'utf8')) + 1;
    serverToClient.write(payload.subarray(0, splitAt));
    serverToClient.write(payload.subarray(splitAt));

    expect(received).toEqual([{ text: '氖猫喵喵喵' }]);
  });

  it('rejects all pending requests with the given reason on close()', async () => {
    const { peer } = createPipePair();

    const p1 = peer.request('slow/a', {});
    const p2 = peer.request('slow/b', {});

    const reason = new Error('process crashed');
    peer.close(reason);

    await expect(p1).rejects.toBe(reason);
    await expect(p2).rejects.toBe(reason);
    await expect(peer.request('after/close', {})).rejects.toBe(reason);
  });
});
