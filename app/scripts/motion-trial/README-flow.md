# 第 2 版动作对照

沿用 [第 1 版环境](README.md) 和本机试验目录。输入为 fit.json、tracks.npz、body/roundtrip.json 及第 1 版的渲染帧。脚本只读第一版文件。渲染器使用独立 Electron 进程加载 preview-next.html 中的模型和物理模块。

## 复跑

在 README 中的 PowerShell 环境完成变量设置并进入试验目录后，按顺序执行。每步都需检查退出码。

```powershell
& $py -u "$scripts/continuous.py" solve
nvidia-smi --query-gpu=memory.free --format=csv
& $electron "$scripts/render-flow.cjs" hand 16 24 30 60 | Out-String
& $py -u "$scripts/review_flow.py"
& $py -u "$scripts/package_flow.py"
& $electron "$scripts/check-flow.cjs" | Out-String
```

- continuous.py 读取第 1 版探身、拖窝和换脚动作，到原片第 101 帧为止。之后用视频的双手、眼部、骨盆位置和站姿骨架重新解算。take2.json 保存 24 fps 的局部旋转、根位移、原片对应帧、窝偏移和接触信息。
- 省略 solve 可从 take2.json 重新采样，例如 `continuous.py 48` 可生成 samples48.json。每个关节在旋转空间用 RotationSpline 连续插值，平移使用三次样条。用 `render-flow.cjs 48` 可单独渲染这一档。网页内置四档预渲染结果，切换不会重置时间。
- render-flow.cjs 每档独立重置并推进弹簧和碰撞。每一帧记下角色层、窝与角色坐标、解算后的触点、碰撞深度和本帧耗时。hand 以 62.5 毫秒驱动现有睡眠舞台，检测每次实际绘制时刻。
- review_flow.py 检查角速度、脚滑、连续相同画面和局部轮廓变化，输出放大图。package_flow.py 将离线播放器和时间表写入 art/source/actor-live。check-flow.cjs 禁止网络请求后逐帧检查四档播放、对照切换、缩放、循环及变速。
