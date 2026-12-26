# Codex WebUI iOS 客户端设计

**开发中，最低 iOS 17。** 这是 Codex WebUI 专属 iPhone 客户端。聊天、任务、审批和终端交互仍由原 WebUI 负责。普通浏览器继续使用现有交互。

## 当前版本和运行方法

首次在 Codex 首页点「开始语音」时，请按 iOS 提示允许 App 使用麦克风。从 0.1.13 起，App 在当前 SSH 隧道的首页核对这次点击后，不再重复询问网页麦克风权限。其他页面、嵌入框架和摄像头请求保留 WebKit 默认权限提示。若已拒绝，可在 iPhone「设置 → 隐私与安全性 → 麦克风」中为 Codex Mobile 重新开启。文字对话不需要麦克风权限。

从 0.1.14 起，配合新版 WebUI 使用原生语音。App 通过 [WebRTC-SDK 150.7871.10](https://github.com/webrtc-sdk/Specs) 直接传输音频，另开一条经过原 SSH 隧道的 WebSocket 与 WebUI 交换信令和字幕。普通浏览器继续使用网页语音。

- 从 0.1.16 起，App 主动发起语音时接入 [CallKit](https://developer.apple.com/documentation/callkit/making-and-receiving-voip-calls)。锁屏可能显示对话标题和环境名。通话不写入系统「最近通话」，WebUI 会话照常保留。
- 系统通话界面和悬浮窗可控制同一麦克风并挂断，关麦不影响播放。系统通话服务不可用时，悬浮窗会标记「仅应用内控制」。通话期间系统重置服务会断开语音。
- 每次只允许一路原生通话。切换对话、环境或配置页时，语音仍发到开始通话的对话。要更换目标，请先挂断。
- 拖动悬浮条的标题调整位置，松手吸附到最近的上、下、左、右安全边缘。点标题收起或展开。收起时左侧的麦克风图标切换静音，右侧的红色电话图标挂断。从 0.1.17 起，浮条下方按发言顺序滚动显示「我」和「Codex」的字幕，最多显示两条，每条说完约 6 秒后向上淡出。文字区域允许触摸穿透。展开后显示双方最新字幕，可关麦、关声音、回到语音对话或挂断。挂断不会取消已启动的任务。
- 从 0.1.20 起，柱状频谱从面板底部向上绘制在控件背后，不占布局空间。左侧为蓝青色麦克风，右侧为紫色回复。柱条位置固定，底部平齐，圆角柱顶随声音上下跳动。开启系统「减弱动态效果」时关闭高光并减小振幅。每一侧从低频到高频排列，关麦或关闭播放只隐藏对应一侧。优先取样自 WebRTC 的麦克风处理回调和回复音轨。没有有效的麦克风音频帧时，左侧根据 WebRTC 发送端的实时音量驱动固定位置的音量柱。App 不另开录音通道，也不保存录音。退到后台或挂断时清空采样并停止可视化。
- App 分别为双方选择最先到达的字幕源，可接收 WebRTC 数据通道或 WebUI 转发的转写。展开时显示在面板内，收起时按发言顺序向上滚动。
- 建立连接后可切到后台或锁屏通话。来电会关麦，断开耳机时还会关闭播放。网络长时间中断、SSH 断开、退出 App 或服务结束会话都会停止通话。重新连接需要手动开启。

首次连接页和「配置」页底部会显示当前安装的 App 版本和构建号，长按可复制。两项信息直接读取自安装包，离线时也能查看。

在 Codex 首页长按并选中一条消息中的文字或代码，点「引用到输入框」。选中内容逐行加上 Markdown 引用标记，追加到当前草稿末尾，空一行后继续输入。引用不使用剪贴板，也不会自动发送。

App 内的 WebUI 页面禁用双击和双指缩放。原生图片和视频预览默认按可用区域等比居中显示，保留完整画面。图片支持双指缩放、拖动和双击放大或恢复全图。旋转或折叠屏幕时会按新窗口重新适配，保留手动缩放倍数。

- 用 Xcode 打开 [CodexMobile.xcodeproj](CodexMobile.xcodeproj)，选择 CodexMobile 和 iPhone 模拟器后运行。首次构建需解析 Swift 包并初始化 iOS 运行时。模拟器和手机各自生成独立的 SSH 密钥。
- 已实现 SSH 隧道、首次配置、双 Tab、WebView 导航与重试、基本键盘避让和文件查看。视频先下载再播放，文本最多显示前 2 MiB，Markdown 支持基础排版。HTML 预览允许 JavaScript，依赖更新后的 WebUI 服务提供 `/api/files/preview-asset`。已有服务需重启后才能读取相对资源。单个资源最大 32 MiB。
- 0.1.2 支持在「配置 → 接收任务通知」中启用 APNs，升级时保留原来的开关。「通知设置」按设备保存通知种类与预览偏好。点击通知后等待 SSH 和 WebUI 就绪，打开目标会话。尚未注册 APNs 时，网页可在运行期间转发本地任务结束提醒。

在仓库根目录运行以下命令。Swift 测试和编译在 Mac 上执行。

```sh
python3 -B -m unittest discover -s ios/Tests
node --test ios/Tests/bridge.test.js
swift test --package-path ios/Core
xcodebuild -project ios/CodexMobile.xcodeproj -scheme CodexMobile \
  -destination 'generic/platform=iOS Simulator' -configuration Debug build
```

可选的 SSH 集成测试使用独立 Python 虚拟环境安装 `asyncssh` 和 `aiohttp`。在 Mac 上启动 `python3 ios/Tests/fixture.py`，将输出的三个环境变量放在另一终端的 `swift test --package-path ios/Core` 命令前。测试完成后用 Ctrl+C 停止测试服务。它只监听回环地址，不提供 shell，也不接触真实 SSH 账号。

### iPhone Duo 分阶段适配

首版继续使用 Intel Mac mini 和 iOS 26.2 SDK。界面按实际可用窗口布局。配置页在宽窗口居中，WebView 避开安全区与键盘，低高度窗口压缩输入区，图片查看器在尺寸变化时保留缩放比例和相对中心。主题色采用科技蓝，App 内注入的网页样式仅作用于受信任的 WebUI。

按 [Apple 的 iPhone Duo 适配指南](https://developer.apple.com/iphone-duo/prepare/)，iOS 26 SDK 构建的 App 在展开的内屏上以居中窗口显示，四周留白。首版需在真机验证外屏、展开兼容窗口、旋转、中文输入和图片缩放。iPhone 17 模拟器只能验证常规窗口与启动。

当前 iOS 发布使用 Xcode Cloud 的 Archive 操作，选择 Xcode 27.1 或更新版本，最低部署版本继续为 iOS 17。Web 端共享代码在 `main`，iOS 源码在 `ios/sdk27-duo`。App 在文档启动阶段向受信任的 WebUI 注入 `codexMobileAdaptive`。WebView 宽度达到 680 CSS 像素时常驻会话列表，收窄后恢复抽屉。切换尺寸时不重建 WebView，不清空草稿。配置区域宽度不足 360 点或使用超大字号时，字段名和输入框上下排列。

0.1.6 使用系统 `UITabBarController` 的 `.tabBar` 模式，保留 Codex 和配置的系统图标。在 Duo 外屏和横向内屏，UIKit 将标签放到与状态栏同侧的纵向控制区。其他姿态遵循系统布局。原生层不再强制展开额外的应用侧栏，参见 [Duo 系统栏说明](https://developer.apple.com/documentation/technologyoverviews/adjusting-bar-behavior-on-iphone-duo)。WebUI 使用剩余视口宽度决定是否同时展示会话列表。切换窗口尺寸时保留两个页面和原有导航栈。进入前台后保持常亮，离开前台时恢复系统自动锁屏。当前会话可以隐藏通知横幅并单独保留完成提示音。

Xcode Cloud 监听 iOS 分支，Web 端提交不需要更新原生包。真机验收仍需确认内屏铺满、连续折叠与展开、键盘遮挡、侧边系统栏、导航和图片缩放。运行中的任务和输入草稿应保留。公开 CI 不接收签名材料、设备清单或 APNs 服务端私钥。

在 Xcode Cloud 对应构建的 Artifacts 中下载 iOS 归档。检查提交、应用标识、版本、构建号和 SDK，在受信任的本地 Mac 上导出 Ad Hoc 包。验证签名、目标设备、生产推送环境和完整下载内容后再发送临时安装链接。

## 1. 首次使用与日常连接

首次打开时，用户应能在同一页完成服务器配置、复制公钥和测试连接。**无需先连上服务器就能拿到公钥**，避免首次授权时无法继续。

1. 填写服务器地址、SSH 端口、SSH 用户名和 WebUI 端口。SSH 端口默认 `22`，WebUI 端口默认 `8899`，两者都可修改。使用反向隧道时填写其对外的 SSH 入口。
2. App 在设备上生成一对 Ed25519 密钥，展示完整的 OpenSSH 格式公钥，提供一键复制。私钥仅保存在本机 Keychain，不同步、不展示、不写日志。不接入 Face ID 或其他生物识别。
3. 用户将公钥加入目标 SSH 账号的 `~/.ssh/authorized_keys`。页面保留填写内容，方便切换应用后继续。仅修改连接参数或重试时沿用原密钥。
4. 点击「测试连接并进入」。首次连接展示目标 SSH 主机的 SHA-256 指纹，由用户通过可信渠道核对后保存。指纹变化时停止连接，提示重新核验。主机指纹与手机公钥是两种不同的信息。
5. 通过 SSH 公钥认证后建立转发，检查 `GET /api/health`。区分 SSH 不通、公钥未授权、WebUI 无响应，以及 WebUI 已启动但 `codex: false` 的情况。
6. 连接成功进入 Codex 首页。以后启动自动使用已保存的配置，失败时仍可进入「配置」修改或重试。

```text
iPhone 上的 WKWebView 和原生文件查看器
    │ 同一条应用内 SSH 连接
    ▼
用户配置的 SSH 入口（可复用现有反向隧道）
    ▼
目标电脑的 SSH 服务 → 127.0.0.1:<WebUI 端口> → Codex app-server
```

转发目标固定为 SSH 服务所在机器的回环地址。App 自动管理本地端口，不要求用户填写，也不向局域网开放。HTTP、WebSocket 和文件请求走同一条隧道。无需给 WebUI 新开公网端口。

**安全边界。** 当前 WebUI 允许本机请求免登录，能访问 WebUI 的人可能获得终端和文件操作能力。建议为手机单独授权一把密钥，只允许转发到 WebUI 端口。App 在本机回环地址随机监听。每条 TCP 连接必须在首次请求中携带当次会话的随机 Cookie，才会建立 SSH 转发。

## 2. 首页与页面导航

采用 Swift、UIKit 和 `WKWebView`。首页是两个 Tab，各自保有独立的 `UINavigationController`。

| Tab | 根页面 | 交互 |
| --- | --- | --- |
| Codex | 现有 WebUI 首页 | 根页面隐藏原生导航栏。切换 Tab 时保留 WebView、聊天、输入草稿和滚动位置 |
| 配置 | 原生设置页 | 查看连接状态、编辑服务器参数、测试或断开连接、查看和复制公钥、管理通知 |

重新生成密钥前提示需要重新授权。保留旧密钥直至新密钥验证成功，并提示用户撤销服务器上的旧公钥。切换服务器后关闭旧隧道，清理旧页面与会话数据，防止跨服务器复用。

### 跳转规则

| 用户操作或事件 | App 行为 |
| --- | --- |
| 点击 WebUI 内部设置链接 | 新建 WebView 控制器并压入当前导航栈，支持左上角返回和侧滑返回 |
| 点击普通网页链接，包括聊天、Markdown 和 HTML 预览中的外链 | 全屏弹出独立链接查看器。继续浏览时可返回上一页，关闭查看器回到原对话或文件 |
| 在普通外部网页点击右上角的指南针 | 将当前网址交给系统打开。默认浏览器为 Safari 时可在 Safari 中继续浏览。Codex 首页、设置和文件预览均不显示此按钮 |
| 子页面跳到当前 Codex WebUI 首页 | 切回 Codex Tab，返回已有根控制器，不再创建首页实例 |
| 点击文件、图片、带行号的代码引用 | 优先交给文件路由器，打开对应的独立查看器 |
| 切换聊天、展开侧栏、页内锚点、请求 API 或加载资源 | 留在原页面，不产生新的导航层级 |
| 当前页面刷新、重定向或执行返回操作 | 在当前加载流程或已有导航栈处理，避免重复压栈 |

首页匹配须同时核对来源和路径。外部站点的 `/` 和 HTML 预览目录的 `/index.html` 都不能触发返回 Codex 首页。外部页面使用隔离的 WebView，不注入 Codex 专用原生接口。

结合 `WKNavigationDelegate`、`WKUIDelegate` 和受限的 JavaScript 消息桥处理跳转。WebUI 的设置页使用 `history.pushState()`，文件预览也会主动取消默认点击行为，仅靠 URL 导航代理无法覆盖。对同一次点击只处理一次。

### 加载失败与恢复

所有网页控制器共用一个独立的原生错误视图。显示简短原因、「重新加载」和可展开的脱敏详情。子页面出错时仍可返回。只有主文档失败才覆盖整页，单个图片加载失败或主动取消导航不应触发整页错误。

- 网络或 SSH 中断时先恢复隧道，再重试当前页面。认证失败引导至配置，指纹不符时禁止自动重试。
- WebUI 不可用时重新检查健康接口。WebView 进程被回收后恢复原会话，避免重复提交消息、命令或审批。
- 文件读取失败时仅重试当前查看器，保留下层聊天页面。

### 键盘与输入

由原生布局与网页协同处理键盘和安全区。建议原生通过 `UIKeyboardLayoutGuide` 管理可用高度，网页通过 `visualViewport` 保持光标可见，避免双方重复扣减键盘高度。

- 键盘弹出时输入框始终可见，建议暂时隐藏 Tab 栏。收起后恢复布局和阅读位置。
- 支持多行输入、中文输入法候选词确认、外接键盘、图片粘贴、横竖屏及交互式收键盘。
- 保留现有输入法组合态判断，区分换行和发送。终端单独验证 xterm.js 的焦点、控制键和尺寸同步。

## 3. 点击文件后在 App 中打开

**文件打开后，原聊天 WebView 留在导航栈中。** 例如点击 `src/main.swift:120-135`，App 打开代码查看器，定位并高亮对应行。侧滑返回后，用户继续在原位置阅读聊天或编辑草稿。

### 从点击到预览

1. 在可信 WebUI 主页面捕获聊天文件引用、图片和右侧文件树点击。识别 `data-file-preview`、`data-file-reference`、`data-file-download`、`data-image-src` 和文件下载链接。普通浏览器保留原有预览行为。
2. 通过 `openFile` 消息把文件路径、所属工作目录、显示名称和可选起止行号交给 App。原生接管后阻止网页弹窗或下载。未识别的链接按普通页面导航处理。
3. 原生校验消息来源、主框架、字段类型和路径上下文。只允许调用约定的文件接口，禁止网页传入任意地址让 App 代为请求。以点击时的项目目录解析相对路径。
4. 原生网络层经 SSH 隧道访问现有文件接口。保留服务端的目录和文件检查，首版无需开放 SFTP。综合响应类型、文件名和内容特征选择查看器。下载接口目前统一返回 `application/octet-stream`，不能只靠 MIME 类型判断。
5. 将查看器压入导航栈。支持取消加载、失败重试和返回。临时文件按会话隔离，退出后释放不再使用的缓存。

| 文件类型 | 查看方式 |
| --- | --- |
| 图片 | 原生图片查看器，支持双指缩放、双击放大与拖动 |
| 视频 | 系统播放器，支持播放、暂停、全屏和拖动进度。优先验证支持的编码和分段读取 |
| 纯文本 | 原生文本查看器，支持选择、复制和搜索 |
| Markdown | 同一控制器内切换「预览 / 源码」，复用现有渲染能力，支持相对路径图片和文件链接 |
| HTML | 独立 WebView 支持 JavaScript 交互，提供「预览 / 源码」切换 |
| JSON、代码、日志 | 在独立查看器中复用 WebUI 文本或代码渲染组件，保留行号定位。大文件分段加载 |
| 其他文件 | 系统支持时使用 Quick Look，无法预览时提供保存或分享 |

### HTML 与相对资源

本版使用 **App 内临时 HTTP 预览服务**。示例项目含 `index.html`、`css/site.css`、`js/app.js`、`images/logo.png` 和 `data.json`。打开 HTML 时保留目录层级，让 WebKit 正常解析相对路径，App 按需经现有文件接口读取资源并返回正确的内容类型。

预览需支持 CSS、图片、JavaScript、ES Modules、页面间跳转及 `fetch('./data.json')`。只读取静态文件不会自动运行项目的后端或开发服务器。

隔离要求如下。

- 每次预览限定目录和有效期。规范化路径后检查边界，防止编码路径、上级目录或符号链接越界。预览服务只绑定手机回环地址，退出时关闭。
- HTML 预览与主 WebUI 使用不同来源、独立网站数据存储，不共享登录凭据，不注入原生消息桥。对脚本能发起的网络请求设置限制，覆盖 HTTP、WebSocket、子框架和跳转，避免访问管理接口或终端。
- 服务端从入口文件推导资源根目录，按扩展名限制资源类型，并拒绝隐藏路径、目录穿越和资源路径中的符号链接。

## 4. 后台任务与通知

### 已实现的 APNs 配置

服务器使用 Bun 加载项目根目录的 `.env.local` 或环境变量。参考 [环境变量示例](../.env.example)。仅配置一个 Apple 团队、一个 App ID 和一个环境。令牌文件按团队、环境和 App ID 隔离，切换配置时请使用不同文件。

| 环境变量 | 作用 |
| --- | --- |
| `CODEX_WEBUI_APNS_TEAM_ID`、`CODEX_WEBUI_APNS_KEY_ID` | Apple 开发团队和推送密钥的标识符 |
| `CODEX_WEBUI_APNS_TOPIC` | iOS App 的 Bundle ID |
| `CODEX_WEBUI_APNS_ENVIRONMENT` | Ad Hoc 用 `production`，开发调试用 `sandbox`，需匹配签名和密钥 |
| `CODEX_WEBUI_APNS_KEY_FILE` | 服务端可读的 .p8 私钥绝对路径。也可改用 `CODEX_WEBUI_APNS_PRIVATE_KEY` 存放 PEM 字符串，支持转义换行。只能选择一种 |
| `CODEX_WEBUI_APNS_DEVICES_FILE` | 设备令牌登记文件。指定仓库和 WebUI 文件浏览范围外的独立路径，默认写入 Codex 用户目录 |

配置文件和令牌只允许服务账号读写。使用单独的私钥文件，避免将私钥交给 shell 子进程。具备 WebUI 终端权限的用户仍可执行服务账号有权执行的操作。密钥限定到该 App 的推送主题，保留安全备份，禁止提交到 Git。

重启服务后，`/api/health` 中的 `apns: true` 表示服务端成功加载签名配置。App 连接成功后，在「配置」中打开任务提醒并允许系统通知。手机通过同一条 SSH 隧道向 `/api/mobile/push` 提交设备令牌，使用 PUT 登记或更新，DELETE 注销。UI 不提供设备列表。换服务器前请在原服务器在线时关闭提醒。

启用通知后，默认订阅当前 WebUI 自己的 Codex 进程上报的五类事件。任务完成、失败和中断来自 `turn/completed`，提问来自 `item/tool/requestUserInput` 和带有问题的异步消息，审批涵盖命令、文件修改和权限请求。其他客户端会话的记录可以在 WebUI 查看，读取记录不会触发推送。完全访问模式下，只有 Codex 实际发出审批请求时才会提醒。服务端按事件去重，清理 Apple 返回 410 Unregistered 的令牌。

默认显示已有会话标题，隐藏内容摘要，并在前台静音当前正在查看的会话。标题本身可能包含敏感信息。打开内容摘要后，通知可能包含回答、错误、问题或审批原因的片段。标为私密的提问始终使用通用提示。推送还包含会话、轮次和待处理请求的定位标识，点击通知不会自动提交回答或批准操作。

WebUI 在内存中保存仍待处理的请求。WebSocket 和 SSE 连接建立时同步快照，切换会话时重新显示卡片。一个客户端提交后，其他客户端移除对应卡片。已结束的轮次、关闭的会话和重启前的 Codex 进程不再接受旧请求。客户端离线期间必须保持服务器和对应 Codex 进程运行。

### 后台行为与限制

目标是锁屏后服务器继续执行任务，手机收到提醒，点击后回到对应会话。iOS 可能挂起 App，无法保证 SSH 和 WebSocket 在后台长期保持连接。[Apple 对后台网络连接的说明](https://developer.apple.com/forums/thread/717396)

| 场景 | 处理方式 |
| --- | --- |
| WebUI 正在运行 | 优先监听 `turn/completed` 等业务事件，通过消息桥交给 App。正在查看当前会话时避免重复提醒 |
| App 已挂起或隧道断开 | 由服务器发送 APNs 可见通知。仅拦截浏览器的 `new Notification()` 无法覆盖此场景 |
| 点击通知或回到前台 | 检查连接，按需重连，恢复目标会话、最新任务状态和仍待处理的审批 |
| 用户拒绝通知或推送延迟 | 回到前台后主动同步状态，不依赖收到通知才能看到结果 |

现有浏览器通知和可选 ntfy 通知继续保留，独立于 App 的通知偏好。

使用 [APNs 远程通知](https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns)，App 需申请通知权限并通过已认证连接注册、更新或注销设备令牌。服务器主动连接 APNs，无需新增公网入站端口。推送不保证即时送达。

## 5. 改动范围与现有代码

| 范围 | 当前实现与建议 |
| --- | --- |
| App 独立完成 | SSH、密钥、双 Tab、导航、通用错误视图、键盘适配与文件查看器均放在 `ios/` |
| 网页协作 | [链接生成](../public/rendering.js) 和 [点击、路由、通知处理](../public/app.js) 已有可复用入口。先验证注入脚本，必要时增加显式消息协议并保留浏览器回退 |
| 基础文件读取 | [服务端](../server.ts) 已提供 `/api/files/download` 和 `/api/images/local`。[文件服务](../file-service.js) 当前限制单文件最大 512 MiB |
| 视频与大文件 | 当前下载接口不支持 HTTP Range。若需按需播放、拖动进度或分段读取，建议增加 Range、正确的 MIME 类型和文件元数据 |
| 后台推送 | [服务端](../server.ts) 已有 `notifyNtfyTurnCompleted`。[APNs 服务](../apns-service.ts) 负责设备管理与全量投递 |
| 离线审批 | 当前 `codex/request` 实时广播。建议服务端暂存未处理请求，重连时同步，已处理、已取消或失效的请求及时移除，避免重复批准 |

无需修改现有 SSH 中转服务器或 Codex CLI。公开仓库只保留代码、文档和无敏感信息的示例。服务器地址、用户名、SSH 私钥、设备令牌、苹果证书和推送密钥均不得提交。

## 6. 分阶段验收

1. **连接与首页**。新设备可生成并复制公钥，授权后连接成功。重启沿用密钥，主机指纹变化时阻止连接。两个 Tab 切换不丢草稿。
2. **导航与输入**。普通链接逐层打开，返回首页复用根页面。错误视图能重试。真机验证中文输入、键盘收放、终端及断网重连。
3. **文件查看**。从聊天、带行号引用和文件树进入查看器，无重复弹窗或下载。验证 Markdown 双模式、图片缩放、视频拖动、HTML 脚本与相对资源加载，并测试越界访问被拒绝。
4. **后台恢复**。锁屏、切网或断开隧道后，验证任务继续、推送跳转、通知去重和跨设备审批恢复。未开启推送时仍可手动恢复。
5. **构建与分发**。先用 Mac mini 验证 iOS 26 模拟器，再用已登记的手机验证 Ad Hoc 签名安装和更新。安装后撤销临时访问。

## 7. 开发、签名与无线安装

**日常开发**在 WSL 的 `ios/` 中完成。通过 SSH 和 rsync 同步到局域网 Mac mini，保留构建缓存。连接信息放在开发者本地配置中。Intel Mac 使用 Xcode 26.3 Universal 和 iOS 26.2 SDK，最低部署版本暂定 iOS 17。模拟器构建无需开发者账号和 UDID。iOS 27 SDK 和模拟器需另用支持 Xcode 27 的 Apple Silicon 构建机。

**首选真机分发方式为 Ad Hoc**。手机可以使用独立的 Apple 账号。第一次打包前在 Apple Developer 后台登记设备 UDID，配置匹配 App ID、Apple Distribution 证书和已登记设备的 [Ad Hoc 描述文件](https://developer.apple.com/help/account/provisioning-profiles/create-an-ad-hoc-provisioning-profile)。使用本机钥匙串中的签名身份导出 IPA，检查签名、标识符、有效期和设备列表。未登记的手机不能靠转发链接安装。证书、私钥、设备清单、描述文件及导出产物均不进入公开仓库。

**临时安装链接**采用 [Cloudflare Quick Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/)，无需 Cloudflare 账号或自有域名。[安装脚本](scripts/install.py) 须单独运行，构建不会自动公开服务。

1. 每次分发前单独启动仅监听回环地址的安装服务。只允许读取安装页、安装清单和已签名 IPA，不开放目录浏览、工作区、WebUI、SSH、日志或签名材料。
2. 将临时隧道指向该安装服务，取得随机 HTTPS 地址。给三个资源都加短期随机访问令牌。清单与 IPA 不能依赖 Safari 登录态，链接与令牌不得进入提交或公开日志。
3. 手机上用 Safari 打开安装页，点击安装。页面用 `itms-services` 请求 HTTPS 清单，系统根据清单下载签名 IPA。清单中的包标识、版本和资源地址应与本次构建一致。
4. 保持隧道直到安装完成。验证启动和升级后立即关闭隧道与服务，清理临时文件。Quick Tunnel 地址会变化。无线安装失败时可改用 Mac 上的 Apple Configurator。

**备选分发**为 TestFlight。外部测试者无需 UDID，首次外测需审核。公开仓库不包含签名凭据。

### 本地打包

先在 Mac 登录 Xcode。将 `TEAM_ID`、`APP_ID` 和 `UDID_FILE` 放入本地环境，最后一项是仓库之外仅含目标 UDID 的文件路径。可选的 `ios/Signing.local.xcconfig` 只用于本机设置。执行 `bash ios/scripts/adhoc.sh` 默认使用已有签名材料。仅获得团队授权后才设置 `ALLOW_PROVISIONING=1` 允许 Xcode 更新签名资源。设置 `SIGN_AT_EXPORT=1` 可在导出时由 Xcode 使用分发签名。以最终的设备描述文件校验为准。

只对校验通过的 IPA 执行 `python3 ios/scripts/install.py /path/to/CodexMobile.ipa`。分发机需安装 `cloudflared`。脚本打印带访问令牌的临时网址，默认 30 分钟后结束，也可用 Ctrl+C 提前关闭。任何持有链接的人均可下载含设备列表的 IPA，只向预期接收者提供链接。

如果 Cloudflare 申请临时域名时限流，可添加 `--pinggy-known-hosts /path/to/known_hosts` 使用 Pinggy。该文件须包含已对照 [Pinggy 公布的指纹](https://pinggy.io/help/) 核实的 `[free.pinggy.io]:443` 主机公钥。脚本禁用 SSH 身份文件和代理转发，仅转发当次随机分配的安装端口。服务商可接触安装包，须获得分发授权。免费隧道可能提前断开，发布前应核验公网清单和 IPA 与本地构建相符。


为每个签名成功的新版本运行 `ios/scripts/install.py` 时附加 `--wecom`。脚本验证公网安装页、清单和完整 IPA 后用本机 `wxworkpush` 发送企业微信 Markdown 消息。可指定 `--tunnl-known-hosts` 使用已核对 SSH 公钥的 tunnl.gg。临时 HTTPS 服务商能够处理安装文件，安装链接仅分享给授权设备持有人。
