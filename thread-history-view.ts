import { createHash } from "node:crypto";
import { recordedAutomations } from "./public/automation-data.js";
import { DEFAULT_TURN_PAGE_SIZE as limit } from "./public/ui-core.js";

type Read = (method:string, params:any) => Promise<any>;
const fingerprint = (value:any) => createHash("sha256").update(JSON.stringify(value)).digest("base64url");
const validId = (id:any) => typeof id === "string" && id.length > 0 && id.length <= 256;

// Running, interrupted and answer-less turns stay visible. Don't send
// settled shell logs until their command is opened, even on those turns.
function visibleTurn(turn:any, cursor:string|null) {
  const items = turn.items.map((item:any) => {
    if (item.type!=="commandExecution" || !["completed","failed","interrupted"].includes(item.status)) return item;
    const {aggregatedOutput,output,commandActions, ...rest} = item;
    if (!aggregatedOutput && !output && !commandActions?.length) return item;
    return {...rest, commandActions:rest.command ? commandActions?.map(({command,...action}:any)=>action) : commandActions,
      deferredOutput:aggregatedOutput || output ? {cursor} : undefined};
  });
  return {...turn,items};
}

// Native "summary" can drop every user message after the opening prompt.
// Project the canonical items here, before sending them through the tunnel.
export function historyTurn(turn:any, cursor:string|null) {
  const {items, metadata, ...header} = turn;
  if (!Array.isArray(items)) return turn;
  if (turn.status !== "completed") return visibleTurn(turn,cursor);
  const last = items.findLast((item:any) => item.type !== "reasoning" || item.summary?.length || item.content?.length);
  if (last?.type !== "agentMessage" || last.phase === "commentary") return visibleTurn(turn,cursor);
  const visible = items.filter((item:any) => item === last || item.type === "userMessage" || item.type === "imageGeneration");
  if (visible.length === items.length) return turn;
  const sideTasks = items.filter((item:any) => item.type === "collabAgentToolCall" || item.type === "subAgentActivity");
  const automations = items.filter((item:any) => recordedAutomations(item).length);
  const files = items.some((item:any) => item.type === "fileChange" && item.changes?.length);
  return {...header, items:visible, itemsView:"summary", process:{cursor,files,sideTasks,automations}};
}

// Only the immediately preceding running snapshot is needed to produce a
// patch. Concurrent readers with another base get a self-contained reply.
type Running = {revision:string; turn:any; bytes:number; marker?:string; checked:number};
export class HistoryView {
  private running = new Map<string,Running>();
  private bytes = 0;
  skippedSnapshots = 0;

  constructor(private read:Read, private remote=false) {}

  private async list(threadId:string, cursor:string|null, itemsView:string, size=limit) {
    const page = await this.read("thread/turns/list",{threadId,cursor,limit:size,sortDirection:"desc",itemsView});
    if (!Array.isArray(page.data) || (page.nextCursor && page.nextCursor === cursor))
      throw new Error("Invalid conversation page");
    return page;
  }

  private remember(threadId:string, turn:any, revision:string|null, marker?:string) {
    const remove = (key:string) => {
      this.bytes -= this.running.get(key)?.bytes || 0;
      this.running.delete(key);
    };
    remove(threadId);
    if (!revision || turn?.status !== "inProgress") return;
    const snapshot=JSON.stringify(turn);
    const bytes = Buffer.byteLength(snapshot);
    if (bytes > 8*1024*1024) return;
    this.running.set(threadId,{turn:JSON.parse(snapshot),revision,bytes,marker,checked:performance.now()});
    this.bytes += bytes;
    while (this.bytes > 24*1024*1024 || this.running.size > 16) remove(this.running.keys().next().value!);
  }

  private async detail(threadId:string, turnId:string, cursor:string|null) {
    const find = async (at:string|null) => {
      const page = await this.list(threadId,at,"full");
      return page.data.find((turn:any)=>turn.id===turnId);
    };
    const turn = await find(cursor).catch(()=>null);
    if (turn) return {turn};
    // A preceding page can move after another device appends turns. Resolve
    // the ID with headers, never return the turn now occupying that position.
    const seen = new Set<string|null>();
    let at:string|null = null;
    while (!seen.has(at)) {
      seen.add(at);
      const page = await this.list(threadId,at,"notLoaded");
      if (page.data.some((item:any)=>item.id===turnId)) {
        const found = await find(at);
        if (found) return {turn:found};
        break;
      }
      at = page.nextCursor;
      if (!at) break;
    }
    throw new Error("Conversation changed. Refresh and try again.");
  }

  async request({threadId,op,cursor=null,turnId,itemId,revision,stamp,active,periodic}:any) {
    if (!validId(threadId) || (cursor!==null && (typeof cursor!=="string" || cursor.length>8192)))
      throw new Error("Invalid conversation");
    if (op==="output" && validId(turnId) && validId(itemId)) {
      const live = cursor ? null : await this.read("host/thread/live",{threadId}).catch(()=>null);
      const turn = live?.turn?.id===turnId ? live.turn : (await this.detail(threadId,turnId,cursor)).turn;
      const item = turn.items.find((it:any)=>it.id===itemId && it.type==="commandExecution");
      if (!item) throw new Error("Command no longer available");
      return {item};
    }
    if (op==="detail" && validId(turnId)) return this.detail(threadId,turnId,cursor);
    if (op!=="page" && op!=="sync") throw new Error("Invalid history operation");
    const sync = op==="sync";
    let heads, runningMarker;
    if (sync && (active || revision)) {
      // Older clients omit periodic on their 800ms sync loop. They must
      // still present the exact saved turn and revision. New clients send
      // false for explicit reads. Stop trusting a persisted marker after
      // 8s because in-memory events can precede persistence.
      const saved = this.running.get(threadId);
      if (this.remote && periodic!==false && saved && revision===saved.revision && turnId===saved.turn.id) {
        heads = await this.list(threadId,null,"notLoaded");
        if (heads.itemsRevision && heads.data[0]?.id===turnId && heads.data[0].status==="inProgress") {
          runningMarker = heads.itemsRevision;
          if (saved.marker===runningMarker && performance.now()-saved.checked<8000 &&
              this.running.get(threadId)===saved) {
            this.skippedSnapshots++;
            return {unchanged:true,revision};
          }
        }
      }
      const live = await this.read("host/thread/live",{threadId}).catch(()=>null);
      const turn = live?.active && live.turn || (await this.list(threadId,null,"full",1)).data[0];
      if (turn?.status==="inProgress" && (!turnId || turn.id===turnId)) return this.progress(threadId,visibleTurn(turn,null),revision,runningMarker);
    }

    // A cheap persisted history revision also detects edits/reverts within
    // the same second. Never use a timestamp alone as a cache validator.
    let marker:string|null = null;
    if (!cursor) {
      heads ??= await this.list(threadId,null,"notLoaded");
      if (heads.itemsRevision && heads.data.every((turn:any)=>turn.status!=="inProgress")) {
        marker = fingerprint([heads.itemsRevision, heads.data.map((t:any)=>[t.id,t.status,t.completedAt])]);
        if (marker===stamp && !active && !revision) return {unchanged:true,stamp:marker,nextCursor:heads.nextCursor};
      }
    }
    const page = await this.list(threadId,cursor,"full");
    const data = page.data.map((turn:any)=>historyTurn(turn,cursor));
    const latest = data[0];
    const next = latest?.status==="inProgress" ? fingerprint(latest) : null;
    if (!cursor) this.remember(threadId,latest,next,
      heads?.data[0]?.id===latest?.id ? heads?.itemsRevision : undefined);
    return {data,nextCursor:page.nextCursor,stamp:next ? null : marker,revision:next};
  }

  private progress(threadId:string,turn:any,base?:string,marker?:string) {
    const revision = fingerprint(turn);
    const previous = this.running.get(threadId);
    if (base===revision) {
      if (previous?.revision===revision) {
        previous.marker = marker;
        previous.checked = performance.now();
      }
      return {unchanged:true,revision};
    }
    this.remember(threadId,turn,revision,marker);
    if (!previous || base!==previous.revision || previous.turn.id!==turn.id)
      return {turn,revision};
    const {items,...header} = turn;
    const changes = [];
    for (const [index,item] of items.entries()) {
      const old = previous.turn.items[index];
      if (old && JSON.stringify(item)===JSON.stringify(old)) continue;
      // Avoid retransmitting a growing command log or assistant response.
      const field = item.type==="commandExecution" ? "aggregatedOutput" : "text";
      const prior = old?.[field];
      if (old?.id===item.id && typeof prior==="string" && prior && typeof item[field]==="string" && item[field].startsWith(prior))
        changes.push({index,item:{...item,[field]:item[field].slice(prior.length)},append:field});
      else changes.push({index,item});
    }
    return {base,revision,header,length:items.length,changes};
  }
}
