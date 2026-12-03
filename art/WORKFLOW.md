# 氖猫像素美术生产流程（`art/WORKFLOW.md`）

本手册把「参考视频 / Gemini 图像编辑 → 干净原生像素 → 部件切分 / 编辑器精修 → 打包进 App」固化为统一命令（`art/tools/px.py`）与验收规范，供后续人类和 Agent 直接照抄执行。

---

## 一、总原则

1. **分层像素木偶架构**：主角色（大氖猫 `87×130`）以用户手修定稿的 `idle-0 / idle-1` 去耳去尾为底图（`art/source/puppet/base/`），表情、猫耳、尾巴做成独立原生像素部件（`art/source/puppet/parts/<slot>/<name>.png`），动作通过 `art/puppet/rig.json` + `art/puppet/anims.json` 整数像素拼接与时间轴驱动，**严禁旋转或非整数缩放**。
2. **生图边界**：Gemini 图像编辑**只用于**：
   - 新表情/新面部部件（只改眼/嘴/眉，其余 100% 保持原图）；
   - 原视频里**确实没有**的全新整身姿势（如托腮思考、全新互动动作）。
   - **原视频已有清晰帧的姿势（如背身 `sulk`、挥手、哭哭、惊呆）一律优先走 `from-video` 还原，不要凭空重画。**
3. **用图改图，绝不凭空生图**：每次调用 Gemini 生图，都必须先用 `px.py prep-ref` 把 `idle-0.png` 最近邻放大 8× 铺纯白底作为输入参考图，要求严格锁定原角色、原构图、原比例。
4. **调色板锁定 `idle-0`**：默认把所有像素锁定到 `idle-0.png` 的 39 色主调色板（`--color-thresh 42`，上限 48 色），只有口腔粉红、泪光等确实必要的专有色才允许少量新增，且须在输出摘要中核对。
5. **最后人工精修**：程序输出到 `art/source/` 后，带 `--editor` 登记到像素编辑器（`node art/tools/editor/server.mjs`），在浏览器里用 `Q` 键开关参考层逐像素检查并精修，再运行 `pack.py` 打包。

---

## 二、统一命令速查（`art/tools/px.py`）

所有核心能力抽取在 `art/tools/pxlib/`，`px.py` 提供 10 个子命令；凡是产出图片的子命令都支持 `--editor`（自动生成同尺度 `.ref.png` / `.diff.png` 并登记到 `art/source/edit/manifest.json`）并输出统一质检摘要（尺寸、bbox、baseline、颜色数、新增颜色、孤立像素、`check.py` 结果、疑似杂色数）。

| 子命令 | 用途 | 关键参数 |
| --- | --- | --- |
| `px.py prep-ref <sprite.png>` | 整数最近邻放大并铺纯色底（支持 `--frame 1080x1920` 9:16 居中构图），作 Gemini / Veo 输入图 | `--scale 8\|10 --bg white\|00ff00 [--frame 1080x1920] --pad 6 --out ...` |
| `px.py from-gen <gen.png>` | 生图 → 边锁网格采样 → 去白底（含 1px 夹缝屏障）→ 锁色板 → 对齐 → 质检 | `--ref idle-0.png --canvas 87x130 --baseline 129 --color-thresh 42 --editor` |
| `px.py from-video <frame.png>` | 视频帧 → 网格 →（可选）SAM3 混合抠图 → 锁色板 → 整数倍缩放检查 → 质检 | `--roi x0,y0,x1,y1 --scale 4 [--sam --box ...] [--resize-to H] --editor` |
| `px.py cut-part <src.png>` | 对齐 `idle-0` 切出 `eyes/mouth/blush/ears/tail` 部件并写回 `rig.json` anchor | `--slot eyes --name <n> --ref idle-0.png --rig art/puppet/rig.json [--brows] --editor` |
| `px.py preview <anim\|all>` | 按运行时契约渲染 4× GIF（`all` 同时出底图/部件/动作总览图） | `--scale 4 --step-ms 50` |
| `px.py model-sheet` | 一键拼版正/侧/背三视图（含高度线 ≤1px 校验、8× 设定图与无标注生图版） | `--front idle-0.png [--side side-1-clean.png] --back back.png --out-dir art/source/model-sheet` |
| `px.py speckle <sprite.png>` | 只读检测压缩杂色（输出 8× 三列对照图 + JSON 清单，绝不改原图） | `--ref-palette idle-0 --dist-thresh 42 --max-cluster 3 --min-dom-ratio 0.70 --out ...` |
| `px.py eyewhite <sprite.png>` | 清理睁眼帧眼白内的肤色/粉色渗色为纯白 `#fdfaff`（保留连续 1px 上睫毛阴影带，不覆盖原图） | `[--box x0,y0,x1,y1] --ref idle-0 --out ...` |
| `px.py whites <sprite.png>` | 统一清理白色材质（眼白/鞋袜/白裙边/衣袖）内肉色渗色为白-淡紫色阶，保护真皮肤与原有阴影，不覆盖原图 | `--regions all\|eyewhite,socks,shoes,clothes --out ...` |
| `px.py from-clip <video.mp4>` | AI 视频（或解耦帧目录）→ **自动测倍数与网格相位**（含 12.31× 浮点缩放）→ 色键抠像防溢边 → 挑 2–8 关键张 → 分离 `ref/` 参考帧与 `final/` 成品帧 + 自动登记 `clean-review` 编辑器清单 + 顶点 `shake` 提案 | `--ref-start start.png [--ref-end end.png] [--scale auto\|N] --bg 00ff00 [--keys 6] [--face-parts eyes=...,mouth=...]` |

> **SAM3 路径说明**：`--sam` 只读使用现有 SAM3 仓库与权重，需在 `sam3` conda 环境运行（`X:/ProgramData/Anaconda3/envs/sam3/python.exe`）。权重路径可通过 `--sam-ckpt` 或环境变量 `AGY_SAM3_CKPT` 覆盖，仓库路径通过 `--sam-repo` 或 `AGY_SAM3_REPO` 覆盖。

---

## 三、四条标准流程（可直接照抄）

### 流程 A：新增表情 / 新增部件

```bash
# 1. 准备 8x 纯白底参考图（只读引用主仓 idle-0.png）
python art/tools/px.py prep-ref G:/hz/codes/agy-mascot/art/source/big/idle-0.png \
  --scale 8 --bg white --out art/source/puppet/_ref_idle0_8x.png

# 2. 用 Gemini 图像编辑只修改眼部/嘴部（提示词见第四节，同时附上 turnaround-gen.png 作为三视图规范参考），保存到 gen_expr.png

# 3. 像素化还原回 87x130 原生网格并锁定 idle-0 调色板
python art/tools/px.py from-gen art/source/puppet/_gen_expr.png \
  --ref G:/hz/codes/agy-mascot/art/source/big/idle-0.png \
  --canvas 87x130 --baseline 129 \
  --out art/source/puppet/_px_expr.png

# 4. 切出部件并自动更新 art/puppet/rig.json 的 anchor（带刘海叠眉加 --brows）
python art/tools/px.py cut-part art/source/puppet/_px_expr.png \
  --slot eyes --name my_expr \
  --ref G:/hz/codes/agy-mascot/art/source/big/idle-0.png \
  --rig art/puppet/rig.json --brows --editor

# 5. 生成预览动图检查效果
python art/tools/px.py preview all

# 6. （可选）启动像素编辑器精修，按 Q 键快速开关原图参考层，Ctrl+S 自动备份并跑 check.py
node art/tools/editor/server.mjs

# 7. 打包进 App（确认主仓 art/source 同步后执行）
python art/tools/pack.py
```

### 流程 B：新增整身姿势

**路径 B1：原视频已有清晰帧（优先！）**

```bash
# 先用 extract.py / grid.py 找最干净的帧与网格倍率（参考 art/POSES.md）
# 使用 SAM3 混合抠图还原（默认保持原生整数尺寸；如需非整数放大必须显式传 --resize-to 并人工复查描边）
X:/ProgramData/Anaconda3/envs/sam3/python.exe art/tools/px.py from-video \
  art/source/frames/BV1jdyyzUEsb/006.6.png \
  --roi 260,180,620,710 --scale 4 \
  --sam --box 280,240,585,706 --sam-mode bright_bg --sulk-clean \
  --ref G:/hz/codes/agy-mascot/art/source/big/idle-0.png \
  --canvas 87x130 --baseline 129 \
  --out art/source/a4/sulk/px_sulk-0.png --editor

# 打开像素编辑器用 Q 键对照原帧微调，确认后打包
node art/tools/editor/server.mjs
python art/tools/pack.py
```

> **关于非整数缩放的硬性规则**：`px.py from-video` 默认**只允许整数倍缩放**。如果原视频中角色原生高度（如远景 `66×103`）与目标高度（如 `128`）不是整数倍，默认保持清晰原生尺寸并给出提示；只有在确实需要统一站高时才显式传 `--resize-to 128`，工具会发出警告并采用描边分离重描算法，但**必须在编辑器里 8× 放大检查描边台阶**。

**路径 B2：原视频无清晰帧（生图补画）**

```bash
# 1. 准备 8x 白底参考图
python art/tools/px.py prep-ref G:/hz/codes/agy-mascot/art/source/big/idle-0.png \
  --scale 8 --bg white --out art/source/a4/_ref_idle0_8x.png

# 2. 生成新姿势以 Codex 图像编辑为主，Gemini 图像编辑备用。两者都传入 8x 白底原图
#    和最相关的侧视、动作或局部设定图，逐张标明用途，要求保留同一角色、纯白底和统一的
#    方形像素网格。将生成图复制为下方的 gen-1.png。

# 3. 像素化、锁色板、对齐基线并登记到编辑器
python art/tools/px.py from-gen art/source/a4/new_pose/gen-1.png \
  --ref G:/hz/codes/agy-mascot/art/source/big/idle-0.png \
  --canvas 87x130 --baseline 129 \
  --out art/source/a4/new_pose/px-1.png --editor --who big --anim new_pose --frame-n 0

# 4. 编辑器精修并打包
node art/tools/editor/server.mjs
python art/tools/pack.py
```

### 流程 C：调整动画时间轴（`anims.json`）

1. 编辑 `art/puppet/anims.json`，每个动作结构：
   - `base`：底图组名（目前为 `"idle"`，自动 650ms 两帧呼吸且同步应用 `headOffset: [[0,0],[0,1]]`）；
   - `loop`：`true` 循环 / `false` 单次播完停在末帧；
   - `durationMs`：总时长（毫秒）；
   - `keys`：关键帧数组，每帧含 `t`（毫秒）及可选槽位 `eyes` / `mouth` / `blush` / `ears` / `tail` / `fx`（`null` 表示不绘制，未写字段继承上一关键帧）、整数位移 `dx` / `dy`、方波抖动 `shake: { "axis": "x"|"y", "amp": 1, "periodMs": 100 } | null`。
2. 渲染单个或全部 4× 预览 GIF：
   ```bash
   python art/tools/px.py preview hiss@1
   python art/tools/px.py preview all
   ```
3. 打包并在桌面 App 内实时调试：
   ```bash
   python art/tools/pack.py
   # 启动 App 后按 Ctrl+Alt+P 打开开发预览面板，直接切换任意动作与分区撸猫测试
   ```

### 流程 D：AI 视频 → 像素动作（复杂动作 · `px.py from-clip`）

> 适用场景：原视频里没有、靠单张生图难以保持帧间连贯性的复杂连续动作（如「伸懒腰打哈欠」「转圈」「抱抱」）。视频生成后端（Veo / Google Flow / 其他图生视频服务）与像素化流水线完全解耦；**视频中间帧只作姿势参考，最终每一张都须对齐到关键帧像素风格并在编辑器里对照精修**。

```bash
# 1. 准备首尾（及可选中段）关键姿势原生图（87×132, baseline=131），
#    直接用 --frame 1080x1920 整数放大（如 10× -> 870×1320 居中）铺纯绿幕 #00FF00，防止 Veo 自动裁切放大
python art/tools/px.py prep-ref art/source/video-gen/<action>/start-native.png \
  --scale 10 --bg 00ff00 --frame 1080x1920 --out art/source/video-gen/<action>/start-idle-9x16.png
python art/tools/px.py prep-ref art/source/video-gen/<action>/end-native.png \
  --scale 10 --bg 00ff00 --frame 1080x1920 --out art/source/video-gen/<action>/end-peak-9x16.png

# 2. 在 Veo / Google Flow 中用「Frames to Video（9:16 首尾帧）」生成 2–4 s 固定机位视频
#    约束：固定机位无运镜、#00FF00 纯色背景不变、无地面/阴影/光效/景深模糊、保持像素硬边
#    生成 2–3 个版本，下载 mp4 放回 art/source/video-gen/<action>/raw/

# 3. 运行解耦像素化流水线（省略 --scale 即自动用首帧匹配 --ref-start 求精确倍数与网格相位，支持 12.31× 等非整数重采样）
#    输出分离的 ref/（视频参考帧）与 final/（压回新增色 + 1px 描边 + whites + 高置信清杂色 + 糊块提示），
#    支持 --keys 6..8，并自动登记 review/manifest.json（clean-review 模式：左=视频参考，右=成品可编辑）
python art/tools/px.py from-clip art/source/video-gen/<action>/raw/veo-v1.mp4 \
  --ref-start art/source/video-gen/<action>/start-native.png \
  --ref-end art/source/video-gen/<action>/end-native.png \
  --bg 00ff00 --keys 6 \
  --out-dir art/source/video-gen/<action>/out-v1

# 4. 启动像素编辑器进入 clean-review 对照精修（左=视频参考，右=成品可编辑，橙色高亮杂色与尾巴/袖口糊块）
node art/tools/editor/server.mjs --source art/source/video-gen/<action>/out-v1/review
```

**输出与验收要点**：
- `ref/key-00.png` ~ `ref/key-0N.png`：视频按姿势挑出的像素化参考帧（不直接当成品）。
- `final/key-00.png` ~ `final/key-0N.png`（同时复制到顶层 `key-XX.png`）：对齐关键帧风格的成品初稿，每张均过 `check.py`。
- `review/manifest.json`：`clean-review` 独立审查集（兼容 `px.py review-set`），左侧对照视频参考、右侧直接手修，橙色 `.uncertain.png` 标出剩余杂色与视频糊块区域。
- `timing.json`：自动检测的实际倍数（`scale` / `scale_mode`）、来源帧号、全局漂移量、建议时长（`200–400 ms`/张）、逐帧风格评分与模糊区域提示（`blurry_hints`），以及**顶点帧播放期抖动提案** `shake: { "axis": "x", "amp": 1, "periodMs": 80, "cycles": 3, "partHints": ["ears", "tail"] }`（抖动在播放期整像素方波实现，不靠多画帧）。
- `compare-8x.png` & `preview-8x.gif`：8× 三列对照（视频原帧 | 视频参考 `ref/` | 成品 `final/`）与预览动图。

---

## 四、Gemini 图像编辑提示词模板与踩坑记录

### 模板 1：局部改表情（最稳、几乎零漂移）

```text
Edit ONLY the facial expression (eyes, eyebrows, and mouth) of this exact pixel-art purple-pink anime catgirl character from the attached 8x reference image.
Keep EVERYTHING else 100% pixel-identical in the exact same position and scale: the head angle (strictly straight, NOT tilted), bangs, side hair buns, small triangular cat ears (do NOT enlarge ears), star hairpin, long wavy hair, outfit, hands, legs, shoes, tail, and 1px dark purple-navy outline.
New expression: <例如: tightly closed cute sleeping eyes without angry brows and a tiny curved '^' pout mouth / bright wide alert heterochromia eyes (left rose-pink iris, right amber-gold iris) and a tiny round 'o' mouth>.
Render on the exact same crisp 8x square pixel-art grid, using ONLY the exact existing color palette on a pure solid #FFFFFF white background, zero anti-aliasing, zero shadows.
```

### 模板 2：新整身姿势编辑

```text
Redraw the EXACT same pixel-art purple-pink anime catgirl character from the attached 8x reference image in a new full-body pose: <具体姿势与表情描述>.
Preserve all character design details strictly: exact same head-to-body ratio (~87x130 native pixels scaled 8x), exact same small triangular cat ears (never oversized), single curved ahoge, two side hair buns, cyan-gold 4-point star hairpin on her front-right bang, heterochromia eyes (viewer's left rose-pink, viewer's right amber-gold), navy-gold dress with white lace ruffle, white ruffled socks, navy shoes with lilac soles, purple-to-pink gradient cat tail, and crisp 1px #1b142e outline.
Pure solid flat #FFFFFF white background, zero floor, zero drop shadow, zero text, zero blurry anti-aliasing.
```

### 踩过并已验证的坑

| 坑点 | 现象 | 规避 / 修复方式 |
| --- | --- | --- |
| **猫耳被 AI 放大或画圆** | 生图常把猫耳画成 1.5× 大狐狸耳或圆润米奇耳 | 提示词明确写死 `small triangular cat ears (do NOT enlarge)`；优先复用原 `ears/up` 做整格位移/飞机耳变体 |
| **歪头概念图切眼导致高低眼** | `pet_enjoy gen-2` 歪头 1–2px，切出 `happy_2` 贴到端正底图后右眼偏高 3.3px | 提示词强制 `head strictly straight, NOT tilted`；切完后必须检查左右眼中心行差 `|L-R| <= 1 px` |
| **凶狠表情缩像素变吓人** | 吊眼角 + 竖瞳 + 粗长 V 眉在原生小分辨率下显得凶残恐怖 | 改用软萌生气表达（`＞＜` 挤眼 `squeeze`、圆眼轻皱眉 `pout_round`），忌尖锐竖瞳和翻白眼 |
| **白底去背把白袜/白袖吃穿** | 描边有 1px 亮色装饰缺口时，普通漫水会灌进白色衣物 | `pxlib.remove_white_background` 内置 1px 夹缝屏障（`pinch_v / pinch_h`）自动阻断渗漏 |
| **斜向 1px 嘴部被清孤立像素吃掉** | `ω` 猫嘴和 `^` 撇嘴斜向像素 4-邻域为 0，直接切会被 `check.py` 报孤立像素或被删 | `cut_parts.py` 对 `mouth` 自动保留紧凑肤色衬底，既保持斜向笔画完整又满足 `orphan_px = 0` |
| **眼睛部件高度不够漏出旧虹膜** | `idle-0` 原虹膜下缘到 `y=52`，若新眼部件只覆到 `y=51` 会露出 2px 粉/黄点 | 所有 `eyes/*` 肤色遮罩必须完整覆盖 `y=45..52`（非发丝区），彻底盖住底图默认死鱼眼 |
| **Gemini 配额 429 冷却** | 连续生图触发 `RESOURCE_EXHAUSTED`（常见 4–5 小时冷却） | **禁止反复重试**；优先检查能否用 `from-video --sam` 从原片还原，或对小面积眼/耳/尾部件直接基于 `idle-0` 39 色板像素精修；大整身新姿势则向协调者说明冷却时间等待恢复 |

---

## 五、用户审美偏好（历轮评审沉淀）

1. **情绪基调：可爱的小性子，不要凶、不要恐怖、不要「傻」**
   - 哈气/生气要像「炸毛小奶猫」（`＞＜` 挤眼、圆眼轻皱眉鼓腮、小虎牙），不要凶狠吊眼竖瞳（`fierce_*` 已停用），也不要「傻傻的」小圆瞪眼（`startled` 已停用）或「有点恐怖」的翻白眼（`eyeroll` 已停用）。
   - 不耐烦认准半眯死鱼眼 `stare`；傲娇哼、委屈泪眼、无语扭头（`stare + flat + dx=-1`）、红脸鼓腮瞪是最受欢迎的收尾组合。
2. **享受动作要自然连贯**：同一套摸摸动画全程只用一种笑眼形（不要在 `happy_1/2/3` 间跳变），生动感靠耳朵、尾巴、腮红、轻微 `dx/dy` 和偶尔一次 `closed` 眨眼。
3. **角色尺度严格 1:1 忠于原作**：
   - 猫耳维持 `idle-0` 原版小三角形尺寸；
   - 异色瞳不可丢（左玫红 `#f46a9e`、右琥珀 `#ffda60`）；
   - 背身等原片里有设定的姿势（如后腰粉紫大蝴蝶结、尾巴从裙下连身伸出）**严格以原视频为准**，不要凭空改设定。

---

## 六、提交与上线前检查清单

- [ ] **质检通过**：所有新增/修改 PNG 运行 `python art/tools/check.py <files...>` 全部 `PASS`（`non_binary_alpha_px == 0`、`orphan_px == 0`、`color_count <= 48`）。
- [ ] **杂色核查**：跑一遍 `python art/tools/px.py speckle <sprite.png>` 看一下对照图与疑似点清单，确认皮肤与白衣无 h264 压缩渗色/振铃残留（只标注不自动覆盖，经人工确认后再修）。
- [ ] **眼白与白色材质纯白**：所有睁眼帧眼白、白袜、鞋面白色、白裙边蕾丝与白衣袖保持干净白色色阶（`#fdfaff` / `#e8e0f6` / `#ccc0e4`，保留原有淡紫阴影），不得残留肉色/粉色压缩渗色且不得误伤腿/手/脸真皮肤；跑 `python art/tools/px.py whites <sprite.png> --out <new.png>` 审查并清理。
- [ ] **调色板干净**：优先 100% 使用 `idle-0` 的 39 色；若 `px.py` 摘要报出 `new_colors`，须确认每一色都有明确视觉理由（如口腔/泪光），不含背景杂色。
- [ ] **左右眼齐平**：所有 `eyes/*` 部件贴回 `idle-0` 后，左右眼特征中心垂直高度差 `|L - R| <= 1 px`，且下缘不漏出底图死鱼眼虹膜像素。
- [ ] **拼接无缝**：`ears`、`tail`、`eyes`、`mouth`、`blush` 叠在 `base/idle-0` 与 `idle-1`（含 `headOffset=[0,1]`）上均无接缝、无浮空、不盖坏刘海。
- [ ] **编辑器核对**：重要帧在 `node art/tools/editor/server.mjs` 里按 `Q` 键与原图/参考层反复切换对比无漏抠、无缺耳/缺呆毛/断尾。
- [ ] **工具测试与仓库卫生**：`python art/tools/test_px.py` 与 `python -m unittest art/tools/test_cut_parts.py` 全通过；不提交 `art/source/` 下的图片；主工作区 `G:/hz/codes/agy-mascot/art/source/` 保持只读。
