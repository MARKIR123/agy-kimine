# 大氖猫角色卡

[card.png](card.png) 是白底总览图，上排是八方向站姿，下排是 13 个正面表情。右上角有 39 色调色板和原生尺寸。[card-ref.png](card-ref.png) 是 1840 × 618 的生图用参考，保留八方向以及死鱼眼、开心张嘴、不满、震惊四个表情。给 Codex 或 Gemini 生图时附上精简图，使用[绘制规范和英文提示词](../../../STYLE-NEON.md)。

## 八方向站姿

每组有 `views/<方向>.png` 和 `views/<方向>@8x.png`。原生图都是 87 × 132，8 倍图为最近邻放大。方向以观众为准，所有鞋底最下行都是 y=131。

| 文件基名 | 来源 | 角色卡处理 |
| --- | --- | --- |
| `front` | 原作 [idle-0.png](../../big/idle-0.png) | 顶端补 2 行透明像素，保留原作头部，清理白色衣物和袜子的肉色杂点 |
| `front-right` | 既有生图定稿 [three-quarter-right.png](../../model-sheet/three-quarter-right.png) | 保留右前视角，校正眼、下巴和腰线，清理白色区域 |
| `right` | 用户选定的 [side-1-clean.png](../../video-gen/stretch-v2/refs/side-1-clean.png) | 以原定稿侧面为底，对齐原生画布和关键高度，清理眼白 |
| `back-right` | Codex 图像编辑生成，参考正面、右侧、背面和原作 M-042 等 | 以 `from-gen` 还原网格，锁色、调高并清理白色区域 |
| `back` | 原作背身姿势的修正版 [back.png](../../model-sheet/back.png) | 对齐发顶和裙摆，修整呆毛与头顶的连线，清理白色区域 |
| `back-left` | 角色卡的 `back-right` | 镜像得到左后站姿 |
| `left` | 角色卡的 `right`，参考原作 M-066 的近侧发卡 | 镜像后换成金眼，在左额补青蓝四角星发卡 |
| `front-left` | Codex 图像编辑生成，参考正面、右前和原作 M-061、M-066 | 以 `from-gen` 还原网格，校正高度，保留近处的金眼和星形发卡 |

用 `px.py model-sheet` 将各方向逐张与正面、背面对照。自动测量的呆毛顶是 y=3 或 y=4，最大差 1 px，鞋底都是 y=131。以发顶 y≈17、眼 y≈50、下巴 y≈62、腰部蝴蝶结 y≈77、裙摆 y≈106 作像素线复核。后视角遮住的眼和下巴不标行号。耳侧发髻所在区域的宽度按左右成对比较，右前和左前相差 1 px，正侧和后斜成对宽度相同。

## 正面表情差分

每个表情有原生 PNG 和最近邻放大的 `@8x.png`。原生头部画布统一为 87 × 66，取自 `views/front.png` 左上角，包含猫耳、呆毛、发髻和领口。

| 文件基名 | 表情 | 原作参考帧 |
| --- | --- | --- |
| `01-deadpan` | 死鱼眼 | M-004 |
| `02-closed` | 闭眼 | M-060 |
| `03-gentle-smile` | 温柔闭眼笑 | M-025 |
| `04-happy-open` | ^^ 开心张嘴 | M-013 |
| `05-laughing` | >< 大笑 | M-008 |
| `06-speechless` | 无语 | M-028 |
| `07-annoyed` | 生气／不满 | M-022 |
| `08-side-eye` | 赌气／斜睨 | M-065 |
| `09-shocked` | 震惊 | M-032 |
| `10-crying` | 哭 | M-010 |
| `11-thinking` | 思考／疑惑 | M-046 |
| `12-sleepy` | 困 | M-063 |
| `13-dizzy` | 眩晕 | M-057 |

素材来自[手动截帧目录](../../catalog/manual/manual.json)收录的 1080p 整帧。用 `px.py from-video` 还原原生像素后分别取眼、嘴、腮红和表情细节。侧头、纸盒遮挡或镜头放大的帧按正面五官位置重新对齐，头部剪影取自同一张底图。

[`expressions.json`](expressions/expressions.json) 记录编号、名称、来源 M 号、PNG 文件名和改动范围。坐标从左上角的 0 开始，格式为 `[left, top, right, bottom)`，右边和下边不包含在范围内。叠加时从表情 PNG 裁出该框，放回底图的 `(left, top)`，包含擦除旧表情所需的皮肤像素。

原生图已核对二值透明度、锁色色板、最近邻放大和差分框。表情完成后逐张运行 `whites` 与 `speckle`，检查眼白与表情内的疑似杂点。
