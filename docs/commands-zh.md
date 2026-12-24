# WebUI 斜杠指令

在输入框开头输入 `/` 或 `／`，继续输入指令名可以筛选。点候选项或用方向键选中后回车执行。手机上也可以输入完整指令，例如 `/new`，再点发送。发送按钮只识别独占一条消息的完整指令名。需要名称等参数时，请使用弹出的输入框。

## 可用指令

| 指令 | 操作 |
| --- | --- |
| `/new` | 在当前项目打开新对话，恢复该项目的新对话草稿。原对话的任务和队列继续运行。 |
| `/resume` | 打开侧栏搜索，选择历史对话。 |
| `/model`、`/reasoning` | 打开模型和思考强度菜单。 |
| `/plan` | 切换规划模式。等当前任务结束后切换，下一次直接发起任务时生效。 |
| `/permissions` | 打开权限选择菜单。 |
| `/mention` | 在输入框填入 `@`，继续输入文件名。 |
| `/skills` | 列出已启用的技能，点选后把技能名填入输入框。 |
| `/status` | 查看当前模型、权限、工作目录和可用的上下文及额度信息。 |
| `/pwd` | 查看当前工作目录。 |
| `/mcp` | 查看 MCP 服务状态和工具名称。 |
| `/config` | 打开 WebUI 设置。 |
| `/project` | 选择新对话使用的项目。 |
| `/init` | 填入生成或更新 AGENTS.md 的请求，确认后再发送。 |

以下指令在打开已有对话后出现。

| 指令 | 操作 |
| --- | --- |
| `/rename` | 输入新名称并保存。 |
| `/fork` | 创建当前对话的副本并打开。 |
| `/compact` | 当前任务完成后，向 Codex 请求压缩上下文。 |
| `/copy` | 复制已加载的最近一条助手回复的 Markdown 原文。剪贴板不可用时显示可选文字。 |
| `/diff` | 打开对话中记录的文件修改视图，范围限于 WebUI 已收集的变更。 |
| `/ps` | 查看当前对话的后台终端及命令。 |

## 与终端菜单的差异

对照 Codex CLI 0.180.0 一次实际会话的 55 个菜单项，WebUI 实现了其中 18 个同名入口，另有 `/project` 和 `/reasoning` 两个快捷入口。不同账号和配置的终端菜单可能不同。WebUI 不会把指令转交给终端模拟按键，也不支持终端的全部参数。

这次对照中，以下指令尚无 WebUI 斜杠入口。

- 会话和任务相关的 `/subagents`、`/agents`、`/side`、`/review`、`/archive`、`/delete`、`/worktree`、`/recap`、`/goal`、`/persistent`、`/export`、`/cd`、`/approve`。
- 模型、账号和集成相关的 `/fast`、`/usage`、`/presets`、`/daybreak`、`/ide`、`/experimental`、`/memories`、`/import`、`/hooks`、`/voice`、`/plugins`、`/logout`。
- 终端界面和运行环境相关的 `/keymap`、`/vim`、`/raw`、`/tui`、`/daemon`、`/rc`、`/warnings`、`/title`、`/statusline`、`/theme`、`/pets`、`/exit`。
