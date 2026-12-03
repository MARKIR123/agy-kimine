# 小氖猫角色卡

[白底总图](card.png) · [三视图对照](../mini-compare.png) · [表情来源对照](expressions/compare-source-8x.png) · [小猫规格和色板](../../../CHARACTER-MINI.md)

`views/` 和 `expressions/` 提供透明 PNG 和对应的 `-8x.png` 最近邻预览。常规尺寸为 `48 × 64 px`，脚底在 `y = 62`。`shock.png` 向上扩为 `48 × 72 px`，保留 M-019 的竖呆毛和原色，脚底在 `y = 70`，卡上与其他表情对齐。

| 文件 | 来源 |
| --- | --- |
| `views/front.png` | 原作还原，直接使用 `art/source/mini/idle-0.png`。原作待机参见 `BV1241GzGEru` 的 M-015 |
| `views/side-right.png` | 生成、修正。Codex 图像编辑参考小氖猫正面 8× 和大氖猫原作 M-039，取一稿，采样回原生网格，按原作色板修正眼睛、鞋底和脚底基线 |
| `views/back.png` | 生成、修正。Codex 图像编辑参考小氖猫正面 8× 和大氖猫 `model-sheet/back.png`，取一稿，采样回原生网格，锁定原作色板和脚底基线 |
| `expressions/idle.png` | 原作还原，使用待机原图的半睁异色瞳 |
| `expressions/happy.png` | 原作五官移植。M-016 拍手，视频第 121 帧（4.033 s） |
| `expressions/cheer.png` | 原作五官移植。对比 M-017 和 M-018 后取 M-017，视频第 178 帧（5.933 s） |
| `expressions/shock.png` | M-019 心虚震惊，视频第 311 帧（10.367 s）。双手捧脸的姿势、袖子和衣襟取自 `shocked-0.png` |
| `expressions/cry.png` | 原作大猫脸缩小。取大氖猫 `cry-0.png`（M-010），以 2:1 采样保留含泪异色瞳和原作嘴形 |

开心、欢呼和震惊都从 `BV1241GzGEru` 的 1080p 原片抽帧，经 `px.py from-video` 还原后直接移植。卡片使用 `idle-0.png` 实测的 48 色。
