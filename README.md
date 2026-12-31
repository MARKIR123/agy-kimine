<div align="center">

<img src="https://github.com/MARKIR123/agy-kimine/blob/showcase/hero.gif?raw=true" width="800" alt="基米奈：住在桌面上的像素猫娘，只认你的一个 Antigravity 会话。下面排着七个她，在走路、看手机、伸懒腰、赌气、眼泪汪汪、挥手和发呆。">

# 基米奈 Kimine

**住在桌面上的像素猫娘，给 Antigravity 桌面端做的桌宠。**

嘴上说着「才不是在等你」，其实一直在旁边看着。

[安装](#安装) · [设置](#猫猫设置) · [隐私](#隐私) · [开发](#开发) · [协议](#协议与素材) · [English](#english)

</div>

> **美术**：[Oo肥鱼O](https://search.bilibili.com/all?keyword=Oo%E8%82%A5%E9%B1%BCO)（Bilibili）。基米奈参考老师视频里的哈基米，已获老师同意，作为免费插件发布。谢谢肥鱼老师！
>
> Gemini 娘原设计：ZipZipPipe。立绘、3D 模型和图标由本项目借助 AI 制作。请勿商用，也不要把角色素材拆出来另用。

## 她平时在干什么

<p align="center"><img src="https://github.com/MARKIR123/agy-kimine/blob/showcase/showcase.png?raw=true" width="800" alt="六个日常动作：挥手、伸懒腰、看手机、被拎起来、睡觉、连窝端走"></p>

- **可以摸，也可以拎。** 摸头会眯眼打呼噜，摸太久会自己走开。拎不同的地方，反应也不一样，惹急了会炸毛。
- **有自己的作息。** 散步、伸懒腰、打哈欠，困了就爬进窝。睡着时可以连窝一起端走。
- **陪你干活。** 她只绑定一个 Antigravity 主会话。你在忙，她就在旁边看手机。会话派出子代理时，旁边会多出几只小猫「基米」。
- **能说话。** 在桌宠里打字，消息直接发进那个会话，回复和心声再从她的气泡里冒出来。她没有第二个脑子。

角色是实时渲染的 3D 模型，再画成像素。头发、耳朵、裙子和尾巴都有物理。

## 猫猫设置

<p align="center"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/MARKIR123/agy-kimine/blob/showcase/settings-dark.png?raw=true">
  <img src="https://github.com/MARKIR123/agy-kimine/blob/showcase/settings-light.png?raw=true" width="770" alt="设置窗口的小嗓门页：音量、四种说话声音和撸猫呼噜">
</picture></p>

右键她，选「猫猫设置…」。选东西的时候，桌面上的她会盯着你的鼠标，还会有反应。

| 想做什么 | 怎么做 |
| --- | --- |
| 叫她出来 | 打开 Antigravity 她就来，关掉时她会来道别；也可以在对话里输入 `/kimine` |
| 让她认这个会话 | `/kimine 绑定`，也可以加昵称，例如 `/kimine 绑定 工作` |
| 送她回窝 | `/kimine 回窝`，或右键「送她回窝」 |
| 让她躲一会儿 | `Ctrl+Alt+N`，可以在设置里换 |
| 不让她看屏幕 | 右键「快闭眼！」 |

## 安装

> 还在预览阶段，安装包 `[待发布]`，下面的 `release` 分支现在还不存在。直接安装仓库主页只会得到源码，叫不出她。

需要 **Windows 10 / 11（x64）**、**Antigravity 桌面端**、**[Node.js 20](https://nodejs.org) 或更高版本**和 **[Git](https://git-scm.com)**。装好后重启 Antigravity。

1. 在终端运行：

   ```powershell
   agy plugin install https://github.com/MARKIR123/agy-kimine/tree/release
   ```

2. 打开 Antigravity，在你常用的主会话里输入 `/kimine`。第一次会先问你，同意后才下载约 158 MB 的 Electron 运行时，请留出至少 700 MB 空间。
3. 等她出来，再输入 `/kimine 绑定`，她就认住这个会话了。

<details>
<summary>Antigravity 自己就是 Electron 应用，为什么还要装 Node.js？</summary>

插件的钩子和侧面板要靠系统里的 `node` 命令运行。Antigravity 内置的 Node.js 没有给它们提供可用的入口。下载的 158 MB 是 Electron，用来显示桌面上的她，和 Node.js 是两回事。

</details>

## 隐私

- 聊天记录、记忆和设置都存在本机的 `~/.agy-mascot/`，本项目没有自己的服务器。
- 默认只看前台程序名和窗口标题，不截图。截图要你开启或明确要求才会有，结果交给你绑定的会话。
- 密码管理器、银行和无痕窗口默认在隐私名单里，不截图，也不上报标题。

<details>
<summary>权限和数据的完整说明</summary>

- **仅本机回环通信**：桌宠本机状态服务仅监听 `127.0.0.1`，所有请求均需校验随机生成的 `x-agy-mascot-token` 令牌。
- **钩子范围（`plugin/hooks.json`）**：注册 `SessionStart`、`PreInvocation`、`PostInvocation`、`PreToolUse`、`PostToolUse`、`Stop`。仅对已绑定的桌面端主会话注入消息；绑定时由桌面端根会话的 `PreToolUse` 钩子提供会话 ID。
- **MCP 工具范围（`plugin/mcp_config.json`）**：
  - 仅限已绑定主会话：`kimine_say`（发言/心声）、`kimine_look`（按屏幕设置看一眼）、`kimine_recall`、`kimine_remember`、`kimine_update_memory`、`kimine_forget`。
  - 侧面板召唤控制：`kimine_summon_panel`、`kimine_pet_control`（只接受固定动作：查看状态、召唤、绑定、招手、回窝、下载安装、查看进度、取消、清理、开始菜单快捷方式。下载地址和校验值写死在插件里，下载和清理都要先经你确认，不执行任意命令）。
  - `kimine_pet_control` 的 `bind` 操作仅接受可选的 `nickname`，不接受会话 ID。等待授权超时或保存失败时会返回错误。
- **环境变量隔离**：启动桌宠进程时仅保留必要的系统目录与用户目录环境变量，不向 Electron 进程透传 `ANTIGRAVITY_*` 等令牌或密钥。
- **看屏幕隐私边界**：命中黑名单的窗口绝不截图、不上报标题；截图仅作为 MCP 工具结果返回给你自己的主会话上下文，本项目不会向任何第三方服务器上传截图、聊天记录或记忆数据。
- **本地数据目录**：绑定状态、设置、聊天记录与记忆文件均保存在本机 `~/.agy-mascot/` 目录（及 Electron `userData` 目录）。

</details>

<details>
<summary>完整功能清单</summary>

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
  - 在「猫猫设置…」的「外观召唤」页调整个头大小和自动召唤。默认打开 Antigravity 或在绑定会话发消息就会叫她出来，送她回窝后有 10 分钟冷却。Antigravity 关闭后她会先挽留你，10 秒没人理就挥手道别再退出；你也可以把她留下。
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

</details>

## 开发

仓库里没有角色模型和立绘，直接运行会看到占位小人。

<details>
<summary>本地构建、安装插件和打包</summary>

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

### 制作安装包

在 `app/` 目录运行 `npm run pack:release -- --local`。本地测试包写入仓库根目录的 `dist/`，文件名带 `-local`，不可对外发布。需要本地的模型和精灵、`app/src/main/tray.png` 以及 `art/source/summon/` 中的三张插件图片。

正式打包用 `npm run pack:release`。命令会先核对版本、署名和 LICENSE 里的「角色美术授权依据」，再构建桌宠、检查发布文件、运行 `agy plugin validate --strict` 并生成 ZIP 和 SHA-256。

</details>

## 协议与素材

本项目采用**代码与美术素材分离**的许可方式（详见 [LICENSE](LICENSE)）：

- **源代码与文档**：采用 **MIT License**（不含下方角色美术、3D 模型与视觉素材）。
- **角色立绘、3D 模型、像素图和图标**：**不适用 MIT 协议**。美术署名 **Oo肥鱼O**，Gemini 娘原设计 **ZipZipPipe**。
  - 肥鱼老师同意本项目作为免费插件发布到 GitHub 和 Antigravity 插件市场。你可以免费使用插件，想推荐给别人请分享本仓库链接；转载素材、拆出另用、改作或商用，需要另外征得权利人同意。
- **音频素材**。两段呼噜均由 Google Flow（Omni 1.2 Flash）按项目参考画面生成，不属于公有领域。其余声音由代码合成。详见 [app/src/renderer/audio/SOURCES.md](app/src/renderer/audio/SOURCES.md)。
- **内置字体**：遵循 `app/src/renderer/fonts/OFL.txt`（SIL Open Font License）。

---

<a id="english"></a>
<details>
<summary><b>English</b></summary>

**Kimine** is a companion 3D/pixel desktop pet for **Antigravity Desktop** on **Windows 10 / 11**. Instead of running a separate chat brain, it binds to a single desktop main session: messages sent from the pet are injected into that session via Antigravity hooks, sub-agents appear alongside the pet as mini cats, and replies, inner thoughts, and optional on-demand screen peeks stay strictly tied to your local session.

Key features include real-time WebGL2 3D animation and physics (with automatic graceful fallback to the built-in 2D placeholder sprite and a one-time notice if `app/src/renderer/actor/actor.json` is missing), an auxiliary summon pane (`aux_pane`) and `/kimine` ("基米奈") slash command, configurable global hide/show shortcuts (`Ctrl+Alt+N` by default), four-mode screen watching (`peek` / `watch` / `summon` / `off`) with a default privacy blacklist, persistent local memory tools, chatter frequency controls, and Web Audio SFX including separate awake and sleeping purr loops (see `app/src/renderer/audio/SOURCES.md`).

All local IPC stays on `127.0.0.1` with per-instance token authentication. Public installers and marketplace listings are not yet published. Source code and character artwork are licensed **separately** — see [LICENSE](LICENSE): source code is under MIT, while character artwork, 3D models, textures, and sprites are **NOT** MIT-licensed. Art credit: **Oo肥鱼O** (Bilibili), who agreed to this free plugin being published. Original Gemini character design: **ZipZipPipe**. Non-commercial use only.

</details>
