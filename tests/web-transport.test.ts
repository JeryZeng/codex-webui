import {historyInterval,listInterval} from "../public/polling.js";
import {DaemonClient} from "../daemon-client";

import {expect, test} from "bun:test";
import {brotliDecompressSync, gunzipSync} from "node:zlib";
import {BridgeWriter, TerminalWriter, ListRevisions, compressAsset, encoding, gzipIfSmaller} from "../web-transport";
import {listPoller} from "../public/list-revisions.js";

const decode = (frame:string|Buffer) => typeof frame === "string" ? frame : gunzipSync(frame).toString();
const req = (listRevision?:string) => ({method:"thread/list",listRevision});
const reply = (data:any[]) => ({type:"rpc/result",id:1,result:{data,nextCursor:"next"}});
const sample = [{id:"a",name:"first"},{id:"b",name:"second"}];

test("list revisions handle inserts, reorders, metadata, deletion and cache misses",async()=>{
  const pages = new ListRevisions(), poll = listPoller();
  const wire:any[]=[];
  const load = (rows:any[]) => poll(async (rev:string) => {
    const page = pages.encode(reply(rows),req(rev)).result;
    wire.push(page.data);
    return page;
  });
  const initial=await load(sample);
  initial.data.reverse();
  initial.data[0].name="local edit";
  expect((await load(sample)).data).toEqual(sample);
  expect(wire[1]).toBeNull();
  const updated=[sample[1],{id:"a",name:"new"},{id:"c"}];
  expect((await load(updated)).data).toEqual(updated);
  expect(wire[2]).toEqual([1,...updated.slice(1)]);
  expect((await load([sample[1]])).data).toEqual([sample[1]]);
  expect(wire[3]).toEqual([0]);
  expect((await load([])).data).toEqual([]);
  expect((await load([])).nextCursor).toBe("next");
  expect(pages.encode(reply(sample),req("miss")).result.data).toEqual(sample);
  expect(pages.encode(reply(sample),req())).toEqual(reply(sample));
  expect(pages.encode(reply(sample),{...req(""),method:"thread/turns/list"})).toEqual(reply(sample));
  expect((await poll(async()=>({data:sample}))).data).toEqual(sample);
});

test("stale or corrupt list references request a full page",async()=>{
  const poll=listPoller();
  await poll(async()=>({listRevision:"r",data:sample}));
  const result=await poll(async (revision:string)=>revision ?
    {listRevision:"q",listBase:"r",data:[20]} : {listRevision:"q",data:[]});
  expect(result.data).toEqual([]);
});

const delta = (text:string, extra={},method="item/agentMessage/delta") => ({
  type:"codex/notification",payload:{method,params:{threadId:"t",turnId:"v",itemId:"i",delta:text,...extra}},
});
test("flush deltas before approvals, different streams, errors and results without changing shared events",()=>{
  const frames:any[]=[];
  const writer=new BridgeWriter(frame=>frames.push(JSON.parse(decode(frame))));
  const push=(event:any)=>writer.event(event,JSON.stringify(event));
  const first=delta("你");
  writer.gzip=true;
  push(first);
  push(delta("好"));
  expect(frames).toHaveLength(0);
  const other=delta("!",{itemId:"other"});
  push(other);
  const approval={type:"codex/request",payload:{id:4}};
  push(approval);
  const output=(s:string)=>delta(s,{},"item/commandExecution/outputDelta");
  push(output("日志".repeat(500)));
  push(output(" end"));
  push({type:"error"});
  push(delta("one"));
  push(delta("two",{threadId:"x"}));
  writer.send('{"type":"rpc/result"}');
  expect(frames).toEqual([delta("你好"),other,approval,output("日志".repeat(500)+" end"),
    {type:"error"},delta("one"),delta("two",{threadId:"x"}),{type:"rpc/result"}]);
  expect(first.payload.params.delta).toBe("你");
  expect(writer.stats.merged).toBe(2);
  expect(writer.stats.compressed).toBe(1);
  expect(writer.stats.sent).toBeLessThan(writer.stats.original);
});

test("short bursts flush on time and old clients keep uncompressed frames", async()=>{
  const frames:(string|Buffer)[]=[];
  const writer=new BridgeWriter(data=>frames.push(data));
  const large=delta("x".repeat(4096));
  writer.event(large,JSON.stringify(large));
  expect(frames[0]).toBe(JSON.stringify(large));
  writer.gzip=true;
  writer.event(large,JSON.stringify(large));
  await Bun.sleep(65);
  expect(decode(frames[1])).toBe(JSON.stringify(large));
  writer.event(large,JSON.stringify(large));
  writer.close();
  writer.flush();
  expect(frames).toHaveLength(2);
});

test("terminal preserves bytes and flushes before exit",()=>{
  const frames:(string|Buffer)[]=[];
  const writer=new TerminalWriter(true,data=>frames.push(data));
  const output="命令输出\r\n".repeat(100);
  writer.push(output);
  writer.push("tail");
  writer.flush();
  expect(Buffer.isBuffer(frames[0])).toBe(true);
  expect(decode(frames[0])).toBe(output+"tail");
  new TerminalWriter(false,data=>frames.push(data)).push(output);
  expect(frames[1]).toBe(output);
});

test("respect content negotiation and use byte thresholds",()=>{
  expect(encoding("br, gzip",true)).toBe("br");
  expect(encoding("br;q=0.5, GZIP",true)).toBe("gzip");
  expect(encoding("br, gzip;q=0")).toBeNull();
  expect(encoding("gzip;q=0, *;q=1")).toBeNull();
  expect(encoding(undefined,true)).toBeNull();
  expect(gzipIfSmaller("a".repeat(1023))).toBe("a".repeat(1023));
  expect(Buffer.isBuffer(gzipIfSmaller("测".repeat(400)))).toBe(true);
  const data=Buffer.from("static css".repeat(500));
  expect(brotliDecompressSync(compressAsset(data,"br"))).toEqual(data);
  expect(gunzipSync(compressAsset(data,"gzip"))).toEqual(data);
});

test("remote periodic sync adapts to recent streaming and page visibility",()=>{
  expect(historyInterval("ssh",true,true,false)).toBe(6000);
  expect(historyInterval("ssh",true,false,false)).toBe(2000);
  expect(historyInterval("ssh",false,false,false)).toBe(8000);
  expect(historyInterval("ssh",true,true,true)).toBeNull();
  expect(historyInterval("windows",true,true,false)).toBe(800);
  expect(listInterval("ssh",false,false)).toBe(12000);
  expect(listInterval("ssh",true,false)).toBe(12000);
  expect(listInterval("wsl",false,false)).toBe(3000);
  expect(listInterval("windows",true,true)).toBeNull();
});

test("only opt-in lists drop account read state",()=>{
  const result = {...reply(sample).result,readStates:{a:true}};
  const pages = new ListRevisions();
  expect(pages.encode({result},req("")).result.readStates).toBeUndefined();
  expect(pages.encode({result},req()).result.readStates).toEqual({a:true});
});

test("concurrent SSH reads share one RPC until a write, without sharing mutable rows",async()=>{
  const client = new DaemonClient(()=>"/",null,{args:[],ready:()=>{}});
  const methods:string[]=[];
  client.ready=async()=>{};
  (client as any).rpc=async(method:string)=>{
    methods.push(method);
    await Bun.sleep(5);
    return {data:[{id:"a"}]};
  };
  const list=()=>client.request("thread/list",{limit:1});
  const write=()=>client.request("turn/start",{threadId:"a"});
  const [a,b]=await Promise.all([list(),list(),write(),write(),list()]);
  expect(methods).toEqual(["thread/list","turn/start","turn/start","thread/list"]);
  expect(client.traffic.sharedReads).toBe(1);
  a.data[0].id="changed";
  expect(b.data[0].id).toBe("a");
  await list();
  expect(methods).toHaveLength(5);
});

test("watch scopes commands per client, including background and global notifications",()=>{
  const frames:any[]=[], legacy:any[]=[];
  const writer=new BridgeWriter(data=>frames.push(JSON.parse(decode(data))));
  const other=new BridgeWriter(data=>legacy.push(JSON.parse(decode(data))));
  const emit=(method:string,params:any={})=>{
    const msg={type:"codex/notification",payload:{method,params:{threadId:"t",turnId:"v",...params}}};
    for (const w of [writer,other]) w.event(msg,JSON.stringify(msg));
  };
  const cmd={id:"i",command:"test",type:"commandExecution",status:"completed",aggregatedOutput:"stdout"};
  writer.watch("t",[]);
  emit("item/started",{item:{...cmd,status:"inProgress"}});
  expect(frames[0].payload.params.item.deferredOutput).toEqual({cursor:null});
  emit("item/commandExecution/outputDelta",{itemId:"i",delta:"secret"});
  emit("item/completed",{item:cmd});
  expect(frames).toHaveLength(2);
  expect(JSON.stringify(frames)).not.toContain("stdout");
  expect(writer.streaming("t","v")).toBe(true);
  expect(writer.streaming("t","other")).toBe(false);
  expect(legacy[2].payload.params.item.aggregatedOutput).toBe("stdout");
  writer.watch("t",[["v","i"]]);
  emit("item/commandExecution/outputDelta",{itemId:"i",delta:"now"});
  emit("item/commandExecution/outputDelta",{turnId:"else",itemId:"i",delta:"other"});
  expect(frames.at(-1).payload.params.delta).toBe("now");
  writer.watch("other",[]);
  emit("item/agentMessage/delta",{itemId:"i",delta:"other"});
  expect(writer.streaming("t","v")).toBe(false);
  writer.watch(null,[]);
  emit("item/completed",{item:cmd});
  expect(frames).toHaveLength(3);
  emit("turn/completed",{turn:{id:"v",items:[cmd]}});
  expect(frames.at(-1).payload.params.turn.items).toEqual([]);
  emit("thread/status/changed");
  emit("serverRequest/resolved");
  const approval={type:"codex/request",payload:{params:{threadId:"t"}}};
  writer.event(approval,JSON.stringify(approval));
  expect(frames.at(-1)).toEqual(approval);
  expect(frames).toHaveLength(7);
  expect(writer.stats.filtered).toBe(4);
  expect(writer.watch("t",null as any)).toBe(false);
});

test("other conversations signal new messages without sending text or token deltas",()=>{
  const frames:any[]=[];
  const writer=new BridgeWriter(data=>frames.push(JSON.parse(decode(data))));
  writer.watch("current",[]);
  for (const type of ["userMessage","agentMessage"]) {
    const params={threadId:"other",item:{type,text:"body",content:["body"]}};
    for (const method of ["item/started","item/agentMessage/delta","item/completed"]) {
      const msg={type:"codex/notification",payload:{method,params}};
      writer.event(msg,JSON.stringify(msg));
    }
  }
  expect(frames).toHaveLength(2);
  for (const frame of frames)
    expect(frame.payload).toEqual({method:"webui/threadActivity",params:{threadId:"other"}});
});
