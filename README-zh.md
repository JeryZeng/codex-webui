# Codex WebUI

<p align="center">
  <strong>由真实 Codex app-server 驱动、可在局域网访问的本地 WebUI。</strong>
</p>

<p align="center">
  <a href="./README.md">English</a> ·
  <a href="./CONTRIBUTING.md">贡献指南</a> ·
  <a href="./SECURITY.md">安全政策</a>
</p>

<p align="center">
  <a href="./LICENSE"><img alt="MIT 许可证" src="https://img.shields.io/github/license/lezi-fun/codex-webui?style=flat-square"></a>
  <a href="https://github.com/lezi-fun/codex-webui/stargazers"><img alt="GitHub Stars" src="https://img.shields.io/github/stars/lezi-fun/codex-webui?style=flat-square"></a>
  <a href="https://github.com/lezi-fun/codex-webui/issues"><img alt="GitHub Issues" src="https://img.shields.io/github/issues/lezi-fun/codex-webui?style=flat-square"></a>
  <a href="https://bun.sh/"><img alt="Bun 1.3 或更高版本" src="https://img.shields.io/badge/Bun-1.3%2B-fbf0df?style=flat-square&amp;logo=bun&amp;logoColor=000"></a>
</p>

> [!IMPORTANT]
> 这是一个**非官方社区项目**，与 OpenAI 没有隶属、背书或维护关系。OpenAI、Codex 及相关标识归其各自权利人所有。

Codex WebUI 直接连接 `codex app-server --stdio`，通过响应式浏览器界面提供本地 Codex 体验。模型列表、历史会话、流式回答、工具活动、审批请求、Diff 和 Token 使用量均来自真实 app-server，而不是前端静态模拟。

![Codex WebUI 桌面截图](./docs/assets/overview.png)

## 主要功能

- 通过 WebSocket 桥接真实 `codex app-server --stdio`
- 在输入框开头输入 `/` 或 `／` 打开[斜杠指令菜单](docs/commands-zh.md)，可直接用 `/new` 开新对话。
- 未发送的文字按会话保存在当前设备。新任务按项目保留一份草稿，发送成功后清除。使用共享浏览器时请留意本地草稿。
- 任务运行期间，按 **Ctrl+Enter** 可直接插话，按 **Enter** 或点击发送则将消息加入 Codex 服务端队列。已排队的消息也可点「立即插话」。手动停止后如有暂停的消息，可点「立即发送」。队列功能需要支持实验性 `thread/queue/*` 接口的 Codex CLI。
- 连续命令按组显示，重复读取的文件名合并展示。开启任务通知后，浏览器在首次交互后可在前台播放完成提示音。
- 真实模型目录、推理强度、历史 Thread 和流式 Turn
- 命令、文件修改、网络和权限审批框
- 支持 **Allow once**、**Allow similar commands** 和会话级授权
- 工具动画和执行状态由真实 item/turn 通知驱动
- Unified / Split Diff、自动换行、全部展开/收起、Undo 和 Reapply
- 安全的 Markdown、GFM、代码块、链接和 KaTeX
- 带目录边界检查的项目文件夹选择器
- Codex 风格的侧栏账号身份，支持姓名、同源代理头像 fallback 和套餐
- Codex Desktop 风格的 46px 顶栏，分别提供 Bottom Panel、Summary 和 Task Side Panel 控制；Bottom Panel 打开官方式 New tab 启动页
- 基于 xterm.js 的真实 Bottom Panel PTY 终端，支持 256 色 ANSI、窗口尺寸同步，以及 Vim/控制键交互
- 默认收起的 Summary 面板，对齐原生 Environment、Scheduled、Computer Use、Plan、Side tasks 和 Sources 区块；app-server 可提供的数据会真实展示，仅原生 store 可提供的区块使用明确的不可用或空状态，不会伪造内容
- 默认收起的 Task Side Panel，复刻官方 New tab 启动页：Review 打开真实 Diff，Files opens the [active project tree](./README.md#highlights)；其中仅原生桥接支持的 Terminal、Browser 和 Side task 会明确提示当前不可用，不会伪造工具界面
- 使用统一 Codex 风格 token 的浅色/深色界面，以及灰色透明背景的单色 Codex Knot
- 长会话先显示最近 5 轮。向上滚动到顶部附近，或点击「加载更早的消息」，每次再加载 5 轮并保持阅读位置。
- 桌面与移动端响应式布局，手机端使用全屏 Summary 与 Task Side Panel 抽屉
- 移动端点击会话侧栏外的内容区或新建会话时，侧栏自动收起
- 默认只监听 localhost；局域网访问需显式启用认证

## 环境要求

- [Bun](https://bun.sh/) 1.3 或更高版本
- Node.js 20 或更高版本，用于原生 PTY worker
- 已安装并完成登录的 [OpenAI Codex CLI](https://www.npmjs.com/package/@openai/codex)
- Git，用于 Review 的 Undo/Reapply
- 推荐 macOS 或 Linux；Windows 尚未完整测试

如未安装 Codex CLI：

```bash
npm install -g @openai/codex
codex
```

请先完成 Codex 登录，再启动本项目。

## 快速开始

```bash
git clone https://github.com/lezi-fun/codex-webui.git
cd codex-webui
bun install
bun run start
```

本机打开：

```text
http://127.0.0.1:8899
```

默认只监听 localhost。点击 Composer 或侧栏中的文件夹按钮，即可选择 Codex 的工作目录。

要新建项目目录，先打开上级目录，点击「前往」旁的「新建文件夹」，输入名称后按 Enter 或点击「创建」。新文件夹会自动选中，点击「使用此文件夹」即可切换项目。

### 编辑与回退对话

将鼠标移到自己的消息上即可看到操作图标，键盘聚焦时也会显示。触摸屏上图标常驻。每轮的第一条用户消息支持以下操作。

- 点击铅笔，将原文和图片放回输入框。取消编辑可恢复原草稿。修改后点击发送并确认，才会替换这一轮及后续对话。
- 选择「··· → 从此处创建分支」，在新对话中保留到这一轮的助手回复，原对话保持不变。
- 选择「··· → 回退到此消息之前」，确认后移除这一轮及之后的记录，将原消息追加到草稿。

**回退只修改对话历史，已修改的文件不会自动恢复。** 编辑或回退前，请等任务结束并处理排队消息。执行中插入的消息属于同一轮，无法单独回退。

### 计划任务

点击右上角的 ⓘ，在「计划任务」中查看当前环境登录账号的云端任务、状态和下次执行时间。可新建、编辑、暂停和恢复任务。修改名称或指令时保留原执行计划，勾选「修改执行计划」才会替换它。新计划支持单次、每天、周一至周五、每周或每月，时区默认取自浏览器。

此功能通过 Codex CLI 的 `codex_apps` 计划任务工具访问账号，无需桌面客户端。不同环境使用同一账号时可能显示相同的任务。新任务在云端新对话中执行，无法直接使用本地文件和当前对话。能访问此 WebUI 的用户也能查看和修改这些任务。

[File uploads, previews, pasting images, account usage, and the sidebar](./README.md#quick-start)

### 实时语音对话

通过 HTTPS 或 localhost 打开 WebUI，点击输入框旁的麦克风，核对权限后选择「开始通话」。浏览器需要麦克风权限、WebSocket 连接和通往 OpenAI 的 WebRTC 网络。服务器无需音频设备。此功能使用 Codex App Server 的实验性实时语音接口，已在 Linux CLI 0.180.0 与 ChatGPT 登录方式下测试。

语音指令可直接启动任务，也可以在执行时追加要求。输入框的草稿和附件不会随语音发送。新任务使用通话开始时选择的模型和权限，已运行的任务保留原权限。语音助手可以概括进度，完整的任务消息和工具记录仍在聊天区。通话字幕仅在当前窗口显示，挂断后面板清空。

通话启动时，WebUI 从当前对话提取最近 4 轮的用户发言、最终回复和已保存的语音收尾转写，最多 12 条、正文合计 4,000 个 UTF-8 字节，优先保留最近内容。不会附带工具输出、原始附件或其他对话。历史不可用或读取超过 1.8 秒时，仍可直接开场。

「关麦」暂停发送声音，「关闭声音」静音播放。在浏览器中，挂断、切换会话或关闭页面会释放麦克风。要中断已经启动的任务，使用聊天区的停止按钮。

Codex Mobile 0.1.14 起，配合新版 WebUI 可在 App 内开启一路原生语音通话。通过悬浮条查看字幕、控制声音、回到原对话或挂断。切换对话或环境后，语音指令仍发往原来的对话。通话支持后台和锁屏，断线后需手动重新开启。

### 局域网密码

未配置认证变量时，可以直接监听局域网：

```bash
HOST=0.0.0.0 bun run start
```

首个通过局域网访问的浏览器会看到密码设置页。确认至少 12 个字符的密码后，Codex WebUI 只把加盐后的 `scrypt` 凭据保存在 `~/.codex/codex-webui-auth.json`，并立即登录当前浏览器；服务重启后会显示普通登录页。由于第一个可访问该地址的局域网客户端拥有初始化权，请只在可信网络中完成首次设置。

无人值守部署也可以在启动时直接指定密码：

```bash
HOST=0.0.0.0 CODEX_WEBUI_PASSWORD='use-a-long-random-password' bun run start
```

localhost 仍可直接访问。局域网客户端在设置或输入密码前，无法访问应用 Bundle、HTTP API 和 WebSocket bridge。认证成功后使用签名的 `HttpOnly`、`SameSite=Strict` 会话 Cookie。

## 配置

可复制示例配置：

```bash
cp .env.example .env
```

为了避免不同运行环境对 `.env` 加载方式的差异，推荐显式导出变量：

```bash
export HOST=0.0.0.0
export PORT=8899
export CODEX_WEBUI_ACCESS_TOKEN="$(openssl rand -hex 32)"
export CODEX_WEBUI_CWD="$HOME/projects/my-project"
export CODEX_WEBUI_REVIEW_ROOT="$HOME/projects/my-project"
bun run start
```

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | HTTP/WebSocket 监听地址 |
| `PORT` | `8899` | HTTP/WebSocket 端口 |
| `CODEX_WEBUI_PASSWORD` | 未设置 | 可选的局域网浏览器登录密码；设置后跳过首次初始化页 |
| `CODEX_WEBUI_AUTH_STORE` | `$CODEX_HOME/codex-webui-auth.json` | 首次初始化生成的加盐密码凭据文件 |
| `CODEX_WEBUI_ACCESS_TOKEN` | 未设置 | Basic/Bearer 客户端兼容密钥；未配置密码时也可用于浏览器登录，用户名为 `codex` |
| `CODEX_WEBUI_DAEMON` | 自动 | 设为 `false` 可禁止接入同一用户的本机 Codex 守护进程 |
| `CODEX_WEBUI_CWD` | 仓库目录 | Codex 初始工作目录 |
| `CODEX_WEBUI_REVIEW_ROOT` | 与 `CODEX_WEBUI_CWD` 相同 | 允许 Undo/Reapply 的精确 Git 根目录 |
| `CODEX_HOME` | `~/.codex` | 包含 `auth.json` 的 Codex 状态目录 |
| `CODEX_AUTH_PATH` | `$CODEX_HOME/auth.json` | 可选的 Codex 认证文件精确路径 |
| `PLAYWRIGHT_EXECUTABLE_PATH` | 自动检测 | 浏览器测试可选的 Chrome/Edge 路径 |

## 跨设备共享模型设置

连接同一 WebUI 的设备会同步同一对话的模型、推理强度和 Fast 开关。新对话继承当前环境最近一次手动选择，已有对话保留各自的设置。没有保存过设置的旧对话使用环境默认值。旧浏览器的本地偏好不会自动导入。

设置从下次发送起生效，正在运行的任务会继续执行。Codex 原生队列对同一对话的待执行消息共用一套设置。网关按环境将选择保存到 `~/.config/codex-webui/model-preferences/`，也支持 `XDG_CONFIG_HOME`。草稿和上次打开的对话仍保存在设备上。

## 连接 SSH 主机和 Docker 容器

1. 使用运行 WebUI 的账号在主机上验证 SSH 登录。核对并信任目标指纹，确保公钥登录无需交互。支持 `~/.ssh/config` 别名。目标主机或容器需要 Unix shell 和已登录、支持 `app-server daemon` 与 `app-server proxy` 的 Codex CLI。
2. 从左上角环境菜单打开 **管理远程服务器**，添加服务器，填写名称、主机或别名。可选填 SSH 用户、端口和 `~/.ssh` 内的密钥文件名。测试连接并保存。
3. 在该服务器下添加 **SSH 主机** 或 **Docker** 环境。Docker 模式下，SSH 账号需要执行 `docker ps` 和 `docker exec` 的权限。可以读取运行中的容器或手动填写容器名。选择与现有 Codex 相同的用户和工作目录。Codex 路径留空时从目标环境的 PATH 查找。
4. 测试环境后保存，在环境菜单中选择它。测试会检查工作目录和 Codex 代理及守护进程的可用性。模型访问取决于目标账号的登录和网络状态。多个环境可以共用一台服务器，各自记录草稿和上次打开的对话。指向同一个 `CODEX_HOME` 的环境共享该目录里的 Codex 历史。

服务器和环境保存在 WebUI 主机的 `~/.config/codex-webui/servers.json`，设置 `XDG_CONFIG_HOME` 时使用该配置目录。文件权限为 `0600`。所有有 WebUI 访问权限的客户端共用这些连接，也能使用目标账号的终端和文件权限。只向可信用户开放 WebUI。请勿在页面填写私钥或密码。

默认通过 SSH 运行 `codex app-server proxy`。客户端用 `-C` 请求压缩，是否生效取决于服务端协商结果。Docker 使用 `docker exec -i`。若控制套接字不存在，WebUI 先执行 `codex app-server daemon start`。无需远端 WebUI 进程、额外监听端口或容器内的 SSH 服务。TUI 应使用同一用户和 `CODEX_HOME`，单独以 `--no-daemon` 运行的进程仍可能持有独占写锁。

WebUI 在当前环境保留全局会话状态、任务完成和审批事件。其他会话收到新消息时，网关只转发会话 ID 来更新侧栏。正文增量和文件差异只推送到正在查看该会话的页面。页面隐藏时暂停聊天列表和历史轮询，返回前台时立即同步。「最近聊天」打开时会定期核对各环境的列表，补齐原生连接未上报的活动。

展开处理过程只显示命令摘要。单独展开命令才加载输出，运行中的命令收起后停止接收输出增量。WebUI 按环境在内存中缓存已结束的命令，最多 256 条、合计 8 MiB、单条 2 MiB，最长复用 2 分钟。已打开的旧页面需要刷新一次。

远程环境优先使用实时事件。当前轮次持续推送或历史版本未变时，完整核对后的 30 秒内可跳过重复下载。重新连接、切回前台和任务完成会立即触发同步。

WebUI 在本机按远程环境缓存已完成的轮次，最多 512 轮、24 MiB，读取后保留 10 分钟，容量不足时优先淘汰最久未访问的内容。缓存不包含命令输出，命令输出使用上面独立的 8 MiB 缓存。多个设备可以复用同一轮次。打开会话时先核对远端索引，只有最新一轮在执行且旧轮次均命中时，只下载最新一轮的完整内容。展开历史过程若未命中，通常只读取目标轮次。回退、压缩、删除会话或连接断开会清理相关缓存。翻页期间若轮次顺序发生变化，WebUI 会重新读取整页。远端只使用原生 Codex 接口，无需新增服务。

在「设置 → 通用 → 网络流量」可查看当前聊天 WebSocket 的下行消息体积。节省比例按精简和压缩前后的字节数计算，未计入减少请求次数的收益。远程 Codex 的收发量按环境汇总，显示 SSH 封装前的 RPC 数据。两项都不含网络协议开销、独立终端和 WebRTC 音频。

WebUI 使用 Codex 的文件接口浏览目录和读取小文件。大文件、视频分段、终端和 Git 操作按需走 SSH。WebUI 主机负责页面、历史精简和推送。网络中断后自动重连并核对已提交的任务和队列，避免重发。守护进程和容器保持运行时，已提交的任务可继续执行。网关进程重启后重新打开环境即可读取历史，重启期间完成的通知不保证补发。终端连接会随 SSH 断开。

升级前等待旧环境的任务、审批、排队消息和终端操作结束。断开旧网关后，旧版后台进程在没有连接和运行中任务约 10 分钟后自行退出。确认旧写入进程退出再启用直连。检查 `/api/health?runtime=<环境 ID>` 的 `transport` 为 `codex-proxy`。需要回退时先确认空闲，在网关设置 `CODEX_WEBUI_LEGACY_REMOTE_IDS` 为逗号分隔的环境 ID 后重启。回退模式需要远端 Node.js 20+。连接失败时不会自动切换写入进程。

## 在其他客户端已打开的对话中发送消息

本机环境优先使用 WebUI 自己的 Codex 进程。遇到写锁冲突时，它会通过同一 `CODEX_HOME` 下的 Unix 套接字检查本机守护进程。如果守护进程已加载该对话，WebUI 会接入现有对话，空闲时直接发送，忙时默认排队。其他独立 CLI 持有的写锁仍需由原客户端释放。WebUI 不会删除锁或终止进程。

共享对话中的审批和提问可在 WebUI 回复。远程推送和完成提示只针对 WebUI 发起的任务，包括排队后开始的任务。连接中断后，服务会自动重连并检查最近 20 轮，补发遗漏的任务结果。任务归属保存在 WebUI 服务内存中，重启服务会清空这些记录。发送中断且结果未知时，请先检查历史和队列再决定是否重发。

## 安全模型

Codex WebUI 可以在本机批准执行命令和修改文件，应把它视为拥有 Shell 能力的本地开发工具。

- 不要把 `8899` 端口直接暴露到公网。
- 默认只监听 `127.0.0.1`。监听非 localhost 地址时，必须先完成首次密码设置，或配置 `CODEX_WEBUI_PASSWORD` / `CODEX_WEBUI_ACCESS_TOKEN`，受保护的 HTTP 与 WebSocket 请求才会放行。
- 浏览器 RPC 使用明确白名单，无法调用 app-server 的 `fs/*`、`config/*` 或账号方法。
- 静态文件使用资源白名单，并拒绝所有符号链接。
- 文件夹浏览会 canonicalize 路径，拒绝通过 symlink 逃逸用户 Home 目录。
- Review Undo/Reapply 只使用服务端持有的 app-server Diff，拒绝客户端提交 `cwd`/Diff、符号链接补丁和 `.git`、`.env`、`node_modules` 等敏感目标。
- 允许命令前认真阅读审批内容。
- 账号身份由 app-server 的 `account/read` 与 Codex 已登录的 profile endpoint 聚合，仅允许本机 localhost 直接访问；LAN 客户端显示中性的 Settings fallback。邮箱和原始头像 URL 不会暴露，头像经同源白名单代理加载，`auth.json` token 始终只留在服务端。
- 不要在 Issue、截图或公开日志中提交凭据。

漏洞报告方式见 [SECURITY.md](./SECURITY.md)。

## Review 与审批

WebUI 处理真实 app-server 请求，而不是只画一个假的审批卡：

- `item/commandExecution/requestApproval`
- `item/fileChange/requestApproval`
- `item/permissions/requestApproval`

Review 数据来自 `turn/diff/updated`。聚合 Unified Diff 会被解析为文件和 Hunk，并支持：

- Unified / Split 切换
- Word wrap
- 全部展开/收起
- Git Undo（`git apply --reverse`）
- Git Reapply（`git apply`）

Undo/Reapply 被严格限制在配置的仓库根目录中。

界面按 Codex Desktop 结构拆分为独立的 Bottom Panel、Summary 和 Task Side Panel。Bottom Panel 提供受现有认证保护的真实本地 PTY 终端，app-server 桥接则提供 Review 流程和受限的本地项目选择；Task Side Panel 中仅原生 Desktop 支持的 Terminal、内嵌 Browser 和 Side task 入口仍保留结构一致性，但会明确提示不可用，不会伪造对应功能。

## 架构

```mermaid
flowchart LR
    Browser[浏览器 UI] <-->|WebSocket JSON-RPC| Server[Bun HTTP + WS 服务]
    Server <-->|stdio JSON-RPC| Codex[codex app-server]
    Browser <-->|受认证保护的终端 WebSocket| PTY[Node PTY worker]
    PTY <-->|xterm-256color| Shell[本地登录 Shell]
    Browser -->|目录 API| Server
    Browser -->|Review Patch API| Server
    Server -->|git apply / reverse| Repo[本地 Git 仓库]
```

主要文件：

| 路径 | 职责 |
| --- | --- |
| `server.ts` | HTTP、WebSocket、app-server 进程、目录/配置/Review API |
| `public/app.js` | 浏览器状态、RPC、Thread、审批、Activity、Review、目录切换 |
| `public/codex-surfaces.js` | 审批模型、Diff 解析、Split 对齐、Activity 摘要 |
| `public/rendering.js` | 安全 Markdown 和 KaTeX 渲染 |
| `folder-service.js` | 受限目录浏览 |
| `review-service.js` | 经过校验的 Git Undo/Reapply |
| `tests/` | 单元、集成、浏览器、移动端和真实审批测试 |

`public/app.bundle.js` 会在服务启动时自动生成，不提交到 Git。

开发时使用 `bun run dev` 会同时监听 `server.ts` 和以 `public/app.js` 为入口的浏览器依赖图。后端变化会重启服务，前端变化会重建 `public/app.bundle.js`；刷新网页即可加载新 Bundle。

生成可直接运行的浏览器 Bundle 和 `dist/server.js`：

```bash
bun run build
bun dist/server.js
```

## 测试

如果本机没有兼容的 Chrome/Edge，可安装 Playwright Chromium：

```bash
bunx playwright install chromium
```

运行可移植单元测试：

```bash
bun run test:unit
```

检查后端和浏览器 Bundle：

```bash
bun run check
```

服务运行时执行浏览器测试：

```bash
bun run test:browser
```

以下测试需要可用且已登录的 Codex：

```bash
bun run test:integration
bun run test:e2e
```

真实审批 E2E 会让 Codex 请求执行一条无害命令，等待真实审批框，点击 **Allow once**，验证执行结果并清理临时文件。

## Codex 视觉资源

为了复刻 Codex Desktop 体验，仓库当前包含从本地 Codex.app 安装中提取的品牌和动画资源。来源和状态记录在 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) 中。这些资源不属于仓库 MIT License 的授权范围；如果相关权利人提出要求，将移除或替换。

## 已知限制

- Codex app-server 协议仍在演进，不同 CLI 版本之间可能出现变化。
- 浏览器测试需要兼容的 Chromium 浏览器。
- Undo/Reapply 当前作用于完整聚合 Diff，尚不支持逐 Hunk 操作。
- 项目有意不提供公网部署认证系统。

## 参与贡献

提交 PR 前请阅读 [CONTRIBUTING.md](./CONTRIBUTING.md)。Bug 和功能建议请使用仓库中的 Issue 模板。

## 许可证

项目源码采用 [MIT License](./LICENSE)。第三方组件和可选本地资源适用各自许可证与条款，详见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。
