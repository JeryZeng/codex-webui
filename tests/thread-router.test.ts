import { expect, test } from "bun:test";
import { DaemonRequests, PendingRequests } from "../pending-requests";
import { ThreadRouter } from "../thread-router";
import { steerQueued } from "../queued-message";

const resume = { threadId: "t", excludeTurns: true };
const input = { threadId: "t", input: [{ type: "text", text: "hello" }], clientUserMessageId: "web" };
const locked = () => { throw new Error("thread t already has an active writer"); };

function fixture(direct=false) {
  const events: string[] = [], notifications: string[] = [], calls: string[] = [];
  const state = {
    loaded: true, busy: false, disconnected: 0, history: [] as any[],
    local: (_method: string, _params: any): any => locked(),
    handler: (_method: string, _params: any): any => undefined,
  };
  const daemon = {
    onMessage: (_msg: any) => {}, onDisconnect: () => {}, close() {},
    async request(method: string, params: any) {
      calls.push(method);
      const result = state.handler(method, params);
      if (result) return result;
      if (method === "thread/loaded/list") return { data: state.loaded ? ["t"] : [] };
      if (method === "thread/resume" || method === "thread/read")
        return { thread: { id: "t", status: { type: state.busy ? "active" : "idle" }, canAcceptDirectInput: true } };
      if (method === "thread/turns/list") return { data: [...state.history] };
      if (method === "thread/queue/add") return { queuedSubmission: { id: "queued", ...params } };
      if (method === "turn/start") return { turn: { id: "direct" } };
      throw new Error("Unexpected daemon RPC " + method);
    },
  };
  const router = new ThreadRouter(async (method, params) => state.local(method, params), daemon, (event, notify) => {
    events.push(event.method);
    if (notify) notifications.push(event.method);
  }, () => { state.disconnected++; }, direct);
  const send = (method: string, params: any) => daemon.onMessage({ method, params: { threadId: "t", ...params } });
  return { router, state, daemon, events, notifications, calls, send };
}

test("local success, unrelated errors and path overrides do not attach to a daemon", async () => {
  const { router, state, calls } = fixture();
  state.local = () => ({ local: true });
  expect(await router.request("thread/resume", resume)).toEqual({ local: true });
  state.local = () => { throw new Error("unavailable"); };
  await expect(router.request("thread/resume", resume)).rejects.toThrow("unavailable");
  state.local = locked;
  await expect(router.request("thread/resume", { ...resume, path: "other" })).rejects.toThrow("writer");
  expect(calls).toEqual([]);
  router.close();
});

test("a standalone CLI keeps its lock and a released lock can be reacquired locally", async () => {
  const { router, state, calls } = fixture();
  state.loaded = false;
  await expect(router.request("thread/resume", resume)).rejects.toThrow("writer");
  expect(router.owns("t")).toBe(false);
  let tries = 0;
  state.local = () => ++tries === 1 ? locked() : { acquired: true };
  expect(await router.request("thread/resume", resume)).toEqual({ acquired: true });
  expect(calls).toEqual(["thread/loaded/list", "thread/loaded/list"]);
  router.close();
});

test("stale sends attach once, only WebUI turns notify, and sidebar follows the writer", async () => {
  const { router, state, calls, events, notifications, send } = fixture();
  state.local = method => {
    if (method === "turn/start") throw new Error("Thread not found");
    if (method === "thread/list") return { data: [{ id: "t", status: { type: "notLoaded" } }] };
    locked();
  };
  await router.request("turn/start", input);
  send("turn/started", { turn: { id: "direct" } });
  expect((await router.request("thread/list", {})).data[0].status.type).toBe("active");
  send("item/tool/requestUserInput", { turnId: "direct" });
  send("item/commandExecution/requestApproval", { turnId: "direct" });
  send("turn/completed", { turn: { id: "direct", status: "failed" } });
  send("turn/completed", { turn: { id: "direct", status: "failed" } });
  send("turn/completed", { turn: { id: "desktop" } });
  send("item/tool/requestUserInput", { turnId: "desktop" });
  send("unrelated", { threadId: "another" });
  expect(events).not.toContain("unrelated");
  expect(notifications).toEqual(["turn/started", "item/tool/requestUserInput", "item/commandExecution/requestApproval", "turn/completed"]);
  expect(calls.filter(x => x === "turn/start")).toHaveLength(1);
  send("thread/closed", {});
  expect(router.owns("t")).toBe(false);
  router.close();
});

test("a newly busy daemon queues input and associates only its eventual turn", async () => {
  const { router, state, send, notifications, calls } = fixture();
  await router.request("thread/resume", resume);
  state.busy = true;
  expect((await router.request("turn/start", input)).queuedSubmission.clientUserMessageId).toBe("web");
  expect(calls).not.toContain("turn/start");
  send("turn/completed", { turn: { id: "external" } });
  send("item/started", { turnId: "next", item: { type: "userMessage", clientId: "web" } });
  send("item/completed", { turnId: "next", item: { type: "agentMessage", delivery: "async" } });
  send("turn/completed", { turn: { id: "next", status: "interrupted" } });
  expect(notifications).toEqual(["item/started", "item/completed", "turn/completed"]);
  router.close();
});

test("queued model, effort and speed update the local or newly busy remote owner before enqueueing", async () => {
  const {router,state}=fixture();
  const sent: any[]=[];
  try {
    state.local=(method,params)=>{sent.push([method,params]);return {}};
    await router.request("thread/queue/add",{...input,serviceTier:null});
    expect(sent).toEqual([
      ["thread/settings/update",{threadId:"t",serviceTier:null}],
      ["thread/queue/add",input],
    ]);
    sent.length=0;
    state.local=locked;
    await router.request("thread/resume",resume);
    state.busy=true;
    state.handler=(method,params)=>{
      if (method==="thread/read")return;
      sent.push([method,params]);
      return {};
    };
    await router.request("turn/start",{...input,serviceTier:"priority",model:"demo",effort:"high"});
    expect(sent).toEqual([
      ["thread/settings/update",{threadId:"t",serviceTier:"priority",model:"demo",effort:"high"}],
      ["thread/queue/add",input],
    ]);
    state.handler=method=>{throw new Error(method)};
    await expect(router.request("thread/queue/add",{...input,serviceTier:null})).rejects.toThrow("thread/settings/update");
  } finally {router.close()}
});

test("reconnect restores subscriptions and missed completions without replaying writes", async () => {
  const { router, daemon, state, notifications, calls } = fixture();
  await router.request("thread/resume", resume);
  await router.request("thread/queue/add", input);
  daemon.onDisconnect();
  state.history = [
    { id: "desktop", status: "completed", items: [] },
    { id: "missed", status: "completed", items: [{ type: "userMessage", clientId: "web" }] },
  ];
  await Bun.sleep(1150);
  expect(state.disconnected).toBe(1);
  expect(calls.filter(x => x === "thread/resume")).toHaveLength(2);
  expect(calls.filter(x => x === "thread/queue/add")).toHaveLength(1);
  expect(notifications).toEqual(["turn/completed"]);
  router.close();
});

test("ambiguous delivery is never retried, including during a queue steer", async () => {
  const { router, calls, state } = fixture();
  await router.request("thread/resume", resume);
  state.handler = method => {
    if (method === "thread/queue/list") return { data: [{ ...input, id: "q" }] };
    if (method === "thread/queue/delete") return { deleted: true };
    if (method.startsWith("turn/")) throw new Error("Codex daemon connection exited");
  };
  await expect(router.request("turn/start", input)).rejects.toThrow("exited");
  await expect(steerQueued(router.request, { threadId: "t", queuedSubmissionId: "q", expectedTurnId: "a" }))
    .rejects.toThrow("before resending");
  expect(calls.filter(x => x === "turn/start")).toHaveLength(1);
  expect(calls).not.toContain("thread/queue/add");
  router.close();
});

test("overlapping request IDs cannot cross processes or connections, APNs targets survive replay", () => {
  const local = new PendingRequests(), daemon = new DaemonRequests();
  const req = { id: 1, method: "item/tool/requestUserInput", params: { threadId: "t", turnId: "a", itemId: "q" } };
  const own = local.add(req)!;
  const first = daemon.add({ ...req, id: daemon.browserId(1) })!;
  expect(own.id).not.toEqual(first.id);
  expect(daemon.disconnect()).toEqual([first]);
  const replay = daemon.add({ ...req, id: daemon.browserId("new") })!;
  expect(replay.requestKey).toBe(first.requestKey);
  expect(() => daemon.answer(first.id, first.requestKey, () => {})).toThrow("expired");
  expect(daemon.originalId(String(replay.id))).toBe("new");
  expect(local.has(1)).toBe(true);
});

test("an absent control socket preserves the lock error and does not pin discovery", async () => {
  const { router, state } = fixture();
  state.handler = () => { throw new Error("socket unavailable"); };
  await expect(router.request("thread/resume", resume)).rejects.toThrow("active writer");
  expect(router.owns("t")).toBe(false);
  state.handler = () => undefined;
  await router.request("thread/resume", resume);
  expect(router.owns("t")).toBe(true);
  router.close();
});

test("steering a queued WebUI message into an external turn does not claim its notifications", async () => {
  const { router, state, notifications, send } = fixture();
  await router.request("thread/resume", resume);
  await router.request("thread/queue/add", input);
  state.handler = method => {
    if (method === "thread/queue/list") return { data: [{ ...input, id: "q" }] };
    if (method === "thread/queue/delete") return { deleted: true };
    if (method === "turn/steer") return { turnId: "external" };
  };
  await steerQueued(router.request, { threadId: "t", queuedSubmissionId: "q", expectedTurnId: "external" });
  send("item/completed", { turnId: "external", item: { type: "userMessage", clientId: "web" } });
  send("turn/completed", { turn: { id: "external" } });
  expect(notifications).toEqual([]);
  router.close();
});

test("chat commands run on the subscribed thread owner", async () => {
  const { router, state, calls } = fixture();
  await router.request("thread/resume", resume);
  const commands = ["thread/name/set", "thread/compact/start", "thread/backgroundTerminals/list"];
  state.handler = method => commands.includes(method) ? { ok: true } : undefined;
  try {
    for (const method of commands) {
      expect(await router.request(method, { threadId: "t" })).toEqual({ ok: true });
    }
    expect(calls.slice(-3)).toEqual(commands);
  } finally {
    router.close();
  }
});

test("sidebar reads external TUI activity without joining or changing the local thread", async () => {
  const { router, state, calls, events, notifications, send } = fixture();
  state.local = () => ({ data: [
    { id: "t", status: { type: "notLoaded" }, updatedAt: 5 },
    { id: "local", status: { type: "idle" } },
  ] });
  const active = { type: "active", activeFlags: ["waitingOnApproval"] };
  state.handler = (method, params) => {
    expect(method).toBe("thread/list");
    expect(params).toEqual({ includedThreadIds: ["t"], useStateDbOnly: true, limit: 1 });
    return { data: [{ id: "local", status: active }, { id: "t", status: active, updatedAt: 99 }] };
  };
  const page = await router.request("thread/list", {});
  expect(page.data[0]).toEqual({ id: "t", status: { type: "notLoaded" }, sidebarStatus: active, updatedAt: 5 });
  expect(page.data[1].sidebarStatus).toBeUndefined();
  expect(router.owns("t")).toBe(false);
  send("turn/completed", { turn: { id: "external" } });
  expect(events).toEqual([]);
  expect(notifications).toEqual([]);
  state.handler = () => ({ data: [{ id: "t", status: { type: "idle" } }] });
  expect((await router.request("thread/list", {})).data[0].sidebarStatus).toBeUndefined();
  state.handler = () => { throw new Error("missing daemon"); };
  expect((await router.request("thread/list", {})).data).toEqual(state.local("", {}).data);
  expect(calls).toEqual(["thread/list", "thread/list", "thread/list"]);
  router.close();
});

test("live snapshots read the active writer without attaching or taking notification ownership", async () => {
  const { router, state, calls, notifications, send } = fixture();
  const turn = { id: "turn", status: "inProgress", items: [{ type: "commandExecution", id: "exec" }] };
  let external = true;
  state.local = method => {
    if (method === "thread/turns/list") return { data: [{ ...turn, id: "local" }] };
    return { data: [{ id: "t", status: { type: external ? "notLoaded" : "active" } }] };
  };
  state.handler = (method, params) => {
    if (method === "thread/list") return { data: [{ id: "t", status: { type: "active" } }] };
    expect(params).toEqual({ threadId: "t", limit: 1, sortDirection: "desc", itemsView: "full" });
    return { data: [turn] };
  };
  try {
    await router.request("thread/list", {});
    expect(await router.activeSnapshot("unlisted")).toBeNull();
    expect(await router.activeSnapshot("t")).toEqual(turn);
    turn.items.push({ type: "fileChange", id: "patch" });
    expect((await router.activeSnapshot("t")).items).toHaveLength(2);
    expect(router.owns("t")).toBe(false);
    send("turn/completed", { turn: { id: "turn" } });
    expect(notifications).toEqual([]);
    expect(calls).toEqual(["thread/list", "thread/turns/list", "thread/turns/list"]);
    turn.status = "interrupted";
    expect(await router.activeSnapshot("t")).toBeNull();
    state.handler = () => { throw new Error("daemon disconnected"); };
    expect(await router.activeSnapshot("t")).toBeNull();
    external = false;
    turn.status = "inProgress";
    await router.request("thread/list", {});
    expect((await router.activeSnapshot("t")).id).toBe("local");
  } finally { router.close(); }
});

test("recent list adds older active turns from both writers without subscribing or repeating threads", async () => {
  const {router,state,calls} = fixture();
  const thread = (id:string,type:string) => ({id,status:{type}});
  state.local = (method,params) => {
    if (method === "thread/loaded/list") return params.cursor ? {data:["local"]} : {data:["new"],nextCursor:"older"};
    if (method === "thread/list") {
      if (!params.includedThreadIds) return {data:[thread("new","active")],nextCursor:"next"};
      expect(params.includedThreadIds.sort()).toEqual(["idle","local","t"]);
      return {data:[thread("local","active"),thread("t","notLoaded"),thread("idle","idle")]};
    }
    throw new Error("Unexpected write");
  };
  state.handler = method => method === "thread/loaded/list" ? {data:["t","idle"]} :
    {data:[{id:"t",status:{type:"active",activeFlags:["waitingOnApproval"]}}]};
  const [first,second] = await Promise.all([router.recent(),router.recent()]);
  expect(first).toBe(second);
  expect(first.data.map((t:any)=>t.id)).toEqual(["new","local","t"]);
  expect(first.data[2].sidebarStatus.activeFlags).toEqual(["waitingOnApproval"]);
  expect(first.nextCursor).toBe("next");
  expect(calls).toEqual(["thread/loaded/list","thread/list"]);
  expect(router.owns("t")).toBe(false);
  router.close();
});

test("history confirmation counts across pages and rechecks the shared owner before reverting", async () => {
  const { router, state, calls } = fixture();
  const target = {threadId:"t", turnId:"first"};
  const changes:any[] = [];
  let head = "second", queued = false;
  state.handler = (method, params) => {
    if (method === "thread/turns/list") {
      expect(params.itemsView).toBe("notLoaded");
      return params.cursor ? {data:[{id:"first"}]} : {data:[{id:head}], nextCursor:"more"};
    }
    if (method === "thread/queue/list") return {data:queued ? [{id:"queued"}] : []};
    if (method === "thread/revert") { changes.push(params); return {}; }
  };
  try {
    await router.request("thread/resume", resume);
    const preview = await router.request("host/thread/revertPreview", target);
    expect(preview).toEqual({lastTurnId:"second",count:2});
    const confirm = () => router.request("host/thread/revert", {...target, ...preview, path:"ignored"});
    head = "different";
    await expect(confirm()).rejects.toThrow("Conversation changed");
    head = "second";
    queued = true;
    await expect(confirm()).rejects.toThrow("queued");
    queued = false;
    state.busy = true;
    await expect(confirm()).rejects.toThrow("current turn");
    state.busy = false;
    expect(calls).not.toContain("thread/revert");
    const operation = confirm();
    await expect(confirm()).rejects.toThrow("in progress");
    await expect(router.request("turn/start",input)).rejects.toThrow("in progress");
    await operation;
    expect(changes).toEqual([{threadId:"t",beforeTurnId:"first"}]);
  } finally { router.close(); }
});

test("branch only through a completed turn and never forward browser overrides", async () => {
  const { router, state } = fixture();
  const forks:any[] = [];
  state.local = (method, params) => {
    if (method === "thread/turns/list") return {data:[{id:"new",status:"inProgress"},{id:"old",status:"completed"}]};
    if (method === "thread/fork") { forks.push(params); return {thread:{id:"branch"}}; }
    throw new Error(method);
  };
  const fork = (turnId:string) => router.request("host/thread/forkAt", {threadId:"t", turnId, path:"other", config:{}});
  try {
    await expect(fork("missing")).rejects.toThrow("Conversation changed");
    await expect(fork("new")).rejects.toThrow("current turn");
    await expect(router.request("host/thread/revertPreview",{threadId:"t",turnId:"old"})).rejects.toThrow("current turn");
    expect(await fork("old")).toEqual({thread:{id:"branch"}});
    expect(forks).toEqual([{threadId:"t", lastTurnId:"old", excludeTurns:true}]);
  } finally { router.close(); }
});

test("voice traffic stays on the resumed writer through the end of a call", async () => {
  const { router, state, calls } = fixture();
  expect(router.voiceTarget("new").shared).toBe(false);
  await router.request("thread/resume", resume);
  const target = router.voiceTarget("t");
  expect(target.shared).toBe(true);
  state.handler = method => method.startsWith("thread/realtime/") ? {} : undefined;
  await target.request("thread/realtime/start", {threadId:"t"});
  await target.request("thread/realtime/stop", {threadId:"t"});
  target.release();
  expect(calls.slice(-2)).toEqual(["thread/realtime/start","thread/realtime/stop"]);
  router.close();
});

test("SSH direct use shares the native owner, queues during external work and only notifies own submissions", async () => {
  const {router,state,send,notifications,calls}=fixture(true);
  try {
    state.busy=true;
    state.loaded=false;
    state.local=()=>{throw Error("unexpected stdio call")};
    const result=await router.request("turn/start",input);
    expect(result.queuedSubmission.id).toBe("queued");
    expect(calls).toEqual(["thread/resume","thread/read","thread/queue/add"]);
    send("turn/completed",{turn:{id:"external"}});
    expect(notifications).toEqual([]);
    send("turn/started",{turn:{id:"mine",items:[{type:"userMessage",clientId:"web"}]}});
    send("turn/completed",{turn:{id:"mine"}});
    expect(notifications).toContain("turn/completed");
  } finally {router.close()}
});

test("a direct SSH failure never opens a private writer or replays the submission", async () => {
  const {router,state,calls}=fixture(true);
  let fallback=0;
  state.local=()=>{fallback++;return {}};
  try {
    state.handler=method=>{if(method==="thread/resume")locked()};
    await expect(router.request("turn/start",input)).rejects.toThrow("writer");
    expect(router.owns("t")).toBe(false);
    state.handler=method=>{if(method==="turn/start")throw Error("connection exited")};
    await expect(router.request("turn/start",input)).rejects.toThrow("exited");
    expect(calls.filter(x=>x==="turn/start")).toHaveLength(1);
    expect(fallback).toBe(0);
  } finally {router.close()}
});

test("external direct activity updates the sidebar without joining or notifying as owner",()=>{
  const {router,send,events,notifications,calls}=fixture(true);
  send("turn/started",{turn:{id:"other"}});
  send("item/completed",{item:{type:"userMessage",content:[]}});
  send("item/commandExecution/outputDelta",{delta:"stdout"});
  send("turn/completed",{turn:{id:"other"}});
  expect(events).toEqual(["thread/status/changed","webui/threadActivity","thread/status/changed"]);
  expect(notifications).toEqual([]);
  expect(calls).toEqual([]);
  router.close();
});

test("direct cache invalidations reach the gateway even for detached conversations",()=>{
  const {router,send,events,notifications}=fixture(true);
  const invalidations=["thread/compacted","thread/reverted","thread/closed","thread/deleted"];
  for(const method of invalidations)send(method,{});
  expect(events).toEqual(invalidations);
  expect(notifications).toEqual([]);
  router.close();
});
