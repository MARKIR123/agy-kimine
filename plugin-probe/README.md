# 氖猫测试

这是独立的离线测试插件。面板里的出门、招手和回窝都是模拟动作，不会打开真实桌宠。它不绑定主会话、不读聊天记录或屏幕、不联网。请用 Antigravity **桌面 App** 测试，CLI 只用于管理插件。

## 安装

从仓库根目录打开 PowerShell。先检查，确认没有错误后再安装。

```powershell
agy plugin validate --strict ./plugin-probe
agy plugin install ./plugin-probe
agy plugin list
```

在「插件 → 已安装」确认「氖猫测试」已启用。若未启用，执行 `agy plugin enable agy-mascot-probe`。官方没有要求每次安装后重启。安装后若入口未出现，先完整退出并重开 Antigravity，再开始下面的测试。六步之间不用重启应用。

## 只用一个临时会话

1. 新建一个空白临时会话。从会话旁的「+ → 插件 → 氖猫测试」打开侧面板，展开「主题变量」，看看是否收到浅色或深色。
2. 点一次「叫她出来」。确认页面计数为 1，猫和窝换成爪印。记下本页次数。
3. 关掉这个会话的标签，不删除会话。从历史中重开同一个会话，必要时重开面板。先看本页次数是否仍为 1，再点「送她回窝」。
4. 在这个会话发「只调用 probe_panel，参数是 {"source":"agent"}」。看面板是否显示「代理打开」，再点「复制结果」。如果不能自动复制，手动复制选中的文字。
5. 收起侧面板，在同一会话发「只调用 probe_inline，参数是 {"source":"agent"}」。看消息里是否有小卡，点「叫她出来」，确认卡片只剩文字。
6. 在输入框键入 `/neon-probe`，记下菜单显示的完整命令名，选择测试插件的命令。应收到一行带数字的测试回复。

手动入口传空对象，代理也可以传空对象，只有带标记的调用才能区分。服务计数包含技能和两种卡的按钮，本页计数只算当前面板。切回页面若未收到显示事件，以第 3 步的数字对比为准。服务重启会清零。各卡在打开或点击时更新，不互相轮询。

仅匹配本插件三个直接调用的工具。钩子在插件自己的 `PLUGIN_DATA/probe-events.json` 中保留最近 16 条记录，只记事件、工具和有无会话 ID。没有数据目录或宿主没触发钩子时显示「未见记录」，这与「无会话」不同。复制结果只含测试信息和标准主题变量名。

## 卸载

先关掉测试卡，再执行以下命令。通常不用重启。若菜单还保留旧入口，重开 Antigravity 刷新。

```powershell
agy plugin disable agy-mascot-probe
agy plugin uninstall agy-mascot-probe
agy plugin list
```

命令和入口见 [官方本地插件指南](https://antigravity.google/docs/build-plugins/)、[插件管理](https://antigravity.google/docs/plugins/)和 [MCP Apps](https://antigravity.google/docs/mcp-apps/)。

## 开发者离线自测

在仓库根目录运行 `node --test plugin-probe/test/probe.test.mjs`。若仓库已有 app 的 Electron 依赖，运行 `node plugin-probe/test/browser.mjs`，在临时浏览器配置中验证模拟宿主。两项测试都不调用 Antigravity。
