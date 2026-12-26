export const LOCALE_STORAGE_KEY = "codex-webui-locale";
export const LOCALE_PREFERENCES = Object.freeze(["system", "zh-CN", "en"]);

const ZH_CN = Object.create(null);

Object.assign(ZH_CN, {
  "Could not sync model settings. Check your connection and try again.": "模型设置同步失败，请检查连接后重试。",
  "Pause task": "暂停任务",
  "Pause scheduled task?": "暂停这项定时任务？",
  "Future runs will be paused. A run already in progress can continue.": "将暂停后续执行，已经开始的任务会继续运行。",
  "Confirm pause": "确认暂停",
  "Task enabled": "已启用",
  "Task paused": "已暂停",
  "Next run {time}": "下次执行 {time}",
  "Could not verify the pause. Check the task status.": "未能确认暂停结果，请核对任务状态。",
  "Refresh status": "刷新状态",
  "Scheduled task": "定时任务",
  "Details unavailable": "本轮没有任务详情",
  "Paused at the time": "记录时已暂停",
  "Enabled at the time": "记录时已启用",
  "Daily": "每天",
  "Every {days} days": "每 {days} 天一次",
  "Scheduled for {time}": "当时计划于 {time} 执行",
  "Agent environment": "运行环境",
  "Yesterday": "昨天",
  "Waiting for your answer": "等待你回答",
  "Other answer": "其他回答",
  "Type your answer": "请输入回答",
  "Submit answers": "提交回答",
  "Request expired or already answered": "请求已过期或已处理",
  "Could not open this conversation": "无法打开此会话",
  "Only loaded messages are included.": "仅显示已加载消息中的结果。",
  "Load earlier messages": "加载更早的消息",
  "Loading earlier messages…": "正在加载更早的消息…",
  "Could not load task details. Try again.": "加载执行过程失败，请重试",
  "Could not load earlier messages": "加载更早的消息失败，请重试",
  "Log in": "登录",
  "Log out": "退出登录",
  "Password": "密码",
  "Confirm password": "确认密码",
  "Set a LAN password": "设置局域网密码",
  "New password": "新密码",
  "Set password": "设置密码",
  "Setting password…": "正在设置密码…",
  "Logging in…": "正在登录…",
  "Password must be at least 12 characters": "密码至少需要 12 个字符",
  "Passwords do not match": "两次输入的密码不一致",
  "A password was already set. Log in to continue.": "密码已设置，请登录后继续。",
  "Unable to set the password": "无法设置密码",
  "Unable to log in": "无法登录",
  "Codex WebUI login": "Codex WebUI 登录",
  "Codex WebUI password setup": "Codex WebUI 密码设置",
  "New task": "新任务",
  "New chat": "新对话",
  "New chat in {project}": "在 {project} 中新建对话",
  "Fast mode": "快速模式",
  "Toggle faster responses with increased usage": "切换 Fast 快速模式，开启会增加额度消耗",
  "Fast unavailable for this model": "当前模型不支持 Fast",
  "Fast on for future messages · Increased usage": "已开启 Fast，后续消息会消耗更多额度",
  "Fast off for future messages": "已关闭 Fast，后续消息使用标准速度",
  "Fast on": "Fast 已开启",
  "Fast off": "Fast 已关闭",
  "Background terminals": "后台终端",
  "Subagents": "子代理",
  "Switch between the main chat and its subagents": "在主对话和子代理之间切换",
  "Main chat": "主对话",
  "No subagents in this chat": "当前对话还没有子代理",
  "Running": "运行中",
  "Idle": "空闲",
  "Not loaded": "未加载",
  "Error": "出错",
  "List running terminals for this chat": "列出当前对话正在运行的后台终端",
  "Choose a skill for your next message": "为下一条消息选择技能",
  "No background terminals": "当前没有后台终端",
  "No skills available": "暂无可用技能",
  "Start a new chat in this project": "在当前项目中新建对话",
  "Resume a saved chat": "查找并打开历史对话",
  "Choose model and reasoning effort": "选择模型和思考强度",
  "Toggle plan mode": "切换规划模式",
  "Choose what Codex can do": "选择 Codex 的操作权限",
  "Mention a file": "引用文件",
  "Search the current project": "在当前项目中搜索文件",
  "Status": "状态",
  "Show model, permissions and context usage": "查看模型、权限和上下文用量",
  "Rename chat": "重命名对话",
  "Set a new name for this chat": "修改当前对话的名称",
  "Fork chat": "分叉对话",
  "Continue in a separate copy of this chat": "复制当前对话，在新对话中继续",
  "Compact": "压缩上下文",
  "Compact this task's context": "压缩当前对话的上下文",
  "Copy message": "复制消息",
  "Edit message": "编辑消息",
  "More message actions": "更多消息操作",
  "Branch from here": "从此处创建分支",
  "Revert to before this message": "回退到此消息之前",
  "Revert to before this message?": "回退到此消息之前？",
  "Editing earlier message": "正在编辑历史消息",
  "Cancel editing": "取消编辑",
  "Edit and resend?": "编辑并重新发送？",
  "Confirm and send": "确认发送",
  "Confirm revert": "确认回退",
  "This removes the selected turn and all later turns ({count} total). File changes will remain.": "将删除这条消息所在轮次及之后的所有对话，共 {count} 轮。已修改的文件不会自动恢复。",
  "Your edited message will be sent.": "随后会发送修改后的消息。",
  "The original message will be added to your draft.": "原消息会追加到输入框。",
  "History reverted. Send unconfirmed. Check the conversation before retrying.": "已回退，未能确认是否发送成功。修改内容已放回草稿，请核对对话后再重试。",
  "Handle queued messages before changing history.": "请先处理排队中的消息，再修改历史对话。",
  "Wait for the current turn to finish.": "请等待当前任务完成。",
  "Conversation changed. Refresh and try again.": "对话内容已变化，请刷新后重试。",
  "History update in progress.": "正在更新对话历史，请稍候。",
  "Finish editing the current message first.": "请先完成或取消当前编辑。",
  "RPC method is not available to browser clients": "当前环境暂不支持此操作，请检查 WebUI 服务版本。",
  "Copy reply": "复制回复",
  "Copy the last assistant response": "复制最近一条助手回复",
  "Show the changes recorded in this chat": "查看当前对话记录的文件修改",
  "Working directory": "工作目录",
  "Show the current working directory": "查看当前工作目录",
  "List MCP servers and tools": "列出 MCP 服务和工具",
  "Open WebUI settings": "打开 WebUI 设置",
  "Choose project for new tasks": "为新对话选择项目",
  "Choose reasoning effort": "选择思考强度",
  "Init": "初始化",
  "Prepare an AGENTS.md request for review": "填入生成 AGENTS.md 的提示词，确认后发送",
  "Inspect this project and create or update AGENTS.md with instructions for Codex.": "请检查当前项目，为 Codex 创建或更新 AGENTS.md，写明项目的开发和测试说明。",
  "Open a chat first": "请先打开一个对话",
  "Wait for the current turn to finish": "请等待当前任务结束后再操作",
  "Plan mode on": "已开启规划模式",
  "Plan mode off": "已关闭规划模式",
  "No reply to copy": "暂无可复制的回复",
  "Copied": "已复制",
  "Compaction started": "已开始压缩上下文",
  "Compacting context…": "正在压缩上下文…",
  "Context compacted": "上下文已压缩",
  "Context compaction stopped": "上下文压缩已停止",
  "Will steer after the current tool call finishes": "当前工具调用结束后将立即插入",
  "Waiting to steer…": "等待插入…",
  "Steer unconfirmed. Check the conversation before resending.": "未确认插话成功，请先检查对话再决定是否重发。",
  "No MCP servers": "暂无 MCP 服务",
  "Close": "关闭",
  "Save": "保存",
  "No commands": "没有匹配的指令",
  "Slash command menu": "斜杠指令菜单",
  "New tab": "新标签页",
  "Search": "搜索",
  "Search chats": "搜索对话",
  "Close search": "关闭搜索",
  "Projects": "项目",
  "Chats": "对话",
  "Recent chats": "最近对话",
  "Offline": "离线",
  "Retry": "重试",
  "Show more": "查看更多",
  "Loading chats…": "正在加载对话…",
  "No chats": "暂无对话",
  "{count} active": "{count} 运行中",
  "Waiting for input": "等待审批或回答",
  "Project": "项目",
  "Tasks": "任务",
  "Loading conversation…": "正在加载对话…",
  "No conversation history loaded. Send a message to continue.": "暂无对话记录，发送消息即可继续。",
  "Could not load history. Send a message to start fresh.": "无法加载历史记录。可以发送消息重新开始。",
  "Images must total 25 MB or less": "图片总大小不能超过 25 MB",
  "Reading images…": "正在读取图片…",
  "Uploading attachments…": "正在上传附件…",
  "Could not load chats": "无法加载对话列表",
  "Connecting": "正在连接",
  "Connecting to Codex": "正在连接 Codex",
  "Connecting to Codex…": "正在连接 Codex…",
  "Codex connected": "Codex 已连接",
  "Settings": "设置",
  "Profile": "个人资料",
  "Usage": "用量",
  "Loading files…": "正在加载文件…",
  "This folder is empty": "此文件夹为空",
  "Could not load files": "无法加载文件",
  "Download": "下载",
  "Close preview": "关闭预览",
  "Preview": "预览",
  "Source": "源码",
  "Diagram": "图表",
  "Copy": "复制",
  "Copy failed": "复制失败",
  "Mermaid · Could not render, showing source": "Mermaid · 无法绘制，显示源码",
  "File missing or outside shared folders": "文件不存在或不在允许访问的目录内",
  "File preview": "文件预览",
  "Loading preview…": "正在加载预览…",
  "Showing the first 512 KiB. Download for the full file.": "仅显示前 512 KiB。请下载完整文件。",
  "This file is empty": "此文件为空",
  "File preview could not be loaded": "无法加载文件预览",
  "No project folder for this chat": "此对话没有项目文件夹",
  "5 hours": "5 小时",
  "Weekly": "每周",
  "Weekly: {percent} left": "周额度剩余 {percent}",
  "{window}: {percent} remaining": "{window}：剩余 {percent}",
  "Resets at {time}": "重置时间：{time}",
  "Resets in {duration}": "距重置还有 {duration}",
  "Waiting for quota update": "等待额度更新",
  "{n}d": "{n} 天",
  "{n}h": "{n} 小时",
  "{n}m": "{n} 分钟",
  "{n}s": "{n} 秒",
  "Keyboard shortcuts": "键盘快捷键",
  "Help": "帮助",
  "Open profile menu": "打开个人资料菜单",
  "Open settings": "打开设置",
  "Toggle sidebar": "切换侧边栏",
  "Toggle bottom panel": "切换底部面板",
  "Toggle terminal panel": "切换终端面板",
  "Toggle summary": "切换摘要",
  "Toggle side panel": "切换右侧面板",
  "What can I help?": "我能帮你做些什么？",
  "Do anything": "交给 Codex 处理",
  "Task prompt": "任务输入",
  "Composer suggestions": "输入建议",
  "Attached context": "已附加的上下文",
  "Attach files": "附加文件",
  "Could not start Codex voice. Check the CLI version, account and thread settings.": "无法启动 Codex 语音，请检查 CLI 版本、账号和会话设置。",
  "Voice call ended": "语音对话已结束",
  "View transcript": "查看通话片段",
  "The call title and environment may appear on your lock screen.": "锁屏可能显示对话标题和环境名称。",
  "Voice assistant continued": "语音助手继续处理",
  "Data usage": "网络流量",
  "Remote Codex RPC": "Web UI 与远程 Codex 的通信",
  "All clients in this environment, before SSH framing": "当前环境所有客户端累计，按 SSH 封装前的消息大小计算",
  "Received {down} · Sent {up}": "接收 {down} · 发送 {up}",
  "Chat WebSocket downloads": "本次聊天连接下行流量",
  "{value}% saved": "节省 {value}%",
  "{lists} unchanged lists · {events} events merged": "跳过 {lists} 次相同列表 · 合并 {events} 条消息",
  "Voice conversation": "实时语音对话",
  "Voice continues in the background and stays with this chat until you hang up.": "切换对话或锁屏后，语音仍连接当前对话，直到挂断。",
  "Microphone access denied": "请在 iPhone 设置中允许 Codex Mobile 使用麦克风。",
  "Start voice": "开始通话",
  "Hang up": "挂断",
  "Mute mic": "关麦",
  "Unmute mic": "开麦",
  "Mute audio": "关闭声音",
  "Play audio": "播放声音",
  "Mic off": "已关麦",
  "Listening": "聆听中",
  "Connecting voice…": "正在连接语音…",
  "You": "你",
  "Spoken requests can run tasks. Your draft stays unsent.": "语音指令可直接执行任务，当前草稿不会发送。",
  "Hanging up leaves running tasks active.": "挂断后，已启动的任务会继续执行。",
  "Voice requires a connected WebSocket.": "实时语音需要 WebSocket 连接，请检查网络后刷新页面。",
  "Microphone access requires HTTPS or localhost.": "请通过 HTTPS 或 localhost 打开页面，才能使用麦克风。",
  "This browser does not support voice.": "当前浏览器不支持实时语音。",
  "Allow microphone access in your browser to use voice.": "请在浏览器中允许访问麦克风后重试。",
  "Microphone unavailable.": "无法使用麦克风，请检查设备。",
  "Microphone disconnected.": "麦克风已断开。",
  "Voice disconnected.": "语音连接已断开。",
  "Could not confirm voice shutdown": "未能确认语音会话已关闭",
  "Voice is already in use": "该会话已在通话中，请先挂断或稍后重试。",
  "Voice connection failed. Check WebRTC connectivity and your Codex login.": "语音连接失败，请检查 WebRTC 网络和 Codex 登录状态。",
  "Check the current task and try voice again.": "请检查当前任务状态，再重新发起通话。",
  "Voice ended because permissions changed.": "权限或计划模式已变更，通话已结束。",
  "Send message": "发送消息",
  "Steer": "插入消息",
  "Queue message": "排队发送",
  "Exploring": "正在查看文件",
  "Explored": "已查看文件",
  "Running tools": "正在调用工具",
  "Tool calls": "工具调用",
  "{count} tool calls": "{count} 次工具调用",
  "Ran": "已运行",
  "Calling": "正在调用",
  "Called": "已调用",
  "Running commands": "正在执行命令",
  "{count} failed": "{count} 条失败",
  "Could not requeue this message. Check the conversation before resending.": "未能重新排队，请核对对话后再重发",
  "Edit queued message": "撤回到输入框编辑",
  "This message contains attachments that cannot be edited here.": "这条消息含有暂不支持编辑的附件，已保留在队列中",
  "Steer now": "立即插话",
  "Send now": "立即发送",
  "Draft storage unavailable": "无法在本机保存草稿",
  "This message has already left the queue.": "这条消息已不在队列中",
  "Could not steer. The message was queued again.": "未能插话，消息已重新加入队列",
  "Check the conversation before resending.": "发送结果不确定，请先查看对话再决定是否重发",
  "Stop": "停止",
  "Change permissions": "更改权限",
  "Ask for approval": "请求审批",
  "How should Codex actions be approved?": "Codex 的操作应如何审批？",
  "Context usage": "上下文用量",
  "Reasoning effort": "思考强度",
  "Loading models…": "正在加载模型…",
  "None": "无",
  "Minimal": "最低",
  "Low": "低",
  "Medium": "中",
  "High": "高",
  "Extra High": "极高",
  "Max": "最大",
  "Ultra": "超高",
  "Review": "审阅",
  "Terminal": "终端",
  "Browser": "浏览器",
  "Files": "文件",
  "Side task": "子任务",
  "Side tasks": "子任务",
  "Summary": "摘要",
  "Environment": "环境",
  "Scheduled": "计划任务",
  "Computer Use": "电脑操作",
  "Computer use": "电脑操作",
  "Plan": "计划",
  "Sources": "来源",
  "Local workspace": "本地工作区",
  "Remote workspace": "远程工作区",
  "No project": "无项目",
  "No changes yet": "暂无更改",
  "Changes made by Codex will appear here.": "Codex 所做的更改会显示在这里。",
  "Switch to split diff": "切换到并排差异",
  "Switch to unified diff": "切换到统一差异",
  "Toggle word wrap": "切换自动换行",
  "Enable word wrap": "启用自动换行",
  "Disable word wrap": "关闭自动换行",
  "Collapse all diffs": "折叠所有差异",
  "Expand all diffs": "展开所有差异",
  "Undo changes": "撤销更改",
  "Reapply changes": "重新应用更改",
  "Changes reverted": "更改已撤销",
  "Changes reapplied": "更改已重新应用",
  "This task is currently running in another Codex app or CLI. Close it there, then try again.": "此任务正在另一个 Codex 应用或 CLI 中运行。请先在那里关闭或结束任务，然后重试。",
  "This task could not be found. Refresh the task list and try again.": "找不到此任务。请刷新任务列表后重试。",
  "Delete thread": "删除任务",
  "Delete thread “{title}”": "删除任务“{title}”",
  "Delete “{title}”? This permanently deletes the thread and its descendants.": "删除“{title}”？这将永久删除此任务及其子任务。",
  "Thread deleted": "任务已删除",
  "Could not delete thread": "无法删除任务",
});

Object.assign(ZH_CN, {
  "General": "通用",
  "Appearance": "外观",
  "Configuration": "配置",
  "Personal": "个人",
  "Integrations": "集成",
  "Coding": "编程",
  "Archived": "已归档",
  "Archived chats": "已归档的对话",
  "Plugins": "插件",
  "Skills": "技能",
  "Connections": "连接",
  "Cloud preferences": "云端偏好设置",
  "Cloud environments": "云端环境",
  "Code review": "代码审阅",
  "Git": "Git",
  "Hooks": "钩子",
  "Worktrees": "工作树",
  "Back to app": "返回应用",
  "Back to settings": "返回设置",
  "Search settings": "搜索设置",
  "Search settings…": "搜索设置…",
  "Clear settings search": "清除设置搜索",
  "No results found": "未找到结果",
  "Permissions": "权限",
  "Auto-review": "代我审批",
  "Show “Approve for me” in the composer": "在输入框中显示“代我审批”",
  "Full access": "完全访问权限",
  "Show unrestricted access in the composer": "在输入框中显示不受限制的访问权限",
  "Selected mode": "所选模式",
  "Permission mode used for new turns": "新任务使用的权限模式",
  "Working folder used for new chats": "新对话使用的工作文件夹",
  "Notifications": "通知",
  "Task notifications": "任务通知",
  "Play a completion sound in the foreground and notify in the background": "前台任务完成时播放提示音，后台显示通知",
  "Task completed": "任务完成",
  "Browser notifications are blocked": "浏览器通知已被阻止",
  "Theme": "主题",
  "System": "系统",
  "Language": "语言",
  "Interface language": "界面语言",
  "System default": "跟随系统",
  "Interface scale": "界面缩放",
  "Default": "默认",
  "Model": "模型",
  "Approval": "审批",
  "Web search": "网页搜索",
  "Automatic": "自动",
  "Installed plugins": "已安装的插件",
  "Plugin sources": "插件来源",
  "Installed skills": "已安装的技能",
  "Not configured": "未配置",
  "Browser access": "浏览器访问",
  "Network access": "网络访问",
  "Inherited from permissions": "继承自权限设置",
  "Connected services": "已连接的服务",
  "Diff view": "差异视图",
  "Unified": "统一",
  "Branch format": "分支格式",
  "Environments": "环境",
  "Review instructions": "审阅说明",
  "Git integration": "Git 集成",
  "Configured hooks": "已配置的钩子",
  "Worktree behavior": "工作树行为",
  "Turn on Full Access?": "启用完全访问权限？",
  "Codex will be able to run commands, use the internet, and create and edit files anywhere on this computer without your permission.": "Codex 无需再次获得许可，即可运行命令、使用互联网，并在这台电脑的任意位置创建和编辑文件。",
  "Files and folders": "文件和文件夹",
  "Read, create, modify, upload, or delete files anywhere on this computer": "读取、创建、修改、上传或删除这台电脑任意位置的文件",
  "Terminal commands": "终端命令",
  "Run commands, install software, and change system settings": "运行命令、安装软件和更改系统设置",
  "Internet and connected apps": "互联网和已连接的应用",
  "Access websites, send data, and use enabled plugins": "访问网站、发送数据并使用已启用的插件",
  "Cancel": "取消",
  "Confirm": "确认",
  "Ready": "就绪",
  "Browser navigation": "浏览器导航",
  "Go back": "后退",
  "Go forward": "前进",
  "Refresh page": "刷新页面",
  "Browser URL": "浏览器网址",
  "Enter URL": "输入网址",
  "Go to URL": "打开网址",
  "Open in new tab": "在新标签页打开",
  "Enter a URL to browse": "输入网址开始浏览",
  "Pages stay in their original site context. Some sites do not allow embedding.": "网页会保留原站点上下文，部分网站不允许嵌入显示。",
  "Loading page…": "正在加载页面…",
  "Page could not be embedded": "无法嵌入此页面",
  "Open externally": "在外部打开",
  "Embedded browser page": "嵌入式浏览器页面",
  "Bottom panel": "底部面板",
  "Close bottom panel": "关闭底部面板",
  "Drag to resize, tap to reset": "左右拖动调整宽度，轻点恢复默认",
  "Close panel": "关闭面板",
  "Close summary": "关闭摘要",
  "Open side panel tab": "打开右侧面板标签页",
  "Task side panel": "任务右侧面板",
  "Image": "图片",
  "Remove image {index}": "移除第 {index} 张图片",
  "{count} images": "{count} 张图片",
  "Image unavailable": "图片不可用",
  "Open original": "打开原图",
  "Close image viewer": "关闭图片查看器",
  "Image could not be loaded.": "无法加载图片。",
});

Object.assign(ZH_CN, {
  "Working": "正在处理",
  "Completed": "已完成",
  "Tool failed": "工具调用失败",
  "Thinking": "思考中",
  "Thought": "已思考",
  "Running command": "正在运行命令",
  "Ran command": "已运行命令",
  "Command failed": "命令运行失败",
  "Editing files": "正在编辑文件",
  "Edited a file": "已编辑 1 个文件",
  "Edited files": "已编辑文件",
  "File edit failed": "文件编辑失败",
  "Reading": "正在读取",
  "Read": "已读取",
  "Searching": "正在搜索",
  "Searched": "已搜索",
  "Listing": "正在列出",
  "Listed": "已列出",
  "Viewing images": "正在查看图片",
  "Viewed image": "已查看图片",
  "Viewed images": "已查看图片",
  "Image view failed": "图片查看失败",
  "Searching the web": "正在搜索网页",
  "Searched the web": "已搜索网页",
  "Search failed": "搜索失败",
  "Starting side task": "正在启动子任务",
  "Started side task": "已启动子任务",
  "Sending input to side task": "正在向子任务发送消息",
  "Sent input to side task": "已向子任务发送消息",
  "Resuming side task": "正在恢复子任务",
  "Resumed side task": "已恢复子任务",
  "Waiting for side tasks": "正在等待子任务",
  "Waited for side tasks": "已等待子任务",
  "Closing side task": "正在关闭子任务",
  "Closed side task": "已关闭子任务",
  "Updating side task": "正在更新子任务",
  "Updated side task": "已更新子任务",
  "Side task failed": "子任务失败",
  "Side task interrupted": "子任务已中断",
  "Side task active": "子任务正在运行",
  "Side task started": "子任务已启动",
  "Waiting for approval": "正在等待审批",
  "Worked": "处理过程",
  "Activity failed": "操作失败",
  "Read files": "已读取文件",
  "Ran commands": "已运行命令",
  "Edited files": "已编辑文件",
  "No output": "无输出",
  "Success": "成功",
  "Failed": "失败",
  "Stopped": "已停止",
  "Stopped command": "已停止命令",
  "Waiting for patch details…": "正在等待补丁详情…",
  "No patch details": "无补丁详情",
  "Plan mode": "规划模式",
  "Approve for me": "代我审批",
  "Always ask for permission before editing external files or using the internet": "编辑工作区外的文件或使用互联网前始终请求许可",
  "Only ask for actions detected as potentially unsafe": "仅在检测到可能不安全的操作时请求许可",
  "Not allowed by managed settings": "受管理设置限制，无法使用",
  "Custom": "自定义",
  "Custom (config.toml)": "自定义（config.toml）",
  "Custom permissions": "自定义权限",
  "Custom permission profile": "自定义权限配置",
  "Uses permissions defined in config.toml": "使用 config.toml 中定义的权限",
  "Unrestricted access to the internet and any file on your computer": "不受限制地访问互联网和此电脑上的任意文件",
  "API key mode": "API 密钥模式",
  "Codex account": "Codex 账户",
  "Reasoning": "思考强度",
  "Select model": "选择模型",
  "Back": "返回",
  "No matching tasks": "没有匹配的任务",
  "No subfolders": "没有子文件夹",
  "Loading folders…": "正在加载文件夹…",
  "No folder selected": "尚未选择文件夹",
  "Use this folder": "使用此文件夹",
  "Choose where new tasks should work.": "选择新任务的工作位置。",
  "None": "无",
  "Don't work in a project": "不在项目中工作",
  "Parent folder": "上一级文件夹",
  "New folder": "新建文件夹",
  "Folder name": "文件夹名称",
  "Create": "创建",
  "Choose a parent folder.": "请选择上级文件夹。",
  "Enter a single folder name without slashes.": "请输入单个文件夹名称，不能包含路径分隔符。",
  "A file or folder with this name already exists.": "已存在同名文件或文件夹。",
  "Folder name is too long.": "文件夹名称过长。",
  "Cannot create folders here.": "没有权限在此处创建文件夹。",
  "Could not create folder.": "无法创建文件夹。",
  "Restart Codex WebUI to enable folder creation.": "请重启 Codex WebUI 服务以启用新建文件夹功能。",
  "Go": "前往",
  "Side tasks started by this chat will appear here.": "此对话启动的子任务会显示在这里。",
  "No side tasks": "没有子任务",
  "Choose or switch the local project folder available to this WebUI.": "选择或切换此 WebUI 可访问的本地项目文件夹。",
  "Choose project folder": "选择项目文件夹",
  "Open Browser from the right panel to keep it beside the chat.": "请从右侧面板打开浏览器，以便与对话并排显示。",
  "Refresh scheduled tasks": "刷新计划任务",
  "New scheduled task": "新建计划任务",
  "Create cloud task": "创建云端任务",
  "Saving…": "正在保存…",
  "Choose a frequency": "选择执行频率",
  "Edit scheduled task": "编辑计划任务",
  "New": "新建",
  "Edit": "编辑",
  "Resume task": "恢复任务",
  "Resume scheduled task?": "恢复这项定时任务？",
  "Confirm resume": "确认恢复",
  "Future runs will follow the saved schedule.": "恢复后将按已保存的计划执行。",
  "Task title": "任务名称",
  "Instructions": "任务指令",
  "Repeat": "重复",
  "Once": "仅一次",
  "Weekdays": "周一至周五",
  "Monthly": "每月",
  "Change schedule": "修改执行计划",
  "Start date and time": "开始日期和时间",
  "Time zone": "时区",
  "Next check {time}": "下次检查 {time}",
  "No scheduled tasks": "暂无计划任务",
  "Status unknown": "状态未知",
  "Loading scheduled tasks…": "正在加载计划任务…",
  "Only some tasks are available.": "仅显示部分计划任务。",
  "Scheduled tasks unavailable. Check the account and refresh.": "暂时无法读取计划任务，请检查当前账号后刷新。",
  "Restart the WebUI backend in this environment to manage scheduled tasks.": "请重启当前环境的 WebUI 后台服务以启用计划任务管理。",
  "Unable to load task details. Refresh and try again.": "无法读取任务详情，请刷新后重试。",
  "This task runs in the cloud using the current account. It cannot access local files or this chat.": "任务使用当前账号在云端执行，无法访问本地文件和当前对话。",
  "Choose a future time and a valid time zone.": "请选择未来的时间，并填写有效时区。",
  "Enter a title and instructions.": "请填写任务名称和任务指令。",
  "The task changed. Reopen it before saving.": "任务已发生变化，请重新打开后再编辑。",
  "Could not verify this change. Check the list before retrying.": "暂时无法确认操作结果，请先检查列表，避免重复提交。",
  "Computer Use controls require the native desktop bridge.": "电脑操作控件需要原生桌面桥接。",
  "Plan data is not exposed by app-server.": "app-server 未提供计划数据。",
  "Side task data requires the native desktop bridge.": "子任务数据需要原生桌面桥接。",
  "Conversation source data is not exposed by app-server.": "app-server 未提供对话来源数据。",
});

const ZH_CN_PATTERNS = [
  [/^(\d+) changed files?$/, match => `${match[1]} 个文件已更改`],
  [/^Review (\d+) changed files?$/, match => `审阅 ${match[1]} 个已更改文件`],
  [/^Load earlier messages \((\d+)\)$/, match => `加载更早的消息（${match[1]}）`],
  [/^Worked for (.+)$/, match => `处理耗时 ${match[1]}`],
  [/^Reasoning: (.+)$/, match => `思考强度：${translate(match[1], "zh-CN")}`],
  [/^Model: (.+)$/, match => `模型：${match[1]}`],
  [/^Context usage: (\d+)%$/, match => `上下文用量：${match[1]}%`],
  [/^(\d+)% full$/, match => `已使用 ${match[1]}%`],
  [/^(\d+)% used \((\d+)% left\)$/, match => `已使用 ${match[1]}%（剩余 ${match[2]}%）`],
  [/^(\d+)k \/ (\d+)k tokens used$/, match => `已使用 ${match[1]}k / ${match[2]}k 令牌`],
  [/^(\d+) images$/, match => `${match[1]} 张图片`],
  [/^(\d+) side tasks?$/, match => `${match[1]} 个子任务`],
  [/^Ran (.+)$/, match => `已运行 ${match[1]}`],
  [/^Stopped (.+)$/, match => `已停止 ${match[1]}`],
  [/^Exit code (\d+)$/, match => `退出码 ${match[1]}`],
  [/^What can I help with in (.+)\?$/, match => `我能为 ${match[1]} 做些什么？`],
  [/^Remove (.+)$/, match => `移除 ${match[1]}`],
];

export function resolveLocale(preference = "system", languages = []) {
  if (preference === "zh-CN") return "zh-CN";
  if (preference === "en") return "en";
  const values = Array.isArray(languages) ? languages : [languages];
  return values.some(value => /^zh(?:-|$)/i.test(String(value || ""))) ? "zh-CN" : "en";
}

function interpolate(template, values = {}) {
  return String(template).replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) => key in values ? String(values[key]) : match);
}

export function translate(message, locale = "en", values = {}) {
  const source = interpolate(message, values);
  if (locale !== "zh-CN") return source;
  const direct = ZH_CN[message] || ZH_CN[source];
  if (direct) return interpolate(direct, values);
  for (const [pattern, replacement] of ZH_CN_PATTERNS) {
    const match = source.match(pattern);
    if (match) return replacement(match);
  }
  return source;
}

export function createI18n({ storage = globalThis.localStorage, languages = globalThis.navigator?.languages || [] } = {}) {
  let preference = storage?.getItem?.(LOCALE_STORAGE_KEY) || "system";
  if (!LOCALE_PREFERENCES.includes(preference)) preference = "system";
  let locale = resolveLocale(preference, languages);
  const listeners = new Set();
  const api = {
    get preference() { return preference; },
    get locale() { return locale; },
    t(message, values) { return translate(message, locale, values); },
    setPreference(next) {
      if (!LOCALE_PREFERENCES.includes(next)) return false;
      preference = next;
      locale = resolveLocale(preference, languages);
      storage?.setItem?.(LOCALE_STORAGE_KEY, preference);
      for (const listener of listeners) listener(locale, preference);
      return true;
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
  return api;
}

const DOM_I18N_EXCLUDE = [
  "[data-i18n-ignore]",
  "[contenteditable='true']",
  ".message-text",
  ".activity-detail",
  ".activity-output",
  ".approval-reason p",
  ".approval-subtitle",
  ".autocomplete-title",
  ".review-hunks",
  ".side-task-copy small",
  ".terminal-host",
  ".thread-item",
  ".user-message",
  ".thread-name",
  ".review-file-name",
  ".change-path",
  ".folder-item",
  "code",
  "pre",
  "#accountName",
  "#accountMenuName",
  "#accountMenuSubtitle",
  "#browserUrl",
  "#folderPathInput",
  "#folderSelection",
  "#imageViewerPath",
  "#projectName",
  "#projectPath",
  "#settingsAccountName",
  "#settingsAccountMeta",
  "#summaryWorkspace",
  "#threadPath",
  "#threadTitle",
].join(",");

const TRANSLATED_ATTRIBUTES = ["aria-label", "placeholder", "title"];

function translateTextValue(value, i18n) {
  const source = String(value || "");
  const trimmed = source.trim();
  if (!trimmed) return source;
  const translated = i18n.t(trimmed);
  return translated === trimmed ? source : source.replace(trimmed, translated);
}

function isExcluded(node) {
  const element = node?.nodeType === 1 ? node : node?.parentElement;
  if (element?.closest?.("[data-i18n-ui]")) return false;
  return Boolean(element?.closest?.(DOM_I18N_EXCLUDE));
}

export function createDomI18n(i18n, { root = globalThis.document } = {}) {
  if (!i18n || !root?.createTreeWalker) return { refresh() {}, disconnect() {} };

  const view = root.defaultView || root.ownerDocument?.defaultView || globalThis;
  const NodeFilterApi = view.NodeFilter || globalThis.NodeFilter;
  const MutationObserverApi = view.MutationObserver || globalThis.MutationObserver;
  const textState = new WeakMap();
  const attributeState = new WeakMap();

  function translateTextNode(node) {
    if (isExcluded(node)) return;
    const current = node.nodeValue || "";
    let state = textState.get(node);
    if (!state) {
      state = { source: current, last: current };
      textState.set(node, state);
    } else if (current !== state.last) {
      state.source = current;
    }
    const next = translateTextValue(state.source, i18n);
    state.last = next;
    if (current !== next) node.nodeValue = next;
  }

  function translateElementAttributes(element) {
    if (isExcluded(element)) return;
    let states = attributeState.get(element);
    if (!states) {
      states = new Map();
      attributeState.set(element, states);
    }
    for (const name of TRANSLATED_ATTRIBUTES) {
      if (!element.hasAttribute?.(name)) continue;
      const current = element.getAttribute(name) || "";
      let state = states.get(name);
      if (!state) {
        state = { source: current, last: current };
        states.set(name, state);
      } else if (current !== state.last) {
        state.source = current;
      }
      const next = translateTextValue(state.source, i18n);
      state.last = next;
      if (current !== next) element.setAttribute(name, next);
    }
  }

  function translateSubtree(node) {
    if (!node || isExcluded(node)) return;
    if (node.nodeType === 3) {
      translateTextNode(node);
      return;
    }
    if (node.nodeType === 1) translateElementAttributes(node);
    const walker = root.createTreeWalker(node, NodeFilterApi.SHOW_ELEMENT | NodeFilterApi.SHOW_TEXT);
    while (walker.nextNode()) {
      const current = walker.currentNode;
      if (current.nodeType === 3) translateTextNode(current);
      else translateElementAttributes(current);
    }
  }

  function refresh() {
    const documentElement = root.documentElement || root.ownerDocument?.documentElement;
    if (documentElement) documentElement.lang = i18n.locale;
    translateSubtree(root.documentElement || root);
  }

  const observer = MutationObserverApi ? new MutationObserverApi(records => {
    for (const record of records) {
      if (record.type === "characterData") translateTextNode(record.target);
      else if (record.type === "attributes") translateElementAttributes(record.target);
      else for (const node of record.addedNodes) translateSubtree(node);
    }
  }) : null;
  observer?.observe(root.documentElement || root, {
    attributes: true,
    attributeFilter: TRANSLATED_ATTRIBUTES,
    characterData: true,
    childList: true,
    subtree: true,
  });
  const unsubscribe = i18n.subscribe(refresh);
  refresh();

  return {
    refresh,
    disconnect() {
      observer?.disconnect();
      unsubscribe();
    },
  };
}

export { ZH_CN as zhCNMessages };
