---
name: neon-probe
description: 用户明确要求测试氖猫插件的命令入口时，调用一次离线测试计数器。
---

只调用一次 `agy-mascot-probe_probe` 的 `probe_action` 工具，参数为 `{}`。
原样回复工具返回的文字。若工具不可用，只说明「氖猫测试工具不可用」。
不要调用其他工具，也不要启动桌宠。
