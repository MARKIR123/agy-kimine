import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

const REQUEST_TIMEOUT_MS = 10000;
const TOKEN_HEADER = 'x-agy-mascot-token';

const TOOLS = [
  {
    name: 'list_sessions',
    description:
      '列出当前桌宠登记表里的活跃对话（不含大脑自身），返回每个对话的 ID、标题、来源、状态与是否可指挥。',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'read_progress',
    description:
      '读取指定对话的最新状态与最近几条对话记录摘要（只读）。',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: '目标对话 ID',
        },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_send',
    description:
      '提议向一个可指挥（hosted）的对话转发消息；不会立刻发送，需要用户在界面上点击确认后才会送出。',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: '目标 hosted 对话 ID',
        },
        text: {
          type: 'string',
          description: '要转发给该对话的消息内容',
        },
      },
      required: ['id', 'text'],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_new_session',
    description:
      '提议在指定目录新开一个由桌宠托管的对话；不会立刻创建，需要用户在界面上点击确认后才会执行。',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: {
          type: 'string',
          description: '新对话的工作目录绝对路径',
        },
        text: {
          type: 'string',
          description: '发给新对话的第一条指令',
        },
      },
      required: ['cwd', 'text'],
      additionalProperties: false,
    },
  },
];

const ALLOWED_TOOL_NAMES = new Set(TOOLS.map((t) => t.name));

function getConnectionConfig() {
  const rawPort = process.env.AGY_MASCOT_PORT ?? '';
  const port = Number(rawPort);
  const token = process.env.AGY_MASCOT_TOKEN ?? '';
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid or missing AGY_MASCOT_PORT: ${rawPort}`);
  }
  if (!token) {
    throw new Error('Missing AGY_MASCOT_TOKEN');
  }
  return { port, token };
}

async function callBrainEndpoint(name, args) {
  const { port, token } = getConnectionConfig();
  const res = await fetch(`http://127.0.0.1:${port}/brain/${name}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      [TOKEN_HEADER]: token,
    },
    body: JSON.stringify(args && typeof args === 'object' ? args : {}),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  const rawText = await res.text();
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    if (rawText.trim()) {
      try {
        const parsed = JSON.parse(rawText);
        if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
          message = parsed.error;
        } else {
          message = `${message}: ${rawText}`;
        }
      } catch {
        message = `${message}: ${rawText}`;
      }
    }
    return {
      isError: true,
      content: [{ type: 'text', text: message }],
    };
  }

  return {
    content: [{ type: 'text', text: rawText || '{}' }],
  };
}

const server = new Server(
  {
    name: 'pet-tools',
    version: '0.1.0',
  },
  {
    capabilities: {
      tools: {},
    },
  },
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return { tools: TOOLS };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  if (!ALLOWED_TOOL_NAMES.has(name)) {
    return {
      isError: true,
      content: [{ type: 'text', text: `Unknown tool: ${name}` }],
    };
  }

  try {
    return await callBrainEndpoint(name, args ?? {});
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      isError: true,
      content: [{ type: 'text', text: `Failed to reach agy-mascot state server: ${message}` }],
    };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(
    `[pet-tools] fatal: ${err instanceof Error ? err.stack || err.message : String(err)}\n`,
  );
  process.exit(1);
});
