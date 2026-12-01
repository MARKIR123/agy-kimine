# 氖猫桌宠程序 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 做出第一版氖猫桌宠程序：Antigravity 插件把所有对话的状态实时送到一个透明置顶的 Electron 桌宠，大氖猫当总管、小氖猫代表对话，能撸猫、能看进度、能通过 ACP 新开和指挥她自己的对话。

**Architecture:** `plugin/` 是 Antigravity 插件，六个钩子都调用 `hook-bridge.mjs`，把精简事件 POST 给桌宠主进程的本机状态服务，并立刻回复。`app/` 是 Electron 程序：主进程里有状态服务、对话登记表、对话记录读取器、ACP 管理器（一个 `agy acp` 子进程）和大脑的工具处理；渲染进程负责画精灵和界面。大脑的工具通过一个 stdio MCP 脚本提供，这个脚本由 `agy` 启动，再经本机 HTTP 回到主进程。美术素材用图集 PNG + JSON，本计划用临时素材，正式美术见 `2026-11-30-neon-cat-art.md`。

**Tech Stack:** Node.js 24（本机 v24.21.0）、TypeScript 5、Electron（当前稳定版）、electron-vite、Vitest、`@modelcontextprotocol/sdk`（MCP stdio 服务）。ACP 客户端手写（换行分隔的 JSON-RPC，实验已验证协议形状），不引入 ACP SDK。

**Spec:** `docs/superpowers/specs/2026-11-30-neon-cat-pet-design.md`

## Global Constraints

- 只做 Windows（Windows 10 也必须能用；`--mode auto` 沙箱在本机不可用，不能依赖）。
- 钩子必须秒回：桌宠没开、端口不通、令牌错误时，`hook-bridge.mjs` 也要在 500 毫秒内输出正确回复并退出 0。HTTP 超时 300 毫秒。
- 钩子回复：`PreToolUse` → `{"decision":"allow"}`；`Stop` → `{"decision":"stop"}`；其他 → `{}`。绝不返回 `auto_approve`、`deny`、`continue`（第一版不改变 Antigravity 的任何行为）。
- **唯一例外（2026-12-01，冒烟测试发现用户的 turbo 模式下工具不经过 `session/request_permission` 就直接执行，ACP 层的拒绝挡不住大脑）**：当 `PreToolUse` 的 `conversationId` 等于 `~/.agy-mascot/brain.json` 里记录的大脑对话 ID 时，除 pet-tools 自己的四个工具外一律返回 `{"decision":"deny","reason":"氖猫的大脑只能用桌宠工具"}`。其他所有对话仍然只返回 `allow`。
- 状态服务只绑定 `127.0.0.1`，每个请求都校验令牌。
- 桌宠绝不对 `desktop` 和 `external-cli` 来源的对话调用 `session/load`、`session/resume`、`session/prompt`。
- 不修改 Antigravity 安装文件，不读它的私有数据库。允许只读解析钩子给出的 `transcriptPath`。
- 不复制 Wlaeg/antigravity-pet、jarfajar2314/antigravity-agent-pet、obsidian-prism 的代码（只借思路）。
- 数值（第 11 节）：大氖猫默认 2 倍显示（可调 1–4）；「可能在等你」阈值 30000 毫秒（用户用 turbo 模式，见 notes/2026-11-30-hook-facts.md）；小氖猫最多显示 6 只；已读的完成/待机 10 分钟后退场；呼吸每帧 650 毫秒；大脑默认模型 `gemini-4-hydrogen-medium`。
- 界面文字用中文；代码标识符、提交信息用英文。
- 和 Orca 并存：不改动 `~/.gemini/config/hooks.json` 里的 `orca-status`。

## Review Focus

1. 桌宠没开或卡死时，Antigravity 的任何对话都不能变慢 → Task 1 测试：端口不通时 bridge 500 毫秒内回复。
2. 事件丢失或乱序（工具被取消、没有 `PostToolUse`、没有 `Stop`）不能让小氖猫永远卡在「干活中」 → Task 3 测试：新的 `PreInvocation`/`Stop` 清掉悬空工具；30 分钟没有事件转为待机。
3. 对话记录文件不存在、半行 JSON、几百 MB → Task 4 测试：返回空或部分结果，不抛错，只读尾部。
4. `agy acp` 进程中途崩溃或没登录 → Task 5 测试：进行中的请求以错误结束，相关 `hosted` 对话标记为出错，下次使用时重启进程。
5. 换显示器或分辨率后，桌宠位置跑到屏幕外 → Task 7 测试：恢复位置时夹回可见显示区域。

## File Structure

```
plugin/
  plugin.json                     插件清单（name: agy-mascot）
  hooks.json                      六个事件 → node scripts/hook-bridge.mjs <Event>
  scripts/hook-bridge.mjs         读 stdin → 精简 → POST → 打印回复
  scripts/bridge-core.mjs         纯函数：toBridgeEvent / hookReply / toolLabel（可测）
app/
  package.json, tsconfig.json, electron.vite.config.ts, vitest.config.ts
  src/shared/types.ts             BridgeEvent、SessionView、PetState 等共享类型
  src/shared/config.ts            常量（端口默认值、阈值、路径）
  src/main/index.ts               Electron 入口，组装各模块
  src/main/server-info.ts         写/读 ~/.agy-mascot/server.json
  src/main/state-server.ts        本机 HTTP 服务
  src/main/registry.ts            对话登记表 + 状态机（纯逻辑）
  src/main/transcript.ts          对话记录尾部读取（容错）
  src/main/acp/rpc.ts             换行 JSON-RPC 客户端
  src/main/acp/manager.ts         AcpManager：进程、会话、权限、大脑
  src/main/brain/tools.ts         大脑工具处理 + 提议队列
  src/main/brain/persona.ts       人设文本（由 Gemini 写）
  src/main/window.ts              透明窗口、点穿、托盘、位置保存
  src/preload/index.ts            contextBridge 暴露 PetApi
  src/renderer/index.html, main.ts
  src/renderer/sprites/atlas.ts   图集格式 + SpritePlayer
  src/renderer/sprites/placeholder/  临时素材（big.png/json, mini.png/json）
  src/renderer/stage/layout.ts    小氖猫排位
  src/renderer/stage/bigcat.ts    大氖猫行为状态机（撸猫、反应队列、待机变化）
  src/renderer/stage/minicat.ts   小氖猫行为
  src/renderer/ui/*.ts            卡片、气泡、控制栏、托盘、输入框
  mcp/pet-tools.mjs               stdio MCP 服务，由 agy 启动
  test/**                         Vitest 测试，按模块对应
  test/fixtures/fake-agent.mjs    假的 ACP 服务，用于测试 AcpManager
```

## Shared Interfaces（多个任务共用，Task 1 和 Task 3 定义）

```ts
// app/src/shared/types.ts
export type HookEventName = 'SessionStart'|'PreToolUse'|'PostToolUse'|'PreInvocation'|'PostInvocation'|'Stop';
export interface BridgeEvent {
  ev: HookEventName; conversationId: string; t: number;          // t = Date.now() at bridge
  store: 'desktop'|'cli'|'unknown';                               // from artifactDirectoryPath
  transcriptPath?: string; lastUserInput?: string;                // lastUserInput 截断到 200 字
  tool?: { id: string; name: string; label: string };             // label 由 toolLabel() 生成，≤ 60 字
  error?: string; terminationReason?: string; fullyIdle?: boolean;
}
export type SessionSource = 'brain'|'hosted'|'external-cli'|'desktop';
export type SessionStatus = 'thinking'|'working'|'maybe-waiting'|'waiting'|'done'|'error'|'idle';
export interface SessionView {
  id: string; source: SessionSource; title: string; status: SessionStatus;
  label: string; startedAt: number; updatedAt: number; unread: boolean;
  commandable: boolean;                                           // source === 'hosted'
  permission?: { requestId: string|number; toolName: string; summary: string; options: {optionId: string; kind: string; name: string}[] };
}
```

---

### Task 1: 插件和钩子桥（含桌面端钩子实测）

**Files:**
- Create: `plugin/plugin.json`, `plugin/hooks.json`, `plugin/scripts/hook-bridge.mjs`, `plugin/scripts/bridge-core.mjs`
- Create: `app/package.json`, `app/tsconfig.json`, `app/vitest.config.ts`, `app/src/shared/types.ts`, `app/src/shared/config.ts`
- Test: `app/test/bridge-core.test.ts`, `app/test/hook-bridge.test.ts`

**Interfaces:**
- Produces: `toBridgeEvent(ev: string, payload: object, now: number): BridgeEvent | null`；`hookReply(ev: string): object`；`toolLabel(name: string, args: object): string`（均在 `bridge-core.mjs`，ESM，零依赖）。
- Produces: `server.json` 格式 `{ "port": number, "token": string, "pid": number }`，路径 `path.join(os.homedir(), '.agy-mascot', 'server.json')`。Bridge 读取它，POST `http://127.0.0.1:<port>/hook`，头 `x-agy-mascot-token: <token>`，正文是 `BridgeEvent`。
- Produces: `config.ts` 导出 `DEFAULT_PORT = 47900`、`MAYBE_WAITING_MS = 30000`、`MINI_RETIRE_MS = 600000`、`MAX_MINIS = 6`、`BREATH_MS = 650`、`STALE_MS = 1800000`、`BRAIN_MODEL = 'gemini-4-hydrogen-medium'`、`APPROVAL_TOOLS = ['run_command']`。

- [ ] **Step 1: 写失败测试 `bridge-core.test.ts`**
  - `toBridgeEvent('PostToolUse', {conversationId:'c1', artifactDirectoryPath:'C:\\Users\\x\\.gemini\\antigravity\\brain\\c1', toolCall:{id:'t1',name:'read_file',args:{Path:'C:\\a\\b\\server.mjs'}}}, 5)` → `store==='desktop'`，`tool.label==='读 server.mjs'`，`t===5`。
  - `artifactDirectoryPath` 含 `\\.gemini\\antigravity-cli\\` → `store==='cli'`；都不含 → `'unknown'`。
  - 没有 `conversationId` → `null`。
  - `lastUserInput` 长 500 字 → 截断到 200。
  - `toolLabel('run_command', {CommandLine:'npm test -- --watch=false 很长很长……'})` 以 `运行 ` 开头且总长 ≤ 60；`search_web` → `搜索 <query>`；未知工具 → 工具名本身。
  - `hookReply('PreToolUse')` 深等于 `{decision:'allow'}`；`hookReply('Stop')` 深等于 `{decision:'stop'}`；其余 `{}`。
- [ ] **Step 2: 运行 `cd app && npx vitest run test/bridge-core.test.ts`，预期 FAIL（模块不存在）**
- [ ] **Step 3: 实现 `plugin/scripts/bridge-core.mjs`**。工具参数的键名以实测为准（实验见到 `read_file` 用 `Path`）；实现时先看一份真实 `transcript_full.jsonl` 或钩子输入确认 `run_command`、`search_web`、`write_to_file` 等的参数名。
- [ ] **Step 4: 写失败测试 `hook-bridge.test.ts`**：用 `child_process.spawn('node', ['plugin/scripts/hook-bridge.mjs','PreToolUse'])` 写入 stdin JSON：
  - 设 `HOME`/`USERPROFILE` 指向一个临时目录且没有 `server.json` → stdout 是 `{"decision":"allow"}`，退出码 0，耗时 < 500 毫秒。
  - `server.json` 指向一个不监听的端口 → 同上。
  - `server.json` 指向一个测试内起的 HTTP 服务 → 服务收到一个 `BridgeEvent`，头里带令牌。
  - stdin 是垃圾 → 仍输出正确回复、退出 0。
- [ ] **Step 5: 实现 `hook-bridge.mjs`**：读完 stdin（另设 1 秒兜底，只结束一次），`toBridgeEvent`，有 `server.json` 就 `fetch` 加 `AbortSignal.timeout(300)`，吞掉所有错误，最后打印 `hookReply`。`hooks.json` 的命令写 `node scripts/hook-bridge.mjs <Event>`（实测：钩子运行时当前目录就是插件安装目录，并有 `PLUGIN_ROOT` 环境变量）；`PreToolUse`、`PostToolUse` 用 `matcher: "*"`；`timeout` 都设 5。
- [ ] **Step 6: 运行两个测试文件，预期 PASS；运行 `agy plugin validate plugin`，预期 `Validation passed`**
- [ ] **Step 7: 桌面端实测（由协调者在用户同意后执行，工人不要自行安装插件）**：用一个只把收到的 `BridgeEvent` 追加到文件的临时服务代替桌宠，`agy plugin install plugin`，让用户在 Antigravity 桌面端开一个对话做一件需要运行命令的事，确认：(a) 桌面端对话收到 `Stop`，记录 `fullyIdle`、`terminationReason` 的实际值；(b) 收到 `PreToolUse`；(c) 等待批准期间只有 `PreToolUse` 没有 `PostToolUse`；(d) Orca 的钩子照常工作，对话行为没有变化。结果写进 `docs/superpowers/notes/2026-11-30-hook-facts.md`。如果 (a) 不成立，在 Task 3 里启用设计文档第 11 节的降级方案。
- [ ] **Step 8: Commit** `feat(plugin): hook bridge for agy-mascot`

### Task 2: 状态服务

**Files:**
- Create: `app/src/main/server-info.ts`, `app/src/main/state-server.ts`
- Test: `app/test/state-server.test.ts`

**Interfaces:**
- Consumes: `BridgeEvent`、`DEFAULT_PORT`（Task 1）。
- Produces: `startStateServer(opts: { port?: number; onHook(e: BridgeEvent): void; brain: BrainHttpHandlers }): Promise<{ port: number; token: string; close(): Promise<void> }>`。端口被占用时依次试 `DEFAULT_PORT+1 … +9`。令牌 `crypto.randomBytes(24).toString('hex')`。启动后调用 `writeServerInfo({port, token, pid})`，`close()` 时删除该文件（只在 pid 匹配时删）。
- Produces: `BrainHttpHandlers = { listSessions(): SessionView[]; readProgress(id: string): Promise<ProgressView>; proposeSend(id: string, text: string): Proposal; proposeNewSession(cwd: string, text: string): Proposal }`，路由 `POST /brain/<name>`，JSON 进 JSON 出。类型定义放 `shared/types.ts`：`ProgressView = { id; title; status; recent: { role: 'user'|'agent'|'tool'; text: string }[] }`，`Proposal = { id: string; kind: 'send'|'new'; targetId?: string; cwd?: string; text: string; state: 'pending' }`。

- [ ] **Step 1: 写失败测试**：没带令牌 POST `/hook` → 401 且 `onHook` 未调用；带令牌 → 204 且收到事件；监听地址是 `127.0.0.1`；端口占用时换到下一个；`/brain/list_sessions` 返回处理函数的结果；请求体超过 64 KB → 413；`close()` 后 `server.json` 不存在。
- [ ] **Step 2: 运行，预期 FAIL**
- [ ] **Step 3: 用 `node:http` 实现**（不引入 express）
- [ ] **Step 4: 运行，预期 PASS**
- [ ] **Step 5: Commit** `feat(app): local state server`

### Task 3: 对话登记表和状态机

**Files:**
- Create: `app/src/main/registry.ts`
- Test: `app/test/registry.test.ts`

**Interfaces:**
- Consumes: `BridgeEvent`、`SessionView`、config 常量。
- Produces: `class SessionRegistry` —
  - `applyHook(e: BridgeEvent): void`
  - `registerHosted(id: string, source: 'hosted'|'brain', title?: string): void`
  - `setTitle(id: string, title: string): void`
  - `setPermission(id: string, p: SessionView['permission'] | undefined): void`（有值 → `waiting`；清除 → `working`）
  - `markError(id: string, message: string): void`
  - `markRead(id: string): void`
  - `tick(now: number): void`
  - `visible(): { shown: SessionView[]; overflow: number }`（排除 `brain`，最多 `MAX_MINIS` 只，按到达顺序）
  - `aggregate(): SessionStatus`（按 等你 > 出错 > 完成未读 > 干活/思考 > 待机）
  - `get(id): SessionView | undefined`；`on('change', (views: SessionView[]) => void)`

- [ ] **Step 1: 写失败测试**（每条一个 `it`，时间都通过参数注入）：
  - 首次见到 `store:'desktop'` 的事件 → 新增 `source:'desktop'`、`commandable:false`。`store:'cli'` 且没被 `registerHosted` → `external-cli`；先 `registerHosted('h1','hosted')` 再收到 h1 的事件 → 仍是 `hosted`。
  - `PreInvocation` → `thinking`；`PreToolUse(run_command)` → `working`、`label` 为工具标签；之后过 30000 毫秒 `tick` 仍无对应 `PostToolUse` → `maybe-waiting`；工具不在 `APPROVAL_TOOLS` 里 → 仍是 `working`；收到 `PostToolUse` → 回到 `working`。
  - `Stop` 且 `fullyIdle:true`、没有 `error` → `done` 且 `unread:true`；带 `error` → `error`；`markRead` → `idle`。
  - Review Focus 2：`PreToolUse` 后没有 `PostToolUse` 就来了 `Stop` → `done`，悬空工具清掉；任何状态 30 分钟（`STALE_MS`）没有事件 → `idle`。
  - 已读的 `done`/`idle` 持续 `MINI_RETIRE_MS` → 从 `visible().shown` 中移除；未读的不移除。
  - 8 个活跃对话 → `shown.length===6`、`overflow===2`；`brain` 永远不在 `shown` 里。
  - `aggregate()`：同时有 `waiting` 和 `error` → `waiting`；有 `error` 和未读 `done` → `error`。
  - 降级开关：`new SessionRegistry({ desktopStopFallbackMs: 15000 })` 时，`desktop` 对话在 `PostInvocation` 后 15 秒没有新事件 → `done`（默认 `undefined` 不启用；Task 1 Step 7 若证实桌面端没有 `Stop` 就在 `main/index.ts` 里打开）。
- [ ] **Step 2: 运行，预期 FAIL**
- [ ] **Step 3: 实现**（纯逻辑，不碰文件和网络）
- [ ] **Step 4: 运行，预期 PASS**
- [ ] **Step 5: Commit** `feat(app): session registry and status machine`

### Task 4: 对话记录读取

**Files:**
- Create: `app/src/main/transcript.ts`
- Test: `app/test/transcript.test.ts`, `app/test/fixtures/transcript-*.jsonl`

**Interfaces:**
- Produces: `readTranscriptTail(path: string, opts?: { maxBytes?: number; maxItems?: number }): Promise<{ role: 'user'|'agent'|'tool'; text: string }[]>`，默认 `maxBytes = 262144`、`maxItems = 8`，每条 `text` 截断到 300 字。

- [ ] **Step 1: 先看真实格式**：读一份真实的 `~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript_full.jsonl`（只读），据此做 3 个脱敏的小样例放进 fixtures，并在测试文件顶部注释写明字段映射。
- [ ] **Step 2: 写失败测试**：正常文件 → 最后 N 条，顺序正确、角色正确；文件不存在 → `[]`；首行是被截断的半行 → 跳过；300 MB 的稀疏文件（`fs.truncate` 造）→ 只读尾部，200 毫秒内返回；无法识别的行 → 跳过，不抛错。
- [ ] **Step 3: 运行，预期 FAIL**
- [ ] **Step 4: 实现**（`fs.open` + 从文件尾读 `maxBytes`，丢掉第一行残片，逐行 `JSON.parse` 包在 try 里）
- [ ] **Step 5: 运行，预期 PASS**
- [ ] **Step 6: Commit** `feat(app): defensive transcript tail reader`

### Task 5: ACP 客户端和管理器

**Files:**
- Create: `app/src/main/acp/rpc.ts`, `app/src/main/acp/manager.ts`
- Test: `app/test/acp-rpc.test.ts`, `app/test/acp-manager.test.ts`, `app/test/fixtures/fake-agent.mjs`

**Interfaces:**
- Consumes: `SessionRegistry`（`registerHosted`、`setTitle`、`setPermission`、`markError`）。
- Produces: `class JsonRpcPeer { constructor(stdin: Writable, stdout: Readable); request<T>(method: string, params: unknown): Promise<T>; notify(method, params): void; onRequest(method, handler: (params) => Promise<unknown>|unknown): void; onNotification(method, handler): void; close(reason: Error): void }`。
- Produces: `class AcpManager` —
  - `constructor(opts: { command?: string /* 默认 'agy' */; args?: string[] /* 默认 ['acp'] */; registry: SessionRegistry; mcpServer: { command: string; args: string[]; env: Record<string,string> } })`
  - `ensureBrain(persona: string): Promise<string>`（首次 `session/new`，id 存到 `~/.agy-mascot/brain.json`，之后 `session/load`；在独立的空目录 `~/.agy-mascot/brain-cwd/` 下；带 `mcpServers` 指向 pet-tools；把 persona 作为追加系统提示词）
  - `newHosted(cwd: string, text: string): Promise<string>`
  - `send(id: string, text: string): Promise<void>`（id 必须是 `hosted` 或 `brain`，否则抛 `NotCommandableError`）
  - `askBrain(text: string, onChunk: (s: string) => void): Promise<void>`
  - `answerPermission(id: string, optionId: string | null): void`（`null` = 取消）
  - `listAll(): Promise<{ sessionId: string; title?: string; updatedAt?: string }[]>`（只用来补标题）
  - `dispose(): void`

- [ ] **Step 1: 写 `fake-agent.mjs`**：读换行 JSON-RPC，支持 `initialize`（返回实验里看到的能力形状）、`session/new`、`session/load`、`session/prompt`（发两个 `agent_message_chunk` 后返回 `end_turn`；提示词含 `NEED_PERMISSION` 时先发 `session/request_permission` 并等回复；含 `CRASH` 时 `process.exit(1)`）、`session/list`。
- [ ] **Step 2: 写失败测试**：
  - rpc：请求和响应按 id 配对；对端的请求触发 `onRequest`，处理函数的返回值作为结果回给对端；`close` 让所有挂起的请求以错误结束。
  - manager：`newHosted` 调用 `registerHosted(id,'hosted')` 并发出提示词；`agent_message_chunk` 拼成回复；`session_info_update` 调用 `setTitle`。
  - 权限：`NEED_PERMISSION` → `setPermission(id, {...options})`；`answerPermission(id,'allow-once')` → 假 agent 收到 `{outcome:{outcome:'selected',optionId:'allow-once'}}`，`setPermission(id, undefined)`。
  - 大脑隔离：`brain` 对话的权限请求自动回复为拒绝类选项（`kind` 含 `reject`，没有就 `cancelled`），不调用 `setPermission`，但请求的工具名是 pet-tools 的工具时放行。
  - `send('some-desktop-id', …)` 抛 `NotCommandableError`，并且假 agent 没有收到任何 `session/*` 调用。
  - Review Focus 4：`CRASH` → 挂起的 `send` 被拒绝，该 `hosted` 对话被 `markError`；之后再 `send` 会重新拉起进程并 `session/load` 后成功。
- [ ] **Step 3: 运行，预期 FAIL**
- [ ] **Step 4: 实现**。进程用 `spawn(command, args, { shell: true, windowsHide: true })`。追加系统提示词在 `session/new` 的 `_meta.antigravity.systemPrompt.append` 里传（能力声明里的字段；如果真 agy 不接受，在 Step 6 的冒烟测试里调整，并把实际有效的形状写进 `hook-facts.md`）。
- [ ] **Step 5: 运行，预期 PASS**
- [ ] **Step 6: 冒烟（真 agy，协调者执行）**：写 `app/scripts/acp-smoke.ts`，新建一个 hosted 对话发「回复 PONG」，收到 PONG；确认追加系统提示词生效（让人设要求回复里带「喵」）。结束后用 `agy conversations clean` 删除测试对话。
- [ ] **Step 7: Commit** `feat(app): ACP client and manager`

### Task 6: 大脑的工具和提议

**Files:**
- Create: `app/src/main/brain/tools.ts`, `app/src/main/brain/persona.ts`, `app/mcp/pet-tools.mjs`
- Test: `app/test/brain-tools.test.ts`, `app/test/pet-tools.test.ts`

**Interfaces:**
- Consumes: `SessionRegistry`、`readTranscriptTail`、`AcpManager`、`BrainHttpHandlers`（Task 2）。
- Produces: `createBrainHandlers(deps): BrainHttpHandlers & { proposals: ProposalQueue }`；`class ProposalQueue { list(): Proposal[]; accept(id): Promise<void>; reject(id): void; on('change', cb) }`。`accept` 对 `send` 调 `AcpManager.send`，对 `new` 调 `newHosted`；`reject` 只是移除。
- Produces: MCP 工具名固定为 `list_sessions`、`read_progress`、`propose_send`、`propose_new_session`；`pet-tools.mjs` 从环境变量 `AGY_MASCOT_PORT`、`AGY_MASCOT_TOKEN` 取连接信息，每个工具调用都转成 `POST /brain/<name>`。
- Produces: `PERSONA: string`（中文人设，见 Step 5）。

- [ ] **Step 1: 写失败测试 `brain-tools.test.ts`**：`listSessions` 不含 `brain`；`readProgress` 合并登记表状态和 `readTranscriptTail` 结果；`proposeSend` 指向非 `hosted` 对话 → 抛错，消息说明「这个对话只能去看看」；`proposeSend` 指向 hosted → 队列里多一条 `pending`，此时 `AcpManager.send` 未被调用；`accept` 后才调用；`reject` 后从不调用。
- [ ] **Step 2: 写失败测试 `pet-tools.test.ts`**：用 `@modelcontextprotocol/sdk` 的客户端连 `node mcp/pet-tools.mjs`（stdio），`listTools` 恰好是那四个名字；调用 `list_sessions` 会打到一个测试内起的假 HTTP 服务并带令牌。
- [ ] **Step 3: 运行，预期 FAIL**
- [ ] **Step 4: 实现两个模块**
- [ ] **Step 4b: 大脑钩子守卫（先实测再写）**：
  - 先用真 agy 实测：大脑对话（带 pet-tools 的 `session/new`）调用 MCP 工具时，`PreToolUse` 钩子里的 `toolCall.name` 和 `args` 是什么样（可能是 `call_mcp_tool` 加服务器名/工具名参数，也可能是带前缀的工具名）。实测时可以临时用一个只记日志的插件目录（参考 `plugin/`），测完卸载；结论写进 `docs/superpowers/notes/2026-11-30-hook-facts.md`。
  - 在 `plugin/scripts/bridge-core.mjs` 新增 `isBrainToolAllowed(toolCall: {name: string; args: object}): boolean`，并让 `hookReply(ev, payload?, brainId?)` 在 `ev==='PreToolUse' && payload.conversationId===brainId && !isBrainToolAllowed(...)` 时返回 deny（见 Global Constraints 例外条款）；`hook-bridge.mjs` 读取 `~/.agy-mascot/brain.json`（`{ "sessionId": string }`，由 `AcpManager.ensureBrain` 写入；读不到就当没有大脑）。
  - 测试（`app/test/bridge-core.test.ts` 追加）：大脑对话 + `run_command` → deny；大脑对话 + pet-tools 的 `list_sessions` → allow；非大脑对话 + `run_command` → allow；`brain.json` 不存在 → allow；`hook-bridge.test.ts` 追加一条端到端：临时 HOME 里放 `brain.json`，大脑对话的 `run_command` 输出 deny 且 500 毫秒内返回。
- [ ] **Step 5: 人设**：交给 Gemini 写 `persona.ts` 的 `PERSONA`，要求：氖猫的口吻（慵懒、有点小傲娇、开心时很开心），回复不超过 3 句；说明她是总管，只能用这四个工具；会改变状态的事一律用 `propose_*`，并告诉用户「要你点一下确认哦」；不得声称已经发送。Claude 审阅后合入。
- [ ] **Step 6: 运行，预期 PASS**
- [ ] **Step 7: Commit** `feat(app): brain tools, proposals and persona`

### Task 7: Electron 窗口外壳

**Files:**
- Create: `app/electron.vite.config.ts`, `app/src/main/index.ts`, `app/src/main/window.ts`, `app/src/preload/index.ts`, `app/src/renderer/index.html`, `app/src/renderer/main.ts`
- Test: `app/test/window-geometry.test.ts`

**Interfaces:**
- Consumes: Task 2–6 的全部模块（`index.ts` 负责组装）。
- Produces: 预加载暴露的 `window.pet: PetApi` —
  ```ts
  interface PetApi {
    onSessions(cb: (v: { shown: SessionView[]; overflow: number; aggregate: SessionStatus }) => void): void;
    onProposals(cb: (p: Proposal[]) => void): void;
    onBrainChunk(cb: (s: string, done: boolean) => void): void;
    askBrain(text: string): void; send(id: string, text: string): Promise<void>;
    acceptProposal(id: string): void; rejectProposal(id: string): void;
    answerPermission(id: string, optionId: string|null): void;
    markRead(id: string): void; goLook(id: string): void;
    setInteractive(on: boolean): void;              // 鼠标在不透明像素上时 true
    moveBy(dx: number, dy: number): void; dragEnd(): void;
    getSettings(): Promise<Settings>; setSettings(s: Partial<Settings>): void;
  }
  interface Settings { scale: 1|2|3|4; brainModel: string; reducedMotion: boolean; position?: { x: number; y: number; displayId: number } }
  ```
- Produces: `clampToDisplays(pos, size, displays: {id; workArea: Rect}[]): {x; y}`、`isDrag(dx, dy): boolean`（距离 > 4 像素算拖动）。

- [ ] **Step 1: 写失败测试**：`clampToDisplays` 原显示器还在 → 位置不变；原显示器已拔掉 → 落到主显示器内；部分超出右边 → 夹回。`isDrag(3,0)===false`、`isDrag(5,0)===true`。
- [ ] **Step 2: 运行，预期 FAIL；实现；再运行，预期 PASS**
- [ ] **Step 3: 实现窗口**：`BrowserWindow` 设 `transparent:true, frame:false, alwaysOnTop:true, skipTaskbar:true, resizable:false, focusable:false, hasShadow:false`，`setAlwaysOnTop(true,'screen-saver')`；默认 `setIgnoreMouseEvents(true,{forward:true})`，渲染进程按指针下的像素 alpha 调用 `setInteractive`。窗口大小随氖猫群宽度变化。输入框打开时临时 `setFocusable(true)` 并聚焦，关闭后恢复。托盘菜单和大氖猫的右键菜单相同：显示/隐藏、缩放 1–4 倍、大脑模型（Hydrogen / Neon）、退出。全局快捷键 `Ctrl+Alt+N` 切换显示/隐藏（注册失败就只记日志）。设置存到 `app.getPath('userData')/settings.json`。单实例锁。`goLook(id)`：对 `desktop` 对话，找到 Antigravity 桌面端窗口并带到前台（调查有没有能直接打开指定对话的方法，找到就用，写进 `hook-facts.md`）；对 `external-cli`，把它的对话 ID 复制到剪贴板并在气泡里提示。
- [ ] **Step 4: 手动验证（协调者）**：`npm run dev` 启动后，透明处能点到下面的窗口；点在临时素材上会收到点击；拖动平滑；重启后位置还在；任务栏和 Alt+Tab 里看不到它。
- [ ] **Step 5: Commit** `feat(app): transparent click-through pet window`

### Task 8: 精灵引擎、临时素材和排位

**Files:**
- Create: `app/src/renderer/sprites/atlas.ts`, `app/src/renderer/sprites/placeholder/*`, `app/src/renderer/stage/layout.ts`
- Test: `app/test/atlas.test.ts`, `app/test/layout.test.ts`

**Interfaces:**
- Produces（美术计划也用这个格式）：
  ```ts
  interface AtlasJson {
    image: string; nativeSize: { w: number; h: number }; baseline: number;   // 脚底所在行
    frames: Record<string, { x: number; y: number; w: number; h: number; ox?: number; oy?: number }>;
    anims: Record<string, { frames: string[]; ms: number | number[]; loop: boolean; next?: string }>;
  }
  class SpritePlayer { constructor(atlas: AtlasJson, img: HTMLImageElement|ImageBitmap); play(anim: string, opts?: { restart?: boolean }): void; update(now: number): void; draw(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number, flip?: boolean): void; alphaAt(px: number, py: number): number; readonly current: string; onEnd(cb: (anim: string) => void): void }
  ```
- 动作名固定（和设计文档 6.2 对应）：大氖猫 `idle`、`doze`、`pet_enjoy`、`pet_annoyed`、`hiss`、`sulk`、`wave_oh`、`cheer`、`shocked`、`cry`、`listen`、`think`、`dragged`；小氖猫 `walk`、`work`、`think`、`wait`、`shocked`（对话出错：震惊、心虚、呆住）、`run_report`、`leave`、`idle`。
- Produces: `layoutMinis(count: number, bigW: number, miniW: number, gap: number): { xs: number[]; width: number }`。

- [ ] **Step 1: 写失败测试**：`ms` 为数组时逐帧时长正确；`loop:false` 播完触发 `onEnd` 并在有 `next` 时切过去；`alphaAt` 在透明像素返回 0；`layoutMinis(0,…)` 宽度等于大氖猫宽；7 只时 `xs` 长度为 7（截断由登记表负责）。
- [ ] **Step 2: 运行，预期 FAIL；实现；再运行，预期 PASS**
- [ ] **Step 3: 临时素材**：用脚本 `app/scripts/make-placeholder.mjs` 生成：大氖猫 77×122，小氖猫 40×56，每个动作 2 帧的纯色剪影（不同动作不同颜色和一个字母标记），满足上面的 `AtlasJson`。本机自用期间可以用 `native-ref.png` 当 `idle` 第一帧来对照尺寸，但不要提交原作的图片。
- [ ] **Step 4: Commit** `feat(app): sprite engine, placeholder art and layout`

### Task 9: 大氖猫和小氖猫的行为

**Files:**
- Create: `app/src/renderer/stage/bigcat.ts`, `app/src/renderer/stage/minicat.ts`
- Test: `app/test/bigcat.test.ts`, `app/test/minicat.test.ts`

**Interfaces:**
- Consumes: `SpritePlayer`（只用 `play`/`onEnd`/`current`，测试里用假的）。
- Produces: `class BigCatBrain { constructor(opts?: { patienceMax?: number; recoverPerSec?: number }); pet(now: number): void; report(kind: 'done'|'error'|'waiting', now: number): void; setListening(on: boolean): void; setThinking(on: boolean): void; update(now: number): string /* 返回应播放的动作名 */ }`。
- Produces: `class MiniCatActor { constructor(view: SessionView); sync(view: SessionView, now: number): void; update(now: number): { anim: string; dx: number; reporting: boolean } }`。

- [ ] **Step 1: 写失败测试 `bigcat.test.ts`**（时间注入）：
  - 连点 1–3 下（间隔 300 毫秒）→ `pet_enjoy`；4–6 下 → `pet_annoyed`；第 7 下 → `hiss`，之后 → `sulk`，然后回 `idle`。
  - 哈气后停手 10 秒，再点 1 下 → `pet_enjoy`（耐心值回满了）。
  - `report('waiting')` 优先于撸猫反应；`report('error')` 播 `shocked` 再接 `cry` 再回 `idle`；`report('done')` 播 `cheer`。同时来多个汇报时排队，`waiting` 插到队首。
  - 60 秒无事件 → 偶尔出现眨眼/甩尾的待机变体（用注入的随机数），10 分钟 → `doze`；任何事件唤醒。
  - `setListening(true)` → `listen`；`setThinking(true)` → `think`。
- [ ] **Step 2: 写失败测试 `minicat.test.ts`**：状态从 `working` 变 `done` → `run_report`，`reporting:true`，跑到位后汇报结束回 `idle`；`waiting`/`maybe-waiting` → `wait`；`error` → `shocked`（呆住几秒后再跑去汇报）；离场时 `leave`。
- [ ] **Step 3: 运行，预期 FAIL；实现；再运行，预期 PASS**
- [ ] **Step 4: Commit** `feat(app): big and mini cat behaviour`

### Task 10: 界面：卡片、气泡、控制栏、托盘、输入

**Files:**
- Create: `app/src/renderer/ui/card.ts`, `bubble.ts`, `hoverbar.ts`, `tray.ts`, `input.ts`, `app/src/renderer/ui/style.css`
- Test: `app/test/input-mention.test.ts`

**Interfaces:**
- Consumes: `PetApi`、`SessionView`、`Proposal`。
- Produces: `parseMention(text: string, sessions: SessionView[]): { targetId: string; body: string } | { error: string } | null`（`null` = 没有 `@`，交给大脑）。小氖猫的称呼：按出场顺序的 `1号`…`6号`，以及标题前几个字。

- [ ] **Step 1: 写失败测试**：`@2号 跑测试` → 第二只的 id 和 `跑测试`；`@` 指向 `desktop` 对话 → `{error:'这个对话只能去看看'}`；不带 `@` → `null`；`@不存在 x` → error。
- [ ] **Step 2: 运行，预期 FAIL；实现；再运行，预期 PASS**
- [ ] **Step 3: 实现界面**（样式照 BV1241 的窗口卡片：像素描边、浅紫底、左侧图标，参考 `.superpowers/refs/bv1241/sheet.png`）：
  - 卡片：图标 ✅/❗/🗑/⏳ + 标题 + 动作标签；按钮按来源区分（设计文档 6.3）；有 `permission` 时显示工具名、摘要和「批准 / 拒绝 / 去看看」，批准用 `kind` 为 `allow_once` 的选项。
  - 悬停大氖猫脚下 → 控制栏 ✏️ / 🔔 / 👁。
  - `overflow > 0` 时，最后一只小氖猫旁显示「+N」小牌子，点它打开 🔔 托盘。
  - 🔔 托盘按 `aggregate` 的优先级排序，点一项 → 让那只小氖猫的卡片展开并 `markRead`。
  - ✏️ → 头顶输入气泡，`@` 弹出候选（不可指挥的灰显）；回车：`parseMention` 有目标就 `send`，没有就 `askBrain`，回复流式显示在气泡里。
  - 提议：气泡里显示「要转给 2 号：……？」+「好 / 不要」。
  - 系统设置开启「减少动画」时，所有角色只显示每个动作的第一帧。
- [ ] **Step 4: 手动验证（协调者）**：用 `app/scripts/fake-events.mjs` 往状态服务灌一段脚本化事件（3 个对话：一个完成、一个出错、一个等待），看卡片、托盘、汇报流程都对。
- [ ] **Step 5: Commit** `feat(app): cards, bubbles, hover bar, tray and input`

### Task 11: 联调和验收

**Files:**
- Modify: `app/src/main/index.ts`（按 Task 1 Step 7 的结果决定是否打开降级开关）
- Create: `README.md`（安装和启动：`agy plugin install plugin`、`cd app && npm i && npm run dev`）

- [ ] **Step 1**: 跑全部测试 `cd app && npx vitest run`，预期全绿。
- [ ] **Step 1b**: `AcpManager` 启动 `agy acp` 时，从子进程环境里删除所有 `ORCA_` 开头的变量（以及 `CLAUDE_CODE_` 开头的）。原因：2026-12-01 发现从 Orca 终端里启动的 agy 子对话会继承这些变量，Orca 的全局钩子会把子对话的 Stop 算到父终端头上，造成误报。加一条单元测试：传入含 `ORCA_TERMINAL_HANDLE` 的环境，断言 spawn 收到的 env 里没有它。
- [ ] **Step 2**: 按设计文档第 10 节逐条手动验收（协调者和用户一起）：桌面端对话出现小氖猫并汇报夸夸；hosted 对话的权限能在卡片上批准；`@某只` 送达；对大氖猫说目标 → 提议 → 点「好」才送达；撸猫完整节奏；点穿、拖动、缩放、隐藏、重启保持位置；关掉桌宠后 Antigravity 使用无变化；Orca 钩子照常；Orca 工人显示为只读小氖猫。
- [ ] **Step 3**: 清理所有测试对话（`agy conversations clean`，只删测试产生的 ID）。
- [ ] **Step 4: Commit** `docs: README for agy-mascot`

---

## 派工建议（每次派活前仍先问用户）

| Task | 建议 | 理由 |
|---|---|---|
| 1 插件和钩子桥 | Gemini Neon | 小而清楚；Step 7 由我和你一起做 |
| 2 状态服务 | Gemini Hydrogen | 杂活级 |
| 3 登记表和状态机 | Gemini Neon | 逻辑多，但测试已写明 |
| 4 对话记录读取 | Gemini Hydrogen | 小，测试完全限定 |
| 5 ACP 管理器 | Gemini Neon；如果审查发现协议问题多，改派 GPT Sol | 协议正确性要求最高 |
| 6 大脑工具和人设 | Gemini Neon | 人设文案正是 Gemini 的强项 |
| 7 窗口外壳 | Gemini Neon | |
| 8 精灵引擎 | Gemini Neon | |
| 9 行为 | Gemini Neon | |
| 10 界面 | Gemini Neon | 视觉活 |
| 11 联调验收 | Claude + 用户 | |

可以并行的：Task 2、3、4 互不依赖（都只依赖 Task 1 的类型），Task 8 只依赖 Task 1。Task 5 依赖 3；6 依赖 2、4、5；7 依赖 2–6；9 依赖 8；10 依赖 7、9。代码任务都在 `--worktree new-child` 里做，我审完再合入 master。
