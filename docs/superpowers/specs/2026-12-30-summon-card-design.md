# 在 Antigravity 里叫出氖猫

2026-12-30 · 第一阶段 · 公开资料核对和静态样稿

建议做两个入口。桌面版左栏「插件 → 氖猫」打开整页，页内居中放一张 320 px 卡片，打开只看状态。会话里输入 `/gemini` 则请代理召唤一次，已在桌面就招手。后者要走一次代理调用，菜单名和权限先用临时会话验证。首版不做随宿主启动。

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

下一阶段由用户在测试工作区和一次性会话中用只返回固定状态的样例验证。全局入口从会话外点开。测试不绑定主会话、不启动桌宠、不取屏幕和聊天内容。

| 待验证 | 一次小测试 | 不支持时 |
| --- | --- | --- |
| A | 在目标版本记下两项能力和入口类型，从左栏与侧面板各点一次，看是否都收到 `{}`。 | 只显示支持的入口。都没有则用文字技能或桌面快捷方式。 |
| B | 切换一次浅深色，样例只显示收到的主题和可用变量名。 | 用系统配色和内置色值。 |
| C | 启用测试技能前后各输入一次 `/gemini` 看候选及来源。只在来源明确时执行返回固定文字的技能。 | 按菜单显示的限定名调用，或改用 `/neon-cat`，不覆盖已有命令。 |
| D | 分别手动开全局页、点一次模拟按钮、用临时会话调一次只读工具。样例钩子仅标记是否触发、有无 ID、命中哪条规则。 | 来源不明则只读或停用按钮，保留主会话命令和桌面快捷方式。 |

## 启动、招手和回窝

1. **开卡只查一次。** [现有 MCP 服务](../../../plugin/scripts/pet-mcp.mjs)只声明工具，后续需补资源能力和 `resources/read`。面板返回简短文字和结构化状态，直接用于首屏。控制工具只收 `status / summon / ping / dismiss`，依次为查看、叫出、招手、回窝退出。操作完成最多再查一次。状态只含运行阶段、主会话是否绑定、看屏幕模式和碎碎念频率。
2. **权限分开。** 仅按服务名和两个新工具的完整名称单独判定，兼顾直接工具名和 `call_mcp_tool` 包装。无 ID 不等于用户授权，原有截图、发言、记忆工具仍限主会话。不能只靠 `visibility` 隔离，CLI 会忽略它。退出须由用户明确请求，来源不可核实时在桌宠端确认。卡片不发会话消息。
3. **先查再启。** 复用[本机桥](../../../plugin/scripts/local.mjs)的 `server.json`、回环地址和令牌，拟增无副作用的 `POST /pet/status`，限时 500 ms，核对服务名与协议。就绪则复用，隐藏则显示。旧版无路由、鉴权失败或超时提示检查，不能据此启动第二份。仅在无记录或明确拒绝连接且用户要求召唤时启动。并发调用合并，跨进程用短期启动锁，锁内复查。桌宠在建窗前用同一用户数据目录的 `requestSingleInstanceLock()` 兜底，重复实例通知已有实例后退出。
4. **只启动可信程序。** 发布版由安装器记录可执行文件的绝对路径，启动前核验安装根目录。开发模式显式指定仓库，使用 `app/node_modules/electron/dist/electron.exe` 加已构建的 `app/` 绝对目录。缺文件就提示修复。路径和参数不能来自卡片或模型。直接启动，`shell:false`、`detached:true`、`windowsHide:true`、忽略标准流并 `unref()`。仅传系统目录、用户目录、临时目录等必要变量，排除 `ANTIGRAVITY_*`、令牌、密钥和运行时注入选项。
5. **失败不自启。** 启动期间禁用按钮，通过一次性本地通道等就绪，最长 8 秒，断开即撤销等待。连续启动失败或短时崩溃按 5、30、120 秒退避，三次后提示检查安装。只记录失败次数和下次允许时间，下次点击时判断，成功稳定运行后清零。送回窝时先走到窝边，入窝后保存状态、关闭本机桥并正常退出。减少动态效果时直接入窝，动画超时也走正常退出流程。
6. **离线不空转。** [宿主](https://antigravity.google/docs/mcp-apps/#antigravity-host-limits-and-notes)可保留 5 个隐藏页，关闭时没有释放通知。卡片无定时器、常驻连接或额外进程。[现有 Sidecar](../../../plugin/sidecars/pet/main.mjs)离线每 2 秒重试，且[宿主会自动启动它](https://antigravity.google/docs/build-plugins/#sidecars)。要达到整套插件离线零轮询，需先验证把原有敲门任务移到桌宠运行期间，按出站事件触发，验证通过后移除常驻循环并回归[主会话链路](2026-12-28-main-session-plugin-design.md)。宿主自己管理的 MCP 进程可能仍在等待输入，不能承诺宿主卸载它。

## 样稿

本地交付 `art/source/actor-live/summon-card.html` 和同名 PNG。四态各有浅深色，图片取自自有渲染，静态单文件约 35 KB，无脚本或框架。按钮高 38 px，有键盘焦点，无动画。已检查 260、320、420 px 宽度。运行中的三项设置为示例值。
