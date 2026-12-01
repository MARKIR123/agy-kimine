# 氖猫像素精灵编辑器（`art/tools/editor/`）

用于逐帧微调从原视频帧还原出来的像素精灵（补回缺失的耳朵/呆毛/描边、清除背景残留、核对脚底基线与动画流畅度）。

## 启动方式

在仓库根目录执行：

```bash
node art/tools/editor/server.mjs
```

服务仅绑定在 `127.0.0.1:47950`，启动后会自动使用系统默认浏览器打开 `http://127.0.0.1:47950/`。

### 可选命令行参数

```bash
node art/tools/editor/server.mjs --root <art/source 路径> [--port 47950] [--no-open]
```

- `--root <路径>`：指定素材根目录，默认为仓库的 `art/source`（需包含 `edit/manifest.json`）。
- `--port <端口>`：监听端口，默认 `47950`（始终仅绑定 `127.0.0.1`）。
- `--check-script <路径>`：指定质检脚本路径，默认 `art/tools/check.py`。
- `--no-open`：启动后不自动打开浏览器。

## 数据目录约定

编辑器读取 `<root>/edit/manifest.json`：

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

- **保存前自动备份**：每次保存（`Ctrl+S` 或点击「保存」）前，服务端会将旧文件备份至 `<root>/_backup/<时间戳>/<原相对路径>`，再写入新 PNG。
- **自动质检**：保存成功后自动调用 `python art/tools/check.py <文件>`，在右侧展示通过/失败状态、孤立像素数、颜色数及完整输出。
- **路径安全**：服务端严格限制所有读写在 `--root` 目录以内，拒绝任何路径穿越请求。

## 功能与快捷键

所有操作均可纯鼠标完成，键盘快捷键仅用于加速：

| 功能 | 快捷键 / 操作 | 说明 |
| --- | --- | --- |
| 恢复 | `R` | 点击或拖动，把参考图 (`ref`) 对应像素复制到精灵 |
| 擦除 | `E` | 点击或拖动，把精灵像素设为透明 |
| 画笔 | `B` | 使用当前色绘制像素（支持 `1px / 2px / 3px` 笔刷） |
| 吸管 | `I` / 按住 `Alt` 点击 | 从精灵或参考图取色 |
| 区域恢复 | `Shift+R` | 按容差对 `ref` 做 4 连通填充，整块恢复到精灵 |
| 区域擦除 | `Shift+E` | 按容差对精灵不透明像素做 4 连通整块擦除 |
| 一键补全 | `Ctrl+Shift+R` | 把当前帧差异提示 (`diff`) 中所有红色像素从 `ref` 恢复到精灵（一次可撤销） |
| 一键清残留 | `Ctrl+Shift+E` | 把当前帧差异提示 (`diff`) 中所有黄色像素在精灵上设为透明（一次可撤销） |
| 全部帧一键补全 | 工具栏按钮 / 帧列表右键 | 对全部帧执行一键补全，每帧各自进入未保存状态且各自可撤销（不自动保存） |
| 平移画布 | `H` / 中键拖动 / `空格`+左键拖动 | 移动画布视角 |
| 缩放画布 | 滚轮 / `+` / `-` | 最近邻缩放 `2×`–`32×` |
| 像素网格 | `G` | 开关像素网格线 |
| 撤销 / 重做 | `Ctrl+Z` / `Ctrl+Y` | 每帧独立历史记录 |
| 保存并质检 | `Ctrl+S` | 备份旧文件、写回精灵并运行 `check.py` |
| 切换帧 | 点击左侧列表 / `↑` `↓` | 有未保存修改时会弹出页面内提示 |

## 运行测试

```bash
node --test art/tools/editor/editor-core.test.mjs art/tools/editor/server.test.mjs
```
