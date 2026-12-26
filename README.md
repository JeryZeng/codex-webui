# Codex WebUI

<p align="center">
  <strong>A local, LAN-accessible WebUI for the real Codex app-server.</strong>
</p>

<p align="center">
  <a href="./README-zh.md">简体中文</a> ·
  <a href="./CONTRIBUTING.md">Contributing</a> ·
  <a href="./SECURITY.md">Security</a>
</p>

<p align="center">
  <a href="./LICENSE"><img alt="MIT License" src="https://img.shields.io/github/license/lezi-fun/codex-webui?style=flat-square"></a>
  <a href="https://github.com/lezi-fun/codex-webui/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/lezi-fun/codex-webui?style=flat-square"></a>
  <a href="https://github.com/lezi-fun/codex-webui/issues"><img alt="GitHub issues" src="https://img.shields.io/github/issues/lezi-fun/codex-webui?style=flat-square"></a>
  <a href="https://bun.sh/"><img alt="Bun 1.3 or newer" src="https://img.shields.io/badge/Bun-1.3%2B-fbf0df?style=flat-square&amp;logo=bun&amp;logoColor=000"></a>
</p>

> [!IMPORTANT]
> This is an **unofficial community project**. It is not affiliated with, endorsed by, or maintained by OpenAI. OpenAI and Codex are trademarks of their respective owners.

Codex WebUI connects directly to `codex app-server --stdio` and exposes the local Codex experience through a responsive browser interface. It keeps real threads, models, streaming responses, tool activity, approval requests, diffs, and token usage instead of simulating them in a static frontend.

![Codex WebUI desktop screenshot](./docs/assets/overview.png)

## Highlights

- Real `codex app-server --stdio` bridge over WebSocket
- Unsent text stays on this device per conversation, with one new-task draft per project. Successful submission clears it. Keep local drafts in mind on shared browsers.
- While a turn runs, press **Ctrl+Enter** to steer it directly. Press **Enter** or click Send to queue a message. For queued messages, select **Steer now** to send one into the running turn or **Send now** to resume after an interrupt. Queuing requires a Codex CLI with the experimental `thread/queue/*` methods.
- Contiguous command groups combine repeated file reads. With task notifications enabled, a focused browser can chime on completion after your first interaction.
- Real model catalog, reasoning effort options, threads, and streaming turns
- Command, file-change, network, and permission approval surfaces
- Approval scopes such as **Allow once**, **Allow similar commands**, and session-level approval
- Tool activity states driven by real item/turn notifications
- Unified and split diff review, word wrap, expand/collapse, Undo, and Reapply
- Safe Markdown, GFM, fenced code blocks, links, and KaTeX rendering
- Project-folder picker with restricted filesystem browsing
- Codex-style sidebar account identity with display name, same-origin avatar fallback, and plan
- Codex Desktop-style 46px header with separate Bottom Panel, Summary, and Task Side Panel controls; the Bottom Panel opens its native-style New tab launcher
- Real Bottom Panel PTY terminal powered by xterm.js, with 256-color ANSI output, terminal resize, and interactive Vim/control-key support
- Collapsed-by-default Summary panel matching the native Environment, Scheduled, Computer Use, Plan, Side tasks, and Sources sections; app-server data is shown when available and native-store-only sections use explicit unavailable or empty states instead of fabricated content
- Collapsed-by-default Task Side Panel mirroring the native New tab launcher: Review opens the real diff, Files opens the active chat’s project tree, with expandable folders and downloadable files, and its native-bridge-only Terminal, Browser, and Side task entries show an explicit availability notice instead of a simulated tool
- Light and dark surfaces driven by shared Codex-style color tokens, including the monochrome transparent Codex Knot
- Long conversations open on the latest five turns. Scroll toward the top or select **Load earlier messages** to load five more turns without losing your place.
- Responsive desktop and mobile layouts with full-screen Summary and Task Side Panel drawers on phones
- On mobile, tap outside the session sidebar or start a new chat to close it
- Localhost-only by default; authenticated LAN access is opt-in

## Requirements

- [Bun](https://bun.sh/) 1.3 or newer
- Node.js 20 or newer, used by the native PTY worker
- [OpenAI Codex CLI](https://www.npmjs.com/package/@openai/codex), installed and authenticated
- Git, for Review Undo/Reapply
- macOS or Linux recommended; Windows has not been fully tested

Install Codex CLI if needed:

```bash
npm install -g @openai/codex
codex
```

Complete the Codex sign-in flow before starting this project.

## Quick start

```bash
git clone https://github.com/lezi-fun/codex-webui.git
cd codex-webui
bun install
bun run start
```

Open:

```text
http://127.0.0.1:8899
```

The default bind address is localhost. Use the folder button in the composer or sidebar to select the project Codex should work in.

To create a project folder, open its parent and select **New folder** next to **Go**. Enter a name and press Enter or click **Create**. The picker selects the new folder automatically. Click **Use this folder** to switch projects.

Hover over your message or focus its controls with the keyboard. Touchscreens always show the controls. On the first message of a turn, use the pencil to edit text and images. Cancel to restore your draft. Sending an edit requires confirmation and replaces that turn and all later turns.

Choose **… → Branch from here** to keep the conversation through that turn’s reply in a new chat. **… → Revert to before this message** removes the selected turn and all later turns after confirmation and adds the original message to your draft. **File changes remain in place.** Finish running tasks and clear the queue before editing or reverting. Messages inserted during a turn share its history.

Open **ⓘ → Scheduled** to view cloud tasks, status, and next runs for the account signed in to the selected environment. You can create, edit, pause, and resume tasks. Editing instructions preserves the existing schedule unless you select **Change schedule**. New schedules support one-time, daily, weekday, weekly, and monthly runs and default to the browser's time zone.

This uses the Codex CLI's `codex_apps` automation tools and works without the desktop client. Environments sharing an account may show the same tasks. New tasks run in a new cloud chat without access to local files or the current conversation. Anyone with access to this WebUI can view and change these tasks.

Use **Attach files** or paste an image into the composer to upload files up to 25 MiB each. WebUI stores them in its local `tmp/` directory and adds their paths to the draft. Uploaded files remain there until removed.

Click a Markdown, text, log, or image link in a chat to preview it. Text previews show up to 512 KiB and include a link to download the complete file.

For ChatGPT accounts that expose quota data, the sidebar shows the remaining five-hour and weekly allowance. A spinner marks sessions that are actively working. On touch devices, use the header toggle to open the sidebar.

### Voice conversations

Open WebUI over HTTPS or localhost, select the microphone, review the permissions and choose **Start voice**. The browser needs microphone access, an active WebSocket and WebRTC connectivity to OpenAI. The server needs no audio hardware. Voice uses the experimental Codex App Server realtime API, tested with Linux CLI 0.180.0 and ChatGPT sign-in.

Spoken requests can start tasks or steer running work. Draft text and attachments stay unsent. New voice tasks use the model and permissions selected when the call starts. Running tasks keep their existing permissions. Spoken updates may summarize progress. Task messages and tool activity appear in the conversation as usual. Live captions appear only in the calling tab and clear when the call ends.

Use **Mute mic** to pause input or **Mute audio** to silence playback. In a browser, hanging up, changing threads or leaving the page releases the microphone. Use the chat stop button to interrupt a running task.

Codex Mobile 0.1.14 and later can run one native voice call with this WebUI. The floating panel shows captions, audio controls and buttons to return to the original conversation or hang up. Voice stays with that conversation even when you change threads or environments. Calls can continue in the background and on the lock screen. Start a new call manually after a disconnect.

### LAN password login

To listen on your LAN, start the server without an authentication variable:

```bash
HOST=0.0.0.0 bun run start
```

The first LAN browser sees a password setup screen. After a password of at least 12 characters is confirmed, Codex WebUI stores only a salted `scrypt` credential in `~/.codex/codex-webui-auth.json`, signs in that browser, and requires the password after a restart. Because the first reachable LAN client can claim this setup, complete it only on a trusted network.

For unattended deployments, provide the password at startup instead:

```bash
HOST=0.0.0.0 CODEX_WEBUI_PASSWORD='use-a-long-random-password' bun run start
```

Direct `localhost` access remains available without the password screen. LAN requests must set or enter a password before the main application bundle, HTTP APIs, or WebSocket bridges are available. Successful authentication uses a signed `HttpOnly`, `SameSite=Strict` session cookie.

`CODEX_WEBUI_ACCESS_TOKEN` remains available for compatibility with Basic/Bearer clients. `CODEX_WEBUI_PASSWORD` takes precedence over both the managed password and access token for browser login. Set `CODEX_WEBUI_AUTH_STORE` to move the managed credential file.

## Configuration

Copy the example file if you want custom settings:

```bash
cp .env.example .env
```

Bun does not automatically load every `.env` convention in all execution contexts, so exporting variables explicitly is the most predictable option:

```bash
export HOST=0.0.0.0
export PORT=8899
export CODEX_WEBUI_ACCESS_TOKEN="$(openssl rand -hex 32)"
export CODEX_WEBUI_CWD="$HOME/projects/my-project"
export CODEX_WEBUI_REVIEW_ROOT="$HOME/projects/my-project"
bun run start
```

| Variable | Default | Description |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | HTTP/WebSocket bind address |
| `PORT` | `8899` | HTTP/WebSocket port |
| `CODEX_WEBUI_PASSWORD` | unset | Optional browser login password for LAN access; bypasses first-run setup |
| `CODEX_WEBUI_AUTH_STORE` | `$CODEX_HOME/codex-webui-auth.json` | Salted managed password credential created by first-run setup |
| `CODEX_WEBUI_ACCESS_TOKEN` | unset | Compatibility secret for Basic/Bearer clients and browser login when no password is configured; username `codex` |
| `CODEX_WEBUI_DAEMON` | auto | Set to `false` to disable joining the same user's local Codex daemon |
| `CODEX_WEBUI_CWD` | repository directory | Initial Codex working directory |
| `CODEX_WEBUI_FILE_ROOTS` | unset | Additional absolute directories for file downloads and previews, separated by the OS path delimiter. Set only for directories you want to share with WebUI users. |
| `CODEX_WEBUI_REVIEW_ROOT` | `CODEX_WEBUI_CWD` | Exact Git root allowed for Undo/Reapply |
| `CODEX_HOME` | `~/.codex` | Codex state directory containing `auth.json` |
| `CODEX_AUTH_PATH` | `$CODEX_HOME/auth.json` | Optional explicit Codex authentication file path |
| `PLAYWRIGHT_EXECUTABLE_PATH` | auto-detected | Optional Chrome/Edge path for browser tests |

## Using native Windows Codex alongside WSL

Enable the second runtime on a WSL2 host by setting these variables before starting the server. Use the installed Windows CLI executable and existing Windows project directories.

```bash
export CODEX_WEBUI_WINDOWS_EXE=/mnt/c/tools/codex.exe
export CODEX_WEBUI_WINDOWS_ROOTS='D:/projects;E:/workspace'
```

Select **WSL** or **Windows** in the top-left menu. Each environment has its own Codex process, chat history, approvals, drafts and last open thread. Switching reloads the WebUI and closes interactive terminal sessions. Codex turns continue in the background. The server keeps the same listener, authentication and mobile registration for both environments.

The first Windows directory is the default workspace. Move up from it in the project picker to see the other configured roots. These directories bound file browsing and preview, not the permissions of the agent or shell. Windows terminals use Windows PowerShell by default. Set `CODEX_WEBUI_WINDOWS_SHELL` to a mounted PowerShell executable path to override it. Keep the listener private because authenticated users can operate both host environments.

To browse and preview files on every Windows drive mounted under `/mnt/<letter>`, set `CODEX_WEBUI_WINDOWS_ROOTS='D:/projects;*'`. The first directory remains the default workspace. The picker discovers drives as they are mounted or removed. Anyone with WebUI access can then read files across those drives with the server's permissions.

Windows must allow WSL interoperability. If the installed CLI supports `app-server proxy`, WebUI can also join the Windows user's shared daemon over stdio. To test switching against an enabled instance run `node tests/runtime-switch.e2e.mjs` with `CODEX_WEBUI_TEST_URL` set to the server URL.

## Sharing model preferences

Devices connected to the same WebUI share each conversation’s model, reasoning effort and Fast setting. New chats inherit the last explicit selection in that environment. Existing chats keep their saved choices or use the configured defaults. The gateway does not import legacy browser preferences.

Changes apply on the next submission. Running turns continue, and queued messages in a thread share Codex’s native future-turn settings. The gateway stores preferences per environment under `~/.config/codex-webui/model-preferences/` and respects `XDG_CONFIG_HOME`. Drafts and the last open conversation stay on the device.

## Remote SSH and Docker environments

1. As the account running WebUI, verify the SSH host fingerprint and configure non-interactive public-key login. SSH aliases in `~/.ssh/config` work. The selected Unix host or container needs a shell and a signed-in Codex CLI supporting `app-server daemon` and `app-server proxy`.
2. Open **管理远程服务器** (Manage remote servers) in the environment menu. Add a name and SSH host or alias. The SSH user, port and key filename under `~/.ssh` are optional. Test and save.
3. Add one or more host or Docker environments. The SSH user needs permission to run `docker ps` and `docker exec` for Docker. Pick a running container or enter its name. Use the existing Codex user's account and working directory. The executable defaults to `codex` on the target PATH. The connection test checks versions and the working directory. Model access requires working credentials and connectivity.
4. Save and select the environment from the menu. WebUI remembers the selection and keeps separate drafts and last-opened threads. Environments using the same `CODEX_HOME` share Codex history.

WebUI stores connection settings on the gateway in `$XDG_CONFIG_HOME/codex-webui/servers.json` (default `~/.config/codex-webui/servers.json`, mode `0600`). Keep private keys and passwords out of the form. All authorized WebUI clients share these connections and can access files and terminals with the target account's privileges. Only grant WebUI access to trusted users.

WebUI runs `codex app-server proxy` over SSH, using `docker exec -i` for containers. The client requests compression with `-C`. The SSH server must also offer it for compression to take effect. If the control socket is missing, it first runs `codex app-server daemon start`. The default transport needs no remote WebUI process, extra port or SSH service inside the container. Use the same account and `CODEX_HOME` as the TUI. Independent writers such as a CLI started with `--no-daemon` can still hold an exclusive lock.

WebUI keeps status, completion and approval events across the current environment. Messages in other chats send a thread ID to update the sidebar. Only pages viewing a chat receive its text deltas and file diffs. Hidden pages pause list and history polling and sync on return. When open, Recent chats periodically checks each environment for activity missed by the native connection.

Expanding a turn shows command summaries. Expand an individual command to load its output. Collapsing a running command stops its output stream to that page. WebUI caches finished commands in memory per environment for up to two minutes, with limits of 256 entries, 8 MiB total and 2 MiB per entry. Refresh existing tabs once to enable this behavior.

Remote environments use live events. While the current turn is streaming or its persisted revision is unchanged, WebUI can skip repeat downloads for 30 seconds after a full check. Reconnects, foregrounding and completion trigger immediate sync.

WebUI caches up to 512 completed turns (24 MiB) in gateway memory per remote environment. Entries expire ten minutes after the full read, with least recently used entries evicted first under pressure. The separate 8 MiB cache above handles command output. Devices share completed turns after a remote header check. When only the latest turn is running and older turns are cached, only that turn needs a full download. Expanding uncached details normally fetches one turn. Reverts, compaction, deletion and disconnects invalidate affected entries. If the order changes during a partial read, WebUI reloads the page. This uses native Codex APIs and needs no additional remote service.

**Settings → General → Data usage** shows chat WebSocket downloads before and after compaction and compression. The percentage excludes savings from avoided requests. Remote Codex RPC totals cover all clients of that environment before SSH framing. Both figures exclude network overhead, separate terminal connections and WebRTC audio.

The gateway uses Codex file APIs for directory browsing and small files, and SSH on demand for streaming, byte ranges, terminals and Git. It reconnects after network loss and reconciles tracked turns and queued messages without replaying writes. Tasks can continue as long as the container and daemon survive. Terminal sessions end on disconnect. Reopen the environment after restarting the gateway. Notifications for tasks completed across a gateway restart may be missed.

Before upgrading, let old tasks, approval requests, queued messages and terminal operations finish. The legacy service exits after about ten minutes without a gateway connection or active turns. Let it release its writers before switching. Verify that `/api/health?runtime=<environment ID>` reports `transport` as `codex-proxy`. For a rollback, wait until idle, set `CODEX_WEBUI_LEGACY_REMOTE_IDS` to a comma-separated list of environment IDs and restart the gateway. Legacy mode requires Node.js 20+ on the target. Connection failures never trigger automatic fallback to a second writer.

## Sending to a thread open in another client

Local environments try their own Codex process first. On a writer conflict, it checks the local daemon over the Unix socket under the same `CODEX_HOME`. If the daemon already has that thread loaded, WebUI joins it and sends directly when idle or queues the message when busy. A standalone CLI still needs to release its own lock. WebUI never deletes locks or terminates the other process.

You can answer approvals and questions in a shared thread. Push notifications and completion alerts cover only turns started from WebUI, including queued submissions. After a daemon disconnect, WebUI reconnects and checks the latest 20 turns for missed results. Ownership records live in memory and reset on a WebUI service restart. If delivery is uncertain, check the conversation and queue before resending.

## Security model

Codex WebUI can approve command execution and file changes on your machine. Treat it like a local developer tool with shell access.

- Do **not** expose port `8899` directly to the public Internet.
- The default listener is `127.0.0.1`. A non-localhost listener requires first-run password setup, `CODEX_WEBUI_PASSWORD`, or `CODEX_WEBUI_ACCESS_TOKEN` before protected HTTP and WebSocket requests are accepted.
- Browser RPC uses an explicit allowlist and cannot invoke app-server `fs/*`, `config/*`, or account methods.
- Static serving uses an asset allowlist and rejects symbolic links.
- Filesystem browsing canonicalizes paths and rejects symlinks that escape the user's home directory.
- Review Undo/Reapply uses server-owned app-server diffs, rejects client-supplied `cwd`/diff data, symbolic-link patches, and sensitive targets such as `.git`, `.env`, and `node_modules`.
- Read approval prompts before allowing commands.
- Account identity combines app-server `account/read` data with Codex's authenticated profile endpoint. It is available only through direct localhost access; LAN clients receive the neutral Settings fallback. Email and raw avatar URLs are not exposed, avatars use a same-origin allowlisted proxy, and `auth.json` tokens remain server-only.
- Never paste credentials into issues, screenshots, or public logs.

See [SECURITY.md](./SECURITY.md) for the reporting policy.

## Review and approvals

The WebUI handles app-server requests instead of drawing fake approval cards:

- `item/commandExecution/requestApproval`
- `item/fileChange/requestApproval`
- `item/permissions/requestApproval`

Review data is driven by `turn/diff/updated`. Unified diffs are parsed into files and hunks, and the Review panel supports:

- Unified / Split view
- Word wrapping
- Expand / Collapse all
- Git-backed Undo (`git apply --reverse`)
- Git-backed Reapply (`git apply`)

Undo/Reapply is deliberately restricted to the configured repository root.

The shell mirrors Codex Desktop's separate Bottom Panel, Summary, and Task Side Panel controls. The Bottom Panel provides a real authenticated local PTY terminal, while the app-server bridge provides the Review flow and restricted local project selection. Native Desktop-only Task Side Panel Terminal, embedded Browser, and Side task tabs remain visible for structural parity but show a clear unavailable message instead of simulating those capabilities.

## Architecture

```mermaid
flowchart LR
    Browser[Browser UI] <-->|WebSocket JSON-RPC| Server[Bun HTTP + WS server]
    Server <-->|stdio JSON-RPC| Codex[codex app-server]
    Browser <-->|Authenticated terminal WebSocket| PTY[Node PTY worker]
    PTY <-->|xterm-256color| Shell[Local login shell]
    Browser -->|Folder API| Server
    Browser -->|Review patch API| Server
    Server -->|git apply / reverse| Repo[Local Git repository]
```

Main files:

| Path | Responsibility |
| --- | --- |
| `server.ts` | HTTP server, WebSocket bridge, app-server process, folder/config/review APIs |
| `public/app.js` | Browser state, RPC, threads, approvals, activity, Review, project selection |
| `public/codex-surfaces.js` | Approval models, unified-diff parsing, split alignment, activity summaries |
| `public/rendering.js` | Sanitized Markdown and KaTeX rendering |
| `folder-service.js` | Restricted directory browsing |
| `review-service.js` | Validated Git Undo/Reapply operations |
| `tests/` | Unit, integration, browser, mobile, and real approval tests |

`public/app.bundle.js` is generated automatically when the server starts and is not committed.

During development, `bun run dev` watches both `server.ts` and the browser entry graph rooted at `public/app.js`. Backend changes restart the server, while frontend changes rebuild `public/app.bundle.js`; reload the page to use the new bundle.

Build the browser bundle and a runnable `dist/server.js`:

```bash
bun run build
bun dist/server.js
```

## Docker

The repository includes a Compose setup for a local container deployment. Set `CODEX_BIN` to an executable Codex CLI path before starting it; the path is mounted read-only into the container. The app starts in projectless mode by default and stores Codex state through the configured volume.

```bash
export CODEX_BIN="$HOME/.codex/packages/standalone/releases/VERSION/bin/codex"
export CODEX_WEBUI_REVIEW_ROOT="$HOME/projects/my-project"
docker compose up -d --build
```

The Compose example does not mount the host Docker socket. The image runs as the configured `PUID`/`PGID` user and receives runtime configuration through environment variables.

## Testing

Install Playwright's Chromium if you do not already have a compatible Chrome/Edge binary:

```bash
bunx playwright install chromium
```

Run the portable unit suite:

```bash
bun run test:unit
```

Check both Bun and browser bundles:

```bash
bun run check
```

With a running server:

```bash
bun run test:browser
```

Tests that require a working, authenticated Codex installation:

```bash
bun run test:integration
bun run test:e2e
```

The real approval E2E asks Codex to execute a harmless command, waits for the actual approval request, clicks **Allow once**, verifies the result, and cleans up its temporary file.

## Codex visual assets

The repository currently includes Codex-style brand and motion assets extracted from a local Codex.app installation to reproduce the desktop experience. Their source and status are documented in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md). These assets are not covered by this repository's MIT license and may be removed or replaced if requested by the relevant rights holder.

## Known limitations

- The Codex app-server protocol is evolving and may change between CLI versions.
- Browser tests need a compatible Chromium browser.
- Undo/Reapply currently operates on the complete aggregated diff, not one hunk at a time.
- Authentication and public-Internet deployment are intentionally out of scope.

## Contributing

Please read [CONTRIBUTING.md](./CONTRIBUTING.md) before submitting a pull request. Bug reports and feature requests can be opened through the repository's Issue templates.

## License

Source code is available under the [MIT License](./LICENSE). Third-party components and optional local assets are covered by their own licenses and terms; see [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
