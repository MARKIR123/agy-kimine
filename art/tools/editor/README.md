# 氖猫像素精灵编辑器（`art/tools/editor/`）

用于逐帧微调像素精灵与审阅清理结果（补回缺失的耳朵/呆毛/描边、清除背景残留、原图与清理图左右对照修改、自选颜色与标准 39 色板核对、动画流畅度预览）。

## 启动方式

### 1. 默认编辑模式（`art/source/edit/manifest.json`）

在仓库根目录执行：

```bash
node art/tools/editor/server.mjs
```

### 2. 清理审阅模式（`clean-review` 左右对照）

先用 `px.py review-set` 生成独立审阅目录（不修改原图，也不覆写已有文件；传入 `--force` 时先自动备份到 `_backup/`）：

```bash
python art/tools/px.py review-set \
  --orig art/source/big art/source/puppet/parts/eyes \
  --clean art/source/whites \
  --out art/source/clean-review \
  [--uncertain path/to/uncertain.json]
```

再用 `--manifest` 或 `--root` 启动编辑器（打开后自动进入「左右对照」模式）：

```bash
node art/tools/editor/server.mjs --manifest art/source/clean-review/manifest.json
# 或等价写法：
node art/tools/editor/server.mjs --root art/source/clean-review
```

服务仅绑定在 `127.0.0.1:47950`，启动后自动使用系统默认浏览器打开 `http://127.0.0.1:47950/`。

### 可选命令行参数

```bash
node art/tools/editor/server.mjs [--root <目录>] [--manifest <manifest.json>] [--port 47950] [--no-open]
```

- `--root <路径>`：指定素材根目录，默认为仓库的 `art/source`（自动查找 `edit/manifest.json` 或根目录 `manifest.json`）。
- `--manifest <路径>`：直接指定 `manifest.json` 路径；未同时传 `--root` 时自动以清单所在目录为根目录（若清单位于 `edit/manifest.json` 则取其上级目录）。
- `--port <端口>`：监听端口，默认 `47950`（始终仅绑定 `127.0.0.1`）。
- `--check-script <路径>`：指定 `check.py` 路径，默认 `art/tools/check.py`。
- `--px-script <路径>`：指定 `px.py` 路径，默认 `art/tools/px.py`。
- `--no-open`：启动后不自动打开浏览器。

## 数据目录约定

### 常规编辑清单（`<root>/edit/manifest.json`）

```json
{
  "frames": [
    {
      "who": "big",
      "anim": "idle",
      "n": 0,
      "sprite": "big/idle-0.png",
      "ref": "edit/big/idle-0.ref.png",
      "diff": "edit/big/idle-0.diff.png",
      "baseline": 121,
      "ms": 650
    }
  ],
  "idle": {
    "big": "big/idle-0.png",
    "mini": "mini/idle-0.png"
  }
}
```

### 清理审阅清单（`clean-review/manifest.json`）

由 `px.py review-set` 自动生成，额外包含 `mode: "clean-review"` 与每帧的 `orig`（只读 `.orig.png`，同时作为 `ref`）、`changed`（改动像素，细青框）、`uncertain`（存疑像素，橙框）：

- **保存隔离与备份**：每次保存（`Ctrl+S` 或点击「保存」）只写回当前 `--root` 目录内的清理图，禁止覆写 `.orig.png` 与目录外路径；写入前自动备份旧文件至 `<root>/_backup/<时间戳>/<相对路径>`。
- **自动质检与杂色摘要**：保存后自动运行 `python art/tools/check.py <文件>` 与 `python art/tools/px.py speckle <文件>`，在右侧同时展示通过/失败、孤立像素、颜色数与剩余疑似杂色数。

## 核心功能

- **左右对照视图（`C`）**：左 = 只读原图、右 = 可编辑清理图，两边缩放/平移/像素网格完全同步；悬停任一侧时另一侧显示同步十字光标；状态栏并排显示该点原图与清理图 Hex 值及差异标记；左侧原图可直接用吸管取色，右侧用 `R` / `Shift+R` 可把误清像素从原图恢复回来；支持单独开关 `changed`（细青框）与 `uncertain`（橙框）叠加层。
- **自选颜色与三组调色板**：
  - HSV 拾色器（色相条 + 饱和度/明度色盘）+ Hex 输入框 + 当前色/上一色并排（点击上一色可互换）；
  - 选到标准 39 色以外的颜色时弹出明显提示「不在 idle 调色板内」，显示最接近的标准色并提供「替换为最接近色」按钮；
  - 调色板分三组：(a) 标准色板（`idle-0` 39 色，按 `art/CHARACTER.md` 分为 9 组，悬停显示用途）、(b) 当前帧颜色、(c) 最近使用（最多 8 个）；取色后自动高亮对应色块。
- **按色替换**：可将当前帧中指定源色的所有像素一次替换为目标色（支持「整帧」或先用 `M` 框选后「选区内」替换，一次 `Ctrl+Z` 撤回）。

## 快捷键一览

所有操作均可纯鼠标完成，键盘快捷键仅用于加速：

| 功能 | 快捷键 / 操作 | 说明 |
| --- | --- | --- |
| 视图模式切换 | `C` | 在「单图」与「左右对照（原图 / 清理图）」之间切换 |
| 恢复 | `R` | 点击或拖动，把参考图 (`ref` / 原图 `orig`) 对应像素复制到精灵 |
| 擦除 | `E` | 点击或拖动，把精灵像素设为透明 |
| 画笔 | `B` | 使用当前色绘制像素（支持 `1px / 2px / 3px` 笔刷） |
| 吸管 | `I` / 按住 `Alt` 点击 | 从精灵、参考图或对照左侧原图取色，并自动选中对应色块 |
| 区域恢复 | `Shift+R` | 按容差对 `ref` / `orig` 做 4 连通填充，整块恢复到精灵 |
| 区域擦除 | `Shift+E` | 按容差对精灵不透明像素做 4 连通整块擦除 |
| 框选区域 | `M` | 在画布上拖出矩形选区，供「按色替换」限定选区范围 |
| 一键补全 | `Ctrl+Shift+R` | 把当前帧差异提示 (`diff`) 中所有红色像素从 `ref` 恢复到精灵（一次可撤销） |
| 一键清残留 | `Ctrl+Shift+E` | 把当前帧差异提示 (`diff`) 中所有黄色像素在精灵上设为透明（一次可撤销） |
| 全部帧一键补全 | 工具栏按钮 / 帧列表右键 | 对全部帧执行一键补全，每帧各自进入未保存状态且各自可撤销（不自动保存） |
| 平移画布 | `H` / 中键拖动 / `空格`+左键拖动 | 移动画布视角（对照模式下左右同步） |
| 缩放画布 | 滚轮 / `+` / `-` | 最近邻缩放 `2×`–`32×`（对照模式下左右同步） |
| 像素网格 | `G` | 开关像素网格线（对照模式下左右同步） |
| 参考图开关 | `Q` | 快速显示/隐藏参考图（开启时若透明度为 0 会自动设为 100%） |
| 撤销 / 重做 | `Ctrl+Z` / `Ctrl+Y` | 每帧独立历史记录 |
| 保存并质检 | `Ctrl+S` | 备份旧文件、写回精灵并运行 `check.py` 与 `px.py speckle` |
| 切换帧 | 点击左侧列表 / `↑` `↓` | 有未保存修改时会弹出页面内提示 |

## 运行测试

```bash
node --test art/tools/editor/editor-core.test.mjs art/tools/editor/server.test.mjs
python -m unittest art/tools/test_px.py
```
