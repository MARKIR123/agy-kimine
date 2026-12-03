# 大氖猫角色卡

[card.png](card.png) 是原生白底总览图，依次展示八方向站姿、10 张正面表情和 5 张整身神态，右上角有基准 39 色和尺寸。[card-ref.png](card-ref.png) 是整张卡的 4 倍最近邻预览，供生图时与[绘制规范和英文提示词](../../../STYLE-NEON.md)一起使用。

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

## 正面表情定稿

定稿在 `expressions-final/`，每张都是 `87 × 132 px` 的全身正面图，附有最近邻的 `@8x.png`。角色卡取左上角 `87 × 66 px` 展示脸部，哭 A、B、C 三档并排。

| 定稿文件 | 表情 | 原作出处 | 来源方式 | 复制来源 |
| --- | --- | --- | --- | --- |
| `01-deadpan.png` | 待机／死鱼眼 | M-004 | 原作像素移植 | `views/front.png` |
| `02-closed-eyes.png` | 闭眼 | M-060 | 照原图转描 | `expressions-v9/02-closed-eyes.png` |
| `04-happy-open.png` | 开心张嘴 | M-013 | 照原图转描 | `expressions-v10/04-happy-open.png` |
| `05-laugh.png` | 大笑 | M-008 | 照原图转描 | `expressions-v10/05-laugh.png` |
| `09-shock.png` | 震惊 | M-032 | 原作像素移植，修整眼白和睫毛 | `expressions-v14/09-shock.png` |
| `10-cry-A.png` | 哭 A · 轻 | M-010 | 照原图转描 | `expressions-v8/10-cry-A.png` |
| `10-cry-B.png` | 哭 B · 中 | M-010 | 照原图转描 | `expressions-v8/10-cry-B.png` |
| `10-cry-C.png` | 哭 C · 强 | M-010 | 照原图转描 | `expressions-v14/10-cry-C.png` |
| `12-sleepy.png` | 困 | M-063 | 照原图转描 | `expressions-v5/12-sleepy.png` |
| `13-dizzy.png` | 眩晕 | M-057 | 照原图转描 | `expressions-v9/13-dizzy.png` |

机器可读的定稿清单在 [`expressions/expressions.json`](expressions/expressions.json) 的 `final.expressions`。顶层的旧差分索引保留原始抽帧和裁切参数。`expressions/` 的旧图和 `expressions-v5/` 至 `expressions-v14/` 均为历史版本，以 final 为准。原 06 无语并入 01 待机。

## 整身神态定稿

从[整身神态审阅图](review/poses-v4-8x.png)中列的重描候选按 8 倍网格裁切，保留白底。原生图和 `@8x.png` 放在 `poses-final/`。原生图最近邻放回 8 倍后，与对应裁切逐像素一致。四张是 `94 × 132 px`，M-054 是 `94 × 138 px`，构图保留抬头上方的呆毛，角色卡按鞋底排齐。

| 定稿文件 | 图中标签 | 来源方式 |
| --- | --- | --- |
| `M-022-slight-anger.png` | M-022 微怒低头 | 照原图转描，按内收的袖管补出胸前交握，从正面站姿补齐腿脚 |
| `M-065-sulk.png` | M-065 赌气 | 照原图转描，按可见的前臂方向补肩旁和腰前的手，站姿参考正面 |
| `M-025-gentle-smile.png` | M-025 温柔闭眼笑 | 照原图转描，保留低头和抬手，双腿、袜口和鞋参考 M-027 后撤站姿 |
| `M-046-thinking.png` | M-046 思考低头 | 照原图转描，保留低头托手和站姿，重描衣摆、卷发和尾巴 |
| `M-054-chin-up.png` | M-054 傲娇闭眼抬头 | 照原图转描，保留叉腰、抬头和扬尾，重描发边、裙边和腿 |

## 表情画法

- 先量原作的头宽，再按角色卡的 69 px 头宽换算眼、嘴、腮红和泪滴。原作和底图的头宽相同时，可以直接移植五官像素。
- 虹膜的明暗沿斜向分簇，高光留成独立的小块，避免画成横条。
- 泪滴的四周用浅色，中间略深，留一小簇高光。
- 张嘴用柔和的褐粉或珊瑚粉，避免高饱和深红。
- 眼睛和睫毛画在刘海上面。发束经过眼睛时在睫毛处断开，保留连续的眼线。
