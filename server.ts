import { HistoryView } from "./thread-history-view";
import { modelPreferences } from "./model-preferences";
import { VoiceSessions } from "./voice-sessions";
import { AutomationService } from "./automation-service";
import { NativeFiles } from "./remote-files";
import { RemoteGateway, type NativeTarget } from "./remote-gateway";
import { remoteNotifications, remoteTerminal, runAgent } from "./remote-agent";
import { windowsRuntime, mountPath, drivePath, mountedFile, windowsDisplayPath } from "./windows-runtime";
import { DaemonClient } from "./daemon-client";
import { ThreadRouter } from "./thread-router";
import { recallQueued, steerQueued } from "./queued-message";
import { notificationSourceLimit } from "./public/notification-text.js";
import { BridgeWriter, TerminalWriter, ListRevisions, compressAsset, encoding, gzipIfSmaller, sendJSON } from "./web-transport";
import { createHash, randomUUID } from "node:crypto";
import { statSync, createReadStream, existsSync, readFileSync } from "node:fs";
import { lstat, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, relative, resolve, extname, basename, delimiter, isAbsolute } from "node:path";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { networkInterfaces, tmpdir } from "node:os";
import { WebSocketServer, WebSocket } from "ws";
import { createFolder, defaultBrowseRoots, isDirectory, listFolders, resolveBrowsePath } from "./folder-service.js";
import { applyReviewPatch } from "./review-service.js";
import { ReviewDiffStore, parseReviewPatchRequest } from "./review-state.js";
import { unifiedDiffFromFileChanges } from "./public/codex-surfaces.js";
import { rpcErrorPayload } from "./public/bridge-errors.js";
import { createTerminalSession, normalizeTerminalResize, resolveTerminalCwd } from "./terminal-service.js";
import { readWorkspaceContext } from "./workspace-context.js";
import { searchWorkspaceFiles } from "./file-search.js";
import { resolveLocalFile, resolvePreviewAsset } from "./file-service.js";
import { resolveLocalImage } from "./image-service.js";
import { createSidebarProjects } from "./sidebar-projects.js";
import { LiveSessionStore, readLatestTokenUsage } from "./live-session-service.js";
import { DaemonRequests, PendingRequests } from "./pending-requests";
import { loadAPNs } from "./apns-service";
import {
  createPasswordSession,
  createStoredPassword,
  isAllowedBrowserRpcMethod,
  isAuthorizedHttpRequest,
  isRequestAuthorized,
  passwordSessionCookie,
  resolvePublicAsset,
  resolveSafeRegularFile,
  storedPasswordSessionSecret,
  unauthorizedResponse,
  verifyStoredPassword,
} from "./server-security.js";
import { loadStoredPassword, passwordStorePath, saveStoredPassword, type StoredPassword } from "./password-store.js";
import {
  createAccountIdentityLoader,
  fetchProfileAvatar,
  isLocalAccountRequest,
  buildAccountIdentity,
  resolveAccountIdentity,
  toPublicAccountIdentity,
} from "./profile-service.js";

const agent = typeof Bun === "undefined";
const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 8899);
const accessToken = process.env.CODEX_WEBUI_ACCESS_TOKEN || null;
const environmentPassword = process.env.CODEX_WEBUI_PASSWORD || null;
const managedPasswordPath = passwordStorePath();
let managedPassword: StoredPassword | null = agent || environmentPassword || accessToken ? null : loadStoredPassword(managedPasswordPath);
let authSecret = environmentPassword || accessToken || storedPasswordSessionSecret(managedPassword);
let passwordSetupInProgress = false;
const localhostOnly = host === "127.0.0.1" || host === "::1" || host === "localhost";
const appRoot = agent ? process.cwd() : existsSync(resolve(import.meta.dir, "public")) ? import.meta.dir : resolve(import.meta.dir, "..");
const publicDir = resolve(appRoot, "public");
const ntfyTopic = !agent && process.env.CODEX_WEBUI_NTFY_TOPIC || null;
const localPush = agent ? null : loadAPNs(process.env);
const apns = agent ? remoteNotifications : localPush;
const gateway = agent ? null : new RemoteGateway(appRoot,localPush,remote=>createBackend(null,remote));
// Do not pass inline provider credentials to the app server or terminal.
delete process.env.CODEX_WEBUI_APNS_PRIVATE_KEY;
const ntfyUrl = (process.env.CODEX_WEBUI_NTFY_URL || "https://ntfy.sh").replace(/\/+$/, "");
const windows = agent ? null : windowsRuntime(process.env);

function readJsonBody(req: IncomingMessage, maxBytes = 256_000) {
  return new Promise<any>((resolvePromise, reject) => {
    let body = "", bytes = 0, tooLarge = false;
    req.setEncoding("utf8");
    req.on("data", chunk => {
      if (tooLarge) return;
      bytes += Buffer.byteLength(chunk);
      if (bytes > maxBytes) { tooLarge = true; return; }
      body += chunk;
    });
    req.on("error", reject);
    req.on("end", () => {
      if (tooLarge) return reject(new Error("Bridge payload too large"));
      try { resolvePromise(JSON.parse(body || "{}")); }
      catch { reject(new Error("Invalid JSON payload")); }
    });
  });
}

function passwordSetupRequired() {
  return !localhostOnly && !authSecret;
}

function browserPasswordConfigured() {
  return Boolean(environmentPassword || managedPassword || accessToken);
}

function requestMatchesSecret(req: IncomingMessage, submittedPassword: string, expectedSecret: string | null) {
  if (!submittedPassword || !expectedSecret) return false;
  return isRequestAuthorized({
    remoteAddress: req.socket.remoteAddress,
    hostHeader: req.headers.host,
    authorization: `Bearer ${submittedPassword}`,
    accessToken: expectedSecret,
    origin: req.headers.origin,
    fetchSite: req.headers["sec-fetch-site"],
    forwardedFor: req.headers["x-forwarded-for"],
    forwarded: req.headers.forwarded,
    realIp: req.headers["x-real-ip"],
    allowLoopback: false,
  });
}

function validBrowserPassword(req: IncomingMessage, submittedPassword: string) {
  if (environmentPassword) return requestMatchesSecret(req, submittedPassword, environmentPassword);
  if (managedPassword) {
    if (!requestMatchesSecret(req, submittedPassword, submittedPassword)) return false;
    return verifyStoredPassword(submittedPassword, managedPassword);
  }
  return requestMatchesSecret(req, submittedPassword, accessToken);
}

function sendAuthError(res: ServerResponse, status: number, error: string, extraHeaders: Record<string, string> = {}) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...extraHeaders,
  });
  res.end(JSON.stringify({ error }));
}

function issueBrowserSession(req: IncomingMessage, res: ServerResponse) {
  if (!authSecret) throw new Error("Authentication is not configured");
  const session = createPasswordSession(authSecret);
  res.writeHead(200, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "set-cookie": passwordSessionCookie(session.token, { secure: Boolean((req.socket as any).encrypted) }),
    "x-content-type-options": "nosniff",
  });
  res.end(JSON.stringify({ ok: true }));
}

function encodeContentDispositionFilename(filename: string) {
  return encodeURIComponent(filename).replace(/[!'()*]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
}

const mime: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
};

const versionedAssets = new Set(["/style.css", "/app.bundle.js", "/auth-bootstrap.js", "/favicon.svg"]);
// Keep the current version per encoding, independent of the client cache.
const compressedAssets = new Map<string, { version: string; body: Buffer }>();
const assetVersions = new Map<string, { stamp: string; version: string }>();

function assetVersion(path: string) {
  const file = resolvePublicAsset(path, publicDir);
  if (!file) return null;
  const stat = statSync(file);
  const stamp = `${stat.ino}:${stat.mtimeMs}:${stat.size}`;
  const cached = assetVersions.get(path);
  if (cached?.stamp === stamp) return cached.version;
  const version = createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 20);
  assetVersions.set(path, { stamp, version });
  return version;
}

// Cache only known application assets. File downloads and arbitrary
// workspace paths never enter this cache.
function sendAsset(req: IncomingMessage, res: ServerResponse, file: string, cache: string) {
  const type = extname(file);
  res.setHeader("content-type",mime[type] || "application/octet-stream");
  res.setHeader("cache-control",cache);
  if (/^\.(js|css|svg)$/.test(type)) {
    const stat = statSync(file);
    const version = `W/"${stat.ino}-${stat.mtimeMs}-${stat.size}"`;
    res.setHeader("vary","Accept-Encoding");
    res.setHeader("etag",version);
    if (req.headers["if-none-match"] === version) {
      res.writeHead(304);
      res.end();
      return;
    }
    const format = encoding(req.headers["accept-encoding"],true);
    if (format && stat.size >= 1024) {
      const key = format + ":" + file;
      let data = compressedAssets.get(key);
      if (data?.version !== version) {
        data = {version,body:compressAsset(readFileSync(file),format)};
        compressedAssets.set(key,data);
      }
      res.setHeader("content-encoding",format);
      res.end(data.body);
      return;
    }
  }
  res.end(readFileSync(file));
}

// Each runtime owns a child, control socket, subscribers, requests, approvals,
// review diffs and timers. Authentication, the listener and APNs are shared.
function createBackend(win: typeof windows, direct?:NativeTarget) {
  const files = direct && new NativeFiles(direct,request);
  const pushTitle = (id:string) => direct
    ? "["+direct.target.server.name+" · "+direct.target.env.name+"] "+(threadNames.get(id)||"")
    : threadNames.get(id);
  const homeDir = direct?.home || win?.roots[0] || process.env.HOME || process.cwd();
  const projectless = !direct && !agent && !win && process.env.CODEX_WEBUI_PROJECTLESS === "true";
  const configuredReviewRoot = !agent && !win && process.env.CODEX_WEBUI_REVIEW_ROOT || null;
  if (projectless && !configuredReviewRoot) {
    throw new Error("CODEX_WEBUI_REVIEW_ROOT is required when CODEX_WEBUI_PROJECTLESS=true");
  }
  const defaultCwd = direct?.cwd || win?.roots[0] || resolve(process.env.CODEX_WEBUI_CWD || (projectless ? homeDir : appRoot));
  const browseRoots = agent || direct ? ["/"] : defaultBrowseRoots(homeDir);
  const imageRoots = [...new Set([...browseRoots, resolve(tmpdir()), resolve("/tmp")])];
  const extraFileRoots = (process.env.CODEX_WEBUI_FILE_ROOTS || "").split(delimiter).filter(isAbsolute);
  const fileRoots = [...new Set([...imageRoots, defaultCwd, ...extraFileRoots])];
  const reviewRoots = agent || direct ? ["/"] : [resolve(configuredReviewRoot || defaultCwd)];
  const display = (path: string) => win ? drivePath(path) : path;
  const mounted = (path?: string | null) => {
    if (!path) return defaultCwd;
    if (!win) return path;
    if (path === "~") return defaultCwd;
    return path.startsWith("~/") ? resolve(homeDir, path.slice(2)) : mountPath(path);
  };
  const pushId = (id: string) => direct && id ? direct.target.env.id + "_" + id : win && id ? "win_" + id : id;
  const clients = new Map<WebSocket, BridgeWriter>();
  const lists = new ListRevisions();
  const sseClients = new Map<string,{res:ServerResponse;writer:BridgeWriter;sequence:number}>();
  const terminalSessions = new Map<WebSocket, ReturnType<typeof createTerminalSession>>();
  const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  const reviewDiffs = new ReviewDiffStore();
  const sidebarProjects = createSidebarProjects(request, direct ? async () => null : undefined);
  const automations = new AutomationService(request);
  const liveSessions = new LiveSessionStore();
  const requests = new PendingRequests();
  const threadNames = new Map<string, string>();
  const turnSummaries = new Map<string, string>();
  function rememberPreview(cache: Map<string, string>, id: string, value: unknown) {
    if (!apns || !id || typeof value !== "string") return;
    cache.delete(id);
    if (value) cache.set(id, value.slice(0, notificationSourceLimit));
    if (cache.size > 512) cache.delete(cache.keys().next().value!);
  }
  const threadPaths = new Map<string, string>();
  let codexSessionsRoot = resolve(homeDir, ".codex", "sessions");
  const daemon = new DaemonClient(() => resolve(codexSessionsRoot, ".."), win, direct && {
    args:direct.args,
    ready(info){
      connected=true;
      if (info?.codexHome) codexSessionsRoot=resolve(info.codexHome,"sessions");
      sidebarProjects.invalidate();
      broadcast({type:"bridge/status",historyView:true,status:"connected",requests:requestSnapshot(),info});
    }
  });
  const daemonRequests = new DaemonRequests();
  const requestSnapshot = () => [...requests.snapshot(), ...daemonRequests.snapshot()];
  const router = new ThreadRouter(request, daemon, (message, notify) => {
    if (message.id !== undefined) message.id = daemonRequests.browserId(message.id);
    if (message.method === "serverRequest/resolved") message.params.requestId = daemonRequests.browserId(message.params.requestId);
    handleCodex(message, daemonRequests, notify);
  }, () => {
    if (direct) {
      connected=false;
      accountLoader.invalidate();
      automations.reset();
      broadcast({type:"bridge/status",status:"disconnected",requests:[]});
      retryDirect();
    }
    historyView.reset();
    voice.reset(true);
    for (const { id, params } of daemonRequests.disconnect()) {
      broadcast({ type: "codex/notification", payload: { method: "serverRequest/resolved",
        params: { threadId: params.threadId, requestId: id } } });
    }
  }, !!direct);
  const voice = new VoiceSessions(id => router.voiceTarget(id), (client,text) => clients.get(client)?.send(text));
  let seq = 1;
  let codex: ChildProcessWithoutNullStreams | null = null;
  let stdoutBuffer = "";
  const activeTurns = new Set<string>();
  let connected = false;
  let shuttingDown = false;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;

  const accountLoader = createAccountIdentityLoader(async (refresh) => {
    const account = await request("account/read", { refreshToken: refresh });
    return win || direct ? buildAccountIdentity(account, null) : resolveAccountIdentity(account);
  });

  function retryDirect(delay=1000) {
    if(shuttingDown || connected || restartTimer)return;
    restartTimer=setTimeout(()=>{
      restartTimer=null;
      if(!connected && !shuttingDown)void daemon.ready().catch(()=>retryDirect(Math.min(delay*2,30000)));
    },delay);
    restartTimer.unref();
  }

  function startCodex() {
    if(direct)throw Error("Remote sessions require Codex daemon");
    if (shuttingDown || codex || restartTimer) return;
    if (win && (!existsSync(win.executable) || !existsSync(defaultCwd))) {
      console.error("[codex-webui] Windows Codex executable or working directory unavailable");
      restartTimer = setTimeout(() => { restartTimer = null; startCodex(); }, 10000);
      return;
    }
    const child = spawn(win?.executable || (agent && process.env.CODEX_WEBUI_BIN) || "codex", ["app-server", "--stdio"], {
      cwd: defaultCwd,
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
    codex = child;
    connected = false;
    stdoutBuffer = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdoutBuffer += chunk;
      for (;;) {
        const pos = stdoutBuffer.indexOf("\n");
        if (pos < 0) break;
        const line = stdoutBuffer.slice(0, pos).trim();
        stdoutBuffer = stdoutBuffer.slice(pos + 1);
        if (!line) continue;
        try { handleCodex(JSON.parse(line)); }
        catch (error) { console.error("[codex-webui] failed to handle app-server message", error instanceof Error ? error.name : "unknown"); }
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (data) => console.error("[codex app-server]", String(data).trimEnd()));
    child.on("error", error => console.error("[codex-webui] process error", error.message));
    child.stdin.on("error", () => { /* close handles broken pipes */ });
    child.on("close", (code, signal) => {
      connected = false;
      accountLoader.invalidate();
      automations.reset();
      reviewDiffs.clear();
      requests.clear();
      historyView.reset();
      voice.reset(false);
      activeTurns.clear();
      turnSummaries.clear();
      threadNames.clear();
      broadcast({ type: "bridge/status", status: "disconnected", code, signal });
      for (const item of pending.values()) item.reject(new Error("Codex app-server exited"));
      pending.clear();
      if (codex === child) codex = null;
      if (!shuttingDown) restartTimer = setTimeout(() => { restartTimer = null; startCodex(); }, win ? 5000 : 1000);
    });
    initialize().catch((error) => {
      console.error("[codex-webui] initialize failed", error);
      terminateCodex();
    });
  }

  function terminateCodex(signal: NodeJS.Signals = "SIGTERM") {
    const child = codex;
    if (!child || child.exitCode !== null) return;
    if (process.platform !== "win32" && child.pid) {
      try { process.kill(-child.pid, signal); return; }
      catch { /* Fall back to terminating the wrapper process. */ }
    }
    child.kill(signal);
  }

  function sendRaw(message: any) {
    if (shuttingDown) throw new Error("Codex WebUI is shutting down");
    startCodex();
    if (!codex) throw new Error("Codex is restarting");
    codex.stdin.write(JSON.stringify(message) + "\n");
  }

  function request(method: string, params: any = {}):Promise<any> {
    if(direct)return daemon.request(method,params);
    const id = seq++;
    sendRaw({ id, method, params });
    return new Promise<any>((resolvePromise, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Codex request timed out: ${method}`));
      }, 30000);
      pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolvePromise(value); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
    });
  }

  async function initialize() {
    const result = await request("initialize", {
      clientInfo: { name: "codex-webui", title: "Codex WebUI", version: "0.2.0" },
      capabilities: { experimentalApi: true },
    });
    sendRaw({ method: "initialized", params: {} });
    if (typeof result?.codexHome === "string") codexSessionsRoot = resolve(mounted(result.codexHome), "sessions");
    sidebarProjects.invalidate();
    connected = true;
    broadcast({ type: "bridge/status", historyView: true, status: "connected", requests: requestSnapshot(), info: result });
  }

  function handleCodex(message: any, source = requests, notify = true) {
    if (message.id !== undefined && ("result" in message || "error" in message)) {
      const item = pending.get(Number(message.id));
      if (item) {
        pending.delete(Number(message.id));
        if (message.error) item.reject(new Error(message.error.message || JSON.stringify(message.error)));
        else item.resolve(message.result);
        return;
      }
    }
    if (message.id !== undefined && message.method) {
      const request = source.add(message);
      if (request && notify) {
        void apns?.requested({...request, params: {...request.params, threadId: pushId(request.params.threadId)}}, pushTitle(request.params.threadId))
          .catch(() => console.error("[APNs] Request notification failed"));
      }
      if (request || !source.has(message.id)) {
        broadcast({ type: "codex/request", payload: request || message });
      }
      return;
    }
    if (message.method) {
      const p = message.params || {};
      if (message.method.startsWith("thread/realtime/")) {
        voice.event(message.method, p, source === daemonRequests);
        return;
      }
      historyView.event(message.method,p);
      if (message.method === "thread/closed") voice.event("thread/realtime/closed", p, source === daemonRequests);
      if (message.method === "serverRequest/resolved") source.resolve(p.requestId, p.threadId);
      if (message.method === "thread/closed") source.end(p.threadId);
      if (win && typeof p.thread?.cwd === "string") p.thread.cwd = windowsDisplayPath(p.thread.cwd);
      if (message.method === "thread/started" && p.thread?.ephemeral) return;
      if (message.method === "item/completed") automations.record(p.turnId,p.item);
      if (message.method === "thread/started") rememberPreview(threadNames, p.thread?.id, p.thread?.name);
      if (message.method === "thread/name/updated") rememberPreview(threadNames, p.threadId, p.threadName ?? p.name ?? "");
      if (message.method === "item/completed" && p.item?.type === "agentMessage") {
        if (p.item.delivery === "async" && p.item.id && p.item.questions?.length) {
          if (notify) void apns?.requested({
            method: "item/tool/requestUserInput", requestKey: "async:" + p.item.id,
            params: { threadId: pushId(p.threadId), turnId: p.turnId,
              questions: p.item.questions.map((q: any) => ({ question: q.title, isSecret: q.isSecret })) },
          }, pushTitle(p.threadId)).catch(() => console.error("[APNs] Question notification failed"));
        } else rememberPreview(turnSummaries, p.turnId, p.item.text);
      }
      if (message.method === "project/changed" || message.method === "thread/project/updated") sidebarProjects.invalidate();
      if (message.method === "account/updated") { accountLoader.invalidate(); automations.reset(); }
      if (message.method === "turn/diff/updated") reviewDiffs.record(message.params || {});
      if (message.method === "item/fileChange/patchUpdated") recordFileChangeDiff(message.params || {});
      if (message.method === "item/completed" && message.params?.item?.type === "fileChange") {
        recordFileChangeDiff({ ...message.params, changes: message.params.item.changes });
      }
      if (agent && message.method === "turn/started" && p.turn?.id) activeTurns.add(p.turn.id);
      if (message.method === "turn/completed") {
        activeTurns.delete(p.turn?.id);
        if (notify) void notifyNtfyTurnCompleted(p);
        else p.webuiNotify = false;
        source.end(p.threadId, p.turn?.id);
        if (notify) void apns?.completed({...p, threadId: pushId(p.threadId)}, pushTitle(p.threadId), turnSummaries.get(p.turn?.id))
          .catch(() => console.error("[APNs] Notification failed"));
        turnSummaries.delete(p.turn?.id);
      }
      broadcast({ type: "codex/notification", payload: message });
    }
  }

  async function notifyNtfyTurnCompleted(params: any) {
    if (!ntfyTopic) return;
    const turnId = typeof params?.turn?.id === "string" ? params.turn.id : "";
    const threadId = typeof params?.threadId === "string" ? params.threadId : "";
    const body = `Codex task completed${threadId ? ` (thread ${threadId.slice(0, 8)})` : ""}`;
    try {
      await fetch(`${ntfyUrl}/${encodeURIComponent(ntfyTopic)}`, {
        method: "POST",
        headers: { Title: "Codex task completed", Tags: "white_check_mark", ...(turnId ? { "X-Turn-Id": turnId } : {}) },
        body,
        signal: AbortSignal.timeout(10000),
      });
    } catch (error) {
      console.error("ntfy notification failed:", error instanceof Error ? error.message : error);
    }
  }

  function recordFileChangeDiff({ threadId, turnId, changes }: any) {
    const diff = unifiedDiffFromFileChanges(Array.isArray(changes) ? changes : []);
    if (diff) reviewDiffs.record({ threadId, turnId, diff });
  }

  function recordTurnDataFromRpc(method: string, params: any, result: any) {
    if (!["thread/read", "thread/resume", "thread/turns/list"].includes(method)) return;
    const threadId = result?.thread?.id || params?.threadId;
    const turns = result?.thread?.turns || result?.data || [];
    if (typeof threadId !== "string" || !Array.isArray(turns)) return;
    for (const turn of turns) {
      for (const item of turn?.items || []) automations.record(turn.id,item);
      const changes = (turn?.items || []).flatMap((item: any) => item?.type === "fileChange" && Array.isArray(item.changes) ? item.changes : []);
      const diff = unifiedDiffFromFileChanges(changes);
      if (typeof turn?.id === "string" && diff) reviewDiffs.record({ threadId, turnId: turn.id, diff });
    }
  }

  function recordThreadPathsFromRpc(result: any) {
    const threads = [result?.thread, ...(Array.isArray(result?.data) ? result.data : [])].filter(Boolean);
    for (const thread of threads) {
      if (thread?.cwd) rememberPreview(threadNames, thread.id, thread.name);
      if (typeof thread?.id === "string" && typeof thread?.path === "string") threadPaths.set(thread.id, thread.path);
    }
  }

  function sessionFile(path: string) {
    const child = relative(codexSessionsRoot, resolve(mounted(path)));
    return child && !child.startsWith("..") ? resolveSafeRegularFile(codexSessionsRoot, child) : null;
  }

  async function readLiveThread(threadId: unknown) {
    if (typeof threadId !== "string" || !threadId) throw new Error("Invalid thread id");
    if (direct) {
      const {data}=await request("thread/turns/list",{threadId,limit:1,sortDirection:"desc",itemsView:"full"});
      const turn=data?.[0];
      return {active:turn?.status==="inProgress",turn:turn||null,lastEventAt:null};
    }
    if (router.owns(threadId)) return { active: false, turn: null, lastEventAt: null };
    const snapshot = await router.activeSnapshot(threadId);
    if (snapshot) return { active: true, turn: snapshot, lastEventAt: null };
    let path = threadPaths.get(threadId);
    if (!path) {
      const result = await request("thread/read", { threadId, includeTurns: false });
      recordThreadPathsFromRpc(result);
      path = threadPaths.get(threadId);
    }
    if (!path) return { active: false, turn: null, lastEventAt: null };
    const safePath = sessionFile(path);
    if (!safePath) throw new Error("Thread rollout is outside the Codex sessions directory");
    return liveSessions.read(safePath);
  }

  function broadcast(data: any) {
    const text = JSON.stringify(data);
    for (const writer of clients.values()) writer.event(data,text);
    for (const {writer} of sseClients.values()) writer.event(data,text);
  }

  // Return the catalog needed by /mcp without connection URLs, tool schemas or resources.
  async function mcpStatus() {
    const servers = [];
    let cursor: string | null = null;
    do {
      const page: any = await request("mcpServerStatus/list", { cursor, limit: 100, detail: "toolsAndAuthOnly" });
      for (const server of page.data) {
        servers.push({ name: server.name, status: server.runtimeStatus ?? server.authStatus,
          tools: Object.keys(server.tools ?? {}).sort() });
      }
      if (page.nextCursor && page.nextCursor === cursor) throw new Error("Invalid MCP page");
      cursor = page.nextCursor;
    } while (cursor);
    return { servers };
  }

  const historyView = new HistoryView(async (method,params) => {
    if (method==="host/thread/live" && direct) return null;
    if (method==="host/thread/live") return readLiveThread(params.threadId);
    const page = await router.request(method,params);
    if (params.itemsView==="full") recordTurnDataFromRpc(method,params,page);
    return page;
  }, !!direct);

  async function dispatchBrowserMessage(message: any, client?: WebSocket) {
    const id = message?.id;
    if (message?.type === "rpc") {
      try {
        if (!isAllowedBrowserRpcMethod(message.method)) throw new Error("RPC method is not available to browser clients");
        if (message.method === "host/traffic" && client) {
          const writer = clients.get(client);
          writer?.flush();
          const remote = direct && {...daemon.traffic, skippedSnapshots:historyView.skippedSnapshots,
            sharedSnapshots:historyView.sharedSnapshots,turnHits:historyView.turnHits,outputHits:historyView.outputHits};
          return {type:"rpc/result",id,result:{...writer?.stats,remote}};
        }
        if (message.method === "host/traffic") throw Error("WebSocket required");
        const params = message.params || {};
        if (message.method.startsWith("host/voice/"))
          return { type: "rpc/result", id, result: await voice.handle(client, message.method, params) };
        if (message.method === "host/queue/recall") {
          const { input, clientUserMessageId } = await recallQueued(router.request, params);
          router.forgetQueued(params.threadId, clientUserMessageId);
          return { type: "rpc/result", id, result: { input } };
        }
        if (message.method === "host/queue/steer") return { type: "rpc/result", id, result: await steerQueued(router.request, params) };
        if (message.method === "host/skills") {
          const cwd = files ? files.path(params.cwd) : resolveBrowsePath(mounted(params.cwd), win?.accessRoots() ?? [...browseRoots, defaultCwd], homeDir);
          const { data } = await request("skills/list", { cwds: [display(cwd)] });
          const skills = (data[0]?.skills ?? []).filter((skill: any) => skill.enabled)
            .map((skill: any) => ({ name: skill.name, description: skill.shortDescription || skill.description }));
          return { type: "rpc/result", id, result: { skills } };
        }
        if (message.method.startsWith("host/automation/"))
          return {type:"rpc/result", id, result:await automations.handle(message.method,params)};
        if (message.method === "host/mcp/status") return { type: "rpc/result", id, result: await mcpStatus() };
        if (message.method === "host/threads/recent") {
          const page = await router.recent();
          const data = page.data.map((thread: any) => ({
            id: thread.id, name: (thread.name || thread.preview || "").slice(0, 240),
            cwd: win && thread.cwd ? windowsDisplayPath(thread.cwd) : thread.cwd,
            recencyAt: thread.recencyAt ?? thread.updatedAt, status: thread.sidebarStatus ?? thread.status,
          }));
          return { type: "rpc/result", id, result: { data, nextCursor: page.nextCursor } };
        }
        let result;
        if (message.method === "host/thread/history") {
          const streaming=client && clients.get(client)?.streaming(params.threadId,params.turnId);
          result=await historyView.request(params,streaming);
        }
        else if (message.method === "host/thread/live") result = await readLiveThread(params.threadId);
        else if (message.method === "host/thread/fork") {
          // Never forward a client-selected rollout path or configuration overrides.
          if (typeof params.threadId !== "string" || !params.threadId) throw new Error("Invalid thread id");
          const { thread } = await router.request("thread/fork", { threadId: params.threadId });
          result = { thread };
        } else {
          result = await router.request(message.method, params);
          if (["host/thread/revert","thread/delete","thread/compact/start"].includes(message.method))
            historyView.invalidate(params.threadId);
        }
        if (message.method === "thread/list" && Array.isArray(result.data)) {
          result.data = await sidebarProjects.group(result.data, resolve(codexSessionsRoot, ".."));
        } else if (["thread/start", "thread/read", "host/thread/fork", "host/thread/forkAt"].includes(message.method) && result.thread) {
          [result.thread] = await sidebarProjects.group([result.thread], resolve(codexSessionsRoot, ".."));
        }
        if (win) {
          const threads = message.method === "thread/list" ? result.data : [result?.thread];
          for (const thread of threads || []) {
            if (thread?.cwd) thread.cwd = windowsDisplayPath(thread.cwd);
            if (thread?.sidebarProject?.root) thread.sidebarProject.root = windowsDisplayPath(thread.sidebarProject.root);
          }
        }
        recordThreadPathsFromRpc(result);
        if (files && message.method==="thread/read" && result.thread?.path && !result.thread.tokenUsage) {
          const {id,path}=result.thread;
          if (typeof path==="string" && path.startsWith(codexSessionsRoot+"/") && path.endsWith(".jsonl")) {
            void files.tokenUsage(path).then(tokenUsage=>{
              if(tokenUsage && !shuttingDown && !router.owns(id))
                broadcast({type:"codex/notification",payload:{method:"thread/tokenUsage/updated",params:{threadId:id,tokenUsage}}});
            }).catch(()=>{});
          }
        } else if (!direct && message.method === "thread/read" && result.thread?.path && !result.thread.tokenUsage) {
          try {
            const path = sessionFile(result.thread.path);
            const usage = path && await readLatestTokenUsage(path);
            if (usage) result.thread.tokenUsage = usage;
          } catch { /* A missing or rotated rollout must not block opening a conversation. */ }
        }
        recordTurnDataFromRpc(message.method, params, result);
        return { type: "rpc/result", id, result };
      } catch (error) {
        return rpcErrorPayload(id, error);
      }
    }
    if (message?.type === "codex/response" || message?.type === "codex/error") {
      const reply = message.type === "codex/error" ? { error: message.error } : { result: message.result };
      const source = daemonRequests.has(message.requestId) ? daemonRequests : requests;
      const params = source.answer(message.requestId, message.requestKey, () => {
        if (source === daemonRequests) return daemon.send({ id: daemonRequests.originalId(message.requestId), ...reply });
        if (!connected || !codex?.stdin.writable) throw new Error("Codex is disconnected");
        sendRaw({ id: message.requestId, ...reply });
      });
      broadcast({ type: "codex/notification", payload: { method: "serverRequest/resolved", params } });
      return { type: "ack" };
    }
    if (message?.type === "ping") return { type: "pong" };
    throw new Error("Unsupported browser bridge message");
  }

  async function handleClient(client: WebSocket, message: any) {
    const writer = clients.get(client);
    if (!writer) return;
    if (message?.type==="watch" && writer.watch(message.threadId,message.commands)) return;
    if (message?.acceptEncoding === "gzip") writer.gzip = true;
    try {
      const full = await dispatchBrowserMessage(message, client);
      const reply = lists.encode(full, message);
      const text = JSON.stringify(reply);
      if (reply !== full && reply.result.data === null) writer.stats.unchanged++;
      writer.send(text, Buffer.byteLength(reply === full ? text : JSON.stringify(full)));
    } catch (error) { writer.send(JSON.stringify(rpcErrorPayload(message?.id, error))); }
  }

  const clientConfig = {
    historyView:true,
    home: display(homeDir), defaultCwd: display(defaultCwd), reviewRoot: display(reviewRoots[0]), projectless,
    runtime: direct?.target.env.id || (win ? "windows" : "wsl"),
    ...(direct ? {transport:"codex-proxy"} : {}),
    defaults: {
      permissionMode: process.env.CODEX_WEBUI_DEFAULT_PERMISSION_MODE === "full-access" ? "full-access" : "default",
      model: process.env.CODEX_WEBUI_DEFAULT_MODEL?.trim() || "",
      effort: process.env.CODEX_WEBUI_DEFAULT_EFFORT?.trim() || "",
    },
  };
  function sendShell(req: IncomingMessage, res: ServerResponse, authenticated: boolean, overrides: object = {}) {
    const config = {...clientConfig, hasWindows:!!windows, remotes:gateway?.store.menu(), ...overrides};
    const file = resolvePublicAsset("/", publicDir);
    if (!file) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const startup = authenticated
      ? `<meta name="webui-config" content="${encodeURIComponent(JSON.stringify(config))}">`
      : passwordSetupRequired() ? '<meta name="webui-setup">' : "";
    const styles = authenticated ? '<link rel="stylesheet" href="/vendor/katex/katex.min.css"><link rel="stylesheet" href="/vendor/xterm/xterm.css">' : "";
    const html = readFileSync(file, "utf8")
      .replace("__ENTRY__", authenticated ? "/app.bundle.js" : "/auth-bootstrap.js")
      .replace("__STYLES__", styles)
      .replace(/(href|src)="(\/[^"]+)"/g, (tag, attr, path) => {
        const version = versionedAssets.has(path) && assetVersion(path);
        return version ? `${attr}="${path}?v=${version}"` : tag;
      })
      .replace("__STARTUP__", startup);
    const body = encoding(req.headers["accept-encoding"]) ? gzipIfSmaller(html) : html;
    if (typeof body !== "string") res.setHeader("Content-Encoding","gzip");
    res.writeHead(200, { "content-type": mime[".html"], "cache-control": "private, no-store", "vary":"Accept-Encoding" });
    res.end(body);
  }

  async function http(req: IncomingMessage, res: ServerResponse) {
    let url: URL;
    try { url = new URL(req.url || "/", "http://localhost"); }
    catch {
      res.writeHead(400, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
      res.end(JSON.stringify({ error: "Invalid request URL" }));
      return;
    }
    let decodedPathname = url.pathname;
    try { decodedPathname = decodeURIComponent(url.pathname); } catch {}
    const appRoute = req.method === "GET" && (decodedPathname === "/" || /^\/settings(?:\/[^/]+)?\/?$/.test(decodedPathname));
    const authenticated = agent || isAuthorizedHttpRequest(req, authSecret);
    if (appRoute || decodedPathname === "/" || decodedPathname === "/index.html") {
      const id = url.searchParams.get("runtime") || "";
      const target = authenticated && gateway?.store.get(id);
      if (target && gateway) {
        try {
          const {home, defaultCwd, reviewRoot, historyView} = await gateway.link(target).connect();
          sendShell(req, res, true, {runtime:id,home,defaultCwd,reviewRoot,projectless:false,proxyHistory:!historyView});
        } catch (error:any) {
          sendShell(req, res, true, {runtime:id,home:"/",defaultCwd:target.env.cwd || "/",reviewRoot:"/",remoteError:error.message});
        }
      } else sendShell(req, res, authenticated);
      return;
    }
    const loginAssets = new Set(["/style.css", "/favicon.svg", "/auth-bootstrap.js", "/i18n.js", "/codex-brand.js"]);
    if (url.pathname === "/api/auth/status") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
      res.end(JSON.stringify({
        setupRequired: passwordSetupRequired() && !authenticated,
        passwordRequired: browserPasswordConfigured(),
        authenticated,
      }));
      return;
    }
    if (url.pathname === "/api/auth/setup") {
      if (req.method !== "POST") {
        sendAuthError(res, 405, "Method not allowed", { allow: "POST" });
        return;
      }
      let payload: any;
      try { payload = await readJsonBody(req, 4096); }
      catch (error) {
        sendAuthError(res, 400, error instanceof Error ? error.message : "Invalid setup request");
        return;
      }
      const submittedPassword = typeof payload?.password === "string" ? payload.password : "";
      if (submittedPassword.length < 12 || submittedPassword.length > 256) {
        sendAuthError(res, 400, "Password must be between 12 and 256 characters");
        return;
      }
      if (!requestMatchesSecret(req, submittedPassword, submittedPassword)) {
        sendAuthError(res, 403, "Password setup request was rejected");
        return;
      }
      if (!passwordSetupRequired() || passwordSetupInProgress) {
        sendAuthError(res, 409, "Password setup is no longer available");
        return;
      }
      passwordSetupInProgress = true;
      try {
        const credential = createStoredPassword(submittedPassword) as StoredPassword;
        saveStoredPassword(managedPasswordPath, credential);
        managedPassword = credential;
        authSecret = storedPasswordSessionSecret(credential);
        issueBrowserSession(req, res);
      } catch (error: any) {
        if (error?.code === "EEXIST") {
          try {
            managedPassword = loadStoredPassword(managedPasswordPath);
            authSecret = storedPasswordSessionSecret(managedPassword);
          } catch { /* Keep the original exclusive-create failure as the response. */ }
          sendAuthError(res, 409, "Password setup is no longer available");
        } else {
          console.error("[codex-webui] password setup failed", error);
          sendAuthError(res, 500, "Unable to save the password");
        }
      } finally {
        passwordSetupInProgress = false;
      }
      return;
    }
    if (url.pathname === "/api/auth/login") {
      if (req.method !== "POST") {
        sendAuthError(res, 405, "Method not allowed", { allow: "POST" });
        return;
      }
      let payload: any;
      try { payload = await readJsonBody(req, 4096); }
      catch {
        sendAuthError(res, 401, "Incorrect password");
        return;
      }
      const submittedPassword = typeof payload?.password === "string" ? payload.password : "";
      if (!validBrowserPassword(req, submittedPassword)) {
        sendAuthError(res, 401, "Incorrect password");
        return;
      }
      issueBrowserSession(req, res);
      return;
    }
    if (!authenticated && !loginAssets.has(url.pathname)) {
      unauthorizedResponse(res);
      return;
    }
    // Handle this before forwarding remote requests. A preference belongs to
    // a gateway environment, independent of the lifetime of its SSH agent.
    if (!agent && url.pathname === "/api/model-preferences") {
      const runtime = url.searchParams.get("runtime") || "wsl";
      res.setHeader("content-type", "application/json");
      res.setHeader("cache-control", "no-store");
      try {
        if (req.method === "GET") return res.end(JSON.stringify(modelPreferences.read(runtime)));
        if (req.method !== "PUT") { res.writeHead(405, {allow:"GET, PUT"}); return res.end(); }
        if (req.headers["content-type"]?.split(";")[0] !== "application/json") {
          res.writeHead(415); return res.end();
        }
        const input = await readJsonBody(req, 2048).catch(() => null);
        const snapshot = modelPreferences.save(runtime, input);
        return res.end(JSON.stringify(snapshot));
      } catch (error) {
        res.writeHead(error instanceof TypeError ? 400 : 503);
        return res.end(JSON.stringify({error:"Model preferences unavailable"}));
      }
    }
    if (gateway && url.pathname === "/api/remotes") {
      res.setHeader("cache-control","no-store");
      res.setHeader("content-type","application/json; charset=utf-8");
      try { gateway.store.check(); }
      catch (error:any) { res.writeHead(503); res.end(JSON.stringify({error:error.message})); return; }
      if (req.method === "GET") res.end(JSON.stringify({servers:gateway.store.servers}));
      else if (req.method === "POST" && req.headers["content-type"]?.split(";")[0] === "application/json") {
        try { res.end(JSON.stringify(await gateway.manage(await readJsonBody(req, 8192)))); }
        catch (error:any) { res.writeHead(400); res.end(JSON.stringify({error:error.message})); }
      } else { res.writeHead(405); res.end(); }
      return;
    }
    if (url.pathname === "/api/mobile/push") {
      res.setHeader("cache-control", "no-store");
      if (!localPush) { res.writeHead(404); res.end(); return; }
      if (req.method !== "PUT" && req.method !== "DELETE") {
        res.writeHead(405, { allow: "PUT, DELETE" }); res.end(); return;
      }
      if (req.headers.origin || req.headers["content-type"]?.split(";")[0] !== "application/json") {
        res.writeHead(403); res.end(); return;
      }
      let input;
      try { input = await readJsonBody(req, 2048); }
      catch { res.writeHead(400); res.end(); return; }
      try { res.writeHead(localPush.update(req.method, input)); }
      catch { res.writeHead(503); }
      res.end();
      return;
    }
    if (!direct && gateway && url.pathname.startsWith("/api/")) {
      const target = gateway.store.get(url.searchParams.get("runtime") || "");
      if (target) {
        if (url.pathname.startsWith("/api/account") && (req.headers["x-forwarded-for"] || req.headers.forwarded || req.headers["x-real-ip"] ||
            !isLocalAccountRequest(req.socket.remoteAddress,req.headers.host,req.headers["sec-fetch-site"] as string))) {
          res.writeHead(403); res.end(); return;
        }
        return gateway.link(target).http(req,res,url);
      }
    }
    if (url.pathname === "/api/events") {
      if (req.method !== "GET") {
        res.writeHead(405, { "content-type": "application/json; charset=utf-8", allow: "GET" });
        res.end(JSON.stringify({ error: "Method not allowed" }));
        return;
      }
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
        "x-content-type-options": "nosniff",
      });
      res.flushHeaders?.();
      res.write("retry: 1000\n\n");
      const watchId=randomUUID();
      const writer=new BridgeWriter(text=>{
        if (!res.writableEnded) res.write(`data: ${text}\n\n`);
      });
      sseClients.set(watchId,{res,writer,sequence:0});
      if (!agent) res.once("close", modelPreferences.watch(clientConfig.runtime,
        message => res.write("data: " + JSON.stringify(message) + "\n\n")));
      res.write(`data: ${JSON.stringify({ type: "bridge/status", scopedEvents:true, watchId, historyView: true, status: connected ? "connected" : "connecting", requests: requestSnapshot() })}\n\n`);
      res.once("close", () => {writer.close();sseClients.delete(watchId)});
      return;
    }
    if (url.pathname === "/api/rpc" || url.pathname === "/api/codex/respond") {
      if (req.method !== "POST") {
        res.writeHead(405, { "content-type": "application/json; charset=utf-8", allow: "POST" });
        res.end(JSON.stringify({ error: "Method not allowed" }));
        return;
      }
      try {
        // A 25 MiB image selection grows by a third when encoded for Codex.
        const payload = await readJsonBody(req, url.pathname === "/api/rpc" ? 35 * 1024 * 1024 : undefined);
        if (url.pathname==="/api/rpc" && payload?.type==="watch") {
          const stream=sseClients.get(payload.watchId);
          // Concurrent HTTP requests can arrive in a different order.
          if (stream && Number.isSafeInteger(payload.sequence) && payload.sequence>stream.sequence &&
              stream.writer.watch(payload.threadId,payload.commands)) stream.sequence=payload.sequence;
          sendJSON(req,res,{type:"ack"});
          return;
        }
        const message = url.pathname === "/api/rpc"
          ? { type: "rpc", id: payload.id, method: payload.method, params: payload.params || {}, listRevision:payload.listRevision }
          : { type: payload.error ? "codex/error" : "codex/response", requestId: payload.requestId, requestKey: payload.requestKey, result: payload.result, error: payload.error };
        const reply = await dispatchBrowserMessage(message);
        sendJSON(req, res, lists.encode(reply, message));
      } catch (error) {
        res.writeHead(400, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
        res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
      }
      return;
    }
    if (url.pathname === "/api/health") {
      sendJSON(req, res, { ok: true, codex: connected, transport:clientConfig.transport, version: "0.2.0", apns: agent ? process.env.CODEX_WEBUI_NOTIFY === "true" : !!apns });
      return;
    }
    if (url.pathname === "/api/config") {
      sendJSON(req, res, clientConfig);
      return;
    }
    if (files && !["/api/account","/api/account/avatar","/api/review/patch"].includes(url.pathname))
      return files.http(req,res,url);
    if (url.pathname === "/api/workspace/context") {
      try {
        const context = readWorkspaceContext(mounted(url.searchParams.get("cwd")), win?.accessRoots() ?? browseRoots);
        sendJSON(req, res, {...context, cwd: display(context.cwd)});
      } catch (error) {
        res.writeHead(400, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
        res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
      }
      return;
    }
    if (url.pathname === "/api/files/search") {
      try {
        const cwd = mounted(url.searchParams.get("cwd"));
        const query = url.searchParams.get("query") || "";
        const items = await searchWorkspaceFiles(cwd, query, { allowedRoots: win?.accessRoots() ?? browseRoots, limit: 30 });
        sendJSON(req, res, { cwd: display(cwd), query, items });
      } catch (error) {
        res.writeHead(400, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
        res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
      }
      return;
    }
    if (url.pathname === "/api/files/upload") {
      const reply = (status: number, payload: object) => {
        res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", allow: "POST" });
        res.end(JSON.stringify(payload));
      };
      if (req.method !== "POST") return reply(405, { error: "Method not allowed" });
      if (req.headers["content-type"] !== "application/octet-stream") {
        return reply(415, { error: "Expected a binary file upload" });
      }
      const maxBytes = 25 * 1024 * 1024;
      const name = basename((url.searchParams.get("name") || "").replaceAll("\\", "/"))
        .replace(/[\u0000-\u001f\u007f]/g, "_");
      if (!name || name === "." || name === ".." || Buffer.byteLength(name) > 255) {
        return reply(400, { error: "Invalid file name" });
      }
      if (Number(req.headers["content-length"]) > maxBytes) {
        req.resume();
        return reply(413, { error: "Files must be 25 MB or smaller" });
      }
      let directory: string | undefined;
      try {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of req.iterator({ destroyOnReturn: false })) {
          size += chunk.length;
          if (size > maxBytes) {
            req.resume();
            return reply(413, { error: "Files must be 25 MB or smaller" });
          }
          chunks.push(chunk);
        }
        const root = win ? join(defaultCwd, ".codex-webui-uploads") : join(appRoot, "tmp");
        await mkdir(root, { recursive: true, mode: 0o700 });
        if (!(await lstat(root)).isDirectory()) throw new Error("Upload directory is unavailable");
        directory = await mkdtemp(join(root, "attachment-"));
        const path = join(directory, name);
        await writeFile(path, Buffer.concat(chunks, size), { flag: "wx", mode: 0o600 });
        reply(201, { path: display(path) });
      } catch {
        if (directory) await rm(directory, { recursive: true, force: true }).catch(() => {});
        reply(500, { error: "Could not save the attachment" });
      }
      return;
    }
    if (url.pathname === "/api/files/download" || url.pathname === "/api/files/preview-asset") {
      if (req.method !== "GET") {
        res.writeHead(405, { "content-type": "application/json; charset=utf-8", allow: "GET", "cache-control": "no-store" });
        res.end(JSON.stringify({ error: "Method not allowed" }));
        return;
      }
      try {
        const options = {
          cwd: mounted(url.searchParams.get("cwd")),
          home: homeDir,
          allowedRoots: win?.accessRoots() ?? fileRoots,
        };
        const entry = win ? mountedFile(url.searchParams.get("path")) : url.searchParams.get("path");
        const file = url.pathname === "/api/files/preview-asset"
          ? resolvePreviewAsset(entry, url.searchParams.get("asset"), options)
          : resolveLocalFile(entry, options);
        if (/^\.env(?:\.|$)|\.p8$/i.test(file.filename) || file.path === apns?.config.file) {
          throw new Error("File unavailable");
        }
        res.writeHead(200, {
          "content-type": "application/octet-stream",
          "content-length": String(file.size),
          "content-disposition": `attachment; filename="download"; filename*=UTF-8''${encodeContentDispositionFilename(file.filename)}`,
          "cache-control": "no-store",
          "cross-origin-resource-policy": "same-origin",
          "x-content-type-options": "nosniff",
        });
        const stream = createReadStream(file.path);
        stream.on("error", () => res.destroy());
        req.on("aborted", () => stream.destroy());
        stream.pipe(res);
      } catch {
        res.writeHead(404, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
        res.end(JSON.stringify({ error: "File unavailable" }));
      }
      return;
    }
    if (url.pathname === "/api/images/local") {
      if (req.method !== "GET") {
        res.writeHead(405, { "content-type": "application/json; charset=utf-8", allow: "GET", "cache-control": "no-store" });
        res.end(JSON.stringify({ error: "Method not allowed" }));
        return;
      }
      try {
        // Unlike the download resolver, the image resolver expects a decoded path.
        const image = resolveLocalImage(win ? decodeURIComponent(mountedFile(url.searchParams.get("path"))) : url.searchParams.get("path"), {
          cwd: mounted(url.searchParams.get("cwd")),
          home: homeDir,
          allowedRoots: win?.accessRoots() ?? imageRoots,
        });
        res.writeHead(200, {
          "content-type": image.contentType,
          "content-length": String(image.size),
          "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(image.filename)}`,
          "cache-control": "private, max-age=60",
          "cross-origin-resource-policy": "same-origin",
          "x-content-type-options": "nosniff",
        });
        res.end(readFileSync(image.path));
      } catch {
        res.writeHead(404, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
        res.end(JSON.stringify({ error: "Image unavailable" }));
      }
      return;
    }
    if (url.pathname === "/api/account" || url.pathname === "/api/account/avatar") {
      const proxied = Boolean(req.headers["x-forwarded-for"] || req.headers.forwarded || req.headers["x-real-ip"]);
      if (!agent && (proxied || !isLocalAccountRequest(req.socket.remoteAddress, req.headers.host, req.headers["sec-fetch-site"] as string | undefined))) {
        res.writeHead(403, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
        res.end(JSON.stringify({ error: "Account identity is available only on localhost" }));
        return;
      }
      try {
        const account = await accountLoader.get(url.searchParams.get("refresh") === "1");
        if (url.pathname === "/api/account") {
          res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
          res.end(JSON.stringify(toPublicAccountIdentity(account)));
          return;
        }
        if (!account.imageUrl) {
          res.writeHead(404, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
          res.end(JSON.stringify({ error: "No profile avatar" }));
          return;
        }
        const avatar = await fetchProfileAvatar(account.imageUrl);
        res.writeHead(200, {
          "content-type": avatar.contentType,
          "content-length": String(avatar.body.byteLength),
          "cache-control": "private, max-age=300",
          "x-content-type-options": "nosniff",
        });
        res.end(avatar.body);
      } catch (error) {
        console.warn("[codex-webui] account request failed:", error instanceof Error ? error.message : String(error));
        if (url.pathname === "/api/account/avatar") {
          res.writeHead(502, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
          res.end(JSON.stringify({ error: "Profile avatar unavailable" }));
          return;
        }
        sendJSON(req, res, toPublicAccountIdentity(await resolveAccountIdentity({ account: null, requiresOpenaiAuth: true })));
      }
      return;
    }
    if (url.pathname === "/api/folders") {
      if (req.method === "POST") {
        if (req.headers["content-type"]?.split(";")[0] !== "application/json") {
          return sendAuthError(res, 415, "Expected JSON");
        }
        try {
          const body = await readJsonBody(req, 8192);
          if (typeof body?.path !== "string" || !body.path || (win && body.path === "/")) {
            return sendAuthError(res, 400, "Choose a parent folder.");
          }
          const folder = createFolder(mounted(body.path), body.name, win?.accessRoots() ?? browseRoots, homeDir);
          res.writeHead(201, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
          res.end(JSON.stringify({ name: folder.name, path: display(folder.path) }));
        } catch (error: any) {
          if (error.code === "EEXIST") return sendAuthError(res, 409, "A file or folder with this name already exists.");
          if (["EACCES", "EPERM", "EROFS"].includes(error.code) || error.message === "outside allowed roots")
            return sendAuthError(res, 403, "Cannot create folders here.");
          if (error.code === "ENAMETOOLONG") return sendAuthError(res, 400, "Folder name is too long.");
          sendAuthError(res, 400, error.code ? "Could not create folder." : error.message);
        }
        return;
      }
      try {
        const workspaceRoot = url.searchParams.get("workspaceRoot");
        const allowed = win?.accessRoots() ?? browseRoots;
        const roots = workspaceRoot ? [resolveBrowsePath(mounted(workspaceRoot), win ? allowed : [...allowed, defaultCwd], homeDir)] : allowed;
        const input = url.searchParams.get("path") || workspaceRoot || "~";
        if (win && !workspaceRoot && input === "/") {
          sendJSON(req, res, {path:"/", parent:null, folders:roots.map(root=>({name:display(root), path:display(root)}))});
          return;
        }
        const path = resolveBrowsePath(win ? mounted(input) : input, roots, homeDir);
        if (!isDirectory(path)) throw new Error("Directory not found");
        const listing = listFolders(path, roots, { includeFiles: Boolean(workspaceRoot) });
        if (win) {
          listing.path = display(listing.path);
          listing.parent = listing.parent ? display(listing.parent) : workspaceRoot ? null : "/";
          for (const row of [...listing.folders, ...(listing.files || [])]) row.path = display(row.path);
        }
        sendJSON(req, res, listing);
      } catch (error) {
        res.writeHead(400, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
        res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
      }
      return;
    }
    if (url.pathname === "/api/review/patch") {
      if (req.method !== "POST") {
        res.writeHead(405, { "content-type": "application/json; charset=utf-8", allow: "POST" });
        res.end(JSON.stringify({ error: "Method not allowed" }));
        return;
      }
      let body = "";
      req.setEncoding("utf8");
      req.on("data", chunk => {
        body += chunk;
        if (body.length > 2_000_000) req.destroy(new Error("Review patch payload too large"));
      });
      req.on("end", async () => {
        let requestPayload: ReturnType<typeof parseReviewPatchRequest> | null = null;
        let operationStarted = false;
        let success = false;
        try {
          const payload = JSON.parse(body || "{}");
          requestPayload = parseReviewPatchRequest(payload);
          const stored = reviewDiffs.begin(requestPayload.threadId, requestPayload.turnId, requestPayload.action);
          operationStarted = true;
          const threadResult = await request("thread/read", { threadId: requestPayload.threadId, includeTurns: false });
          const cwd = threadResult?.thread?.cwd;
          if (typeof cwd !== "string" || !cwd) throw new Error("Thread working directory is unavailable");
          const result = files ? await files.review(cwd,stored.diff,requestPayload.action) : await applyReviewPatch({ cwd: mounted(cwd), diff: stored.diff, action: requestPayload.action }, reviewRoots);
          success = true;
          sendJSON(req, res, result);
        } catch (error) {
          res.writeHead(400, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
          res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
        } finally {
          if (operationStarted && requestPayload) reviewDiffs.finish(requestPayload.threadId, requestPayload.turnId, requestPayload.action, success);
        }
      });
      return;
    }
    if (url.pathname === "/vendor/mermaid.min.js") {
      const file = resolve(appRoot, "node_modules/mermaid/dist/mermaid.min.js");
      if (!existsSync(file)) { res.writeHead(404); res.end(); return; }
      sendAsset(req,res,file,"private, no-cache");
      return;
    }
    if (url.pathname.startsWith("/vendor/katex/")) {
      let relative;
      try { relative = decodeURIComponent(url.pathname.slice("/vendor/katex/".length)); }
      catch { res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }); res.end("Not found"); return; }
      const katexDir = resolve(appRoot, "node_modules/katex/dist");
      const file = resolveSafeRegularFile(katexDir, relative);
      if (!file) {
        res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }); res.end("Not found"); return;
      }
      sendAsset(req,res,file,"public, max-age=86400");
      return;
    }
    if (url.pathname === "/vendor/xterm/xterm.css") {
      const xtermDir = resolve(appRoot, "node_modules/@xterm/xterm/css");
      const file = resolveSafeRegularFile(xtermDir, "xterm.css");
      if (!file) {
        res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }); res.end("Not found"); return;
      }
      sendAsset(req,res,file,"public, max-age=86400");
      return;
    }
    const file = resolvePublicAsset(url.pathname, publicDir);
    if (!file) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }); res.end("Not found"); return;
    }
    const version = url.searchParams.get("v");
    const immutable = version && versionedAssets.has(url.pathname) && version === assetVersion(url.pathname);
    sendAsset(req,res,file,immutable ? "private, max-age=31536000, immutable" :
      url.pathname === "/markdown-preview.bundle.js" ? "private, no-cache" : "no-store");
  }

  const sseKeepalive = setInterval(() => {
    for (const {res} of sseClients.values()) if (!res.writableEnded) res.write(": keepalive\n\n");
  }, 25_000);
  sseKeepalive.unref();

  const wss = new WebSocketServer({ noServer: true });
  const terminalWss = new WebSocketServer({ noServer: true });
  function upgrade(req: IncomingMessage, socket: import("node:stream").Duplex, head: Buffer) {
    let pathname = "";
    try { pathname = new URL(req.url || "/", "http://localhost").pathname; }
    catch { socket.destroy(); return; }
    if ((pathname !== "/ws" && pathname !== "/terminal") || (!agent && !isAuthorizedHttpRequest(req, authSecret))) {
      const body = JSON.stringify({ error: "Authentication required" });
      socket.end([
        "HTTP/1.1 401 Unauthorized",
        "Connection: close",
        'WWW-Authenticate: Basic realm="Codex WebUI", charset="UTF-8"',
        "Content-Type: application/json; charset=utf-8",
        `Content-Length: ${Buffer.byteLength(body)}`,
        "X-Content-Type-Options: nosniff",
        "",
        body,
      ].join("\r\n"));
      return;
    }
    const url = new URL(req.url || "/", "http://localhost");
    const remote = gateway?.store.get(url.searchParams.get("runtime") || "");
    if (!direct && remote && gateway) { void gateway.upgrade(remote,req,socket,head,url); return; }
    const target = pathname === "/terminal" ? terminalWss : wss;
    target.handleUpgrade(req, socket, head, client => target.emit("connection", client, req));
  }
  wss.on("connection", (client) => {
    const writer = new BridgeWriter(data => {
      if (client.readyState === WebSocket.OPEN) client.send(data);
    });
    clients.set(client,writer);
    if (!agent) client.once("close", modelPreferences.watch(clientConfig.runtime,
      message => writer.send(JSON.stringify(message))));
    writer.send(JSON.stringify({ type: "bridge/status", traffic:true, scopedEvents:true, historyView: true, status: connected ? "connected" : "connecting", requests: requestSnapshot() }));
    client.on("message", (raw) => {
      try { handleClient(client, JSON.parse(String(raw))); }
      catch (error) { writer.send(JSON.stringify({ type: "rpc/error", error: String(error) })); }
    });
    client.on("close", () => { writer.close(); clients.delete(client); voice.disconnect(client); });
  });
  terminalWss.on("connection", (client, req) => {
    let terminal: ReturnType<typeof createTerminalSession> | null = null;
    try {
      const url = new URL(req.url || "/terminal", "http://localhost");
      const output = new TerminalWriter(url.searchParams.get("encoding") === "gzip", data => {
        if (client.readyState === WebSocket.OPEN) client.send(data);
      });
      const requested = url.searchParams.get("cwd");
      const cwd = files ? files.path(requested) : win ? resolveBrowsePath(mounted(requested), win.accessRoots(), homeDir)
        : resolveTerminalCwd(requested, browseRoots, defaultCwd);
      terminal = (files ? files.terminal : agent ? remoteTerminal : createTerminalSession)({
        cwd, windowsShell: win?.shell,
        cols: 100,
        rows: 24,
        onData: data => output.push(data),
        onExit: event => {
          output.flush();
          if (client.readyState === WebSocket.OPEN) {
            client.send(`\r\n[Process exited ${event.exitCode}]\r\n`);
            client.close(1000, "Terminal exited");
          }
        },
      });
      terminalSessions.set(client, terminal);
    } catch (error) {
      console.error("[codex-webui] terminal failed", error);
      client.close(1011, "Terminal unavailable");
      return;
    }
    client.on("message", (raw, isBinary) => {
      if (!terminal || raw.byteLength > 1_000_000) return;
      if (isBinary) {
        terminal.write(Buffer.from(raw as Buffer).toString("utf8"));
        return;
      }
      try {
        const resize = normalizeTerminalResize(JSON.parse(String(raw)));
        if (resize) terminal.resize(resize.cols, resize.rows);
      } catch { /* Terminal input is sent as binary; ignore malformed control frames. */ }
    });
    client.on("close", () => {
      terminalSessions.delete(client);
      terminal?.kill();
      terminal = null;
    });
    client.on("error", () => client.close());
  });

  function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    router.close();
    connected = false;
    if (restartTimer) clearTimeout(restartTimer);
    restartTimer = null;
    clearInterval(sseKeepalive);
    for (const item of pending.values()) item.reject(new Error("Codex WebUI is shutting down"));
    pending.clear();
    for (const client of clients.keys()) client.terminate();
    clients.clear();
    for (const {res} of sseClients.values()) res.end();
    sseClients.clear();
    historyView.reset();
    wss.close();
    for (const [client, terminal] of terminalSessions) { terminal.kill(); client.terminate(); }
    terminalSessions.clear();
    terminalWss.close();
    terminateCodex();
  }
  return { http, upgrade, startCodex, shutdown, terminateCodex, clientConfig,
    async connect(){await daemon.ready();return clientConfig}, busy: () => activeTurns.size > 0, running: () => !!codex };
}

if (agent) {
  runAgent(createBackend(null));
} else await startGateway();

async function startGateway() {
  const local = createBackend(null);
  const nativeWindows = windows && createBackend(windows);
  function selectBackend(req: IncomingMessage) {
    try {
      const url = new URL(req.url || "/", "http://localhost");
      // Existing native HTML viewers forward path and cwd but drop runtime.
      const tagged = url.pathname === "/api/files/preview-asset" || url.pathname === "/api/files/download"
        ? url.searchParams.get("cwd")?.match(/^webui:(r[0-9a-f]{20}):(.*)$/) : null;
      if (tagged) {
        if (url.searchParams.has("runtime") && url.searchParams.get("runtime") !== tagged[1]) return null;
        url.searchParams.set("runtime",tagged[1]);
        url.searchParams.set("cwd",tagged[2]);
        req.url = url.pathname + url.search;
      }
      const runtime = url.searchParams.get("runtime");
      if (runtime && gateway?.store.get(runtime)) return local;
      if (runtime && /^r[0-9a-f]{20}$/.test(runtime) && url.pathname === "/") return local;
      // Existing iOS viewers retain only path and cwd for HTML subresources.
      // Recover drive paths on these read-only requests only.
      if (!runtime && nativeWindows && ["/api/files/download", "/api/files/preview-asset", "/api/images/local"].includes(url.pathname)) {
        if (["cwd","path"].some(key => {
          const input = url.searchParams.get(key);
          if (!input) return false;
          try { mountPath(decodeURIComponent(input)); return true; } catch { return false; }
        })) return nativeWindows;
      }
      if (runtime === "windows") return nativeWindows;
      if (!runtime || runtime === "wsl") return local;
    } catch {}
    return null;
  }
  const server = createServer((req, res) => {
    const backend = selectBackend(req);
    if (!backend) { res.writeHead(400); res.end("Invalid or unavailable runtime"); return; }
    return backend.http(req, res);
  });
  server.on("upgrade", (req, socket, head) => {
    const backend = selectBackend(req);
    if (!backend) { socket.destroy(); return; }
    backend.upgrade(req, socket, head);
  });

  const frontendBuild = await Bun.build({
    entrypoints: [resolve(publicDir, "app.js"), resolve(publicDir, "markdown-preview.js")],
    outdir: publicDir,
    naming: "[name].bundle.js",
    target: "browser",
    minify: false,
  });
  if (!frontendBuild.success) throw new Error(`Frontend build failed: ${frontendBuild.logs.join("\n")}`);

  local.startCodex();
  nativeWindows?.startCodex();
  server.listen(port, host, () => {
    console.log(`Codex WebUI listening on http://${host}:${port}`);
    if (passwordSetupRequired()) console.warn(`[codex-webui] LAN password setup is required; the first LAN visitor will create it in ${managedPasswordPath}`);
    if (!localhostOnly) {
      const addresses = Object.values(networkInterfaces()).flat().filter((entry): entry is NonNullable<typeof entry> => !!entry && entry.family === "IPv4" && !entry.internal);
      for (const entry of addresses) console.log(`LAN: http://${entry.address}:${port} (authentication required)`);
    }
  });

  function shutdown() {
    gateway?.shutdown();
    local.shutdown();
    nativeWindows?.shutdown();
    server.closeAllConnections?.();
    server.close(() => {
      const check = setInterval(() => {
        if (!local.running() && !nativeWindows?.running()) process.exit(0);
      }, 50);
      check.unref();
    });
    setTimeout(() => {
      local.terminateCodex("SIGKILL");
      nativeWindows?.terminateCodex("SIGKILL");
      process.exit(0);
    }, 5000).unref();
  }
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
