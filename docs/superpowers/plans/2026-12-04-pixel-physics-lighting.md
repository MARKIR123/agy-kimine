# 像素物理、重力、阴影与光照 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 2026-12-01 的像素物理/色阶光照试验转正，并加上整体物理（重力、抛掷、弹跳、提起来晃）、阴影和按时间的光照，全部只在原生像素网格上做形变。

**Architecture:** 渲染管线 `木偶合成 → 骨链形变 → 整体形变 → 光照换色 → 阴影 → 最近邻放大`，每一步是原生 RGBA 上的纯函数（`app/src/renderer/pixelfx/`）；整体物理状态在渲染进程 `stage/body-physics.ts` 计算，窗口移动经主进程 `moveWindowTo`。

**Tech Stack:** Electron + TypeScript（vitest），Python 打包工具 `art/tools/pack.py`、`make_regions.py`。

**Spec:** `docs/superpowers/specs/2026-12-04-pixel-physics-lighting-design.md`

## Global Constraints

- 形变只允许：整像素行/列平移、整行/整列复制或删除、按 `ramps.json` 色阶换色。禁止旋转插值、抗锯齿、半透明混色（阴影除外）。
- 阴影：颜色 `#1b142e`，基础不透明度 35%，宽 = 身体宽 × 60% × max(0.4, 1 − h/80)，高 3 px，不透明度 × max(0.25, 1 − h/60)，h 为离地高度（原生像素）。
- 地面 = 大猫所在显示器 workArea 的底边；左右碰 workArea 边缘按 0.5 系数反弹。
- 重力默认 1800 屏幕 px/s²；物理 60 Hz 固定步长。
- 点击弹跳挤压 2 行；落地挤压 1～4 行（随落地速度），约 250 ms 欠阻尼回弹。
- 光照默认"按时间"：6–17 白天（不变）、17–19 黄昏（暖一档）、19–6 夜晚（暗一档偏冷）；可选"跟随鼠标"/"关闭"。
- 勿扰（全屏/开会）时松手不飞出，原地落下。
- 降低动态（系统 reduce motion 或设置）时跳过骨链与整体形变，保留姿势帧与阴影。
- 性能：87×130 帧上"骨链 + 整体形变 + 光照"单次 < 2 ms（测试阈值放宽 5 ms）。

## Review Focus

1. 姿势图没有区域图（新姿势、缺文件）：骨链物理自动关闭、不报错 → Task 2 测试 `pose without regions disables chains`。
2. 抛到屏幕外 / 多显示器边界 / 任务栏在左右或顶部：位置钳制在当前显示器 workArea 内，地面取正确的边 → Task 4 测试 `ground follows taskbar side`、`thrown cat stays inside work area`。
3. 物理停不下来（持续 1 px 抖动）：速度与形变低于阈值时直接归零静止 → Task 4、Task 5 测试 `settles to rest within 1.5s`。
4. 形变后外轮廓断开或出现色板外颜色：每帧输出只含色板色 + 透明、轮廓连续 → Task 3 测试 `pipeline output stays in palette with closed outline`。
5. 拖拽中切换到撸猫/菜单/小猫交互：物理与形变立即复位，不残留错行 → Task 5 测试 `interaction resets deformation`。

---

### Task 1: 试验代码复查与转正（pixelfx 模块）

**Files:**
- Create: `app/src/renderer/pixelfx/chains.ts`（自 spike/physics.ts 抽出 PixelPhysicsSim、cleanIsolatedFragments、repairOuterOutline）
- Create: `app/src/renderer/pixelfx/lighting.ts`（自 spike/lighting.ts 抽出 compileRamps、applyPixelLighting 等运行时需要的部分；可视化函数留在 spike）
- Create: `app/src/renderer/pixelfx/regions.ts`（自 spike/regions.ts 抽出区域解码/推断）
- Modify: `app/src/renderer/spike/*.ts`（改为从 pixelfx 引用，开发预览面板保持可用）
- Test: `app/test/pixelfx-chains.test.ts`、`app/test/pixelfx-lighting.test.ts`（迁移 `spike-physics-lighting.test.ts` 中的相关用例并补充）

**Interfaces:**
- Produces:
  - `class ChainSim { constructor(regions: RegionMap, params?: Partial<PhysicsParams>); step(dtMs: number, impulse: { vx: number; vy: number }): void; deform(src: Uint8ClampedArray, w: number, h: number, out: Uint8ClampedArray): void; reset(): void; get settled(): boolean }`
  - `function applyLighting(src, w, h, out, light: LightState, ramps: CompiledRamps): void`，`type LightState = { mode: 'time' | 'mouse' | 'off'; hour: number; mouse?: { x: number; y: number } }`
  - `function regionsFor(atlas: AtlasJson, frameId: string, rgba: Uint8ClampedArray): RegionMap | null`

- [ ] **Step 1:** 读 spike 四个文件与 `test/spike-physics-lighting.test.ts`，在 worker_done 里列出：可直接复用的函数、与开发预览耦合需要拆的部分、发现的 bug。
- [ ] **Step 2: 写失败测试**：`chain sim settles to rest within 1.5s`、`deform moves pixels by whole cells only`、`outline stays closed after deform`、`time mode at noon leaves colors unchanged`、`night mode darkens one ramp step`、`mouse mode lights the side facing the cursor`、`lighting output stays in palette`。
- [ ] **Step 3: 确认失败；Step 4: 抽取实现；Step 5: 全量测试、typecheck、开发预览仍能打开（`npm run build` 通过）。**
- [ ] **Step 6: Commit** `refactor(pixelfx): promote physics and lighting spike to runtime modules`

### Task 2: 所有姿势的区域图

**Files:**
- Modify: `art/tools/make_regions.py`（对 `art/source/puppet/base/*.png` 每张生成 `<frame>.regions.png`；已存在且标记为手修的不覆盖）
- Modify: `art/tools/pack.py`（把区域图打进图集：同尺寸裁切、写入 `big.json` 的 `regions` 字段或单独 `big.regions.png`）
- Modify: `app/src/renderer/sprites/atlas.ts`、`app/src/renderer/pixelfx/regions.ts`（读取打包后的区域图）
- Test: `art/tools/test_pack.py`、`app/test/pixelfx-regions.test.ts`

**Interfaces:**
- Consumes: Task 1 `regionsFor`。
- Produces: 图集里每个有区域图的 base frame 可取到 `RegionMap`；缺失时 `regionsFor` 返回 null。

- [ ] **Step 1: 写失败测试**：python `test_regions_generated_for_every_base_frame`、`test_manual_region_override_kept`、`test_pack_includes_regions`；ts `pose without regions disables chains`、`decodes packed regions for a pose`。
- [ ] **Step 2～4:** 确认失败、实现、通过。
- [ ] **Step 5: Commit** `feat(art): region maps for every puppet pose`

### Task 3: 渲染管线接入

**Files:**
- Create: `app/src/renderer/pixelfx/pipeline.ts`
- Modify: `app/src/renderer/sprites/puppet.ts`（`draw` 前对离屏原生画布调用管线）、`app/src/renderer/main.ts`
- Test: `app/test/pixelfx-pipeline.test.ts`

**Interfaces:**
- Consumes: Task 1、2。
- Produces: `class PixelPipeline { constructor(opts: { ramps; reducedMotion: () => boolean }); setBodyDeform(d: BodyDeform): void; setLight(l: LightState): void; step(dtMs, impulse): void; process(frameId: string, rgba, w, h): Uint8ClampedArray }`；`type BodyDeform = { squashRows: number; shearPerRow: number; pivotRow: number }`（Task 4/5 写入）。

- [ ] **Step 1: 写失败测试**：`pipeline output stays in palette with closed outline`、`reduced motion skips chains and body deform`、`identity when no deform and light off`、`benchmark under 5ms for 87x130`。
- [ ] **Step 2～4。Step 5: Commit** `feat(pixelfx): per-frame pipeline for chains, deform and lighting`

### Task 4: 整体物理（重力、抛掷、反弹、落地压扁、点击弹跳）

**Files:**
- Create: `app/src/renderer/stage/body-physics.ts`
- Modify: `app/src/main/window.ts`、`app/src/main/index.ts`、`app/src/preload/index.ts`、`app/src/shared/types.ts`（`moveWindowTo(x, y)` 批量接口与 `pet:work-area` 推送）
- Modify: `app/src/renderer/main.ts`（拖拽松手接入抛掷；左键单击接入弹跳）、`app/src/renderer/stage/bigcat.ts`（飞行中用 fall_0，落地用 land_0）
- Test: `app/test/body-physics.test.ts`、`app/test/window-geometry.test.ts`

**Interfaces:**
- Produces: `class BodyPhysics { constructor(opts); release(vx: number, vy: number, now: number): void; click(now: number): void; step(dtMs: number): { x: number; y: number; airborne: boolean; deform: BodyDeform; landedSpeed?: number }; setWorkArea(r: Rect, taskbarSide: 'bottom'|'top'|'left'|'right'): void; get settled(): boolean }`

- [ ] **Step 1: 写失败测试**：`falls under gravity to the work-area bottom`、`ground follows taskbar side`、`throw keeps release velocity`、`bounces off side edges with 0.5 restitution`、`thrown cat stays inside work area`、`landing squash scales with speed (1..4 rows)`、`click squashes 2 rows and springs back`、`settles to rest within 1.5s`、`dnd release drops in place`。
- [ ] **Step 2～4。Step 5: Commit** `feat(pet): gravity, throw and bounce`

### Task 5: 提起来晃

**Files:**
- Modify: `app/src/renderer/stage/body-physics.ts`（拖拽期间的摆）、`app/src/renderer/main.ts`（拖拽时传入抓取点与指针加速度）
- Test: `app/test/body-physics.test.ts`

**Interfaces:**
- Produces: `BodyPhysics.grab(pivot: { x: number; y: number }, now)`、`drag(dx: number, dy: number, now)`、写入 `BodyDeform.shearPerRow/pivotRow`。

- [ ] **Step 1: 写失败测试**：`rows below the pivot shear more`、`pivot row never moves`、`horizontal drag swings and damps out`、`interaction resets deformation`。
- [ ] **Step 2～4。Step 5: Commit** `feat(pet): swing while lifted`

### Task 6: 阴影

**Files:**
- Create: `app/src/renderer/pixelfx/shadow.ts`
- Modify: `app/src/renderer/main.ts`（在大猫之下、地面处绘制）、`app/src/renderer/stage/layout.ts`（`bigStagePad.bottom` ≥ 3）
- Test: `app/test/pixelfx-shadow.test.ts`

**Interfaces:**
- Produces: `function shadowRect(bodyWidth: number, heightAboveGround: number): { w: number; h: number; alpha: number }`；`drawShadow(ctx, x, groundY, scale, rect)`。

- [ ] **Step 1: 写失败测试**：`full size on the ground`、`shrinks and fades with height (floors 0.4 / 0.25)`、`stage bottom pad leaves room for shadow`。
- [ ] **Step 2～4。Step 5: Commit** `feat(pet): pixel drop shadow`

### Task 7: 光照模式与菜单

**Files:**
- Modify: `app/src/shared/types.ts`（Settings `lighting: 'time' | 'mouse' | 'off'`，默认 'time'）、`app/src/main/window.ts`（持久化）、`app/src/renderer/ui/context-menu.ts`（"光照"子菜单）、`app/src/renderer/main.ts`（按设置与时间/鼠标更新 LightState；鼠标位置复用 `pet:cursor`）
- Test: `app/test/context-menu.test.ts`、`app/test/pixelfx-lighting.test.ts`

- [ ] **Step 1: 写失败测试**：`lighting submenu shows three modes with current checked`、`dusk warms one step`、`mini cats use time lighting`（缺色阶颜色保持不变）。
- [ ] **Step 2～4。Step 5: Commit** `feat(pet): time-of-day and cursor lighting`

### Task 8（可选）: RotSprite 试验

**Files:**
- Create: `app/src/renderer/spike/rotsprite.ts`、`app/test/spike-rotsprite.test.ts`
- Modify: `app/src/renderer/spike/panel.ts`（开发预览加一个"手臂旋转"滑块）

- [ ] 实现 RotSprite（8× scale2x 放大 → 旋转 → 下采样），对指定区域（手臂）做 ±15°；测试 `output stays in palette`、`0 degrees is identity`。只进开发预览，worker_done 附 3 张不同角度的 8× 截图供评估。
- [ ] Commit `spike(pixelfx): rotsprite limb rotation`

---

## 美术线（并行）

- 区域图修边：Task 2 合入后，对每张姿势的自动区域图做一轮 GPT 修边（头发/尾巴/耳朵/裙摆边界），Hydrogen 复核。
- 小猫色阶补充（Task 7 如需）。
