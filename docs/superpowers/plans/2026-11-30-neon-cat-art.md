# 氖猫美术 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 产出大氖猫和小氖猫第一版全部动作的像素精灵图集，和 Oo肥鱼O 原作一比一，并换掉程序里的临时素材。

**Architecture:** 能从原视频里取到的姿势，**直接从视频帧还原成原生像素**（视频是整数倍放大的像素画，约 5 视频像素 = 1 艺术像素，`native-ref.png` 就是这样还原出来的）。原视频里没有的姿势（撸猫、哈气、闹别扭、打盹、被拖拽等），由 Gemini 以还原出的帧为底，在同一套像素语法下画出来。每批都要用户确认。最后打包成程序计划定义的 `AtlasJson` 格式。

**Tech Stack:** ffmpeg（取帧）、Python 3 + Pillow（像素网格检测、降采样、去背景、拼图集）、Gemini 图像能力（补画缺失姿势）。

**Spec:** `docs/superpowers/specs/2026-11-30-neon-cat-pet-design.md`（6.1–6.3、第 8 节）；图集格式见 `docs/superpowers/plans/2026-11-30-neon-cat-app.md` Task 8。

## Global Constraints

- 一比一原作：大氖猫原生约 77×122 艺术像素，特征清单见设计文档 6.1。小氖猫尺寸按 BV1241 实测。
- 真像素画：二值透明（alpha 只有 0 和 255）、没有孤立像素、没有抗锯齿和抖动。每张图跑 Logox 的检查（`non_binary_alpha_px = 0`、`orphan_px = 0`）。
- 画法沿用 `G:/hz/codes/Logox/.superpowers/theater-concepts/STYLE.md` 和 `theater-refs/oo/study.md` 的像素语法；STYLE.md 里「不照搬参考角色」的那条本项目不适用。
- 两帧呼吸：成品帧 + 去掉一行躯干的副本（躯干压 1 像素、头降 1 像素），每帧 650 毫秒。
- **从原作还原的图在获得作者授权前不推送到任何公开仓库**：原始取帧和还原图放在 `art/source/`（加入 `.gitignore`），只在本机使用。
- 原始参考已有：`G:/hz/codes/Logox/.superpowers/theater-refs/oo/<BV号>/`（含三个指定视频的 mp4）、`bv1jd/native-ref.png`；用户参考图在 `.superpowers/refs/`。

## Review Focus

1. 视频压缩带来的色块噪点被当成像素 → 每张还原图检查调色板数量（单角色 ≤ 48 色），超出就合并近似色。
2. 不同视频的放大倍数和对齐偏移不同 → 每个视频单独检测像素网格，不共用参数。
3. 背景色和角色边缘颜色接近（紫色舞台 vs 紫发）→ 去背景用描边闭合区域判断，不用单纯的颜色阈值；每张都人工核对外轮廓。
4. 补画的姿势和还原的帧在头身比、描边颜色上不一致 → 每张补画都和 `idle` 帧做同比例并排对照图。
5. 透明窗口上，图会叠在各种桌面背景上 → 每批在深色和浅色两种背景上各出一张预览。

---

### Task A1: 参考帧和姿势清单

**Files:**
- Create: `art/tools/extract.py`, `art/tools/grid.py`, `art/source/frames/<BV>/<t>.png`（git 忽略）, `art/POSES.md`
- Modify: `.gitignore`（加 `art/source/`）

- [ ] **Step 1**：对三个指定视频（BV1jdyyzUEsb、BV1241GzGEru、BV1JUyyzWEXB）按每 0.2 秒取帧。
- [ ] **Step 2**：在 `art/POSES.md` 里列出程序需要的每个动作（大氖猫 13 个、小氖猫 7 个，名字见程序计划 Task 8），对每个动作写明：可以用哪个视频的哪几帧（时间戳），或者「原视频没有，需要补画」。视频不够时，从 `G:/hz/codes/Logox/.superpowers/theater-refs/oo/` 里的其他视频找，仍然没有的才标「补画」。
- [ ] **Step 3**：实测小氖猫的原生尺寸（艺术像素），写进 `POSES.md`。
- [ ] **Step 4**：交付 `POSES.md` 和一张每个动作一格的缩略总览图 `art/source/poses-overview.png`。**用户确认**动作和参考帧的对应关系。
- [ ] **Step 5: Commit**（只提交 `art/tools/`、`POSES.md`、`.gitignore`）

### Task A2: 大氖猫待机帧（一比一的门槛）

**Files:**
- Create: `art/tools/restore.py`, `art/tools/check.py`, `art/source/big/idle-0.png`, `art/source/big/idle-1.png`, `art/source/big/compare-idle.png`

- [ ] **Step 1**：`grid.py` 检测像素网格（倍数和偏移），`restore.py` 按每格中心取色降采样到原生像素，调色板量化，去背景，输出 `idle-0.png`。
- [ ] **Step 2**：`check.py` 检查二值透明、孤立像素、颜色数；不过就修到通过为止。
- [ ] **Step 3**：用 STYLE.md 的规则生成呼吸帧 `idle-1.png`。
- [ ] **Step 4**：生成对照图 `compare-idle.png`：原视频帧（缩到同尺度）| `native-ref.png` | `idle-0` | `idle-1`，8 倍放大，深色和浅色背景各一行，再附一张 650 毫秒的呼吸动图。
- [ ] **Step 5**：**用户确认「一比一」**。没通过就按反馈修，不进入 A3。

### Task A3: 从视频还原其余姿势

**Files:**
- Create: `art/source/big/<anim>-<n>.png`, `art/source/mini/<anim>-<n>.png`, `art/source/review-a3.png`

- [ ] **Step 1**：对 `POSES.md` 里标了视频帧的每个动作，按 A2 的流程还原，每个动作 2–4 帧（原视频本来就是少帧动画）。
- [ ] **Step 2**：全部跑 `check.py`。
- [ ] **Step 3**：交付 `review-a3.png`（每个动作一行，8 倍放大）和每个动作的动图。**用户确认**。

### Task A4: 补画原视频没有的姿势

**Files:**
- Create: 同 A3 的目录结构；`art/source/review-a4.png`

- [ ] **Step 1**：对每个「补画」的动作，以还原好的最接近的帧为底图，用 Gemini 图像能力生成 2–3 个候选，要求写清：同一角色、同一原生尺寸、同一像素语法、只改动这个动作需要的部位（例如 `hiss`：炸毛、张嘴、伸爪，`pet_enjoy`：眯眼、耳朵后贴）。
- [ ] **Step 2**：候选降采样回原生尺寸、跑 `check.py`、和 `idle-0` 并排对照。
- [ ] **Step 3**：交付 `review-a4.png`，**用户挑选并确认**；按反馈修改。

### Task A5: 特效和卡片图标

**Files:**
- Create: `art/source/fx/*.png`（如果是原创绘制，可以放进 `art/fx/` 并提交）

- [ ] **Step 1**：画特效小图：`!`、`?`、`…`、汗滴、星星、彩纸（4 帧）、音符 `♪`、哈气线、泪滴、`呼噜` 文字气泡；卡片图标 ✅ ❗ 🗑 ⏳ 的像素版。尺寸 7–16 像素，风格照原视频。
- [ ] **Step 2**：跑 `check.py`；交付总览图，**用户确认**。
- [ ] **Step 3: Commit**（只提交原创部分）

### Task A6: 打包图集并接入程序

**Files:**
- Create: `art/tools/pack.py`, `app/src/renderer/sprites/neon/big.png|json`, `mini.png|json`, `fx.png|json`（还原图生成的图集放在 git 忽略的目录，程序启动时优先加载它，找不到就回退到临时素材）
- Modify: `app/src/renderer/sprites/` 的加载逻辑（如果程序计划 Task 8 还没留回退机制）

- [ ] **Step 1**：`pack.py` 把每个角色的帧拼成一张图集，输出符合 `AtlasJson` 的 JSON（`nativeSize`、`baseline`、`frames`、`anims`，`idle` 的 `ms` 为 650）。
- [ ] **Step 2**：写测试 `app/test/neon-atlas.test.ts`：程序计划 Task 8 列出的每个动作名都存在；每个 `anims` 引用的帧都存在；`baseline` 在图内。
- [ ] **Step 3**：启动程序，用 `fake-events.mjs` 跑一遍，所有动作都出现。**用户在桌面上确认。**
- [ ] **Step 4: Commit**（工具、测试、加载逻辑；不含还原图）

---

## 派工建议（每次派活前仍先问用户）

| Task | 建议 |
|---|---|
| A1 取帧和姿势清单 | Gemini Neon（看图判断姿势是多模态强项） |
| A2、A3 还原 | Gemini Neon 写还原工具并执行；我审查对照图 |
| A4 补画 | Gemini Neon |
| A5 特效 | Gemini Neon |
| A6 打包接入 | Gemini Hydrogen |

美术计划可以和程序计划并行：A1–A5 不依赖任何程序任务；A6 依赖程序计划 Task 8。
