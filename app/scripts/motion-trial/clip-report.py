"""Publish the local QA report alongside the offline player."""
from pathlib import Path
import json
import math

from clips import check, folder, out
from package_clips import items

rows = []
contacts = []
open_cuffs = []
total = 0
for key,title,source,note in items:
    clip = json.loads((folder/f'{key}.json').read_text())
    stats = json.loads(Path(f'clip-{key}/summary.json').read_text())
    n = stats['count']
    total += n
    assert len(clip['frames'])*2.5==n
    peaks,(angle,pos) = check(clip)
    rows.append(f"| [{title}](motion-clips-{key}.png) | {n/60:g} | {n} | {angle:.4f} | {pos:.4f} | "
                f"{max(peaks[1:4]):.2f} | {max(peaks[4::2]):.2f} | {max(peaks[5::2]):.2f} | {stats['repeat']} |")
    if stats['contact']:
        d,i,pair = stats['contact']
        contacts.append((d,title,i,pair))
    if key=='nest':
        nest = stats
    else:
        open_cuffs.append(stats['openPeak'])
d,title,i,pair = max(contacts)
text = f"""# 氖猫的七段睡觉动作

[打开原片和成品对照](motion-clips.html)。左边是 24 fps 的原片，右边是 60 fps 的角色动画。点击动作名切换，点击下方的动作时刻跳转。空格暂停，左右方向键每次走 1/60 秒。支持原速、半速、四分之一速和循环。表格中的动作名链接到每秒 8 格的帧表。

## 从视频取了什么

下文按 24 fps 编号，从第 0 帧开始。

- 入窝沿用第二版 take2.json 的 7.5 秒时间线，左侧按第二版记录的原片帧号同步。保留原有探身、拖窝、爬进和坐下的节奏。抓窝前后保持半睁眼，第 46–50 帧短暂睁开。第 66–70 帧让两只鞋错开。坐下后尾尖逐节下垂，最后搭在右侧窝沿。头发、耳朵、裙摆和尾巴的动作已写入 secondary。
- 赶人按 1-swat 的掌心位置和手臂长度解算。剪去等待，第 2 帧耳朵抖到最高点，第 5 帧摆尾，第 10 帧抬手，第 22、35 帧向画面左侧推两次。第 42 帧落手，余下约 1.2 秒慢慢放松。眼睛一直闭着。原片左侧凭空多出一条尾巴，成品只用原来的尾巴在身体右侧摆动。对照页按动作时刻同步原片。
- 自然醒按 4-wake 的脸部高度调整重心。先动耳，第 16 帧半睁眼，第 21 帧开始微笑看人，中间有两次短眨眼。第 50 帧左右撑起，第 61 帧开始伸手，坐稳后打哈欠，最后放下双手。
- 起床气从 3-grumpy 取睁眼、再闭眼和慢慢起身的时刻。模型没有独立控制左右眼的表情，转向侧面让画面只露一只眯起的眼睛。第 84 帧坐稳，鼓腮，向一侧扭头，最后回到标准坐姿。
- 翻身参考 2-roll 第 24–95 帧。原片从侧睡翻到另一侧，经过缩肩、抬身、换重心、落下和尾巴回摆。侧睡到蜷睡沿用这段开头和重心节奏，把落点改为入窝的末姿。蜷睡到趴睡、趴睡到侧睡两段按相同顺序另编。三段均为 3 秒，形成完整循环。

## 袖口复查

侧睡到蜷睡、蜷睡到趴睡时将前臂转向侧面。趴睡到侧睡、自然醒和起床气在袖口朝向镜头前先握好拳。赶人的手沿脸颊外侧抬起，落下时先落肘，再放下手腕。

对这六段的 {total-nest['count']} 帧逐帧检查碰撞后的前臂方向。用握拳程度低于 90%、袖口轴线与镜头方向夹角小于 20° 筛查正对镜头的袖管。未握紧时最小夹角为 {math.degrees(math.acos(max(open_cuffs))):.1f}°。另外截取斜对镜头的手部画面，检查袖管内圈是否露出。

## 逐段检查

每段以 24 fps 存储。角速度用相邻局部旋转的最短旋转角计算，单位为度/帧。骨盆、胸和头的上限是 8，上臂和大腿是 11，前臂和小腿是 13。赶人使用快速段的 1.5 倍上限，上臂不超过 16.5，前臂不超过 19.5。误差为首末帧对静姿的最大角度差和根位移距离，单位为度和原生点。蜷睡由入窝末帧定义，其他姿势来自原渲染器。重复列表示连续相同画面的最大帧数。

| 动作与帧表 | 秒 | 成品帧 | 角度误差 | 位移误差 | 骨盆、胸、头 | 上臂、大腿 | 前臂、小腿 | 重复 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
{chr(10).join(rows)}

共 {total} 帧。入窝按第二版的六段支撑期（0–31、0–33、38–55、56–64、66–69、73–81）量取碰撞处理后鞋底的横向跨度，最大 {max(nest['slip']):.2f} 点。第 60–71 帧两鞋底中心的最小横向间距为 {nest['gap']:.2f} 点。其余动作在窝中完成，没有站立换脚。

用现有 preview-next.html 的模型、弹簧、碰撞和窝沿遮挡做离线复核。旋转用四元数样条，位移用三次样条。检查了抬手、伸展、转身、收腿和落下时的衣摆、袖口和躯干。碰撞体仍有局部重叠，最大处在{title}成品第 {i} 帧的 {pair}，深度 {d:.2f} 点。帧表可对照实际可见轮廓。正式播放器与离线复核各自采样，弹簧和碰撞的历史状态会影响尾尖、头发和袖口位置。
"""
(out/'motion-clips-report.md').write_text(text,encoding='utf8')
