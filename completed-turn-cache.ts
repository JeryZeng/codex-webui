import { createHash } from "node:crypto";

type Entry = {
  threadId:string; header:string; revision:string; latest:string; active:boolean;
  json:string; bytes:number; until:number;
};

// "full" and "notLoaded" differ in these two fields. Include all other
// header fields so that edits to completion time or metadata force a read.
function header({items,itemsView,...rest}:any) {
  return createHash("sha256").update(JSON.stringify(rest)).digest("base64url");
}

// Per SSH backend. Store only the projection with command logs removed.
// Budget 24 MiB for turns alongside the existing 8 MiB command cache.
export class CompletedTurnCache {
  private entries=new Map<string,Entry>();
  private bytes=0;
  private timer?:ReturnType<typeof setTimeout>;

  constructor(private budget=24*1024*1024, private ttl=600000) {}

  private drop(key:string) {
    this.bytes-=this.entries.get(key)?.bytes || 0;
    this.entries.delete(key);
  }

  clear(threadId?:string) {
    for (const [key,entry] of this.entries)
      if (!threadId || entry.threadId===threadId) this.drop(key);
    if (!this.entries.size) {
      clearTimeout(this.timer);
      this.timer=undefined;
    }
  }

  // LRU order changes on reads. Expiration stays relative to the full read.
  private expire() {
    const now=performance.now();
    let next=Infinity;
    for (const [key,entry] of this.entries) {
      if (entry.until<=now) this.drop(key);
      else next=Math.min(next,entry.until);
    }
    if (next<Infinity) {
      this.timer=setTimeout(()=>this.expire(),Math.ceil(next-now));
      this.timer.unref();
    } else this.timer=undefined;
  }

  put(threadId:string, heads:any, index:number, turn:any) {
    const expected=heads.data[index];
    if (!heads.itemsRevision || turn.status!=="completed" || !expected || header(turn)!==header(expected)) return;
    const key=JSON.stringify([threadId,turn.id]);
    this.drop(key);
    const json=JSON.stringify(turn), bytes=Buffer.byteLength(json);
    if (bytes>this.budget) return;
    this.entries.set(key,{threadId,header:header(expected),revision:heads.itemsRevision,
      latest:heads.data[0].id,active:heads.data[0].status==="inProgress",
      json,bytes,until:performance.now()+this.ttl});
    this.bytes+=bytes;
    while (this.bytes>this.budget || this.entries.size>512) this.drop(this.entries.keys().next().value!);
    if (!this.timer) this.expire();
  }

  get(threadId:string, heads:any, index:number, cursor:string|null) {
    const head=heads.data[index];
    if (!heads.itemsRevision || head?.status!=="completed") return;
    const key=JSON.stringify([threadId,head.id]);
    const entry=this.entries.get(key);
    if (!entry) return;

    // itemsRevision covers the entire thread. A newer turn can advance the
    // revision without changing this finished predecessor. Require a matching
    // full header and completion timestamp when crossing that boundary.
    const latest=heads.data[0];
    const advanced=index>0 && head.completedAt!=null &&
      (latest.status==="inProgress" || entry.active || entry.latest!==latest.id);
    if (entry.until<=performance.now() || entry.header!==header(head) ||
        (entry.revision!==heads.itemsRevision && !advanced)) {
      this.drop(key);
      return;
    }
    entry.revision=heads.itemsRevision;
    entry.latest=latest.id;
    entry.active=latest.status==="inProgress";
    this.entries.delete(key);
    this.entries.set(key,entry);
    const turn=JSON.parse(entry.json);
    for (const item of turn.items) if (item.deferredOutput) item.deferredOutput={cursor};
    return turn;
  }
}
