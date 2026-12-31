---
name: kimine
description: 用 /kimine 召唤基米奈、绑定桌面主会话或送她回窝。
---

使用 `agy-kimine_pet` 的 `kimine_pet_control`，按用户要求操作。

- `/kimine` 或要求召唤时，调用 `kimine_pet_control`，传 `{"action":"summon"}`。
- `/kimine 回窝` 或 `/kimine 收起` 时，传 `{"action":"dismiss"}`。
- `/kimine 绑定 [昵称]` 时，先传 `{"action":"status"}`。如果不在桌面，先召唤。等返回 running 后再调用 `{"action":"bind"}`，有昵称时附加 `nickname`（最多 24 个字符）。只绑定当前桌面端根会话，绝不传会话 ID。绑定结果以工具返回为准。
如果返回 consent，先问用户「第一次见面要下载 158 MB，占用约 400 MB。要下载并叫基米奈出来吗？」然后停下来等待回复。
只有用户明确同意这次下载，才可调用同一工具，参数为 `{"action":"install","confirmed":true}`。用户拒绝、未回答或意思不明时不下载。安装会在后台继续，用户可从基米奈侧面板查看进度或取消。
如果用户要求绑定，首次安装完成后再调用 bind，安装期间不要报告绑定成功。
其他情况直接回复工具返回的文字。工具不可用时告诉用户「需要先安装 Node.js 20 或更高版本，装好后重启 Antigravity」，给出官网 https://nodejs.org 。
不要替用户安装 Node.js，不要自行运行命令，不要调用清理或快捷方式操作。
