# 在 Antigravity 里叫出氖猫

2026-12-30 · 第二阶段 · 用户已确认侧面板和单只氖猫的外观

## 已定方案

1. **召唤卡放在主会话旁边。** 首版只声明 `aux_pane`，从侧面板「+ → 插件」打开，取消 `global` 整页。打开只查状态。输入 `/gemini` 即可显式召唤。
2. **氖猫同一时间只出现一次。** 未启动时她在卡里蜷睡。点「叫她出来」后，她在卡里起身并走出画面，再出现在桌面。此时卡里没有猫和窝，只有 64 px 高的爪印条、「出门了，人在桌面上呢。」和「让她招个手」「送她回窝」。回窝时先让桌面上的她走入窝并消失，再在卡里显示睡姿。减少动态效果时直接按相同顺序切换。启动失败显示原因和重试按钮。
3. **在主会话说话可叫醒她。** 右键菜单的「聊天时自动出来」默认开启。只在绑定的桌面主会话中检查新输入，送回窝或正常退出后暂停十分钟。按钮和 `/gemini` 仍可随时召唤。
4. **后续再做消息卡。** 气泡和内心独白用单独的内嵌工具，复用「叫她出来」。她在桌面时只显示文字。多张卡同时可见时，由一个视图持有猫的画面，其他卡只显示文字。

## 入口能做到什么

| 结论 | 证据与设计取舍 |
| --- | --- |
| 已确认 · 两种入口 | [官方示例](https://antigravity.google/docs/mcp-apps/#entrypoints)在同一工具的 `_meta["com.google.antigravity/ui"].entrypoints` 并列 `{type:"global"}` 和 `{type:"aux_pane"}`，标题可填「氖猫」。前者在左栏 Plugins 下打开整页，后者在会话旁开标签。两者都不内嵌到消息。**独立顶级按钮或左栏小弹窗与文档不符**，原文是 “Opens full-width”。 |
| 已确认 · 空输入 | [宿主行为](https://antigravity.google/docs/mcp-apps/#where-mcp-apps-appear)写明 “Manual launch passes `{}`”，侧面板手动打开也传空对象。面板工具不要求参数。全局页没有会话消息或更新模型上下文的能力。 |
| 待验证 A · 最低版本 | [更新记录](https://antigravity.google/docs/changelog/)在 v2.33.0 提到 “UI plugin panels”，v2.34.0（11 月 20 日）向符合条件的付费个人用户推出 “MCP App support”。没有分别给出两种入口的最低版本。以 App 初始化时的 `io.modelcontextprotocol/ui` 和 `com.google.antigravity/ui` 声明及入口列表为准。CLI 和 IDE 只返回文字。 |
| 已确认 · 资源和调用 | [MCP Apps 规范](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx)规定 `ui://` 资源，[宿主指南](https://antigravity.google/docs/mcp-apps/#getting-started)要求 “single-file” HTML，类型 `text/html;profile=mcp-app`。拟让 `neon_summon_panel` 的 `_meta.ui.resourceUri` 指向 `ui://agy-mascot/summon.html`。按钮经 [SDK 的 `callServerTool`](https://apps.extensions.modelcontextprotocol.io/api/classes/app.App.html#callservertool) 调同服务的 `neon_pet_control`。工具名和动作是本项目提案。 |
| 已确认 · 大小与隔离 | [宿主限制](https://antigravity.google/docs/mcp-apps/#antigravity-host-limits-and-notes)为 HTML “10 MiB”、持久化结果 1 MiB、每视图并发 4 次。隔离页无持久存储，`_meta.ui.csp` 只列来源。[默认策略](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx)为 `connect-src 'none'`，图片可用 `data:`。样稿自带图，不联网，卡片不直接访问本机端口。 |
| 已确认 · 主题，待验证 B · 实际下发值 | [SDK](https://apps.extensions.modelcontextprotocol.io/api/functions/app.applyHostStyleVariables.html)从 `McpUiHostContext.styles.variables` 读取样式，[主题字段](https://apps.extensions.modelcontextprotocol.io/api/interfaces/app.McpUiHostContext.html)可选。初始化和主题切换时应用 `--color-background-primary`、`--color-text-primary`、`--font-sans` 等，缺项用本地浅深色。 |
| 已确认 · 技能入口，待验证 C · 重名 | [命令说明](https://antigravity.google/docs/slash-commands/#custom-and-plugin-skill-commands)称 “Plugin skills use their skill name directly”，可在 `plugin/skills/gemini/SKILL.md` 声明 `name: gemini` 并保留菜单。不能覆盖内置命令或 `/plugin`。公开列表未见 `/gemini`，但[发现规则](https://antigravity.google/docs/customization-discovery/)又称 “Skills from a plugin are named `<plugin>:<skill>`”。内部名称和菜单可能不同，同名解析顺序待测。 |
| 已确认 · 插件图标 | [插件清单](https://antigravity.google/docs/build-plugins/)的 `plugin.json` 顶层 `logo` 是 “Relative path”，本地可选、商店必填。建议包内 `assets/logo.png`，正方形，至少 128 px，约 10% 透明留边。不能据此指定左栏独立图标。 |
| 待验证 D · 无会话钩子 | [Hooks](https://antigravity.google/docs/hooks/)把 `conversationId` 定义为 “The unique UUID of the active agent conversation”，未说明手动打开、卡片按钮是否触发 `PreToolUse` 或带什么 ID。[现有判断](../../../plugin/scripts/bridge-core.mjs)在没有 ID 时不转发事件，但[钩子入口](../../../plugin/scripts/hook-bridge.mjs)仍执行权限判断。若收到可识别的宠物工具名，非主会话和空 ID 都会被拒绝。 |

## 最小验证

独立测试插件已完成验证并移除，实测结果保留在下文。安装正式插件前，把两张本地图片 `sleep.png`、`rise.png` 放入 `art/source/summon/`。安装脚本先检查两张图，再复制到 `plugin/ui/`。两个位置的图片均由 Git 忽略。

| 待验证 | 一次小测试 | 不支持时 |
| --- | --- | --- |
| A | 手动打开侧面板，再让代理带标记打开一次，检查显示。空参数本身不能确定来源。 | 只显示支持的入口。都没有则用文字技能或桌面快捷方式。 |
| B | 切换一次浅深色，样例只显示收到的主题和可用变量名。 | 用系统配色和内置色值。 |
| C | 输入 `/neon-probe` 看菜单是否加插件前缀，实际启用 `/gemini` 前再核对重名。 | 按菜单显示的限定名调用，或改用 `/neon-cat`，不覆盖已有命令。 |
| D | 分别手动开侧面板、点一次模拟按钮、用临时会话调一次测试工具。样例钩子仅标记是否触发、有无 ID、命中哪条规则。 | 来源不明则只读或停用按钮，保留主会话命令和桌面快捷方式。 |

## 启动、招手和回窝

1. **开卡只查一次。** 面板完成初始化后主动查状态。恢复可见或重新获得焦点时也会刷新。刷新期间按钮仍然可用，点击会等查询完成后执行，状态不变时不重绘。控制工具只接受 `status / summon / ping / dismiss`，分别表示查看、叫出、招手和回窝退出。
2. **权限分开。** 仅按服务名和两个新工具的完整名称单独判定，兼顾直接工具名和 `call_mcp_tool` 包装。无 ID 不等于用户授权，原有截图、发言、记忆工具仍限主会话。不能只靠 `visibility` 隔离，CLI 会忽略它。退出须由用户明确请求，来源不可核实时在桌宠端确认。卡片不发会话消息。
3. **先查再启。** 复用[本机桥](../../../plugin/scripts/local.mjs)的 `server.json`、回环地址和令牌，使用无副作用的 `POST /pet/status`，限时 500 ms，核对服务名与协议。就绪则复用，隐藏则显示。旧版无路由、鉴权失败或超时提示检查，不能据此启动第二份。仅在无记录或明确拒绝连接且符合上述触发条件时启动。并发调用合并，跨进程用短期启动锁，锁内复查。桌宠在建窗前用同一用户数据目录的 `requestSingleInstanceLock()` 兜底，重复实例通知已有实例后退出。
4. **只启动可信程序。** 发布版由安装器记录可执行文件的绝对路径，启动前核验安装根目录。开发模式显式指定仓库，使用 `app/node_modules/electron/dist/electron.exe` 加已构建的 `app/` 绝对目录。缺文件就提示修复。路径和参数不能来自卡片或模型。直接启动，`shell:false`、`detached:true`、`windowsHide:true`、忽略标准流并 `unref()`。仅传系统目录、用户目录、临时目录等必要变量，排除 `ANTIGRAVITY_*`、令牌、密钥和运行时注入选项。
5. **失败不自启。** 启动期间禁用按钮，通过一次性本地通道等就绪，最长 8 秒，断开即撤销等待。连续启动失败或短时崩溃按 5、30、120 秒退避，三次后提示检查安装。只记录失败次数和下次允许时间，下次点击时判断，成功稳定运行后清零。送回窝时先走到窝边，入窝后保存状态、关闭本机桥并正常退出。减少动态效果时直接入窝，动画超时也走正常退出流程。
6. **离线不空转。** 卡片只在请求期间设置超时。桌宠离线时 [Sidecar](../../../plugin/sidecars/pet/main.mjs) 只监听数据目录里的 `server.json`。文件更换后重新读取端口和令牌，在线时沿用长轮询。

## 新消息自动启动的判断

[PreInvocation](https://antigravity.google/docs/hooks/#preinvocation) 在每次模型调用前触发。钩子先按原有时限联系桌宠。仅当 `server.json` 不存在或本机明确拒绝连接时，才对已绑定的桌面主会话检查自动启动。其他会话、子代理、命令行、鉴权失败和超时均不触发。

1. 读取 `~/.agy-mascot/auto-start.json` 的开关及 `last-quit.json` 的正常退出时间。系统时钟回拨到退出时间之前时，从回拨后第一次检查起重新计十分钟。
2. 从钩子提供的 `transcriptPath` 最多读取末尾 64 KiB，跳过开头被截断的记录。沿用 `turnBoundary` 的判断，最后一条 `USER_INPUT` 的步骤号须大于最后一条 `PLANNER_RESPONSE`。空内容、SDK 注入和以 `[pet] knock` 开头的敲门消息不启动。文件缺失或无法解析时不启动。真实消息在回复前重试可再次触发判断。
3. 钩子只给独立启动进程传主会话 ID，直接返回，不等待桌宠就绪。启动器复用手动召唤的锁、状态复查、路径校验和失败退避，在锁内再次核对绑定、开关和冷却。启动过程中不保存、记录或转发会话正文。
4. 这条消息已在原会话中，仍由宿主处理一次。钩子不重新发送或注入，桌宠不补发回答。若桌宠启动时错过了整轮调用，回复留在原会话。后续钩子照常处理。

## 实测结果（2026-12-30，Antigravity 桌面 App，临时会话）

| 项 | 看到的 | 对实现的要求 |
| --- | --- | --- |
| A 侧面板 | 手动入口能打开，重开会话后面板还在，页面内计数归零。服务进程的计数没有归零（技能回复为 11）。复制的结果里「打开方式」仍是初始值、服务计数为 0，即那个面板当时没有收到 `tool-input` 或 `tool-result`。 | 不依赖宿主推送首屏数据，也不在页面里存状态。`ui/initialize` 完成后由面板主动查一次 `status`。 |
| B 主题 | 收到浅色和 31 个标准变量。未测深色切换。 | 使用宿主变量，保留本地浅深色后备。 |
| C 命令 | 菜单显示 `neon-probe`，没有插件前缀，选中后能执行。 | `/gemini` 可用，启用前核对重名。 |
| D 钩子 | 代理调用面板、消息卡、按钮工具时 `PreToolUse` 都触发且带会话 ID。没有任何「无会话」记录。面板按钮多次点击也没有留下对应记录，推断卡片按钮不经过 `PreToolUse`。 | 卡片按钮不会被现有钩子拦截，也得不到钩子的保护。权限必须在 MCP 服务和桌宠端自己检查。 |
| 消息卡 | `probe_inline` 被调用，但用户截图里只有文字，没有卡片。原因未查明，工具声明符合官方文档。 | 首版不做消息卡，气泡和内心独白继续用文字。 |

测试后已停用并卸载测试插件。

## 已确认样稿

本地演示见 `art/source/actor-live/summon-pane-demo.html`。首轮四态图仅作历史参考，桌面上出现氖猫后的显示以爪印条为准。自动启动的实现与验证见上文。
