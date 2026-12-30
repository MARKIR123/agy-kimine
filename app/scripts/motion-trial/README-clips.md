# 生成七段睡觉动作

使用 [试验环境](README.md) 中的 Python、Electron 和 PowerShell 变量。工作目录为 `X:\agy-mocap`，需要已有的 `body/roundtrip.json` 和[第二版](README-flow.md)的 `take2.json`。工作树中保留 `art/source/sleep-ref` 下的五条原片和 `art/source/actor-live/preview-next.html`。所有计算都在本机完成，不加载训练模型。

```powershell
$keys = 'nest','swat','wake','grumpy','roll-side-curl','roll-curl-prone','roll-prone-side'
nvidia-smi --query-gpu=memory.free --format=csv
& $electron "$scripts/clip-render.cjs" poses | Out-String
if ($LASTEXITCODE) { throw '读取静姿失败' }
& $py "$scripts/clips.py" @keys
if ($LASTEXITCODE) { throw '导出动作失败' }
nvidia-smi --query-gpu=memory.free --format=csv
& $electron "$scripts/clip-render.cjs" @keys | Out-String
if ($LASTEXITCODE) { throw '渲染失败' }
& $py "$scripts/clip-review.py" @keys
if ($LASTEXITCODE) { throw '检查失败' }
& $py "$scripts/package_clips.py"
if ($LASTEXITCODE) { throw '打包失败' }
& $py "$scripts/clip-report.py"
if ($LASTEXITCODE) { throw '报告生成失败' }
nvidia-smi --query-gpu=memory.free --format=csv
& $electron "$scripts/check-clips.cjs" | Out-String
if ($LASTEXITCODE) { throw '网页自检失败' }
```

- 静姿来自预览页的 sleepFrame。导出时先合成同一骨骼的旋转，再按 xyz 顺序选择最靠近前一帧的欧拉角。动作文件保留三位小数，写到 `app/src/renderer/actor/clips/`。蜷睡由 nest 末帧定义，修改入窝后一起重建翻身动作。
- 试验目录中的 `*-60.json` 用于离线复核。每段独立重置弹簧和碰撞。靠脸的发束前后偏移、睡姿尾巴粗细和坐姿握拳沿用旧渲染器样式，保持蜷睡与第二版一致。
- 赶人保留原片中的掌心轨迹，按 `swat_sync` 重新安排出手和回落的时间。左右手握拳程度和袖口朝向取自碰撞后的模型。除入窝外，每段检查是否有正对镜头的敞开袖管。斜对镜头时，`clip-review.py` 将手部截图拼成 `动作名-cuffs.png`，图中标注 60 fps 帧号和左右手。
- `clip-动作名/` 存逐帧 PNG、骨骼触点和检查结果。每秒 8 格的帧表、离线网页及报告生成在 `art/source/actor-live/`，与视频一起保留在本地。网页只解码当前动作，自动检查会禁用网络、遍历所有成品帧、跳转事件并测试变速和循环。
