---
name: kimine
description: 用户使用 /kimine 或明确要求把基米奈叫到桌面时，召唤基米奈。
---

先调用 `agy-kimine_pet` 的 `kimine_pet_control`，参数为 `{"action":"summon"}`。
如果返回 consent，先问用户「第一次见面要下载 158 MB，占用约 400 MB。要下载并叫基米奈出来吗？」然后停下来等待回复。
只有用户明确同意这次下载，才可调用同一工具，参数为 `{"action":"install","confirmed":true}`。用户拒绝、未回答或意思不明时不下载。安装会在后台继续，用户可从基米奈侧面板查看进度或取消。
其他情况直接回复工具返回的文字。工具不可用时告诉用户「需要先安装 Node.js 20 或更高版本，装好后重启 Antigravity」，给出官网 https://nodejs.org 。
不要替用户安装 Node.js，不要自行运行命令，不要调用清理或快捷方式操作。
