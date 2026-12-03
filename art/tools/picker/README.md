# 氖猫视频帧标注

在仓库里运行以下命令。工具会打开默认浏览器，并监听 `http://127.0.0.1:47960`。使用支持 AV1 的浏览器，例如 Chrome 或 Edge。在终端里按 `Ctrl+C` 可停止服务。

```powershell
node art/tools/picker/server.mjs
```

默认从 `art/source/videos` 读取 MP4 和同名的 `.info.json`，保存到 `art/source/catalog/manual`。相对路径从仓库根目录算起。在 Orca 子工作区里，可以用 `--videos` 指向主工作区的视频目录。也可以用 `--out` 改输出目录、用 `--port` 改端口、用 `--no-open` 跳过自动开浏览器。

```powershell
node art/tools/picker/server.mjs --videos G:/hz/codes/agy-mascot/art/source/videos
```

## 标注步骤

1. 在左侧选视频，拖动进度条或用快捷键定位到需要的帧。帧号从 0 开始。帧率取自 `.info.json`，文件没有提供时按 30 fps。
2. 暂停后在画面上拖框选中角色。可以直接重画，框下会显示所选范围在原图中的像素尺寸。
3. 填一行描述，例如「挥手打招呼，眯眼笑」。视角、角色、表情和可用度可以点选，其他字段在折叠面板里。页面会记住上次选的视角和角色。
4. 点「保存条目」或按 `Enter`。保存成功后会清除框选、清空并聚焦描述框，保留视角、角色、表情和可用度的选择。保存失败时保留框选和填写内容。
5. 点「导出联系表」，在输出目录生成 `sheet-manual.png`，包含所有条目的缩略图、编号和描述。

| 快捷键 | 操作 |
| --- | --- |
| `Space` | 播放或暂停 |
| `A` / `D` 或 `,` / `.` | 后退或前进 1 帧 |
| `Shift+A` / `Shift+D` 或 `Shift+,` / `Shift+.` | 后退或前进 10 帧 |
| `Enter` | 保存当前条目 |
| `Ctrl+V` | 粘贴截图 |

长按 `A` 或 `D` 可连续跳帧。焦点在描述等文本框时，这些按键照常输入文字。

用 `Win+Shift+S` 截图后，可以在网页任意位置按 `Ctrl+V`。粘贴模式默认保存整张截图，也可以拖框裁剪。所属 BV 和大概时间都可以留空。

## 编辑已保存条目

点右侧的缩略图或描述，表单顶部会显示「正在编辑 M-001」。视频会跳回已保存的帧并高亮原框选，粘贴条目会显示已保存的裁图。表单会带入原来的描述和其他文字字段。

点「保存修改」或按 `Enter` 更新文字。编号、图片、位置和时间保持原样。点「取消」放弃修改，回到进入编辑前的新建界面和草稿。需要删除条目时，点列表中该条目的「删除」，同时会删除对应图片。

## 输出文件

- `manual.json` 的 `segments` 保存人工条目，字段沿用现有目录，并增加 `source: "manual"`、`description`、`kind` 和 `full_path`。编号全局递增，删除后也会从下一个号码继续。
- 视频条目保存为 `<BV>/012.40s-M-001-full.png` 和对应的 `-crop.png`。整帧使用视频原始尺寸。`roi` 保存原图中拖出的框，裁图每侧外扩对应边长的 8%，到图像边缘为止。
- 粘贴条目保存到 `pasted/M-001-crop.png`，`rep_f` 和 `full_path` 留空。粘贴时填写的大概时间会写入 `rep_t`、`start_t`、`end_t`。
- 输出在当前仓库内时，`crop_path` 和 `full_path` 记录仓库相对路径。输出到仓库外时记录绝对路径。默认输出目录已由 Git 忽略。

## 测试与抓帧对比

```powershell
node --test art/tools/picker/*.test.mjs
node art/tools/picker/verify-frames.mjs art/source/videos art/source/catalog/manual
```

对比脚本需要 `PATH` 中的 FFmpeg，也可以用 `FFMPEG` 指定可执行文件。两个目录参数可换成启动时所用的视频和输出目录，后面还可以加编号（例如 `M-001 M-002`）只检查指定条目。脚本按 `rep_f` 抽出原视频的对应帧，与 `full.png` 比较 RGB 像素，PSNR 大于 35 dB 为通过。

在 Orca 内置浏览器保存了四个原视频的六帧，并用 FFmpeg 4.3.1 对比。

| BV | 帧号 | PSNR |
| --- | ---: | ---: |
| BV1241GzGEru | 371 | 40.33 dB |
| BV1241GzGEru | 599 | 44.25 dB |
| BV1JUyyzWEXB | 94 | 40.44 dB |
| BV1SAk6zDE84 | 1032 | 39.16 dB |
| BV1jdyyzUEsb | 0 | 35.15 dB |
| BV1jdyyzUEsb | 2069 | 37.96 dB |
