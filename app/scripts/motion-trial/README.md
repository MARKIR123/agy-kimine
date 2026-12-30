# 单段视频的离线动作试验

本目录只处理 5-nest。Python、Blender 和独立的 Electron 进程都从 X 盘试验目录运行。网页播放器预渲染全部帧，可离线打开。试验用的是现有 preview-next.html 中的渲染器快照。重放别的模型版本前，需要重新生成匹配的快照。

## 环境

试验使用 Blender 5.3、Python 3.12、PyTorch 2.9 CUDA 12.8、torchvision 0.24、transformers 4.57.6、sentencepiece、safetensors、numpy、scipy、opencv-python-headless、Pillow、PyYAML、tqdm、einops、roma，以及应用的 Electron。安装缓存、模型和渲染数据保留在本地试验目录。

- [MoCapAnything c99fb22](https://github.com/phongdaot/MocapAnything/tree/c99fb22) 解压为 MocapAnything-c99fb22。使用自定义骨架的配置和模型，跳过训练数据和抠图模型的加载。
- [V2 权重](https://huggingface.co/kehong/MoCapAnythingV2-weights) 放在 weights/video2pos2rot_epoch60.pt。
- [DINOv2 large](https://huggingface.co/facebook/dinov2-large) 的配置、预处理配置和 safetensors 放在 dino。
- [T5 base](https://huggingface.co/google-t5/t5-base) 的配置、词表、分词器和 safetensors 放在 t5。

## 在已准备好的本机环境复跑

从工作树根目录进入 PowerShell。按顺序执行，每步成功再进行下一步。大任务会检查显存，空闲不足时改用 CPU。

```powershell
$scripts = Join-Path (Get-Location) app/scripts/motion-trial
$electron = Join-Path (Get-Location) app/node_modules/electron/dist/electron.exe
Set-Location X:\agy-mocap
$py = '.\venv\Scripts\python.exe'
$env:PYTHONPATH = "$PWD\MocapAnything-c99fb22"
$env:HF_HOME = "$PWD\hf"
$env:TORCH_HOME = "$PWD\torch"
$env:BLENDER_USER_RESOURCES = "$PWD\blender"
$env:BLENDER_USER_CONFIG = "$PWD\blender\config"
$env:TEMP = $env:TMP = "$PWD\tmp"
$env:TRANSFORMERS_OFFLINE = $env:HF_HUB_OFFLINE = '1'
$env:PYTHONDONTWRITEBYTECODE = $env:PYTHONUTF8 = '1'
$env:TOKENIZERS_PARALLELISM = 'false'
$env:OMP_NUM_THREADS = $env:MKL_NUM_THREADS = $env:OPENBLAS_NUM_THREADS = '2'
& 'E:/Program Files (x86)/blender/blender.exe' --background --factory-startup --threads 3 --python-exit-code 1 --python "$scripts/export_rig.py" -- $PWD
& $py "$scripts/motion.py"
& $py "$scripts/vision.py"
& $electron "$scripts/render.cjs" verify hand | Out-String
& $py "$scripts/direct.py" encode
& $py "$scripts/direct.py" infer
& $py "$scripts/fit.py"
& $electron "$scripts/render.cjs" body full fit | Out-String
& $py "$scripts/stats.py"
& $py "$scripts/package.py"
& $electron "$scripts/check.cjs" | Out-String
```

guides.txt 是本地人工标注，按原视频像素记录。每行依次是从 0 开始的帧号、两眼中点、骨盆、左掌、右掌、左鞋、右鞋的横纵坐标、窝中心横坐标。左右按角色自身判断。遮挡处标记只是引导值，实际权重见 fit.py。换输入或修改分割方法后要重新计算 image.npy，避免复用上次的图像特征。

fit.json 中的 xyz 为按骨骼表顺序排列的局部欧拉角，单位为度，旋转顺序为 X、Y、Z。root 以原生点为单位，三个轴依次指向镜头、画面右方和上方。bed 是窝中心相对于画面中心的横向偏移。contact 为拟合阶段指定的接触，stats.py 另行按渲染后的鞋底高度识别着地。package.py 只写入 motion-trial.html 和 motion-trial-sheet.png。stats.py 在试验目录生成逐帧表与原始统计值。
