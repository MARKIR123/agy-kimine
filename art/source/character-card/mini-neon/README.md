# 小氖猫角色卡

[白底总图](card.png) · [三视图对照](../mini-compare.png) · [小猫规格和色板](../../../CHARACTER-MINI.md)

`views/` 和 `expressions/` 各有原生 `48 × 64 px` 透明 PNG 和对应的 `-8x.png` 最近邻预览。脚底在 `y = 62`。表情文件沿用正面全身画布，仅改脸上的像素。

| 文件 | 来源 |
| --- | --- |
| `views/front.png` | 原作还原，直接使用 `art/source/mini/idle-0.png`。原作待机参见 `BV1241GzGEru` 的 M-015 |
| `views/side-right.png` | 生成、修正。Codex 图像编辑参考小氖猫正面 8× 和大氖猫原作 M-039，取一稿，采样回原生网格，按原作色板修正眼睛、鞋底和脚底基线 |
| `views/back.png` | 生成、修正。Codex 图像编辑参考小氖猫正面 8× 和大氖猫 `model-sheet/back.png`，取一稿，采样回原生网格，锁定原作色板和脚底基线 |
| `expressions/idle.png` | 原作还原，使用待机原图的半睁异色瞳 |
| `expressions/happy.png` | 原作再画。参考 M-020 拿奖杯的笑脸，把闭眼上弧简化成 `^^` |
| `expressions/cheer.png` | 原作再画。参考 M-016 拍手及 M-017/M-018 欢呼的挤眼与张口 |
| `expressions/shock.png` | 原作再画。参考 M-019 和 `shocked-1.png` 的圆眼、小嘴，在待机头部原位绘制 |
| `expressions/cry.png` | 生成。按大氖猫 `cry-0.png` 的眉眼、含泪异色瞳和扁嘴手工缩画 |

卡片使用 `idle-0.png` 实测的 48 色。原作拍手、拿报告、拿奖杯和震惊的手势可查 M-014 至 M-020。
