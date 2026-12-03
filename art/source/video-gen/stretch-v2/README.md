# Veo 伸懒腰交付包

氖猫先从正面待机转向右侧，依次使用正面、四分之三侧和正侧站姿。Veo 从朝右的正侧站姿开始，上身向前压低、双爪蜷起前伸、臀部后翘，眯眼张嘴打哈欠。伸到顶点时轻轻哆嗦一下，再放松回到正侧站姿。

## 交付文件

| 文件 | 用途 |
| --- | --- |
| [start-side-9x16.png](start-side-9x16.png) | Veo 首帧，朝右正侧站姿 |
| [end-9x16.png](end-9x16.png) | 选中的 MID 顶点帧，尾巴已按原设定长度修整 |
| [side-1-clean.png](refs/side-1-clean.png) 和 [end-native.png](end-native.png) | 首尾原生像素参考，正侧图在绿幕导出时顶部补两行透明像素，脚底对齐第 131 行 |
| [start-idle-9x16.png](start-idle-9x16.png) | 保留的正面待机参考 |
| [three-quarter-right.png](../../model-sheet/three-quarter-right.png) | 转身用的朝右四分之三站姿 |
| [compare-turn-8x.png](candidates/compare-turn-8x.png) | 8× 转身对照，依次是正面、四分之三侧、正侧、MID |
| [compare-mid-tail-8x.png](candidates/compare-mid-tail-8x.png) | 8× 对照，依次是 idle-0、旧 MID、新 MID |
| [prompt.md](prompt.md) | 前伸和回落两段的 Veo 提示词 |
| `end-native-v2.png`、`end-9x16-v2.png`、`mid-9x16-v2.png` | 上一版的三个备份 |

首尾帧都是 1080×1920。87×132 的原生画布以整数 **10×** 放大到 870×1320 并居中，左右各留 105 px，上下各留 300 px，背景为纯绿 `#00FF00`。两帧脚底都落在输出图第 1619 行（从 0 开始计数）。

## 在 Veo 中生成

在 [Google Flow](https://labs.google/fx/tools/flow) 选择 **Frames to Video** 和 **9:16**。前伸段用 `start-side-9x16.png` → `end-9x16.png`。回落段用 `end-9x16.png` → `start-side-9x16.png`。两段始终朝右正侧，提示词见 [prompt.md](prompt.md)。

将下载的片段放到 `raw/`。像素化时把每段的 `--ref-start` 和 `--ref-end` 按该段首尾图设置。下面是前伸段的命令。

```bash
python art/tools/px.py from-clip art/source/video-gen/stretch-v2/raw/veo-v3-forward.mp4 \
  --ref-start art/source/video-gen/stretch-v2/refs/side-1-clean.png \
  --ref-end art/source/video-gen/stretch-v2/end-native.png \
  --bg 00ff00 --keys 6 \
  --out-dir art/source/video-gen/stretch-v2/out-v3-forward
```

`from-clip` 会检测视频的实际像素倍率，并把抽出的姿势参考放入 `ref/`、清理后的像素帧放入 `final/`。可以在像素编辑器里并排复查。

```bash
node art/tools/editor/server.mjs --source art/source/video-gen/stretch-v2/out-v3-forward/review
```
