import type { WebSocket } from "ws";

type Target = {
  shared: boolean;
  request: (method: string, params: any) => Promise<any>;
  release: () => void;
};
type Call = {
  owner: WebSocket;
  target: Target;
  starting: Promise<void>;
  closing?: Promise<boolean>;
  timer?: ReturnType<typeof setTimeout>;
  segments: Map<string, string>;
  transcriptSource: Map<string, "flat" | "item">;
};

const prefix = "thread/realtime/";
const events = new Set(["sdp", "transcript/delta", "transcript/done", "error", "closed"]);

// Native SDP and transcript notifications only carry a thread ID. Keep that
// thread reserved through shutdown so a second tab cannot inherit a call.
export class VoiceSessions {
  private calls = new Map<string, Call>();

  constructor(private target: (threadId: string) => Target,
    private send = (client: WebSocket, text: string) => client.send(text)) {}

  async handle(owner: WebSocket | undefined, method: string, params: any) {
    if (!owner || owner.readyState !== 1) throw Error("Voice requires a WebSocket connection");
    const { threadId, sdp, settings } = params;
    if (typeof threadId !== "string" || !threadId) throw Error("Invalid thread");
    const current = this.calls.get(threadId);
    if (method === "host/voice/stop") {
      if (current?.owner === owner && !await this.stop(threadId, current)) throw Error("Could not confirm voice shutdown");
      return {};
    }
    if (method !== "host/voice/start" || typeof sdp !== "string" || sdp.length > 65536 ||
        !sdp.startsWith("v=0") || !/^m=audio /m.test(sdp)) throw Error("Invalid voice offer");
    if (current || [...this.calls.values()].some(c => c.owner === owner)) throw Error("Voice is already in use");

    const call: Call = {owner, target:this.target(threadId), starting:Promise.resolve(),
      segments:new Map(), transcriptSource:new Map()};
    this.calls.set(threadId, call);
    call.starting = (async () => {
      // A native handoff has no turn/start from the browser. Apply the
      // composer's ordinary model and permission settings before listening.
      const { model, effort, serviceTier, permissions, approvalPolicy, approvalsReviewer, sandboxPolicy, collaborationMode } = settings;
      await call.target.request("thread/settings/update", {threadId, model, effort, serviceTier,
        permissions, approvalPolicy, approvalsReviewer, sandboxPolicy, collaborationMode});
      if (this.calls.get(threadId) !== call || call.closing || owner.readyState !== 1) throw Error("Cancelled");
      await call.target.request(prefix + "start", {
        threadId, version:"v3", transport:{type:"webrtc", sdp}, outputModality:"audio",
        clientManagedHandoffs:false, codexResponseHandoffMode:"commentary",
        flushTranscriptTailOnSessionEnd:false,
      });
    })();
    try { await call.starting; }
    catch {
      this.release(threadId, call);
      throw Error("Could not start Codex voice");
    }
    return {};
  }

  private release(id: string, call: Call) {
    if (this.calls.get(id) !== call) return;
    clearTimeout(call.timer);
    this.calls.delete(id);
    call.target.release();
  }

  private stop(id: string, call: Call) {
    return call.closing ??= call.starting.then(async () => {
      if (this.calls.get(id) !== call) return true;
      try { await call.target.request(prefix + "stop", {threadId:id}); }
      catch { this.release(id, call); return false; }
      if (this.calls.get(id) === call) {
        // Bound the wait for closed when setup was cancelled during ICE.
        call.timer = setTimeout(() => this.release(id, call), 5000);
        call.timer.unref();
      }
      return true;
    }, () => { this.release(id, call); return true; });
  }

  disconnect(owner: WebSocket) {
    for (const [id, call] of this.calls) if (call.owner === owner) void this.stop(id, call);
  }

  reset(shared: boolean) {
    for (const [id, call] of this.calls) {
      if (call.target.shared === shared) this.event(prefix + "closed", {threadId:id}, shared);
    }
  }

  event(method: string, params: any, shared: boolean) {
    const id = params.threadId, call = this.calls.get(id);
    let kind = method.slice(prefix.length);
    if (!call || call.target.shared !== shared) return;
    // V3 can emit timeline segments instead of flat transcripts. Only expose
    // spoken text to the owning socket, never frames, handoffs or raw items.
    if (kind === "item/started" || kind === "item/completed" || kind === "item/transcript/delta") {
      const delta = kind === "item/transcript/delta", done = kind === "item/completed";
      const item = params.item;
      if (!delta && item?.type !== "transcriptSegment") return;
      const itemId = delta ? params.itemId : item.id;
      if (typeof itemId !== "string" || !itemId) return;
      const role = delta ? call.segments.get(itemId) : item.role;
      if (role !== "user" && role !== "assistant") return;
      if (done) call.segments.delete(itemId);
      else if (!delta) {
        if (call.segments.size >= 32) call.segments.delete(call.segments.keys().next().value!);
        call.segments.set(itemId, role);
      }
      const text = delta ? params.delta : item.text;
      if (typeof text !== "string" || (!text && !done) || call.transcriptSource.get(role) === "flat") return;
      call.transcriptSource.set(role, "item");
      kind = done ? "transcript/done" : "transcript/delta";
      method = prefix + kind;
      params = {threadId:id, role, itemId, [done ? "text" : "delta"]:text};
    } else if (kind === "transcript/delta" || kind === "transcript/done") {
      if (call.transcriptSource.get(params.role) === "item") return;
      if (params.role === "user" || params.role === "assistant") call.transcriptSource.set(params.role, "flat");
    }
    if (!events.has(kind)) return;
    if (kind === "closed") this.release(id, call);
    if (call.closing || call.owner.readyState !== 1) return;
    const payload = {method, params: kind === "error" ? {threadId:id} : params};
    this.send(call.owner, JSON.stringify({type:"codex/notification", payload}));
  }
}
