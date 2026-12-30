# 从视频还原的动作，正式接进渲染器

**目标：** 睡觉的大动作换成从 Google Flow 视频还原的动作，全部动作按 60 fps 播放。

**用户的决定（2026-12-29）：** “这个效果好多了啊，第二版最好了。帧率先用着60的。”第 2 版指 `motion-trial-2.html`。

**前置设计：** `docs/superpowers/specs/2026-12-29-sleep-and-temper-design.md`。睡觉的规则、戳几下才醒、脾气都不变，这里只换动作的来源和播放方式。

## 分工

两条线并行，各改各的文件，靠下面的动作格式对接。

| | A：动作提取 | B：播放器和 60 fps |
|---|---|---|
| 工作区 | `gourami`，分支 `Asukai/sleep-nest` | 新工作区，分支 `Asukai/clip-runtime` |
| 只改 | `app/scripts/motion-trial/`、`app/src/renderer/actor/clips/*.json` | `app/src/renderer/**`（`clips/` 除外）、`app/scripts/actor-preview/`、`app/test/` |

都不接进桌宠的睡眠流程（那是睡眠计划的 Task 5），不碰用户正在跑的桌宠窗口，不推送。

## 动作格式（两边都按这个来，要改先问协调者）

```ts
export interface MotionClip {
  version: 1;
  name: string;
  fps: 24;
  start: ClipPose; end: ClipPose;      // 'stand' | 'curl' | 'side' | 'prone' | 'sit'
  bones: string[];                     // 12 根身体骨骼，顺序固定
  frames: number[][];                  // 每帧 [rootX, rootZ, ...每根骨骼的 xyz 欧拉角（度）]，单位为原生点
  secondary: [bone: string, axis: 0|1|2, values: number[]][];   // 尾巴、头发、耳朵、裙摆的编排量，逐帧，弹簧叠加在上面
  scales?: [bone: string, values: [number,number,number][]][];
  tracks: {                            // 逐帧，长度等于 frames
    bedX?: number[]; bedVisible?: number[];
    gripL?: number[]; gripR?: number[]; // 0..1，握拳并贴住窝沿
    side: number[]; prone: number[]; seated: number[];  // 0..1，给窝沿遮挡用
    breath: number[];                  // 0..1，叠加睡眠呼吸的强度
  };
  moods: [frame: number, mood: string][];
  events: [frame: number, name: string][]; // 'grab' 'step' 'sit' 'land' 'look' 等
}
```

数值保留 3 位小数。JSON 里只有角度和位移，可以提交。

## A：动作提取

- [ ] **A1 `nest`（站着 → `curl`）**：以 `X:\agy-mocap\take2.json` 为底，节奏和姿势不要变，只修三处：
  - 睡着后尾巴翘得太高，改成放松地搭在窝沿上，尾尖自然垂下。
  - 拖窝时眼神像在瞪人。改成困得半睁眼，只有第一次抓到窝沿时短暂睁开一点。
  - 第 66–70 帧换脚时两只鞋叠在一起，错开。
  - 渲染脚本里写死的尾巴、头发、裙摆编排全部烘焙进 `secondary`，不要留在代码里。
- [ ] **A2 `wake`**（`4-wake.mp4`，`prone` → `sit`）：安静地看用户一会儿，再坐起、伸懒腰、打哈欠。
- [ ] **A3 `grumpy`**（`3-grumpy.mp4`，`prone` → `sit`）：眯一只眼瞪一下，慢慢撑起来，扭头生闷气。
- [ ] **A4 `swat`**（`1-swat.mp4`，`prone` → `prone`）：耳朵先动，尾巴赶一下，手软软地推两次，手沉沉落下，全程闭眼。右侧由播放器镜像，不用另做。
- [ ] **A5 翻身**（`2-roll.mp4`，从 `side` 开始）：三种睡姿 `curl`、`side`、`prone` 之间要能连续走通，至少 `curl→prone`、`prone→side`、`side→curl` 三段，每段 1.5–3 秒。视频只覆盖其中一段，其余借用它的重心和先后顺序来编排，报告里写明哪些是编的。
- [ ] 每段的首帧、末帧和对应静止睡姿的误差：骨骼不超过 1°，位移不超过 0.5 点。`side` 和 `prone` 是用户已经认可的睡姿，不改。

**每段都要满足：** 骨盆、胸、头不超过 8°/帧，上臂、大腿 11，前臂、小腿 13（视频里本来就快的赶人动作可以到 1.5 倍，写明）；着地滑动不超过 2.5 点；没有连续 6 帧以上完全不动；不露裙底，躯干中间和袖口不能露出皮肤色块；抽出的关键时刻和视频先后一致。视频自己画错或跳帧的地方不要照抄。

**交付：** `clips/*.json`；`art/source/actor-live/motion-clips.html`（每段：参考视频 / 60 fps 成品，慢放、逐帧、循环）；每段一张每秒 8 格的帧表；`motion-clips-report.md`。先做 A1 和 A4，做完发一条进度，再做其余。

## B：播放器和 60 fps

- [ ] **B1 `clip.ts`**：读取、校验和采样。旋转用四元数样条，位移用连续曲线，任意时间可取样；`mirror` 左右镜像（骨骼左右互换，相应旋转取反，窝的位置取反）；`strength` 0–1.3，相对起始睡姿缩放幅度，给深睡、浅睡用。
  测试：采样点等于原始帧；镜像两次等于原样；`strength 0` 等于静止姿势；坏数据报错。
- [ ] **B2 切换和打断**：任何时刻切到另一段动作，姿势和速度都连续（惯性化过渡，约 0.25–0.4 秒），不许跳。被戳、被拎、放下、醒来都可能发生在动作中间。动作播完接呼吸，不冻住。
  测试：在 `nest` 的 20 个时刻分别打断到睡姿和拎起，相邻 1/60 秒的关节变化不超过动作自身上限的 1.5 倍。
- [ ] **B3 接进睡眠渲染**：`nesting` 阶段用 `nest` 动作，阶段时长取自动作长度，`SLEEP.nesting` 不再写死。`swat`、`wake`、`grumpy`、翻身按名字查表，文件还没到时继续用现有编排。新增睡姿 `curl`，入睡后默认是它。窝和拎起、放下的现有行为保留。
  A 还没交付时，用 `X:\agy-mocap\take2.json` 转成上面的格式做开发样本（只读那个目录）。
- [ ] **B4 60 fps**：所有动作统一用一个常量，动的时候 60，安静站着或睡着只有呼吸时 30，看不见时不画。去掉 `nest.ts` 的 62.5 ms 和 `controller.ts` 的 8/16 限制。凡是按“每帧多少”计算的缓动、弹簧和限速都改成按时间，60 fps 下动作快慢和现在一样。原来故意做成一格一格的效果（炸毛发抖、漫画特效、眨眼）保留它们自己的节拍。
  待机时如果轮廓线闪烁，给安静状态的角度保留取整，运动时不取整。
- [ ] **B5 平滑位移**：角色像素图不变，贴到画面时按屏幕物理像素落位；角色、窝、像素手、气泡用同一套偏移，互相不能抖。点击判定跟着画面走。
- [ ] **B6 开销**：在用户这台机器上测 60 fps 时每帧均值、P95 和进程 CPU。单帧 P95 超过 8 ms 连续 1 秒就自动降到 30，恢复后再升回来。能省的先省，比如姿势没变就不重画。

**检查：** `npx tsc --noEmit -p .`、`npx vitest run --maxWorkers=2`、`npm run build`。撸猫、拎起、走路、待机、表情的动作图与改之前对比，节奏不能变快或变慢。

**交付：** `art/source/actor-live/preview-60.html`（现有预览页的全部功能，60 fps，可切回 16 做对比）；`clip-runtime-report.md`。每个 B 步骤单独提交。
