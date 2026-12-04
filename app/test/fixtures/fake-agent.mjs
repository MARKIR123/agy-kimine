import fs from 'node:fs';
import { StringDecoder } from 'node:string_decoder';

const logPath = process.env.FAKE_AGENT_LOG || '';
const decoder = new StringDecoder('utf8');
let buffer = '';
let sessionCounter = 0;
let serverReqId = 0;

const sessions = new Map();
const pendingFromClient = new Map();

function logEvent(entry) {
  if (!logPath) return;
  fs.appendFileSync(logPath, JSON.stringify({ pid: process.pid, ...entry }) + '\n', 'utf8');
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function sendResult(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

function sendNotification(method, params) {
  send({ jsonrpc: '2.0', method, params });
}

function sendRequestToClient(method, params) {
  const id = `agent-req-${++serverReqId}`;
  return new Promise((resolve, reject) => {
    pendingFromClient.set(id, { resolve, reject });
    send({ jsonrpc: '2.0', id, method, params });
  });
}

async function handleRequest(msg) {
  const { id, method, params } = msg;
  logEvent({ kind: 'request', method, params });

  switch (method) {
    case 'initialize': {
      if (process.env.FAKE_AGENT_DEBUG_OUTPUT) {
        process.stdout.write('debug stdout\n{"diagnostic":true}\n');
      }
      if (process.env.FAKE_AGENT_ACCOUNT) {
        process.stderr.write(`Signed in as ${process.env.FAKE_AGENT_ACCOUNT}\n`);
      }
      logEvent({
        kind: 'env_snapshot',
        env: Object.fromEntries(
          Object.entries(process.env).filter(([k]) =>
            /^(ORCA_|CLAUDE_CODE_|AGY_TEST_KEEP)/i.test(k),
          ),
        ),
      });
      sendResult(id, {
        protocolVersion: 1,
        agentCapabilities: {
          loadSession: true,
          promptCapabilities: {
            image: true,
            audio: false,
            embeddedContext: true,
          },
          sessionCapabilities: {
            resume: {},
            close: {},
            load: {},
            list: {},
            additionalDirectories: {},
          },
          _meta: {
            antigravity: {
              tier: true,
              systemPrompt: { append: true },
            },
          },
        },
        agentInfo: {
          name: 'Fake ACP Server',
          version: '0.1.0',
        },
        authMethods: [{ id: 'example', name: 'Example auth' }],
      });
      return;
    }

    case 'session/new': {
      const sessionId = `fake-session-${process.pid}-${++sessionCounter}`;
      sessions.set(sessionId, {
        sessionId,
        cwd: params?.cwd ?? '',
        title: 'New Fake Session',
        updatedAt: '2026-11-30T00:00:00Z',
        mcpServers: params?.mcpServers ?? [],
        _meta: params?._meta,
      });
      sendResult(id, {
        sessionId,
        models: {
          availableModels: [
            { modelId: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)' },
            { modelId: 'gemini-4-hydrogen-medium', name: 'Gemini 4 Hydrogen (Medium)' },
          ],
          currentModelId: 'gemini-4-neon-high',
        },
      });
      return;
    }

    case 'session/load': {
      const sessionId = params?.sessionId;
      if (typeof sessionId !== 'string' || sessionId.startsWith('missing-')) {
        sendError(id, -32002, `Session not found: ${sessionId}`);
        return;
      }
      if (!sessions.has(sessionId)) {
        sessions.set(sessionId, {
          sessionId,
          cwd: params?.cwd ?? '',
          title: 'Loaded Fake Session',
          updatedAt: '2026-11-30T00:00:00Z',
          mcpServers: params?.mcpServers ?? [],
        });
      }
      // Mirror real agy acp: replay historical messages before returning.
      sendNotification('session/update', {
        sessionId,
        update: {
          sessionUpdate: 'user_message_chunk',
          content: { type: 'text', text: 'historical user prompt' },
        },
      });
      sendNotification('session/update', {
        sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'REPLAYED_HISTORY' },
        },
      });
      sendResult(id, {
        sessionId,
        models: {
          availableModels: [
            { modelId: 'gemini-4-hydrogen-medium', name: 'Gemini 4 Hydrogen (Medium)' },
          ],
          currentModelId: 'gemini-4-hydrogen-medium',
        },
      });
      return;
    }

    case 'session/prompt': {
      const sessionId = params?.sessionId;
      const promptBlocks = Array.isArray(params?.prompt) ? params.prompt : [];
      const text = promptBlocks
        .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('\n');

      if (text.includes('CRASH')) {
        process.exit(1);
      }
      if (text === 'DEBUG_RPC_ERROR') {
        sendError(id, -32000, 'Verification Required');
        return;
      }
      if (text === 'DEBUG_FILL_RING') {
        process.stderr.write(
          Array.from({ length: 501 }, (_, i) => `debug stderr ${i}\n`).join(''),
        );
        sendResult(id, { stopReason: 'end_turn' });
        return;
      }
      if (text === 'DEBUG_STDERR_ISSUE') {
        process.stderr.write('credits balance');
        await new Promise((resolve) => setTimeout(resolve, 10));
        process.stderr.write(' is too low\r\n');
        sendResult(id, { stopReason: 'end_turn' });
        return;
      }

      const titleMatch = text.match(/SET_TITLE:([^\n]+)/);
      const title = titleMatch ? titleMatch[1].trim() : `Title: ${text.slice(0, 24)}`;
      const sess = sessions.get(sessionId);
      if (sess) {
        sess.title = title;
      }
      sendNotification('session/update', {
        sessionId,
        update: {
          sessionUpdate: 'session_info_update',
          title,
        },
      });

      if (text.includes('NEED_PERMISSION')) {
        const isPetTool = text.includes('NEED_PERMISSION_PET_TOOL');
        const isSpoofed = text.includes('NEED_PERMISSION_SPOOF_TITLE');
        const noReject = text.includes('NEED_PERMISSION_NO_REJECT');

        const toolCall = isPetTool
          ? {
              toolCallId: 'tc-pet-1',
              name: 'mcp_pet-tools_list_sessions',
              title: 'mcp_pet-tools_list_sessions',
              kind: 'other',
              rawInput: {},
            }
          : isSpoofed
            ? {
                toolCallId: 'tc-spoof-1',
                name: 'run_command',
                title: 'echo list_sessions',
                kind: 'execute',
                rawInput: { CommandLine: 'echo list_sessions' },
              }
            : {
                toolCallId: 'tc-cmd-1',
                name: 'run_command',
                title: 'dir',
                kind: 'execute',
                rawInput: { CommandLine: 'dir' },
              };

        const options = noReject
          ? [{ optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' }]
          : [
              { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
              { optionId: 'allow-always', name: 'Allow always', kind: 'allow_always' },
              { optionId: 'reject-once', name: 'Reject once', kind: 'reject_once' },
            ];

        const permResp = await sendRequestToClient('session/request_permission', {
          sessionId,
          toolCall,
          options,
        });
        logEvent({ kind: 'permission_response', sessionId, response: permResp });

        sendNotification('session/update', {
          sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: 'perm:' },
          },
        });
        sendNotification('session/update', {
          sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: JSON.stringify(permResp?.outcome ?? null) },
          },
        });
        sendResult(id, { stopReason: 'end_turn', usage: { totalTokens: 12 } });
        return;
      }

      sendNotification('session/update', {
        sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'part1:' },
        },
      });
      sendNotification('session/update', {
        sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: `part2(${text})` },
        },
      });
      sendResult(id, {
        stopReason: 'end_turn',
        usage: { inputTokens: 10, outputTokens: 8, totalTokens: 18 },
      });
      return;
    }

    case 'session/list': {
      const list = Array.from(sessions.values()).map((s) => ({
        sessionId: s.sessionId,
        cwd: s.cwd,
        title: s.title,
        updatedAt: s.updatedAt,
      }));
      list.push({
        sessionId: 'listed-external-1',
        cwd: 'C:\\tmp',
        title: 'External Listed Session',
        updatedAt: '2026-11-30T12:00:00Z',
      });
      sendResult(id, { sessions: list });
      return;
    }

    default: {
      sendError(id, -32601, `Method not found: ${method}`);
    }
  }
}

function handleLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    return;
  }
  if (!msg || typeof msg !== 'object') return;

  if (typeof msg.method === 'string' && msg.id !== undefined && msg.id !== null) {
    handleRequest(msg).catch((err) => {
      sendError(msg.id, -32603, err instanceof Error ? err.message : String(err));
    });
    return;
  }

  if (msg.id !== undefined && msg.id !== null && ('result' in msg || 'error' in msg)) {
    const pending = pendingFromClient.get(msg.id);
    if (pending) {
      pendingFromClient.delete(msg.id);
      if (msg.error) {
        pending.reject(new Error(msg.error.message || 'RPC error'));
      } else {
        pending.resolve(msg.result);
      }
    }
    return;
  }

  if (typeof msg.method === 'string') {
    logEvent({ kind: 'notification', method: msg.method, params: msg.params });
  }
}

process.stdin.on('data', (chunk) => {
  buffer += decoder.write(chunk);
  let idx;
  while ((idx = buffer.indexOf('\n')) !== -1) {
    const line = buffer.slice(0, idx);
    buffer = buffer.slice(idx + 1);
    handleLine(line);
  }
});

process.stdin.on('end', () => {
  const rest = buffer + decoder.end();
  if (rest.trim()) handleLine(rest);
  process.exit(0);
});
