import { compactCommand } from "./thread-history-view";
import { createHash } from "node:crypto";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import type { IncomingMessage, ServerResponse } from "node:http";

const threshold = 1024;
const digest = (text: string) => createHash("sha256").update(text).digest("base64url");

// A revision identifies one ordered list. Retain only row fingerprints, never
// previews or client state. Unknown revisions always receive the full page.
export class ListRevisions {
  private pages = new Map<string, string[]>();

  encode(reply: any, request: any) {
    const base = request.listRevision;
    const rows = reply.result?.data;
    if (typeof base !== "string" || !["thread/list","host/threads/recent"].includes(request.method) ||
        !Array.isArray(rows) || rows.length > 250) return reply;
    const hashes = rows.map((row:any) => digest(JSON.stringify(row)));
    const revision = digest(JSON.stringify(hashes));
    const previous = this.pages.get(base);
    this.pages.delete(revision);
    this.pages.set(revision,hashes);
    if (this.pages.size > 32) this.pages.delete(this.pages.keys().next().value!);
    // Only sidebar and recent-list consumers opt in. Neither reads the
    // account-wide readStates map attached to native list responses.
    const result:any = {data:rows, nextCursor:reply.result.nextCursor, listRevision:revision};
    if (previous) {
      // Keep the cursor fresh even on an unchanged poll.
      result.listBase = base;
      if (revision === base) result.data = null;
      else {
        const index = new Map(previous.map((hash,i) => [hash,i]));
        result.data = rows.map((row:any,i:number) => index.get(hashes[i]) ?? row);
      }
    }
    return {...reply,result};
  }
}

export function encoding(header: string | undefined, allowBrotli = false) {
  const weights = new Map<string,number>();
  for (const part of (header || "").toLowerCase().split(",")) {
    const match = /^\s*(gzip|br|\*)\s*(?:;\s*q\s*=\s*([\d.]+))?\s*$/.exec(part);
    if (match) weights.set(match[1],Number(match[2] ?? 1));
  }
  const gzip = weights.get("gzip") ?? weights.get("*") ?? 0;
  const br = allowBrotli ? weights.get("br") ?? 0 : 0;
  return br > 0 && br >= gzip ? "br" : gzip > 0 ? "gzip" : null;
}

export function gzipIfSmaller(text: string, bytes = Buffer.byteLength(text)) {
  if (bytes < threshold) return text;
  const body = gzipSync(text,{level:1});
  return body.length < bytes ? body : text;
}

export function sendJSON(req: IncomingMessage, res: ServerResponse, value: any, status = 200) {
  const text = JSON.stringify(value);
  const body = encoding(req.headers["accept-encoding"]) ? gzipIfSmaller(text) : text;
  if (typeof body !== "string") res.setHeader("Content-Encoding","gzip");
  res.writeHead(status, {"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store",
    "Vary":"Accept-Encoding","X-Content-Type-Options":"nosniff"});
  res.end(body);
}

export function compressAsset(bytes: Buffer, format: "br"|"gzip") {
  return format === "br" ? brotliCompressSync(bytes,{params:{[constants.BROTLI_PARAM_QUALITY]:6}})
    : gzipSync(bytes,{level:4});
}

const mergeable = new Set(["item/agentMessage/delta","item/commandExecution/outputDelta","item/fileChange/outputDelta"]);
type Pending = {key:string; message:any; chunks:string[]; bytes:number};

// One ordered output queue per browser. Only adjacent deltas with identical
// routing and metadata can share a frame. All other events are barriers.
export class BridgeWriter {
  private pending?: Pending;
  private timer?: ReturnType<typeof setTimeout>;
  gzip = false;
  private selected?: string|null;
  private commands = new Set<string>();
  private progress?: {threadId:string;turnId:string;time:number};

  // Old clients do not opt in and continue receiving all events. A null
  // selection is an explicit background/no-conversation subscription.
  watch(threadId:string|null, commands:any[]) {
    if ((threadId!==null && (typeof threadId!=="string" || threadId.length>256)) || !Array.isArray(commands))return false;
    this.flush();
    if (threadId!==this.selected) this.progress=undefined;
    this.selected=threadId;
    this.commands.clear();
    for (const pair of commands.slice(0,64)) {
      if (Array.isArray(pair) && pair.length===2 && pair.every(id=>typeof id==="string" && id.length<=256))
        this.commands.add(JSON.stringify(pair));
    }
    return true;
  }

  streaming(threadId:string,turnId:string) {
    return !!this.progress && this.selected===threadId && this.progress.threadId===threadId &&
      this.progress.turnId===turnId && performance.now()-this.progress.time<7000;
  }

  private scoped(message:any) {
    if (message.type==="bridge/status") this.progress=undefined;
    if (this.selected===undefined || message.type!=="codex/notification") return message;
    const {method,params:p}=message.payload;
    if (!p?.threadId || typeof method!=="string") return message;
    const selected=p.threadId===this.selected;
    const replace=(params:any)=>({...message,payload:{...message.payload,params}});
    if (method==="turn/completed" || method==="turn/started") {
      if (selected) this.progress=undefined;
      if (!p.turn?.items?.length) return message;
      const items=selected ? p.turn.items.map((item:any)=>compactCommand(item,null,true)) : [];
      return replace({...p,turn:{...p.turn,items}});
    }
    if (!selected) {
      // A running thread can receive another message without a status
      // transition. Keep recency updates global, without forwarding text.
      if (method==="item/completed" && ["userMessage","agentMessage"].includes(p.item?.type))
        return {type:"codex/notification",payload:{method:"webui/threadActivity",params:{threadId:p.threadId}}};
      if (method.startsWith("item/") || method==="turn/diff/updated" ||
          method==="turn/plan/updated" || method==="thread/tokenUsage/updated") return null;
      return message;
    }
    if (method==="thread/status/changed" || method==="thread/reverted" || method==="thread/closed" ||
        method==="error" || p.item?.type==="userMessage") this.progress=undefined;
    else if (p.turnId && method.startsWith("item/") && (typeof p.delta==="string" || p.item)) {
      this.progress={threadId:p.threadId,turnId:p.turnId,time:performance.now()};
    }
    if (method==="item/commandExecution/outputDelta" && p.itemId &&
        !this.commands.has(JSON.stringify([p.turnId,p.itemId]))) return null;
    if (p.item?.type==="commandExecution" && (method==="item/started" || method==="item/completed")) {
      const key=JSON.stringify([p.turnId,p.item.id]);
      if (this.commands.has(key)) return message;
      const status=p.item.status ?? (method==="item/started" ? "inProgress" : "completed");
      const item=compactCommand({...p.item,status},null,true);
      return replace({...p,item});
    }
    return message;
  }
  readonly stats = {original:0, sent:0, merged:0, compressed:0, unchanged:0, filtered:0};
  constructor(private write:(data:string|Buffer)=>void) {}

  private emit(text:string, original:number) {
    const size = Buffer.byteLength(text);
    const data = this.gzip ? gzipIfSmaller(text,size) : text;
    this.stats.original += original;
    this.stats.sent += typeof data === "string" ? size : data.length;
    if (typeof data !== "string") this.stats.compressed++;
    this.write(data);
  }

  send(text:string, original = Buffer.byteLength(text)) {
    this.flush();
    this.emit(text,original);
  }

  event(message:any, text:string) {
    const delivery=this.scoped(message);
    if (!delivery) {
      this.stats.filtered++;
      this.stats.original+=Buffer.byteLength(text);
      return;
    }
    if (delivery!==message) return this.send(JSON.stringify(delivery),Buffer.byteLength(text));
    const p = message.payload?.params;
    if (!this.gzip || message.type !== "codex/notification" || !mergeable.has(message.payload?.method) ||
        !p?.threadId || !p.turnId || !p.itemId || typeof p.delta !== "string") {
      return this.send(text);
    }
    const key = JSON.stringify({...message.payload,params:{...p,delta:""}});
    if (this.pending && this.pending.key !== key) this.flush();
    if (!this.pending) {
      this.pending = {key,message,chunks:[],bytes:0};
      this.timer = setTimeout(() => this.flush(),32);
    } else this.stats.merged++;
    this.pending.chunks.push(p.delta);
    this.pending.bytes += Buffer.byteLength(text);
    if (this.pending.bytes >= 32768) this.flush();
  }

  flush() {
    const pending = this.pending;
    if (!pending) return;
    this.close();
    const {message,chunks,bytes} = pending;
    const {payload} = message;
    this.emit(JSON.stringify({...message,payload:{...payload,params:{...payload.params,delta:chunks.join("")}}}),bytes);
  }
  close() {
    clearTimeout(this.timer);
    this.pending = undefined;
  }
}

// Terminal input remains binary. Only output on explicitly opted-in sockets
// uses binary gzip. Keep keystroke echo latency bounded separately from chat.
export class TerminalWriter {
  private timer?: ReturnType<typeof setTimeout>;
  private buffer = "";
  constructor(private gzip:boolean, private write:(data:string|Buffer)=>void) {}
  push(text:string) {
    if (!this.gzip) return this.write(text);
    this.buffer += text;
    if (this.buffer.length >= 32768) return this.flush();
    this.timer ??= setTimeout(() => this.flush(),12);
  }
  flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.buffer) this.write(gzipIfSmaller(this.buffer));
    this.buffer = "";
  }
}
