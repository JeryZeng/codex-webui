import { createHash } from "node:crypto";
import { recordedAutomations } from "./public/automation-data.js";
import { DEFAULT_TURN_PAGE_SIZE as limit } from "./public/ui-core.js";

type Read = (method:string, params:any) => Promise<any>;
const fingerprint = (value:any) => createHash("sha256").update(JSON.stringify(value)).digest("base64url");
const validId = (id:any) => typeof id === "string" && id.length > 0 && id.length <= 256;

// The same projection is used for history and live WebSocket events.
export function compactCommand(item:any, cursor:string|null, deferRunning=false) {
  if (item?.type!=="commandExecution") return item;
  const running = ["inProgress","running","pendingInit"].includes(item.status);
  if (running && !deferRunning) return item;
  const {aggregatedOutput,output,commandActions, ...rest} = item;
  if (!running && !aggregatedOutput && !output && !commandActions?.length) return item;
  return {...rest, commandActions:rest.command ? commandActions?.map(({command,...action}:any)=>action) : commandActions,
    deferredOutput:running || aggregatedOutput || output ? {cursor} : undefined};
}

function visibleTurn(turn:any, cursor:string|null, deferRunning=false) {
  return {...turn,items:turn.items.map((item:any)=>compactCommand(item,cursor,deferRunning))};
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

function settledStamp(heads:any) {
  if (!heads?.itemsRevision || heads.data.some((turn:any)=>turn.status==="inProgress")) return null;
  return fingerprint([heads.itemsRevision,heads.data.map((t:any)=>[t.id,t.status,t.completedAt])]);
}

// Only the immediately preceding running snapshot is needed to produce a
// patch. Concurrent readers with another base get a self-contained reply.
type Running = {revision:string; turn:any; bytes:number; marker?:string; checked:number; lazy:boolean};
export class HistoryView {
  private running = new Map<string,Running>();
  private bytes = 0;
  skippedSnapshots = 0;
  sharedSnapshots = 0;
  outputHits = 0;
  private heads = new Map<string,{until:number,page:Promise<any>}>();
  private outputs = new Map<string,{json:string,bytes:number,until:number}>();
  private outputBytes = 0;
  // Share one recently viewed remote page, with command output stripped.
  // Validate the persisted revision before using it, even on a cache hit.
  private recent?:{threadId:string;stamp:string;until:number;details:any[];data:any[]};
  private recentExpiry?:ReturnType<typeof setTimeout>;
  private expiry?:ReturnType<typeof setTimeout>;

  private expireOutputs() {
    if (this.expiry) return;
    const now=performance.now();
    for (const [key,entry] of this.outputs) {
      if (entry.until>now) {
        this.expiry=setTimeout(()=>{this.expiry=undefined;this.expireOutputs()},Math.ceil(entry.until-now));
        this.expiry.unref();
        break;
      }
      this.dropOutput(key);
    }
  }

  // Only immutable, finished command results are eligible. This is an
  // in-memory cache per backend. Never persist stdout in browser storage.
  private saveOutput(threadId:string,turnId:string,item:any) {
    if (item?.type!=="commandExecution" || !["completed","failed","interrupted"].includes(item.status)
        || !(item.aggregatedOutput || item.output) || !item.id) return;
    const key = JSON.stringify([threadId,turnId,item.id]);
    const json = JSON.stringify(item), bytes = Buffer.byteLength(json);
    this.dropOutput(key);
    if (bytes>2*1024*1024) return;
    this.outputs.set(key,{json,bytes,until:performance.now()+120000});
    this.outputBytes+=bytes;
    this.expireOutputs();
    while (this.outputBytes>8*1024*1024 || this.outputs.size>256)
      this.dropOutput(this.outputs.keys().next().value!);
  }

  private dropOutput(key:string) {
    this.outputBytes-=this.outputs.get(key)?.bytes || 0;
    this.outputs.delete(key);
  }

  reset() {
    clearTimeout(this.recentExpiry);
    clearTimeout(this.expiry);
    this.expiry=undefined;
    this.recent=undefined;
    this.heads.clear();
    this.outputs.clear();
    this.running.clear();
    this.bytes = this.outputBytes = 0;
  }

  event(method:string,p:any) {
    const id=p.threadId;
    if (!id) return;
    if (["thread/reverted","thread/compacted","thread/closed","thread/deleted"].includes(method)) {
      this.heads.delete(id);
      this.remember(id,null,null);
      if(this.recent?.threadId===id)this.recent=undefined;
      const prefix=JSON.stringify([id]).slice(0,-1)+",";
      for (const key of this.outputs.keys()) if (key.startsWith(prefix)) this.dropOutput(key);
    }
    if (method==="item/completed" && p.turnId) this.saveOutput(id,p.turnId,p.item);
    if (method==="turn/started" || method==="turn/completed" || method==="thread/status/changed" ||
        p.item?.type==="userMessage") this.heads.delete(id);
  }

  // Devices with slightly staggered timers share a short header check.
  // Mutations, explicit refreshes and reconnects bypass this cache.
  private periodicHeads(id:string) {
    const prev=this.heads.get(id);
    if (prev && prev.until>performance.now()) {
      this.sharedSnapshots++;
      return prev.page;
    }
    const page=this.list(id,null,"notLoaded");
    this.heads.set(id,{page,until:performance.now()+900});
    if (this.heads.size>32) this.heads.delete(this.heads.keys().next().value!);
    page.catch(()=>{if(this.heads.get(id)?.page===page)this.heads.delete(id)});
    return page;
  }

  constructor(private read:Read, private remote=false) {}

  private async list(threadId:string, cursor:string|null, itemsView:string, size=limit) {
    const page = await this.read("thread/turns/list",{threadId,cursor,limit:size,sortDirection:"desc",itemsView});
    if (!Array.isArray(page.data) || (page.nextCursor && page.nextCursor === cursor))
      throw new Error("Invalid conversation page");
    if (itemsView==="full") {
      for (const turn of page.data) for (const item of turn.items||[]) this.saveOutput(threadId,turn.id,item);
    }
    return page;
  }

  private remember(threadId:string, turn:any, revision:string|null, marker?:string, lazy=false) {
    const remove = (key:string) => {
      this.bytes -= this.running.get(key)?.bytes || 0;
      this.running.delete(key);
    };
    remove(threadId);
    if (!revision || turn?.status !== "inProgress") return;
    const snapshot=JSON.stringify(turn);
    const bytes = Buffer.byteLength(snapshot);
    if (bytes > 8*1024*1024) return;
    this.running.set(threadId,{turn:JSON.parse(snapshot),revision,bytes,marker,lazy,checked:performance.now()});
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

  async request({threadId,op,cursor=null,turnId,itemId,revision,stamp,active,periodic,lazyCommands,running}:any, streaming=false) {
    if (!validId(threadId) || (cursor!==null && (typeof cursor!=="string" || cursor.length>8192)))
      throw new Error("Invalid conversation");
    if (op==="output" && validId(turnId) && validId(itemId)) {
      const key = JSON.stringify([threadId,turnId,itemId]);
      const hit = this.outputs.get(key);
      if (hit && hit.until>performance.now()) {
        this.outputHits++;
        return {item:JSON.parse(hit.json)};
      }
      if (hit) this.dropOutput(key);
      const live = cursor ? null : await this.read("host/thread/live",{threadId}).catch(()=>null);
      const last = this.remote && running && !cursor ? (await this.list(threadId,null,"full",1)).data[0] : live?.turn;
      const turn = last?.id===turnId ? last : (await this.detail(threadId,turnId,cursor)).turn;
      const item = turn.items.find((it:any)=>it.id===itemId && it.type==="commandExecution");
      if (!item) throw new Error("Command no longer available");
      return {item};
    }
    if (op==="detail" && validId(turnId)) {
      const cached=this.recent;
      if (lazyCommands && !cursor && cached && cached.threadId===threadId && cached.until>performance.now()) {
        const hit=cached.details.find((item:any)=>item.id===turnId);
        if (hit && settledStamp(await this.list(threadId,null,"notLoaded"))===cached.stamp && this.recent===cached) {
          this.sharedSnapshots++;
          return {turn:hit};
        }
      }
      const {turn}=await this.detail(threadId,turnId,cursor);
      return {turn:lazyCommands ? visibleTurn(turn,cursor,true) : turn};
    }
    if (op!=="page" && op!=="sync") throw new Error("Invalid history operation");
    const sync = op==="sync";
    const timer = this.remote && sync && periodic!==false;
    if (!timer) this.heads.delete(threadId);
    const checkHeads=()=>timer && periodic===true && lazyCommands
      ? this.periodicHeads(threadId) : this.list(threadId,null,"notLoaded");
    let heads;
    if (sync && (active || revision)) {
      const saved=this.running.get(threadId);
      if (timer && saved && saved.lazy===!!lazyCommands && turnId===saved.turn.id && revision) {
        const age=performance.now()-saved.checked;
        // Only a socket receiving this very turn's live events can skip a
        // changed revision. A quiet or detached socket still checks headers.
        if (streaming && saved.revision===revision && age<30000) {
          this.skippedSnapshots++;
          return {unchanged:true,revision};
        }
        heads=await checkHeads();
        if (heads.itemsRevision && heads.data[0]?.id===turnId && heads.data[0].status==="inProgress") {
          if (saved.marker===heads.itemsRevision && age<(lazyCommands ? 30000 : 8000) &&
              this.running.get(threadId)===saved) {
            if (saved.revision===revision) {
              this.skippedSnapshots++;
              return {unchanged:true,revision};
            }
            // Another device already fetched the canonical turn. The
            // requesting device has a different delta base.
            this.sharedSnapshots++;
            return {turn:saved.turn,revision:saved.revision};
          }
        }
      }
      if (this.remote && !heads) heads=await this.list(threadId,null,"notLoaded");
      // A finished or superseded turn needs the page below. Avoid reading
      // the same large turn first as a separate one-item response.
      const latest=heads?.data[0];
      if (!heads || (latest?.status==="inProgress" && (!turnId || latest.id===turnId))) {
        const live = this.remote ? null : await this.read("host/thread/live",{threadId}).catch(()=>null);
        const turn = live?.active && live.turn || (await this.list(threadId,null,"full",1)).data[0];
        if (turn?.status==="inProgress" && (!turnId || turn.id===turnId))
          return this.progress(threadId,visibleTurn(turn,null,lazyCommands),revision,heads?.itemsRevision,!!lazyCommands);
      }
    }

    // A cheap persisted history revision also detects edits/reverts within
    // the same second. Never use a timestamp alone as a cache validator.
    let marker:string|null = null;
    if (!cursor) {
      heads ??= await checkHeads();
      marker=settledStamp(heads);
      if (marker && marker===stamp && !active && !revision)
        return {unchanged:true,stamp:marker,nextCursor:heads.nextCursor};
      const cached=this.recent;
      if (marker && lazyCommands && cached && cached.threadId===threadId && cached.stamp===marker &&
          cached.until>performance.now() && !active && !revision) {
        this.sharedSnapshots++;
        return {data:cached.data,nextCursor:heads.nextCursor,stamp:marker,revision:null};
      }
    }
    const page = await this.list(threadId,cursor,"full");
    const data = page.data.map((turn:any)=>lazyCommands && turn.status==="inProgress"
      ? visibleTurn(turn,cursor,true) : historyTurn(turn,cursor));
    if (this.remote && marker && lazyCommands && page.data.length===heads.data.length &&
        page.data.every((t:any,i:number)=>t.status==="completed" && heads.data[i].id===t.id && heads.data[i].status===t.status)) {
      const details=page.data.map((t:any)=>visibleTurn(t,null,true));
      if (Buffer.byteLength(JSON.stringify([data,details]))<=4*1024*1024) {
        clearTimeout(this.recentExpiry);
        this.recent={threadId,stamp:marker,data,details,until:performance.now()+30000};
        this.recentExpiry=setTimeout(()=>{this.recent=undefined},30000);
        this.recentExpiry.unref();
      }
    }
    const latest = data[0];
    const next = latest?.status==="inProgress" ? fingerprint(latest) : null;
    if (!cursor) this.remember(threadId,latest,next,
      heads?.data[0]?.id===latest?.id ? heads?.itemsRevision : undefined,!!lazyCommands);
    return {data,nextCursor:page.nextCursor,stamp:next ? null : marker,revision:next};
  }

  private progress(threadId:string,turn:any,base?:string,marker?:string,lazy=false) {
    const revision = fingerprint(turn);
    const previous = this.running.get(threadId);
    if (base===revision) {
      if (previous?.revision===revision) {
        previous.lazy = lazy;
        previous.marker = marker;
        previous.checked = performance.now();
      }
      return {unchanged:true,revision};
    }
    this.remember(threadId,turn,revision,marker,lazy);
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
