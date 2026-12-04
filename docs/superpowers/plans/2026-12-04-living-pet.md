# 有想法的桌宠 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让大氖猫有本地情绪、会在桌面上溜达、按用户选的档位看屏幕，并每隔几分钟主动开口，说话时由大模型调用工具配表情、姿势和动作。

**Architecture:** 渲染进程里的纯逻辑情绪引擎（`mood.ts`）每秒更新并驱动 `BigCatBrain` 的待机行为；主进程提供屏幕上下文（前台窗口、空闲时间、全屏、截图）、窗口行走 `walkTo` 和"心跳"提问；大脑通过 MCP 新增的表演工具回调渲染进程执行表演。

**Tech Stack:** Electron + TypeScript（vitest），MCP stdio 服务 `app/mcp/pet-tools.mjs`，本地 HTTP `state-server`，Antigravity ACP。

**Spec:** `docs/superpowers/specs/2026-12-04-living-pet-design.md`

## Global Constraints

- 默认看屏幕档位 `peek`；档位 `'peek' | 'watch' | 'summon' | 'off'`，界面名：偷瞄 / 围观 / 叫我才看 / 关闭。
- 主动开口间隔：上次开口或用户互动后 3～5 分钟内随机；每小时上限 12 次；连续 3 次气泡未被点击则间隔加倍，用户互动后复原。
- 截图：长边缩到 1024 px，两次至少间隔 3 分钟；只在内存，不写盘、不进日志；只发给大脑对话。
- 勿扰：系统空闲 < 3 s（`powerMonitor.getSystemIdleTime()`）、前台全屏、前台是开会程序（默认 Zoom、Teams、腾讯会议、飞书会议）、正在交互（撸 / 拖 / 输入框开）。
- 黑名单默认：密码管理器（1Password、Bitwarden、KeePass）、银行关键字（"银行"、"Bank"）、"隐私"/"InPrivate"/"无痕"/"Incognito"。命中视同 `off`。
- 溜达：只沿当前显示器工作区底边，离家不超过工作区宽度一半。
- 情绪值域 0～100；初值 boredom 30、curiosity 30、energy 80、affection 50。
- 不挂全局键盘钩子，不记录任何输入内容。
- 所有新用户可见文字用中文。

## Review Focus

1. 前台窗口查询失败或超时（PowerShell 起不来、权限不足）：屏幕上下文返回 `null`，心跳照常但不提屏幕，主进程不卡顿 → Task 3 测试 `foreground probe failure yields null`。
2. 大模型调用不存在的姿势 / 表情名：执行端回退为 idle / 不变，并给工具返回错误文字 → Task 6 测试 `unknown pose falls back`。
3. 溜达途中用户拖动她或开始打字：立即停止行走，拖动放下处成为新家；打字时走回家 → Task 5 测试 `drag during roam sets new home`、`input during roam returns home`。
4. 心跳期间用户在输入框里提问：两者串行（复用 `brainTurnChain`），气泡不互相覆盖 → Task 7 测试 `heartbeat queues behind user turn`。
5. 多显示器 / 工作区变化时她在外面：目标点钳制在当前显示器工作区内 → Task 5 测试 `roam target clamped to work area`。

---

### Task 1: 情绪引擎 `mood.ts`

**Files:**
- Create: `app/src/renderer/stage/mood.ts`
- Test: `app/test/mood.test.ts`

**Interfaces:**
- Produces:
  - `type MoodKey = 'boredom' | 'curiosity' | 'energy' | 'affection'`；`type Mood = Record<MoodKey, number>`。
  - `type MoodEvent = { kind: 'pet_enjoy' } | { kind: 'pet_annoyed' } | { kind: 'talked' } | { kind: 'roamed' } | { kind: 'app_switched' } | { kind: 'screen_changed' } | { kind: 'agent_event' } | { kind: 'slept'; minutes: number } | { kind: 'delta'; delta: Partial<Mood> }`。
  - `class MoodEngine { constructor(opts?: MoodOptions & { now?: number }); get mood(): Mood; tick(now: number, ctx: { hour: number; interacting: boolean }): void; apply(ev: MoodEvent, now: number): void; summary(): string }`。
  - `MoodOptions`：`boredomPerMin` 4、`energyPerHour` 20、`nightEnergyFactor` 2（22:00～6:00）、`curiosityDecayPerMin` 6、`affectionDecayPerHour` 5；事件幅度：pet_enjoy boredom −15 affection +5；pet_annoyed affection −5；talked boredom −30 affection +5；roamed boredom −40 energy −5；app_switched curiosity +15；screen_changed curiosity +10；agent_event curiosity +10；slept energy +3/分钟；delta 每项钳制到 ±30。
  - `summary()` 返回一句中文概括（如"有点无聊，精神不错"），按最高/最低的值拼。

- [ ] **Step 1: 写失败测试**：`boredom rises 4 per minute when alone`；`interacting pauses boredom growth`；`energy drains twice as fast at night`；`pet_enjoy lowers boredom and raises affection`；`delta is clamped to ±30 and values to 0..100`；`summary mentions the most extreme value`。
- [ ] **Step 2: `npx vitest run test/mood.test.ts` 确认失败。**
- [ ] **Step 3: 实现。**
- [ ] **Step 4: 测试通过。**
- [ ] **Step 5: Commit** `feat(pet): local mood engine`

### Task 2: 情绪驱动待机行为

**Files:**
- Modify: `app/src/renderer/stage/bigcat.ts`
- Modify: `app/src/renderer/main.ts`（创建 `MoodEngine`，每秒 `tick`，把撸 / 拖 / 报告 / 对话事件 `apply` 进去）
- Test: `app/test/bigcat.test.ts`

**Interfaces:**
- Consumes: Task 1 `MoodEngine`、`Mood`；已合入的 `idle_act_*` 选择逻辑。
- Produces:
  - `BigCatBrain.setMood(mood: Mood): void`（每秒由 main 调用）。
  - 小动作按情绪加权：energy < 25 → 优先 `idle_act_yawn` / `idle_act_rub_eyes`；energy < 10 且空闲 → 直接 `doze`（不再等 10 分钟）；boredom > 60 → 优先 `idle_act_pace` / `idle_act_stretch`；curiosity > 60 → 优先 `idle_act_look_up` / `idle_act_look_back` / `idle_act_think`。加权 = 匹配的候选概率 ×3；没有匹配的图时退回均匀随机。
  - `get wantsRoam(): boolean`：boredom ≥ 75 持续 ≥ 60 s 且空闲（非交互、非报告、非 doze）时为 true；`roamStarted()` / `roamEnded()` 由 Task 5 调用。

- [ ] **Step 1: 写失败测试**：`low energy prefers yawn`；`very low energy dozes early`；`bored prefers pace`；`curious prefers look_up`；`falls back to uniform when no matching anims`；`wantsRoam after 60s of high boredom`；`wantsRoam false while interacting`。
- [ ] **Step 2: 确认失败。**
- [ ] **Step 3: 实现；main.ts 接线（`setInterval` 1 s：`mood.tick` → `bigCat.setMood`；在现有 rubStroke / setDragged / report / askBrain 处 `mood.apply`）。**
- [ ] **Step 4: 全量测试、typecheck 通过。**
- [ ] **Step 5: Commit** `feat(pet): mood-weighted idle behavior`

### Task 3: 屏幕上下文服务（主进程）

**Files:**
- Create: `app/src/main/screen-context.ts`
- Modify: `app/src/shared/types.ts`（`Settings` 加 `screenWatch`、`screenBlacklist: string[]`、`meetingApps: string[]`）、`app/src/main/window.ts`（设置默认值与持久化、托盘菜单"看屏幕"子菜单）、`app/src/renderer/ui/context-menu.ts`（右键菜单同一子菜单 + "现在别看"）
- Test: `app/test/screen-context.test.ts`、`app/test/context-menu.test.ts`

**Interfaces:**
- Produces:
  - `type ScreenWatch = 'peek' | 'watch' | 'summon' | 'off'`。
  - `interface ForegroundInfo { app: string; title: string; fullscreen: boolean }`。
  - `class ScreenContext { constructor(deps: { probe(): Promise<ForegroundInfo | null>; idleSeconds(): number; capture(maxSide: number): Promise<Buffer | null>; now(): number }); foreground(): Promise<ForegroundInfo | null>; isBlocked(fg: ForegroundInfo | null, s: Settings): boolean; isMeeting(fg, s): boolean; doNotDisturb(fg, s, interacting: boolean): boolean; maybeCapture(s: Settings, reason: 'heartbeat' | 'summon'): Promise<Buffer | null> }`。
  - 默认 `probe`：PowerShell 一次性脚本取前台窗口进程名与标题、窗口矩形与所在显示器比对判断全屏；超时 1500 ms 返回 null；不阻塞主线程（`execFile` 异步）。`capture` 用 `desktopCapturer.getSources({ types: ['screen'], thumbnailSize })` 取前台所在显示器，PNG Buffer。
  - `maybeCapture`：仅 `watch`（reason heartbeat）或 `summon`（reason summon）时截；被黑名单挡住返回 null；heartbeat 两次间隔 < 180 s 返回 null。
  - MenuAction 加 `setScreenWatch:${ScreenWatch}`。

- [ ] **Step 1: 写失败测试**（全部用假 deps）：`foreground probe failure yields null`；`blacklist matches app or title case-insensitively`；`meeting app triggers do-not-disturb`；`idle under 3s triggers do-not-disturb`；`fullscreen triggers do-not-disturb`；`peek never captures`；`watch captures at most once per 3 minutes`；`summon captures only on summon`；`blocked window never captures`；context-menu：`screen watch submenu shows four modes with current checked`。
- [ ] **Step 2: 确认失败。**
- [ ] **Step 3: 实现。**
- [ ] **Step 4: 全量测试、typecheck 通过。**
- [ ] **Step 5: Commit** `feat(pet): screen context with peek/watch/summon modes`

### Task 4: 大脑提问支持图片与心跳

**Files:**
- Modify: `app/src/main/acp/manager.ts`（`runPrompt` 接受内容块数组；新增 `askBrainBlocks(blocks, onChunk)`）
- Modify: `app/src/main/index.ts`（新增 IPC `pet:heartbeat`，与 `pet:ask-brain` 共用 `brainTurnChain` 串行）
- Modify: `app/src/preload/index.ts`（`heartbeat(payload)`、`onSpeech(cb)`）
- Create: `app/src/main/brain/heartbeat.ts`
- Test: `app/test/heartbeat.test.ts`、`app/test/acp-manager.test.ts`（若已有对应文件则在其中加）

**Interfaces:**
- Consumes: Task 3 `ScreenContext`。
- Produces:
  - `type PromptBlock = { type: 'text'; text: string } | { type: 'image'; mimeType: 'image/png'; data: string }`（base64）。
  - `buildHeartbeatPrompt(input: { moodSummary: string; mood: Mood; hour: number; fg: ForegroundInfo | null; mode: ScreenWatch; events: string[]; hasImage: boolean }): string`：以 `【心跳】` 开头，列出情绪四值与概括、时间段、屏幕信息（peek/watch 给程序名与标题；被挡或 off 写"现在看不到屏幕"）、最近事件（最多 5 条），最后一句"想说就说一两句，不想打扰就只做表演或什么都不做"。
  - IPC `pet:heartbeat`（渲染 → 主）：`{ mood: Mood; moodSummary: string; events: string[]; interacting: boolean; reason: 'heartbeat' | 'summon' }`；主进程取前台、判断勿扰（heartbeat 时勿扰则直接丢弃）、按档位截图、组装 blocks、`askBrainBlocks`，回复流式发 `pet:speech`（`(chunk: string, done: boolean)`）。
- [ ] **Step 1: 写失败测试**：`heartbeat prompt lists mood, screen and events`；`off mode says cannot see screen`；`image block attached only when capture returned`；`heartbeat dropped under do-not-disturb`；`heartbeat queues behind user turn`（模拟 askBrain 进行中，心跳在其后执行）；manager：`runPrompt sends image blocks verbatim`。
- [ ] **Step 2: 确认失败。**
- [ ] **Step 3: 实现。**
- [ ] **Step 4: 全量测试、typecheck 通过。**
- [ ] **Step 5: Commit** `feat(brain): heartbeat prompts with optional screenshot`

### Task 5: 出门溜达

**Files:**
- Modify: `app/src/main/window.ts`（`walkTo(x: number, speedPxPerSec: number): Promise<'arrived' | 'cancelled'>`、`cancelWalk()`、`getHome()` / `setHome()`；按 60 fps 定时器在主进程平移窗口，y 固定贴工作区底边）
- Modify: `app/src/preload/index.ts`、`app/src/main/index.ts`（IPC `pet:walk-to`、`pet:walk-cancel`、`pet:walk-state`）
- Create: `app/src/renderer/stage/roam.ts`
- Modify: `app/src/renderer/stage/bigcat.ts`（`setWalking(dir: 'l' | 'r' | null)` → update() 返回 `walk_l` / `walk_r`，缺图回退 `idle`）、`app/src/renderer/main.ts`（接线）
- Test: `app/test/roam.test.ts`、`app/test/window-geometry.test.ts`（钳制函数）

**Interfaces:**
- Consumes: Task 2 `wantsRoam` / `roamStarted` / `roamEnded`；Task 3 勿扰判断（经 IPC `pet:dnd-state` 每秒推送 `{ dnd: boolean }` 给渲染进程）。
- Produces:
  - `clampRoamTarget(homeX: number, targetX: number, workArea: Rect, winW: number): number`（`window-geometry.ts`）：离家 ≤ workArea.width/2，且窗口完全在工作区内。
  - `class RoamController { constructor(deps); update(now, s: { wantsRoam: boolean; dnd: boolean; interacting: boolean }): void; onDragDropped(): void }`，阶段 `home → walking_out → lingering(4～10 s，播 look_back/sit 小动作) → walking_home → home`；dnd 或 interacting 时：walking_out / lingering 立即转 walking_home；拖动放下 → 取消行走、放下处 setHome、回到 home。
  - 速度 40 px/s（×当前缩放）；行走方向决定 `walk_l` / `walk_r`。
- [ ] **Step 1: 写失败测试**：`roam target clamped to work area`；`goes out when wantsRoam and not dnd`；`input during roam returns home`；`drag during roam sets new home`；`lingers then returns`；`walking anim falls back to idle without walk art`。
- [ ] **Step 2: 确认失败。**
- [ ] **Step 3: 实现。**
- [ ] **Step 4: 全量测试、typecheck；`npm run dev` 手动：把 boredom 调高（dev 预览面板或临时选项）看她走出去再回来。无头环境跳过并说明。**
- [ ] **Step 5: Commit** `feat(pet): roam along the screen bottom`

### Task 6: 表演工具

**Files:**
- Modify: `app/mcp/pet-tools.mjs`（新工具 `emote`、`pose`、`move`、`set_mood`）
- Modify: `app/src/shared/types.ts`（`BrainHttpHandlers` 加 `perform(action: PerformAction): PerformResult`）、`app/src/main/brain/tools.ts`、`app/src/main/state-server.ts`（`/brain/perform` 路由）、`app/src/main/index.ts`（转发 `pet:perform` 到渲染进程并等待结果，超时 1000 ms 返回 ok）
- Create: `app/src/renderer/stage/perform.ts`
- Modify: `app/src/renderer/main.ts`、`app/src/renderer/stage/bigcat.ts`（`playPerformance(anim: string, ms: number, now)`：在空闲 / 说话期间临时覆盖动画，交互立即打断）
- Test: `app/test/perform.test.ts`、`app/test/brain-tools.test.ts`（已有则追加）、`app/test/state-server.test.ts`

**Interfaces:**
- Produces:
  - `type PerformAction = { kind: 'emote'; face: string } | { kind: 'pose'; name: string; ms?: number } | { kind: 'move'; to: 'home' | 'left' | 'right' | 'toward_cursor' } | { kind: 'set_mood'; delta: Partial<Mood> }`；`type PerformResult = { ok: true } | { ok: false; error: string }`。
  - `buildPerformCatalog(atlas: AtlasJson): { faces: string[]; poses: string[] }`：faces = 现有表情 anim / 部件组合的固定映射表中 atlas 实际存在者（happy→`pet_enjoy`、smug→`pet_enjoy@smug`、annoyed→`pet_annoyed`、sleepy→`idle_act_yawn`/`doze`、thinking→`think`、surprised→`shocked`…，表写在 perform.ts）；poses = `idle`、`think`、`cheer`、`clap`、`listen` 及全部 `idle_act_*`（去前缀）中 atlas 存在者。渲染进程启动时把目录发给主进程，主进程写进人设附录与 MCP 工具描述的枚举。
  - `executePerform(action, ctx): PerformResult`：未知 face/pose → `{ ok:false, error:'没有这个姿势：…' }` 且不改动画；`move` 走 Task 5 RoamController（被勿扰挡住返回 ok 但不动）；`set_mood` 走 `MoodEngine.apply({kind:'delta'})`。
- [ ] **Step 1: 写失败测试**：`unknown pose falls back`；`emote maps to existing anim`；`catalog lists only anims present in atlas`；`move blocked by dnd is a silent no-op`；`set_mood clamps delta`；state-server：`POST /brain/perform requires token and forwards action`；pet-tools：`lists emote, pose, move, set_mood`。
- [ ] **Step 2: 确认失败。**
- [ ] **Step 3: 实现。**
- [ ] **Step 4: 全量测试、typecheck 通过。**
- [ ] **Step 5: Commit** `feat(brain): performance tools for emote, pose, move and mood`

### Task 7: 主动开口调度与说话气泡

**Files:**
- Create: `app/src/renderer/stage/talk-scheduler.ts`、`app/src/renderer/ui/speech.ts`（头顶气泡，复用 `bubble.ts` 的像素样式）
- Modify: `app/src/renderer/main.ts`（接线：调度 → `window.pet.heartbeat` → `onSpeech` 显示气泡；点击气泡打开现有输入框）、`app/src/renderer/ui/context-menu.ts`（"帮我看看" → `heartbeat({reason:'summon'})`）、`app/src/main/brain/persona.ts`（追加桌宠模式段落）
- Test: `app/test/talk-scheduler.test.ts`、`app/test/ui-dom.test.ts`

**Interfaces:**
- Consumes: Task 1 `MoodEngine`；Task 4 `heartbeat` / `onSpeech`；Task 6 表演目录。
- Produces:
  - `class TalkScheduler { constructor(opts: { random: () => number; minMs: 180_000; maxMs: 300_000; maxPerHour: 12; ignoreLimit: 3 }); due(now, s: { mood: Mood; dnd: boolean; interacting: boolean }): boolean; onSpoke(now): void; onUserInteraction(now): void; onBubbleIgnored(): void; onBubbleClicked(now): void }`：开口条件 boredom ≥ 50 或 curiosity ≥ 50，且非 dnd、非交互；不满足时把这一窗口推迟到下一个随机时刻。
  - `SpeechBubble.show(text: string)`：按字数停留 `clamp(4000 + 250×字数, 4000, 8000)` ms；流式追加；点击回调。
  - 人设追加：心跳消息的含义；回复不超过 2 句；像猫一样好奇调皮、偶尔傲娇；说话尽量配 `emote`/`pose`，不要连续两次用同一个；不想打扰时可以只表演或不回复；工具枚举由程序附在人设末尾。
- [ ] **Step 1: 写失败测试**：`first talk within 3 to 5 minutes`；`not due under dnd or interaction`；`max 12 per hour`；`interval doubles after 3 ignored bubbles and resets on click`；`low boredom and curiosity defers`；ui-dom：`speech bubble stays 4 to 8 seconds by length and opens input on click`。
- [ ] **Step 2: 确认失败。**
- [ ] **Step 3: 实现。**
- [ ] **Step 4: 全量测试、typecheck；`npm run dev` 手动（无头跳过并说明）。**
- [ ] **Step 5: Commit** `feat(pet): proactive talk with speech bubble`

---

## 美术线（与程序并行）

每张走 `docs/superpowers/plans/2026-12-03-petting.md` Task 8 的流程（GPT 新会话出草稿 → 用户审 → 定稿 → Hydrogen 复核 → 注册进 `rig.json` / `anims.json` → `pack.py`）。程序按名字自动从回退切到新图。

### Task 8: 美术批次（按顺序）

1. `walk_l` / `walk_r`：各 2～4 张，原作 M-037 节奏（每张 2～4 帧），不能镜像。
2. 犯困：`idle_act_yawn`（打哈欠伸懒腰）、`idle_act_rub_eyes`（揉眼点头）。
3. 好奇：`idle_act_look_up`（M-038）、`idle_act_look_back`（M-053）、`idle_act_think`（定稿 M-046）。
4. 其他：`idle_act_scratch`（M-045）、`idle_act_tiptoe`（M-061）、`idle_act_sit`（M-060）、`idle_act_pace`（踱步，可复用 walk 帧左右各走几步）、`idle_act_stretch`。
