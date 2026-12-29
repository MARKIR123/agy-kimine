# 睡觉与脾气 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 她会犯困、拖窝睡觉、难叫醒、有起床气，并且记得谁吵过她。

**Architecture:** 睡觉和脾气各是一个纯逻辑类，时间由外面传入，桌宠和预览页共用同一份。主进程只负责读写存档。3D 姿势由睡觉状态连续算出，猫窝是夹在她前后的两张像素图。

**Tech Stack:** TypeScript、Electron、vitest，现有的 3D 现场渲染。

**Spec:** `docs/superpowers/specs/2026-12-29-sleep-and-temper-design.md`

## Global Constraints

- 有猫的特征，不做真猫动作。3D 是默认渲染，2D 只用于特效和道具。
- 睡觉不能推迟、丢掉或挡住主会话消息，也不能压掉需要用户处理的提醒。
- 记仇只影响动作、表情和口气，不影响回答。
- 表情和姿势不许一帧跳变。「减少动态效果」时只有静态睡姿。
- `art/source/**`、`actor.json`、`sprites/neon/` 是私有素材，不许提交。
- 不启动、不操作用户正在运行的桌宠。截图用隐藏窗口。

## Review Focus

- 电脑休眠几小时后恢复：按「离开」结算一次，不能当成她醒着熬了几小时。（Task 2）
- 存档缺字段、数字越界、是半截 JSON、系统时间被往回调：用默认值或夹到范围内，照常启动。（Task 2、3）
- 她睡着时用户打字，回复还没来又戳她：消息照常送达和显示，戳仍算数。（Task 1、5）
- 睡着时用户一次双击，或按下时手抖几像素：分别算 2 下和 1 下戳，不误判成摸。（Task 5）
- 正在进窝或收窝时被拎起、退出桌宠或切到 2D：不留下没人的窝，也不卡在中间状态。（Task 1、5）

---

### Task 1：睡觉状态 `app/src/renderer/stage/sleep.ts`

**Files:** Create `app/src/renderer/stage/sleep.ts`；Test `app/test/sleep.test.ts`

**Interfaces — Produces:**
```ts
export const SLEEP = {
  drowsyEnergy: 60, drowsyIdle: 300_000, tiredEnergy: 25, tiredIdle: 60_000,
  nod: 90_000, nesting: 4_000, deepen: 300_000, wakeEnergy: 90,
  pokesLight: 3, pokesDeep: 6, pokeForget: 20_000,
  liftWake: 3_000, talkRest: 60_000, waking: 6_000, packing: 2_500,
  rollMin: 120_000, rollMax: 300_000,
};
export type SleepPhase = 'awake'|'drowsy'|'nesting'|'asleep'|'waking'|'grumpy'|'packing';
export type SleepPose = 'side'|'prone';
export type PokeReaction = 'swat'|'push'|'roll'|'glare'|'wake';
export type SleepEvent = { kind:'fell_asleep' } | { kind:'woke'; cause:'rested'|'poked'|'shaken'|'dropped'; depth:number };
export interface SleepInput { energy:number; idleMs:number; blocked:boolean; grumpyMs:number }
export class Sleep {
  phase: SleepPhase; since: number; depth: number; pose: SleepPose;
  pokes: number; held: boolean; roused: boolean;
  last?: { kind: PokeReaction|'nuzzle'|'ear'; at: number; side: -1|1 };
  readonly pokesNeeded: number; readonly inNest: boolean; readonly sleeping: boolean;
  constructor(random?: () => number);
  update(now: number, input: SleepInput): void;
  startAsleep(now: number): void;
  poke(now: number, side: -1|1): PokeReaction | null;   // null = 没在窝里睡，按平时处理
  stroke(now: number, side: -1|1): void;
  notice(now: number): void;                            // 主会话有动静，只动耳朵
  talk(now: number, active: boolean): void;             // 半睁眼应答，不算吵醒
  lift(now: number): void; shake(now: number): void; putDown(now: number, hard: boolean): void;
  interrupt(now: number): void;                         // 打瞌睡时碰一下、切换渲染等：回到 awake
  takeEvents(): SleepEvent[];
}
```
`blocked` 表示正在走路、被拎、菜单或输入框打开、正在回答。`grumpyMs` 由 Task 2 给出。

- [ ] **Step 1：写失败的测试**，每条一个 `it`：
  - 精力 59、闲 300 s → `drowsy`；精力 61 → 仍 `awake`；精力 24、闲 60 s → `drowsy`；`blocked` 时不进入。
  - `drowsy` 时 `interrupt` → `awake`；连续 90 s → `nesting` → 4 s 后 `asleep`，发出一次 `fell_asleep`。
  - `depth` 在 0 / 150 s / 300 s 为 0 / 0.5 / 1，之后不再涨。
  - `pokesNeeded` 在 depth 0 / 1 时为 3 / 6。浅睡三下依次为 `swat`、`glare`、`wake`；沉睡六下首尾为 `swat`、`glare`、`wake`，中间为 `push` 或 `roll`，且至少各出现一次。
  - 戳一下后 20 s 没再戳，`pokes` 归零。`wake` 后 `phase==='grumpy'`，事件为 `poked` 并带被吵醒那一刻的 depth。
  - `stroke` 100 次不增加 `pokes`、不醒。
  - `lift` 后 2.9 s `putDown(false)` → 还在 `asleep`；满 3 s → `woke/shaken`；`shake` 立刻醒；`putDown(true)` → `woke/dropped`。
  - `talk(true)` → `roused` 且仍在窝里；`talk(false)` 60 s 后 `roused` 变回 false；期间 `poke` 照常计数；全程没有 `woke` 事件。
  - 精力到 90 → `waking` → `packing` → `awake`，事件 `rested`；`roused` 时不自然醒。
  - `grumpy` 持续 `grumpyMs`，再 `packing` → `awake`。
  - `nesting`、`packing` 中 `lift` → 放下后回到 `awake`，`inNest` 为 false。
  - 每 2–5 分钟换一次 `pose`；`roused`、`held` 时不换。
- [ ] **Step 2：运行** `npx vitest run test/sleep.test.ts`，应失败（模块不存在）。
- [ ] **Step 3：实现**，参考 `stage/petting.ts` 的写法：常量在一处，只用传入的 `now`。
- [ ] **Step 4：运行**，应全过。
- [ ] **Step 5：提交** `feat(sleep): sleep phases, reflex swats and waking`

### Task 2：脾气 `app/src/renderer/stage/temper.ts`

**Files:** Create `app/src/renderer/stage/temper.ts`；Modify `app/src/renderer/stage/mood.ts`、`app/src/shared/types.ts`；Test `app/test/temper.test.ts`、现有 mood 测试

**Interfaces — Consumes:** `SleepEvent`。**Produces:**
```ts
// shared/types.ts
export interface TemperSave { version:1; savedAt:number; mood:Mood; grudge:number;
  woken:{ date:string; count:number }; lastWokeAt:number|null }
// temper.ts
export const TEMPER = { halfLife: 10_800_000, away: 300_000, nestAfter: 3_600_000,
  poked: [15,25], rough: 35, rested: -20, petPerMin: -10, talked: -5 };
export function parseTemper(raw: unknown, wallNow: number): TemperSave | null;
export class Temper {
  constructor(mood: MoodEngine, save: TemperSave | null, wallNow: number);
  readonly startsAsleep: boolean;              // 离开 ≥ 1 小时
  grudge: number; readonly level: 0|1|2;       // <25, 25–60, >60
  readonly grumpyMs: number;                   // 4_000 / 30_000 / 120_000
  readonly wokenToday: number;
  tick(wallNow: number, asleep: boolean): void;
  apply(ev: SleepEvent | { kind:'petted'; ms:number } | { kind:'talked' }, wallNow: number): void;
  toSave(wallNow: number): TemperSave;
}
// mood.ts：tick 的 ctx 增加 asleep:boolean；MoodEngine 增加 restore(mood: Mood) 和 rest(minutes, night)
```
睡着时精力每分钟 +3，夜里（22–6 点）+1，不再下降；无聊和亲近不变。删除只在醒来才结算的 `slept` 事件及其调用处。

- [ ] **Step 1：写失败的测试**：
  - 记仇 80，3 小时后 40，6 小时后 20；关掉 3 小时再载入也是 40。
  - `poked` depth 0 / 1 → +15 / +25，当天次数 +1；`shaken`、`dropped` → +35，次数 +1；`rested` → −20、亲近 +10、次数不变。结果夹在 0–100。
  - 记仇 24 / 25 / 60 / 61 → level 0 / 1 / 1 / 2，`grumpyMs` 对应。
  - 摸 60 s → −10；说话 → −5。跨过本地零点，`wokenToday` 归零。
  - 白天睡 10 分钟精力 +30，夜里 +10。
  - 两次 `tick` 相隔 4 小时（电脑休眠）：精力上升、亲近不降，和关掉 4 小时结果相同。
  - 离开 59 分钟 `startsAsleep` 为 false，60 分钟为 true；没有存档为 false。
  - `parseTemper`：`null`、字符串、缺 `mood`、`version:2` → `null`；`grudge:999` → 100；`NaN` → 默认值；`savedAt` 在未来 → 按刚保存处理。
- [ ] **Step 2：运行** `npx vitest run test/temper.test.ts test/mood.test.ts`，应失败。
- [ ] **Step 3：实现。**
- [ ] **Step 4：运行**，应全过。
- [ ] **Step 5：提交** `feat(temper): remember grudges and moods across restarts`

### Task 3：存档 `app/src/main/temper-store.ts`

**Files:** Create `app/src/main/temper-store.ts`；Modify `app/src/main/index.ts`、`app/src/preload/index.ts`、`app/src/renderer/env.d.ts`；Test `app/test/temper-store.test.ts`

**Interfaces — Produces:**
```ts
export class TemperStore { constructor(dir: string); load(): unknown; save(t: TemperSave): void; flush(): void }
// window.pet.loadTemper(): Promise<unknown>;  window.pet.saveTemper(t: TemperSave): void
```
文件 `~/.agy-mascot/temper.json`，先写临时文件再改名。`save` 只记下最新值，2 秒内合并成一次写盘；`before-quit` 里 `flush`。校验由 `parseTemper` 做，主进程不解释内容。

- [ ] **Step 1：写失败的测试**：存了能读回；没有文件、半截 JSON → `load()` 返回 `null` 且不抛错；连存 10 次只写一次、内容是最后一次；`flush` 立即写入；目录不可写时只记日志、不抛错。
- [ ] **Step 2：运行**，应失败。 **Step 3：实现。** **Step 4：运行**，应全过。
- [ ] **Step 5：提交** `feat(temper): save her temper to disk`

### Task 4：动作和预览页

**Files:** Modify `app/src/renderer/actor/sleep-pose.ts`、`runtime.ts`、`controller.ts`、`manga-fx.ts`；Create `app/src/renderer/actor/nest.ts`、`app/src/renderer/actor/nest/`（窝的图片）；Modify `app/scripts/actor-preview/*`；Test `app/test/sleep-pose.test.ts`

**Interfaces — Consumes:** `Sleep`。**Produces:** `sleepFrame(data, sleep: Sleep, now, reduced): { pose: ActorPose; mood: string; nest: { x:number; y:number; open:number } | null }`；`Actor3dRuntimeDrawParams.sleep?: Sleep`。

两种睡姿沿用已通过的静态图，参考视频在 `art/source/sleep-ref/`。姿势是状态的连续函数，不是一组互相切换的动作。

- [ ] **Step 1：写失败的测试**：从 `drowsy` 走完整个流程到 `awake`，以 16 fps 采样，相邻两帧任何骨骼的变化不超过现有撸猫测试的上限；表情变化时中间有眨眼；`reduced` 时同一阶段的姿势不随时间变。
- [ ] **Step 2：实现**设计第 3、4 节的全部动作：打瞌睡、拖窝、呼吸、两种睡姿间翻身、扫尾巴、推手（方向跟 `side`）、瞪一眼、拎着推手、自然醒、三档起床气、收窝。
- [ ] **Step 3：预览页**加「睡觉」一栏：直接进入各阶段、加速时间、调记仇，鼠标可以戳、摸、拎。逻辑用真正的 `Sleep` 和 `Temper`。
- [ ] **Step 4：**`capture.cjs --sleep` 输出帧表，自己看过；`npx vitest run test/sleep-pose.test.ts` 全过。
- [ ] **Step 5：提交** `feat(sleep): 3D sleeping, swatting and waking in the nest`

### Task 5：接进桌宠

**Files:** Modify `app/src/renderer/main.ts`、`stage/bigcat.ts`、`stage/roam.ts`；Test `app/test/bigcat.test.ts`、`app/test/sleep-wiring.test.ts`

**Interfaces — Consumes:** Task 1–4 的全部接口。把接线写成可单测的一个函数或类，不要散在 `main.ts` 里。

- [ ] **Step 1：写失败的测试**：
  - 旧的 `dozeAfterMs`、`EARLY_DOZE_ENERGY_THRESHOLD` 判断去掉，`doze` 只由 `Sleep` 决定。
  - 睡着时点击 → `poke`；双击 → 两次；按下移动小于现有拖动阈值 → 一次；划动 → `stroke`；划在肚子或尾巴上 → `poke`。
  - 睡着时打字：`sendMain` 立即调用一次，回复气泡照常出现，没有 `woke`。
  - 睡着时出现需要用户处理的提醒：照常显示，她只 `notice`。
  - 睡着、打瞌睡时不溜达、不主动开口、不截屏。
  - 记仇 level 1、2 时，醒来后下一次撸猫的不耐烦上限乘 0.8 / 0.6。
  - 拎起时窝留在原地，轻放后窝移到她脚下；退出或切到 2D 时没有残留的窝。
  - `petState` 收到她真实的睡着状态，不再固定传 `false`。
  - 一次有效对话完成后只触发一次 `talked`；连续抚摸只按时长消气；舒服且没惹烦的一次抚摸结束时只调一次 `bond.petted`。
  - 羁绊的 `resist`、`peek` 用到摸头抗拒时长和偷瞄概率上。
  - `Temper.tick` 取代原来的 `mood.tick`，同一段时间不重复结算。
- [ ] **Step 2：运行**，应失败。 **Step 3：实现。** 启动时先 `loadTemper` 再开始计时；每 30 秒和每次事件后 `saveTemper`。
- [ ] **Step 4：**`npx tsc --noEmit -p .`、`npx vitest run`、`npm run build` 全过。
- [ ] **Step 5：提交** `feat(pet): she naps in her nest and holds a grudge`

### Task 6：长期羁绊 `app/src/renderer/stage/bond.ts`

**Spec:** `docs/superpowers/specs/2026-12-29-bond-design.md`。在 Task 3 之后做，不依赖参考视频。

**Files:** Create `app/src/renderer/stage/bond.ts`；Modify `app/src/shared/types.ts`、`app/src/renderer/stage/temper.ts`；Test `app/test/bond.test.ts`、`app/test/temper.test.ts`

**Interfaces — Produces:**
```ts
export type BondSource = 'chat'|'pet'|'sleep'|'makeup'|'visit';
export interface BondSave { points:number; day:string; dayGain:number; sources:Record<BondSource,number>;
  lastPetAt:number|null; grudgeSince:number|null; lastSeenDay:string }
export class Bond {
  constructor(save: unknown, wallNow: number);
  readonly tier: 0|1|2|3;
  readonly effects: { calm:number; resist:number; peek:number };   // 1/1.1/1.25/1.4；1/.9/.8/.7；.16/.2/.25/.3
  chatted(wallNow: number): void; petted(wallNow: number): void; rested(wallNow: number): void;
  opened(wallNow: number): void;                      // 启动时调用；5 分钟内没惹她生气才记重逢
  grudgeChanged(grudge: number, wallNow: number): void;
  tick(wallNow: number): void; toSave(): BondSave;
}
// TemperSave 增加 bond?: BondSave；Temper 持有 bond，并把 effects.calm 用在「哄好」的减少量上
```

- [ ] **Step 1：写失败的测试**：设计第 7 节的 5 条验收各一条；每个来源的日上限；总上限 6；段位边界 19/20/49/50/79/80；跨日清零；`bond` 缺失或单个字段损坏时只修该字段，不影响心情和记仇。
- [ ] **Step 2：运行**，应失败。 **Step 3：实现。** **Step 4：运行**，应全过。
- [ ] **Step 5：提交** `feat(bond): a quiet long-term bond that never drops`

### Task 7：新的说话方式

**Spec:** `docs/superpowers/specs/2026-12-29-persona-voice-design.md` 第 6 节。在 Task 6 之后做，不依赖参考视频。

**Files:** Modify `app/src/main/main-session/persona.ts`、`controller.ts`、`app/src/main/index.ts`；Create `app/src/main/main-session/pet-state.ts`；Test 现有 main-session 测试、`app/test/pet-state.test.ts`

**Interfaces — Consumes:** `TemperStore` 里最新的 `TemperSave`。**Produces:** `petState(save: TemperSave | null, wallNow: number, asleep: boolean): string | null`。记仇按 `savedAt` 到现在的时间衰减后再分档。

- [ ] **Step 1：写失败的测试**：
  - 三档记仇、四段关系、深夜、今日第几次被吵醒，各输出设计 6.2 的短句；句子里没有任何分数。没有存档 → `null`。
  - 状态句只走 `systemMessage`，只给主会话；子代理和其他会话没有。
  - 状态没变时下一轮不重复注入；变了或上下文压缩后再注入。
  - 仅有状态变化、没有用户消息时，不会主动敲门打扰主会话。
- [ ] **Step 2：运行**，应失败。
- [ ] **Step 3：实现**，`MAIN_PERSONA` 用设计 6.1 的原文，`PERSONA_VERSION` 改为 2。示范台词不写进提示词。`asleep` 先传 `false`，Task 5 接上真实值。
- [ ] **Step 4：**`npx tsc --noEmit -p .`、`npx vitest run` 全过。
- [ ] **Step 5：提交** `feat(session): persona v2 and quiet pet-state notes`
