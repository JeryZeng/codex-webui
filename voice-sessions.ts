import type { WebSocket } from "ws";
import { voiceHandoff } from "./public/voice-handoff.js";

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

type VoiceItem = {role: "user" | "assistant"; text: string};

// Keep history scoped to the same writer and thread as the upcoming call.
// Only use visible dialogue, never raw tool events, settings or delegated instructions.
function dialogueForItem(item: any): VoiceItem[] {
  if (item.type === "agentMessage" && (!item.phase || item.phase === "final_answer")) {
    return [{role:"assistant", text:item.text}];
  }
  if (item.type !== "userMessage") return [];
  const text = (item.content ?? []).filter((part: any) => part.type === "text")
    .map((part: any) => part.text).join("\n").trim();
  if (text.startsWith("<send_user_message_question_reply>")) return [];
  if (!text.startsWith("<realtime_delegation>")) return [{role:"user", text}];
  const spoken = voiceHandoff(text);
  if (!spoken) return [];
  if (spoken.voice === "ended") return spoken.transcript ?? [];
  return [{role:"user", text:spoken.text}];
}

function recentDialogue(turns: any[]): VoiceItem[] {
  const items: VoiceItem[] = [];
  let remaining = 4000;
  for (const turn of turns.slice(0, 4)) {
    const dialogue: VoiceItem[] = (turn.items ?? []).flatMap(dialogueForItem);
    for (const item of dialogue.reverse()) {
      const role = item.role;
      let text = item.text;
      if (!text?.trim()) continue;
      if (remaining < 96 || items.length >= 12) return items;
      const limit = Math.min(1500, remaining);
      text = text.trim();
      if (Buffer.byteLength(text) > limit) {
        // UTF-8 boundaries must survive truncation, including emoji.
        const bytes = Buffer.from(text.slice(0, limit));
        let end = limit - 3;
        while ((bytes[end] & 0xc0) === 0x80) end--;
        text = bytes.toString("utf8", 0, end) + "…";
      }
      if (items[0]?.role === role && items[0].text === text) continue;
      remaining -= Buffer.byteLength(text);
      items.unshift({role,text});
    }
  }
  return items;
}

async function voiceContext(target: Target, threadId: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const page = await Promise.race([
      target.request("thread/turns/list", {threadId, limit:4, sortDirection:"desc", itemsView:"summary", deferImages:true}),
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 1800); }),
    ]);
    return recentDialogue(page?.data ?? []);
  } catch {
    // A new or older thread may not support paged history yet.
    return [];
  } finally { clearTimeout(timer); }
}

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
      const initialItems = await voiceContext(call.target, threadId);
      if (this.calls.get(threadId) !== call || call.closing || owner.readyState !== 1) throw Error("Cancelled");
      await call.target.request(prefix + "start", {
        threadId, version:"v3", transport:{type:"webrtc", sdp}, outputModality:"audio",
        includeStartupContext:false, ...(initialItems.length ? {initialItems} : {}),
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
