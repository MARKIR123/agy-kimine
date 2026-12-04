import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

const REQUEST_TIMEOUT_MS = 10000;
const TOKEN_HEADER = 'x-agy-mascot-token';

const SESSION_TOOLS = [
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

const MEMORY_TOOLS = [
  {
    name: 'remember',
    description:
      '记下一条长期记忆。kind 可选 about_you（关于用户）、diary（你们之间发生的事）、self（你自己的偏好或事）。',
    inputSchema: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: ['about_you', 'diary', 'self'],
          description: '记忆分类：about_you / diary / self',
        },
        text: {
          type: 'string',
          description: '要记住的一句话内容',
        },
      },
      required: ['kind', 'text'],
      additionalProperties: false,
    },
  },
  {
    name: 'recall',
    description:
      '按关键词或日期范围回忆更早的长期记忆，最多返回 20 条。参数均可省略。',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: '关键词（不区分大小写，可省略）',
        },
        from: {
          type: 'string',
          description: '起始日期 YYYY-MM-DD（含，可省略）',
        },
        to: {
          type: 'string',
          description: '结束日期 YYYY-MM-DD（含，可省略）',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'forget',
    description: '按条目 id 删除一条长期记忆。',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: '要删除的记忆条目 id',
        },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_memory',
    description: '按条目 id 修改一条长期记忆的文字内容。',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: '要修改的记忆条目 id',
        },
        text: {
          type: 'string',
          description: '修改后的内容',
        },
      },
      required: ['id', 'text'],
      additionalProperties: false,
    },
  },
];

const MEMORY_WRITE_TOOLS = new Set(['remember', 'forget', 'update_memory']);

const MOOD_DELTAS = {
  boredom: '无聊',
  curiosity: '好奇',
  energy: '精力',
  affection: '亲近',
};
const PERFORMANCE_TOOLS = new Set(['emote', 'pose', 'move', 'set_mood']);
const ALLOWED_TOOL_NAMES = new Set([
  ...SESSION_TOOLS.map((t) => t.name),
  ...MEMORY_TOOLS.map((t) => t.name),
  ...PERFORMANCE_TOOLS,
]);

function performanceTools({ faces, poses }) {
  const nameSchema = (names) => names.length ? { type: 'string', enum: names } : { type: 'string' };
  return [
    {
      name: 'emote',
      description: `做出一种表情。可用表情：${faces.join('、') || '暂无'}。`,
      inputSchema: {
        type: 'object',
        properties: { face: nameSchema(faces) },
        required: ['face'],
        additionalProperties: false,
      },
    },
    {
      name: 'pose',
      description: `短暂摆出一种姿势。可用姿势：${poses.join('、') || '暂无'}。`,
      inputSchema: {
        type: 'object',
        properties: {
          name: nameSchema(poses),
          ms: { type: 'number', exclusiveMinimum: 0, description: '持续时间（毫秒，可省略）' },
        },
        required: ['name'],
        additionalProperties: false,
      },
    },
    {
      name: 'move',
      description: '沿当前屏幕底边走向指定位置，勿扰时静默跳过。',
      inputSchema: {
        type: 'object',
        properties: { to: { type: 'string', enum: ['home', 'left', 'right', 'toward_cursor'] } },
        required: ['to'],
        additionalProperties: false,
      },
    },
    {
      name: 'set_mood',
      description: '调整情绪。每项可省略，增量在 -30 到 30 之间。',
      inputSchema: {
        type: 'object',
        properties: Object.fromEntries(Object.entries(MOOD_DELTAS).map(([key, description]) => [
          key, { type: 'number', minimum: -30, maximum: 30, description },
        ])),
        additionalProperties: false,
      },
    },
  ];
}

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

function requestBrainEndpoint(name, args) {
  const { port, token } = getConnectionConfig();
  return fetch(`http://127.0.0.1:${port}/brain/${name}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      [TOKEN_HEADER]: token,
    },
    body: JSON.stringify(args && typeof args === 'object' ? args : {}),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
}

async function callBrainEndpoint(name, args) {
  const res = await requestBrainEndpoint(name, args);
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

  if (name === 'perform' || MEMORY_WRITE_TOOLS.has(name)) {
    const result = JSON.parse(rawText);
    if (result.ok === false) {
      return { isError: true, content: [{ type: 'text', text: result.error }] };
    }
  }
  return {
    content: [{ type: 'text', text: rawText || '{}' }],
  };
}

async function getPerformCatalog() {
  try {
    const response = await requestBrainEndpoint('perform_catalog', {});
    if (response.ok) return await response.json();
  } catch {
    // Session tools are still discoverable when the app is starting.
  }
  return { faces: [], poses: [] };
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
  const catalog = await getPerformCatalog();
  return { tools: [...SESSION_TOOLS, ...MEMORY_TOOLS, ...performanceTools(catalog)] };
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
    if (PERFORMANCE_TOOLS.has(name)) {
      const action = name === 'set_mood'
        ? { kind: name, delta: args ?? {} }
        : { ...args, kind: name };
      return await callBrainEndpoint('perform', action);
    }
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
