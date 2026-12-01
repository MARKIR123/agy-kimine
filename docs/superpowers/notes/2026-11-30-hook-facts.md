# Hook facts (live test 2026-11-30, agy 1.5.20 desktop + CLI)

Plugin `agy-mascot` 0.1.0 (Task 1 bridge) installed with a temporary collector on 127.0.0.1:47900.

## Desktop conversation (`d6bb2367…`, prompt "请运行 dir 命令，列出当前目录")
Sequence: SessionStart → PreInvocation → PreToolUse(run_command "dir") → PostToolUse → PostInvocation → PreInvocation → PostInvocation → Stop.
- **Desktop fires `Stop`**: `terminationReason: "NO_TOOL_CALL"`, `fullyIdle: true`, no error. → The registry's `desktopStopFallbackMs` fallback is NOT needed (leave it off).
- **Desktop fires `PreToolUse`** with `toolCall` (label "运行 dir").
- `SessionStart` fires on desktop too.
- Bridge latency (hook → collector): 35–95 ms.

## CLI conversation (Orca Gemini worker `99b04918…`)
Same event shapes; `store: "cli"`; ends with `Stop` `NO_TOOL_CALL`, `fullyIdle: true`. Orca's own hooks kept working alongside ours (the worker reported normally).

## Approval waiting
The user runs Antigravity in turbo mode: commands auto-run, approvals almost never happen. In this test `run_command` took 6 s between PreToolUse and PostToolUse with no approval at all — so the 4 s "maybe-waiting" heuristic would be a false positive. Decision (Claude, 2026-11-30): `MAYBE_WAITING_MS` default raised to 30000 and the heuristic is configurable (`maybeWaiting: false` disables it).

## ACP 冒烟（2026-12-01，真实 `agy acp`）
脚本 `app/scripts/acp-smoke.ts`（临时空目录 `cwd`）实测结果：
- **基础托管对话（PONG）**：`AcpManager.newHosted` → `session/new` + `session/prompt`（「请只回复 PONG，不要使用任何工具。」），收到 `session_info_update`（`title: "Ping Test Request"`）与 `agent_message_chunk`，拼装回复为 `"PONG"`。
- **追加系统提示词（有效 `_meta` 形状）**：在 `session/new` 参数中传：
  ```json
  {
    "cwd": "<tmpDir>",
    "mcpServers": [],
    "_meta": { "antigravity": { "systemPrompt": { "append": "<persona>" } } }
  }
  ```
  注入要求每句结尾带「喵」的人设后，回复为 `"你好呀，我是氖猫桌宠喵！很高兴见到你，今天也请多多关照喵！"`，确认该 `_meta` 形状在真实 `agy acp` 生效。
- **权限请求与 `tool_call` 字段形状**：本机 Antigravity 处于 turbo/自动放行配置，即使 `session/new` 返回 `modes.currentModeId === "default"`，提示运行 `echo ACP_SMOKE_CMD` 也直接自动执行，未触发 `session/request_permission`（`permRequests count: 0`）。但实际收到了 `session/update` 的 `tool_call` 与 `tool_call_update`，确认真实 `agy acp` 的工具调用对象形状为：
  ```json
  {
    "sessionUpdate": "tool_call",
    "toolCallId": "call_...",
    "name": "run_command",
    "args": { "CommandLine": "echo ACP_SMOKE_CMD", "WaitMsBeforeAsync": 10000, "toolSummary": "..." },
    "status": "in_progress",
    "kind": "execute",
    "title": "echo ACP_SMOKE_CMD",
    "rawInput": { "CommandLine": "echo ACP_SMOKE_CMD", "WaitMsBeforeAsync": 10000, "toolSummary": "..." }
  }
  ```
  注意：`name` 是实际工具名（如 `run_command`），`title` 是命令内容/可读摘要。因此 `AcpManager` 在提取 `toolName` 与判断大脑隔离放行（`list_sessions`、`read_progress`、`propose_send`、`propose_new_session`）时优先依据 `toolCall.name`（并屏蔽 `kind` 为 `execute`/`edit`/`delete` 的调用），仅在无 `name` 时回退到 `toolCall.title`，避免命令行内容中包含工具名造成误放行。
- **清理**：已用 `agy conversations clean --yes` 仅删除本次冒烟新建的 3 条对话（`154e12aa-2450-4eda-ba7a-97b07ce27b17`、`a904596b-0d96-4596-b8c5-1308805fd2f9`、`9b0e264d-227c-4733-9b5e-dd58657a6e3b`）。

## Step 4b 大脑 MCP 工具 `PreToolUse` 实测（2026-12-01，真实 `agy acp`）
使用临时只读探针插件 `agy-mascot-probe`（位于临时目录）与真实 `agy acp`（`session/new` 挂载 `mcpServers: [{ name: "pet-tools", command: node, args: ["app/mcp/pet-tools.mjs"], env: [...] }]`）新建测试对话 `ca6ba390-aa33-476d-bb38-7f4f0720e1e8`，指示其调用一次 `list_sessions` 并连通本机假状态服务 `POST /brain/list_sessions`。
- **实测 `PreToolUse` 载荷中的 `toolCall` 形状**：
  ```json
  {
    "id": "call_14999951935042577104",
    "name": "mcp_pet-tools_list_sessions",
    "args": { "toolSummary": "List active pet sessions" }
  }
  ```
- **实测 `session/update`（ACP `tool_call`）形状**：同样为 `name: "mcp_pet-tools_list_sessions"`、`kind: "other"`、`args: { "toolSummary": "List active pet sessions" }`。
- **结论**：经 `session/new` 的 `mcpServers` 挂载的 `pet-tools` MCP 工具，在 `PreToolUse` 中直接以 `mcp_pet-tools_<toolName>` 暴露，`args` 包含工具入参并附带 Antigravity 注入的 `toolSummary`。因此 `bridge-core.mjs` 的 `isBrainToolAllowed` 采用精确白名单匹配以下四个工具名：
  - `mcp_pet-tools_list_sessions`
  - `mcp_pet-tools_read_progress`
  - `mcp_pet-tools_propose_send`
  - `mcp_pet-tools_propose_new_session`
- **清理**：已执行 `agy plugin uninstall agy-mascot-probe` 卸载探针插件，并执行 `agy conversations clean --yes ca6ba390-aa33-476d-bb38-7f4f0720e1e8` 仅删除本次实测对话。未修改 `~/.gemini/config/hooks.json`。

## Task 7 `goLook(id)` 桌面端跳转调查（2026-12-01）
- **本机协议与进程观察**：
  - Windows 注册表已注册 `antigravity://`（`"C:\Users\Administrator\AppData\Local\Programs\antigravity\Antigravity.exe" "%1"`）与 `antigravity-ide://`（`"E:\Program Files\Antigravity IDE\Antigravity IDE.exe" "--open-url" "--" "%1"`）。
  - Antigravity 桌面端进程名为 `Antigravity`（IDE 为 `Antigravity IDE`）。
- **直达指定对话调查结论**：查阅公开文档与内置 `antigravity-guide` / `conversations` 技能，Antigravity 未公开按 `conversationId` 直接打开桌面端特定对话的 `antigravity://` 深度链接路由（遵循项目约束，不修改/探测安装文件及私有数据库）。
- **实现方案**（`app/src/main/window.ts` `goLookSession`）：
  - `desktop` 对话：通过 PowerShell + Win32 P/Invoke（`EnumWindows` 匹配 `Antigravity` / `Antigravity IDE` 可见窗口 + `IsIconic`/`ShowWindow` + `AttachThreadInput`/`SetForegroundWindow`）将 Antigravity 桌面端带到前台；若无可见窗口（如最小化到托盘），回退调用 `shell.openExternal('antigravity://')` 唤起。
  - `external-cli` 对话：通过 Electron `clipboard.writeText(id)` 将对话 ID 复制到剪贴板（提示气泡由 Task 10 补齐）。
