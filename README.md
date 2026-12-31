# 基米奈桌宠（Kimine）

> [English Overview](#english-overview) · [协议与素材声明](#开源协议与素材来源声明)

面向 **Antigravity 桌面端**的伴随式 3D / 像素桌宠。她绑定单一主会话，不是第二个对话大脑——在桌宠里说话、收到的回复、心声与小猫子代理状态，都直接来自你的主会话。

![基米奈的六个日常动作：挥手、伸懒腰、看手机、被拎起来、睡觉、连窝端走](https://github.com/MARKIR123/agy-kimine/blob/showcase/showcase.png?raw=true)

> **形象来源**：参考 Bilibili UP 主 [Oo肥鱼O](https://search.bilibili.com/all?keyword=Oo%E8%82%A5%E9%B1%BCO) 的氖猫，Gemini 娘原设计为 zipzippipe。立绘、3D 模型和图标主要借助 AI 制作。角色授权还在沟通，仓库里没有角色模型和立绘，请勿转载或另用。

> **状态说明**：当前处于发版准备阶段。公开安装包与插件市场入口尚未发布；角色美术授权条款待补充（见文末声明）。

## 平台支持

- **操作系统**：**Windows 10 / 11**（前台窗口探测、全局快捷键、透明置顶穿透窗口均面向 Windows 桌面端）
- **宿主环境**：Antigravity 桌面端（依赖插件钩子、MCP 服务与 Sidecar；不支持 CLI 或远程控制模式）

## 功能一览

- **3D 动作与物理互动**
  - 本地 WebGL2 实时渲染 3D 角色，支持视线跟随、揉头/撸猫、拎起与甩动弹簧物理、散步巡游、打哈欠、伸懒腰、坐下、欢呼、看手机、整理窝/睡觉与退出挽留哭泣动作。
  - 若本地缺少可选角色模型文件 `app/src/renderer/actor/actor.json`，应用不会崩溃，会自动降级为内置 2D 占位精灵并弹出一次友好提示说明缺失文件。
- **单一主会话绑定与子代理小猫**
  - 在 Antigravity 桌面端主会话输入 `/kimine 绑定`，也可以加昵称，例如 `/kimine 绑定 工作`。基米奈会先出来，保存成功后才回复已绑定。昵称最多 24 个字符，命令行和子代理无法绑定。
  - 「绑定会话」只列收藏过的会话和「不绑定」。升级时原绑定自动收藏。在「猫猫设置…」的「绑定会话」页可以切换、改名或移除。移除正在使用的会话会解除绑定。桌宠输入框的消息通过本机敲门和 `PreInvocation` 钩子发往当前绑定的会话。
  - 气泡支持展示普通发言、心声（`（心声）` 前缀虚线框）、主会话回复（超过 60 字自动截断，点击「查看全文」展开）与状态通知。
  - 主会话派生的子代理会以身旁小猫的形式出现（最多同时显示 6 只，超出部分显示 `+N` 徽标），可查看进度、汇报结果并自动离场。
- **召唤卡与斜杠召唤**
  - 通过 Antigravity 侧面板的插件入口打开「基米奈」召唤卡（`aux_pane`），支持查看状态、叫她出来、招手和送她回窝。
  - 输入 `/kimine` 召唤，输入 `/kimine 回窝` 或 `/kimine 收起` 退出桌宠。首次下载需要你确认。
  - 在「猫猫设置…」的「外观召唤」页调整个头大小和自动召唤。默认在绑定会话发消息就会叫她出来，送她回窝或正常退出后有 10 分钟冷却。
- **置顶、隐藏与快捷键**
  - 无边框透明置顶、默认点击穿透；悬停在脚下出现像素快捷栏（说话 / 对话托盘 / 隐藏）。
  - 右键菜单有「躲一会儿」「快闭眼！」「悄悄话本」「猫猫记事本」「绑定会话」「猫猫设置…」和「送她回窝」。托盘还可快速静音，隐藏时依然能打开设置。设置即时保存，按 Esc 关闭。
  - 在「外观召唤」选择召唤暗号。默认用 `Ctrl+Alt+N` 切换隐藏和显示，也可选 `Ctrl+Alt+H`、``Alt+` `` 或关闭。快捷键被占用时会提示。
- **看屏幕四档与隐私黑名单**
  - 在「陪伴隐私」选择瞄标题（默认，仅获取程序名和窗口标题）、偶尔围观（可主动截图，首次开启需确认）、叫我才看（明确要求时才截图）或蒙眼。点击「快闭眼！」暂停查看，点击「已闭眼」恢复原档位，重启后也能恢复。
  - 自动截图至少间隔 **3 分钟**，截图最长边限制为 **1024 px**。
  - 前台命中黑名单关键词时拒绝截图且不上报窗口标题（默认：`1Password`、`Bitwarden`、`KeePass`、`银行`、`Bank`、`隐私`、`InPrivate`、`无痕`、`Incognito`）。
  - 检测到全屏或会议应用（默认：`Zoom`、`Teams`、`腾讯会议`、`wemeetapp`、`飞书会议`）时自动进入免打扰。
- **长期记忆与碎碎念**
  - 提供「猫猫记事本」与「悄悄话本」面板，并向已绑定主会话开放 `kimine_recall`、`kimine_remember`、`kimine_update_memory`、`kimine_forget` 按需记忆工具。
  - 「爱嘀咕」可选安静、偶尔（默认，每 45 分钟一次，每天最多 8 次）或话痨（每 15 分钟一次，每天最多 30 次）。主会话干活时顺路发出的心声每轮最多 2 条。
- **声音与呼噜声**
  - 气泡可选轻响、喵声、电子音或关闭。摸毛声跟着手速变化，醒着和睡着时有不同的呼噜声。
  - 「小嗓门」里能开关声音、调整总音量、语音和呼噜音量，选择不说话、叮！、喵语或像素哔哔，也能试听。静音时试听只会提示。

## 安装与运行

1. 先从 [Node.js 官网](https://nodejs.org) 安装 **Node.js 20 或更高版本**，装好后重启 Antigravity。钩子和侧面板需要系统能找到 `node` 命令。
2. 在 Windows x64 上安装基米奈插件，输入 `/kimine` 或从侧面板叫她出来。首次使用时确认下载约 158 MB 的运行时，请先留出至少 700 MB 空间。

### 制作安装包

在 `app/` 目录运行 `npm run pack:release -- --local`。本地测试包写入仓库根目录的 `dist/`，文件名带 `-local`，不可对外发布。需要本地的模型和精灵、`app/src/main/tray.png` 以及 `art/source/summon/` 中的三张插件图片。

正式打包用 `npm run pack:release`。先补全发布信息，在 LICENSE 中单独写明「角色美术授权依据」及覆盖模型和图标的授权范围。命令会构建桌宠、检查发布文件、运行 `agy plugin validate --strict` 并生成 ZIP 和 SHA-256。

### 公开安装（待发布）

- 桌面安装包下载：`[待发布占位：Release 下载地址]`
- AGY 插件市场安装入口：`[待发布占位：插件市场条目]`

### 本地开发构建与插件安装

仓库默认不包含私有角色美术资源（`app/src/renderer/actor/actor.json`、`app/src/renderer/sprites/neon/`、`art/source/` 均在 `.gitignore` 中）。无本地模型时仍可构建和运行，会自动降级到内置占位精灵。

1. 进入 `app/` 目录并安装依赖：
   ```powershell
   cd app
   npm install
   ```
2. 类型检查、构建或启动开发模式：
   ```powershell
   npm run typecheck
   npm run build
   # 或直接启动开发模式：
   npm run dev
   ```
3. 安装或卸载本地 Antigravity 插件：
   - 安装前请将召唤卡图片 `sleep.png`、`rise.png` 和插件图标 `logo.png` 放到 `art/source/summon/` 目录。
   ```powershell
   npm run plugin:install
   # 卸载：
   npm run plugin:uninstall
   ```

> **提示**：`plugin/plugin.json` 中的 `author`、`homepage`、`repository` 字段目前为发版占位符，正式发布前需替换为实际信息；`logo` 字段将在图标素材定稿后补入。

## 权限与隐私透明说明

- **仅本机回环通信**：桌宠本机状态服务仅监听 `127.0.0.1`，所有请求均需校验随机生成的 `x-agy-mascot-token` 令牌。
- **钩子范围（`plugin/hooks.json`）**：注册 `SessionStart`、`PreInvocation`、`PostInvocation`、`PreToolUse`、`PostToolUse`、`Stop`。仅对已绑定的桌面端主会话注入消息；绑定时由桌面端根会话的 `PreToolUse` 钩子提供会话 ID。
- **MCP 工具范围（`plugin/mcp_config.json`）**：
  - 仅限已绑定主会话：`kimine_say`（发言/心声）、`kimine_look`（按屏幕设置看一眼）、`kimine_recall`、`kimine_remember`、`kimine_update_memory`、`kimine_forget`。
  - 侧面板召唤控制：`kimine_summon_panel`、`kimine_pet_control`（只接受固定动作：查看状态、召唤、绑定、招手、回窝、下载安装、查看进度、取消、清理、开始菜单快捷方式。下载地址和校验值写死在插件里，下载和清理都要先经你确认，不执行任意命令）。
  - `kimine_pet_control` 的 `bind` 操作仅接受可选的 `nickname`，不接受会话 ID。等待授权超时或保存失败时会返回错误。
- **环境变量隔离**：启动桌宠进程时仅保留必要的系统目录与用户目录环境变量，不向 Electron 进程透传 `ANTIGRAVITY_*` 等令牌或密钥。
- **看屏幕隐私边界**：命中黑名单的窗口绝不截图、不上报标题；截图仅作为 MCP 工具结果返回给你自己的主会话上下文，本项目不会向任何第三方服务器上传截图、聊天记录或记忆数据。
- **本地数据目录**：绑定状态、设置、聊天记录与记忆文件均保存在本机 `~/.agy-mascot/` 目录（及 Electron `userData` 目录）。

## 开源协议与素材来源声明

本项目采用**代码与美术素材分离**的许可方式（详见 [LICENSE](LICENSE)）：

- **源代码与文档**：采用 **MIT License**（不含下方角色美术、3D 模型与视觉素材）。
- **角色原画、衍生 3D 模型与精灵素材**：**不适用 MIT 协议**，保留所有权利，禁止未经授权的再分发或商用。
  - 角色原画致谢与授权状态：`[待补充：原作者授权说明与署名方式]`
- **音频素材**。两段呼噜均由 Google Flow（Omni 1.2 Flash）按项目参考画面生成，不属于公有领域。其余声音由代码合成。详见 [app/src/renderer/audio/SOURCES.md](app/src/renderer/audio/SOURCES.md)。
- **内置字体**：遵循 `app/src/renderer/fonts/OFL.txt`（SIL Open Font License）。

---

<a id="english-overview"></a>
## English Overview

**Kimine** is a companion 3D/pixel desktop pet for **Antigravity Desktop** on **Windows 10 / 11**. Instead of running a separate chat brain, it binds to a single desktop main session: messages sent from the pet are injected into that session via Antigravity hooks, sub-agents appear alongside the pet as mini cats, and replies, inner thoughts, and optional on-demand screen peeks stay strictly tied to your local session.

Key features include real-time WebGL2 3D animation and physics (with automatic graceful fallback to the built-in 2D placeholder sprite and a one-time notice if `app/src/renderer/actor/actor.json` is missing), an auxiliary summon pane (`aux_pane`) and `/kimine` ("基米奈") slash command, configurable global hide/show shortcuts (`Ctrl+Alt+N` by default), four-mode screen watching (`peek` / `watch` / `summon` / `off`) with a default privacy blacklist, persistent local memory tools, chatter frequency controls, and Web Audio SFX including separate awake and sleeping purr loops (see `app/src/renderer/audio/SOURCES.md`).

All local IPC stays on `127.0.0.1` with per-instance token authentication. Public installers and marketplace listings are not yet published. Source code and character artwork are licensed **separately** — see [LICENSE](LICENSE): source code is under MIT, while character artwork, 3D models, textures, and sprites are **NOT** MIT-licensed (`[Authorization details pending]`).
