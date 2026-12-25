import { historyAction } from "./thread-history";
import { randomUUID } from "node:crypto";
import { bridgeErrorCode, THREAD_ACTIVE_WRITER, THREAD_NOT_FOUND } from "./public/bridge-errors.js";
import type { DaemonClient } from "./daemon-client";

type Rpc = (method: string, params: any) => Promise<any>;

// The native queue has no per-item model settings. Set the owner's future
// turn defaults before enqueueing, without changing the running turn.
async function enqueue(request: Rpc, params: any) {
  const { serviceTier, model, effort, ...submission } = params;
  if (serviceTier !== undefined || model !== undefined || effort !== undefined) {
    if (serviceTier != null && serviceTier !== "priority") throw new Error("Invalid queue speed");
    const settings: any = { threadId: params.threadId };
    if (serviceTier !== undefined) settings.serviceTier = serviceTier;
    if (model) settings.model = model;
    if (effort) settings.effort = effort;
    await request("thread/settings/update", settings);
  }
  return request("thread/queue/add", submission);
}

type Daemon = Pick<DaemonClient, "request" | "onMessage" | "onDisconnect" | "close">;
type Route = {
  status?: { type: string };
  subscribed: boolean;
  voice?: boolean;
  joining?: Promise<any>;
  idle?: ReturnType<typeof setTimeout>;
  deferred?: any[];
  messages: Set<string>;
  turns: Set<string>;
};

const readMethods = new Set(["thread/read", "thread/turns/list", "thread/queue/list"]);
const routedMethods = new Set([
  ...readMethods, "thread/revert", "thread/queue/add", "thread/backgroundTerminals/list", "thread/name/set", "thread/compact/start",
  "thread/queue/delete", "thread/queue/start", "turn/start", "turn/interrupt", "turn/steer",
]);

// The private stdio child owns new threads. Only join the shared daemon when
// its loaded list confirms it already has the conflicting thread.
export class ThreadRouter {
  private routes = new Map<string, Route>();
  private activeReaders = new Map<string, { external: boolean; until: number }>();
  private timer?: ReturnType<typeof setTimeout>;
  private delay = 1000;
  private stopped = false;

  constructor(private local: Rpc, private daemon: Daemon, private emit: (message: any, notify: boolean) => void,
              disconnect: () => void, private direct = false) {
    daemon.onMessage = message => this.event(message);
    daemon.onDisconnect = () => {
      for (const [id, route] of this.routes) {
        if (!route.turns.size && !route.messages.size && route.status?.type === "idle") this.forget(id, route);
        clearTimeout(route.idle);
        route.subscribed = false;
        route.deferred = undefined;
      }
      disconnect();
      this.retry();
    };
  }

  owns(id: string) { return this.routes.has(id); }

  // Hold a shared subscription for the lifetime of its voice call, even
  // between turns. Never retry realtime operations on a different writer.
  voiceTarget(id: string) {
    const route = this.routes.get(id);
    if (!route) return {shared:false, request:this.local, release:() => {}};
    if (!route.subscribed) throw Error("Codex daemon disconnected");
    clearTimeout(route.idle);
    route.voice = true;
    return {
      shared:true, request:(method: string, params: any) => this.daemon.request(method, params),
      release:() => {
        route.voice = false;
        if (this.routes.get(id) === route && route.subscribed) this.releaseWhenIdle(id, route);
      },
    };
  }

  // The recency index alone misses long-running tasks. Enumerate loaded IDs
  // without resuming any thread, then ask for metadata only for missing IDs.
  private recentPage?: { until: number; value: Promise<any> };
  recent() {
    if (this.recentPage && this.recentPage.until > Date.now()) return this.recentPage.value;
    const value = this.readRecent();
    this.recentPage = { until: Date.now() + 3000, value };
    value.catch(() => { if (this.recentPage?.value === value) this.recentPage = undefined; });
    return value;
  }

  private async readRecent() {
    const loaded = async (request: Rpc) => {
      const ids: string[] = [];
      let cursor;
      do {
        const page = await request("thread/loaded/list", { limit: 100, cursor });
        ids.push(...page.data);
        cursor = page.nextCursor;
      } while (cursor);
      return ids;
    };
    const params = { limit: 50, sortKey: "recency_at", sortDirection: "desc", useStateDbOnly: true };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const optional = this.direct ? Promise.resolve([]) : Promise.race([
      loaded((method, args) => this.daemon.request(method, args)).catch(() => []),
      new Promise<string[]>(resolve => { timer = setTimeout(() => resolve([]), 900); }),
    ]).finally(() => clearTimeout(timer));
    const [page, local, shared] = await Promise.all([
      this.request("thread/list", params), loaded(this.local).catch(() => []), optional,
    ]);
    const missing = new Set([...local, ...shared, ...this.routes.keys()]);
    for (const thread of page.data) missing.delete(thread.id);
    const ids = [...missing], extra = [];
    for (let i = 0; i < ids.length; i += 100) {
      const more = await this.request("thread/list", {
        ...params, includedThreadIds: ids.slice(i, i + 100), limit: 100,
      });
      for (const thread of more.data)
        if ((thread.sidebarStatus ?? thread.status)?.type === "active") extra.push(thread);
    }
    return { data: [...page.data, ...extra], nextCursor: page.nextCursor };
  }

  // Read the writer's full in-memory turn, including tools that have not yet
  // been flushed to the rollout. This must never resume or subscribe a thread.
  async activeSnapshot(threadId: string) {
    const reader = this.activeReaders.get(threadId);
    if (!reader || reader.until <= Date.now() || this.owns(threadId)) return null;
    const params = { threadId, limit: 1, sortDirection: "desc", itemsView: "full" };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const page = await Promise.race([
        reader.external ? this.daemon.request("thread/turns/list", params) : this.local("thread/turns/list", params),
        new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 800); }),
      ]);
      const turn = page?.data?.[0];
      return turn?.status === "inProgress" && Array.isArray(turn.items) ? turn : null;
    } catch { return null; }
    finally { clearTimeout(timer); }
  }

  forgetQueued(id: string, clientId: string) {
    const route = this.routes.get(id);
    if (route?.messages.delete(clientId)) this.releaseWhenIdle(id, route);
  }

  private forget(id: string, route: Route) {
    clearTimeout(route.idle);
    if (this.routes.get(id) === route) this.routes.delete(id);
  }

  // An idle WebUI subscription must not keep the daemon's writer alive forever.
  private releaseWhenIdle(id: string, route: Route) {
    clearTimeout(route.idle);
    if (route.voice || route.status?.type !== "idle" || route.turns.size || route.messages.size) return;
    route.idle = setTimeout(() => {
      if (!route.subscribed || this.routes.get(id) !== route) return;
      this.forget(id, route);
      void this.daemon.request("thread/unsubscribe", { threadId: id }).catch(() => {});
    }, 60000);
    route.idle.unref();
  }

  private retry() {
    if (this.stopped || this.timer || !this.routes.size) return;
    this.timer = setTimeout(async () => {
      this.timer = undefined;
      const results = await Promise.allSettled([...this.routes].map(([id, route]) =>
        route.subscribed ? null : this.join(id, route)));
      if (results.some(r => r.status === "rejected")) {
        this.delay = Math.min(30000, this.delay * 2);
        this.retry();
      } else this.delay = 1000;
    }, this.delay);
    this.timer.unref();
  }

  private async loaded(threadId: string) {
    let cursor;
    do {
      const page = await this.daemon.request("thread/loaded/list", { cursor, limit: 100 });
      if (page.data.includes(threadId)) return true;
      cursor = page.nextCursor;
    } while (cursor);
    return false;
  }

  private event(message: any, replay = false) {
    const { method, params: p = {} } = message;
    const id = p.threadId ?? p.thread?.id;
    const route = this.routes.get(id);
    if (!route) {
      // The direct connection is also our only source of account and list updates.
      if (this.direct && (/^(account|project)\//.test(method) ||
          ["thread/name/updated","thread/status/changed","thread/project/updated",
           "thread/closed","thread/deleted","thread/reverted","thread/compacted"].includes(method)))
        this.emit(message, false);
      // External work has no WebUI owner. Relay only sidebar hints from
      // events the native connection already receives, without joining it.
      else if (this.direct && id && !p.thread?.ephemeral) {
        if (method==="turn/started" || method==="turn/completed")
          this.emit({method:"thread/status/changed",params:{threadId:id,status:{type:method==="turn/started"?"active":"idle"}}},false);
        else if (method==="thread/started" || (method==="item/completed" && ["userMessage","agentMessage"].includes(p.item?.type)))
          this.emit({method:"webui/threadActivity",params:{threadId:id}},false);
      }
      return;
    }
    // Replayed approvals can arrive before the queue history that identifies
    // their originating client. Resolve ownership before delivering them.
    if (!replay && route.deferred) {
      route.deferred.push(message);
      return;
    }
    const turnId = p.turnId ?? p.turn?.id;
    if (method === "thread/status/changed") route.status = p.status;
    if (method === "turn/started") route.status = { type: "active" };
    // A queue submission gets a turn id only when the daemon drains it.
    const user = p.item?.type === "userMessage" ? p.item : p.turn?.items?.find((i: any) => i.type === "userMessage");
    if (turnId && user?.clientId && route.messages.delete(user.clientId)) route.turns.add(turnId);
    const notify = route.turns.has(turnId);
    if (method === "turn/completed") {
      route.status = { type: "idle" };
      route.turns.delete(turnId);
    }
    if (method === "thread/closed") this.forget(id, route);
    else if (method === "thread/status/changed" || method === "turn/completed" || method === "turn/started")
      this.releaseWhenIdle(id, route);
    this.emit(message, notify);
  }

  private async recover(threadId: string, route: Route) {
    if (!route.turns.size && !route.messages.size) return;
    const page = await this.daemon.request("thread/turns/list", {
      threadId, limit: 20, itemsView: "full", sortDirection: "desc",
    });
    for (const turn of page.data.reverse()) {
      const user = turn.items?.find((i: any) => i.type === "userMessage");
      if (user?.clientId && route.messages.delete(user.clientId)) route.turns.add(turn.id);
      if (!route.turns.has(turn.id)) continue;
      for (const item of turn.items || []) {
        if (item.type === "agentMessage") this.event({ method: "item/completed", params: { threadId, turnId: turn.id, item } }, true);
      }
      if (["completed", "interrupted", "failed"].includes(turn.status))
        this.event({ method: "turn/completed", params: { threadId, turn } }, true);
    }
  }

  private join(threadId: string, route: Route, resumeUnloaded = false) {
    if (route.joining) return route.joining;
    clearTimeout(route.idle);
    route.joining = (async () => {
      if (!resumeUnloaded && !await this.loaded(threadId)) {
        await this.recover(threadId, route);
        this.forget(threadId, route);
        return null;
      }
      const restoring = !route.subscribed && (route.turns.size || route.messages.size);
      if (restoring) route.deferred = [];
      const result = await this.daemon.request("thread/resume", { threadId, excludeTurns: true });
      if (result.thread?.id !== threadId || result.thread.canAcceptDirectInput === false)
        throw new Error("Codex daemon cannot accept input for this thread");
      if (restoring) await this.recover(threadId, route);
      route.status = result.thread.status;
      route.subscribed = true;
      this.releaseWhenIdle(threadId, route);
      return result;
    })().finally(() => {
      route.joining = undefined;
      const deferred = route.deferred;
      route.deferred = undefined;
      for (const message of deferred || []) this.event(message);
    });
    return route.joining;
  }

  private track(id:string, status?:Route["status"]) {
    const route: Route = { subscribed:!!status, status, messages:new Set(), turns:new Set() };
    this.routes.set(id, route);
    this.releaseWhenIdle(id,route);
    return route;
  }

  private async resume(params: any) {
    const id = params.threadId;
    if (this.direct) {
      const route = this.routes.get(id) ?? this.track(id);
      try { return await this.join(id, route, true); }
      catch (error) {
        if (!route.subscribed && !route.messages.size && !route.turns.size) this.forget(id,route);
        throw error;
      }
    }
    const current = this.routes.get(id);
    if (current) {
      try {
        const joined = await this.join(id, current);
        if (joined) return joined;
      } catch {
        // A stopped daemon may have dropped its lock. Only retry the resume.
        const result = await this.local("thread/resume", params);
        this.forget(id, current);
        return result;
      }
    }
    try { return await this.local("thread/resume", params); }
    catch (error) {
      if (bridgeErrorCode(error) !== THREAD_ACTIVE_WRITER || process.platform === "win32" ||
          process.env.CODEX_WEBUI_DAEMON === "false") throw error;
      let route = this.routes.get(id);
      if (!route) {
        route = { subscribed: false, messages: new Set(), turns: new Set() };
        this.routes.set(id, route);
      }
      try {
        const joined = await this.join(id, route);
        if (joined) return joined;
      } catch {
        if (this.routes.get(id) === route && !route.subscribed) this.routes.delete(id);
      }
      // The previous writer might have released the lock during discovery.
      return this.local("thread/resume", params);
    }
  }

  private async remote(route: Route, method: string, params: any) {
    if (method === "turn/steer") route.messages.delete(params.clientUserMessageId);
    if (method === "turn/start") {
      clearTimeout(route.idle);
      const { thread } = await this.daemon.request("thread/read", { threadId: params.threadId, includeTurns: false });
      route.status = thread.status;
    }
    const submission = method === "turn/start" || method === "thread/queue/add";
    if (submission) {
      const clientUserMessageId = params.clientUserMessageId || randomUUID();
      if (method === "turn/start" && route.status?.type === "active") {
        method = "thread/queue/add";
        params = { threadId: params.threadId, input: params.input, serviceTier: params.serviceTier, model: params.model, effort: params.effort };
      }
      params = { ...params, clientUserMessageId };
      clearTimeout(route.idle);
      route.messages.add(clientUserMessageId);
    }
    try {
      const result = method === "thread/queue/add"
        ? await enqueue((method, params) => this.daemon.request(method, params), params)
        : await this.daemon.request(method, params);
      if (method === "turn/start" && result.turn?.id && route.messages.delete(params.clientUserMessageId))
        route.turns.add(result.turn.id);
      if (method === "thread/read") route.status = result.thread.status;
      return result;
    } catch (error) {
      // Unknown delivery after a transport failure. Never replay a write.
      if (submission && !/timed out|exited/i.test(String(error))) {
        route.messages.delete(params.clientUserMessageId);
        this.releaseWhenIdle(params.threadId, route);
      }
      throw error;
    }
  }

  // Only sample activity for the current page. A sidebar poll must never
  // subscribe, acquire a writer lock or turn external events into push alerts.
  private async sidebarActivity(threads: any[]) {
    const ids = threads.filter(t => t.status?.type === "notLoaded" && !this.routes.has(t.id))
      .map(t => t.id).slice(0, 100);
    if (!ids.length) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const page = await Promise.race([
        this.daemon.request("thread/list", { includedThreadIds: ids, useStateDbOnly: true, limit: ids.length }),
        new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 500); }),
      ]);
      const active = new Map<string, any>();
      for (const t of page?.data || []) if (t.status?.type === "active") active.set(t.id, t.status);
      for (const t of threads) {
        if (t.status?.type === "notLoaded" && !this.routes.has(t.id) && active.has(t.id))
          t.sidebarStatus = active.get(t.id);
      }
    } catch { /* The shared daemon is optional. Keep the local list available. */ }
    finally { clearTimeout(timer); }
  }

  private reverting = new Set<string>();

  request: Rpc = async (method, params) => {
    const id = params.threadId;
    if (this.reverting.has(id) && !readMethods.has(method))
      throw new Error("History update in progress.");
    if (["host/thread/revert", "host/thread/revertPreview", "host/thread/forkAt"].includes(method)) {
      const revert = method === "host/thread/revert";
      if (revert) this.reverting.add(id);
      try {
        const result = await historyAction(this.dispatch, method, params);
        if (method !== "host/thread/revertPreview") this.recentPage = undefined;
        return result;
      } finally {
        if (revert) this.reverting.delete(id);
      }
    }
    return this.dispatch(method, params);
  };

  private dispatch: Rpc = async (method, params) => {
    const id = params.threadId;
    if (method === "thread/resume" && typeof id === "string" && id &&
        params.excludeTurns === true && Object.keys(params).every(k => k === "threadId" || k === "excludeTurns"))
      return this.resume(params);
    // Direct mode has exactly one writer. Never fall back to a private
    // stdio child and never retry a submission after an ambiguous failure.
    if (this.direct) {
      if (method === "thread/resume") throw new Error("Unsupported resume options");
      if (id && routedMethods.has(method) && !readMethods.has(method)) {
        if (!this.routes.get(id)?.subscribed) await this.resume({threadId:id,excludeTurns:true});
        const route = this.routes.get(id);
        if (!route?.subscribed) throw new Error("Codex daemon disconnected");
        return this.remote(route, method, params);
      }
      const result = await this.daemon.request(method, params);
      if (["thread/start","thread/fork"].includes(method) && result.thread?.id && !this.routes.has(result.thread.id))
        this.track(result.thread.id, result.thread.status || {type:"idle"});
      return result;
    }
    if (id && routedMethods.has(method)) {
      const route = this.routes.get(id);
      const submitting = method === "turn/start" || method === "thread/queue/add";
      if (route) {
        if (route.subscribed) return this.remote(route, method, params);
        // History is readable from disk while the shared socket reconnects.
        if (readMethods.has(method)) return this.local(method, params);
        if (submitting) await this.resume({ threadId: id, excludeTurns: true });
        else await this.join(id, route);
        if (this.routes.get(id) === route) return this.remote(route, method, params);
      }
      if (submitting) {
        try {
          if (method === "thread/queue/add") return await enqueue(this.local, params);
          return await this.local(method, params);
        }
        catch (error) {
          if (![THREAD_NOT_FOUND, THREAD_ACTIVE_WRITER].includes(bridgeErrorCode(error))) throw error;
          await this.resume({ threadId: id, excludeTurns: true });
          const owner = this.routes.get(id);
          if (owner) return this.remote(owner, method, params);
        }
      }
    }
    const result = method === "thread/queue/add" ? await enqueue(this.local, params) : await this.local(method, params);
    if (method === "thread/list") {
      if (!params.archived && !params.ancestorThreadId) await this.sidebarActivity(result.data || []);
      const now = Date.now();
      for (const [key, reader] of this.activeReaders) if (reader.until <= now) this.activeReaders.delete(key);
      for (const thread of result.data || []) {
        const route = this.routes.get(thread.id);
        const external = thread.sidebarStatus?.type === "active";
        if (!route && (external || thread.status?.type === "active"))
          this.activeReaders.set(thread.id, { external, until: now + 15000 });
        else this.activeReaders.delete(thread.id);
        if (route?.subscribed && route.status) {
          thread.status = route.status;
          thread.canAcceptDirectInput = true;
        }
      }
    }
    return result;
  };

  close() {
    this.stopped = true;
    clearTimeout(this.timer);
    for (const route of this.routes.values()) clearTimeout(route.idle);
    this.daemon.close();
  }
}
