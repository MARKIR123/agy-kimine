# Veo 伸懒腰交付包

氖猫从站立待机进入朝右的猫式伸懒腰。上身向前压低、双爪蜷起前伸、臀部后翘，眯眼张嘴打哈欠。伸到顶点时轻轻哆嗦一下，再放松回到待机。

## 交付文件

| 文件 | 用途 |
| --- | --- |
| [start-idle-9x16.png](start-idle-9x16.png) | 沿用原待机首帧 |
| [end-9x16.png](end-9x16.png) | 选中的 MID 顶点帧，尾巴已按原设定长度修整 |
| [start-native.png](start-native.png) 和 [end-native.png](end-native.png) | 首尾原生像素帧，各为 87×132，脚底基线第 131 行 |
| [compare-mid-tail-8x.png](candidates/compare-mid-tail-8x.png) | 8× 对照，依次是 idle-0、旧 MID、新 MID |
| [prompt.md](prompt.md) | 前伸和回落两段的 Veo 提示词 |
| `end-native-v2.png`、`end-9x16-v2.png`、`mid-9x16-v2.png` | 上一版的三个备份 |

首尾帧都是 1080×1920。87×132 的原生画布以整数 **10×** 放大到 870×1320 并居中，左右各留 105 px，上下各留 300 px，背景为纯绿 `#00FF00`。两帧脚底都落在输出图第 1619 行（从 0 开始计数）。

## 在 Veo 中生成

在 [Google Flow](https://labs.google/fx/tools/flow) 选择 **Frames to Video** 和 **9:16**。前伸段以待机帧开头、顶点帧结尾。回落段把同一对图倒过来用，从顶点轻轻哆嗦后回到待机。两段的上传顺序及提示词见 [prompt.md](prompt.md)。

将下载的片段放到 `raw/`。像素化时把每段的 `--ref-start` 和 `--ref-end` 按该段首尾图设置。下面是前伸段的命令。

```bash
python art/tools/px.py from-clip art/source/video-gen/stretch-v2/raw/veo-v3-forward.mp4 \
  --ref-start art/source/video-gen/stretch-v2/start-native.png \
  --ref-end art/source/video-gen/stretch-v2/end-native.png \
  --bg 00ff00 --keys 6 \
  --out-dir art/source/video-gen/stretch-v2/out-v3-forward
```

`from-clip` 会检测视频的实际像素倍率，并把抽出的姿势参考放入 `ref/`、清理后的像素帧放入 `final/`。可以在像素编辑器里并排复查。

```bash
node art/tools/editor/server.mjs --source art/source/video-gen/stretch-v2/out-v3-forward/review
```
