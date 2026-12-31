---
name: kimine
description: 用户使用 /kimine（基米奈）或明确要求把基米奈叫到桌面时，召唤基米奈。
---

只调用一次 `agy-kimine_pet` 的 `kimine_pet_control` 工具，参数为 `{"action":"summon"}`。
直接回复工具返回的文字。若工具不可用，告诉用户「需要先安装 Node.js 20 或更高版本，装好后重启 Antigravity」，给出官网 https://nodejs.org 。不要替用户安装。
不要调用其他工具，也不要自行运行命令。
