# 大氖猫绘制规范

新姿势和新动作以 [card-ref.png](source/character-card/big/card-ref.png) 为生图参考。完整站姿、表情、关键尺寸和调色板见 [card.png](source/character-card/big/card.png)。原始像素坐标和 39 色色值见 [角色设定手册](CHARACTER.md)。

## 尺寸和站姿

- 站姿画布为 **87 × 132** 原生像素，最下方鞋底像素在 **y=131**。正面原作 `idle-0.png` 实测为 87 × 130、鞋底 y=129。角色卡正面在顶端补 2 行透明像素，人物保持原作比例。
- 角色卡的正面参考线为呆毛顶 y=3、发顶约 y=17、眼线 y=50、下巴 y=62、腰部蝴蝶结中心约 y=77、裙摆 y=106、鞋底 y=131。比较角度时对齐脚底，可见的同一部位误差控制在 1 px 内。后视图用后腰蝴蝶结核对腰线，眼和下巴由头发遮住时省略这两条检查。
- 新动作以对应角度的站姿为尺。头宽在发髻最宽处比较，误差最多 1 px。手臂长度和发量沿用相同角度，前倾时把头发往下垂成大簇。跳跃、伸展等大动作可以扩大画布，以原脚底作锚点，保留角色原生像素比例。
- 方向以观众为准。正面时，玫红眼在画面左边，琥珀金眼在右边，青蓝四角星发卡在她的左额，即画面右边。朝画面右时近侧是玫红眼，发卡在远侧。朝画面左时近侧是金眼，发卡清晰可见。后视角用后腰大粉紫蝴蝶结辨认衣服前后。

## 线、颜色和材质

- 透明底 sprite 使用 39 色板内的 RGB，alpha 只有 0 和 255。白底生图用 RGB `#ffffff`，角色本身的白色用 `#fdfaff`。外轮廓用 1 px `#1b142e`，内线用 `#3a346c` 或 `#563872`。
- 每个材质的局部明暗用 3～4 阶成簇色块。检查单独漂离色块的像素，清掉压缩或采样留下的杂色。瞳孔、星形发卡切面等有造型作用的单像素要按原作核对。
- 小三角猫耳、圆发髻和单根弧形呆毛组成头部剪影。及膝卷发是全身剪影中最大的一块，从内层暗紫 `#7066d0` 过渡到粉色发尾 `#f7b2fb`。新姿势保持同角度站姿的发量。
- 宽大白袖、白蕾丝裙摆、白袜和鞋的白色细节用 `#fdfaff` 与紫灰阴影 `#e8e0f6`、`#ccc0e4`、`#a89acc`。袖口为藏青配 `#f6d87a` 金边。手露在袖口外的部分很小，作猫爪时蜷成小团。
- 尾巴从后腰裙摆下方伸出，与身体相连。正面原作的可见尾巴横跨约 28 px，轮廓短粗，末端向上卷。色阶从根部 `#7066d0`、`#a6a4fe` 过渡到 `#c6a0fd` 和粉色尾尖 `#f7b2fb`。

## 正面待机脸

以 `idle-0.png` 的原生像素测量。眼睛核心约 7 × 6 px，外侧睫毛和眼白会让完整眼形更宽。上方约两行深紫粗睫毛，玫红眼用 `#f46a9e` 和暗芯 `#c62a6c`、`#6e1c42`，金眼用 `#ffda60` 和暗芯 `#e89e2c`、`#98561c`。原作有浅粉反光 `#fab4b7`、`#f7b2fb`。保留虹膜反光，眼白统一为 `#fdfaff`。

原作闭嘴在下巴边有 5 个 `#f292a6` 和 `#da8096` 色像素，横跨 6 px。待机腮红以眼下小块 `#f7d2cc` 为底，通常每小簇 1～2 px。张嘴、哭、震惊等表情按角色卡的原作差分确定开合和表情范围。

画表情时先量原作帧的头宽，再按角色卡的 69 px 头宽换算眼睛、嘴、腮红和泪滴。原作哭眼变大、大笑的嘴占半张脸时，按原作比例画，眼睛中心大致对齐待机脸。原作和底图头宽相同，可以直接移植五官像素。

虹膜沿斜向分簇排明暗，高光留成小色块。泪滴四周浅、中间略深，留一点高光。张嘴用柔和褐粉或珊瑚粉，避免高饱和深红。

眼睛和睫毛画在刘海上面。刘海发束经过眼睛时在睫毛处断开，保持眼睛上缘和两侧的线连续。

出图时逐项排除压缩杂色、肉色白衣阴影、眼白肉色和血丝、细绳尾和断尾、头发缩水和整人缩小、反向发卡和反色异瞳、狐狸耳、背景渐变、地面投影及断裂的外描边。

## 新动作生图提示词

附上 `card-ref.png`。把方括号中的动作、方向和表情替换成当前需求。优先用 Codex 图像编辑，Gemini 作备用。

```text
Use the attached card-ref.png as the strict design reference for Neon Cat.
Draw one full-body sprite in [pose/action], facing [viewer-relative direction],
with [expression]. Use the standing character at that angle as the scale reference.

1. Preserve the reference head width (within one native pixel), arm length and
   hair volume. Standing canvas is 87 by 132 native pixels, sole at row 131.
   Expand the canvas for a large movement and anchor it at the standing sole line.
2. Preserve the small triangular cat ears, round side buns, single curled ahoge
   and cyan-gold four-point star on her own left forehead.
3. The viewer's left eye in front view is rose magenta. The viewer's right eye
   is amber gold. Near eye is rose when facing screen right and gold when facing
   screen left. Use #fdfaff for the eye whites. Keep iris highlights distinct.
4. Preserve the abundant knee-length lavender-to-pink curls and low-back pink
   bow. When she leans, let the curls hang down in large clusters.
5. Preserve the broad white sleeves, navy cuffs with #f6d87a gold edging,
   navy skirt with white lace, white ruffled socks and navy platform shoes.
   Hands are tiny. Use cool lavender shadows on every white material.
6. Keep the fluffy curled tail about 28 native pixels across in front view,
   attached beneath the back of the skirt, purple at the root and pink at the tip.
7. Use only the reference 39-color palette. Draw crisp clustered pixel shapes,
   a continuous one-pixel #1b142e outer outline and cool purple interior lines.
   Output on flat #ffffff or binary transparency, with no antialiasing, ground
   shadow, gradient, labels or background objects.
8. Exclude peach sclera or clothing shadows, red veins, color speckles, thin
   or detached tails, oversized fox ears, shrinking and flipped asymmetry.
```

把生图用 `px.py from-gen` 还原到原生网格，以 `idle-0.png` 锁定色板，`--max-colors 39`。用最近邻放大检查轮廓和脸部，跑 `whites` 检查白色材质、`speckle` 标出疑似杂色。对照站姿检查头宽、发量和脚底位置再定稿。
