import { test, expect } from "bun:test";
import { HistoryView, historyTurn } from "../thread-history-view";
import { applyHistoryUpdate, historyCache } from "../public/history-view.js";

const user=(id:string)=>({id,type:"userMessage",content:[{type:"text",text:id}]});
const answer=(id:string)=>({id,type:"agentMessage",phase:"final_answer",text:id});
const command={id:"cmd",type:"commandExecution",command:"echo fixture",status:"completed",aggregatedOutput:"private log"};
const turn={id:"work",status:"completed",items:[user("ask"),answer("early"),command,user("steer"),answer("end")]};
function fixture(){
  const state={turn:turn as any,rev:"one",reads:[] as string[]};
  const service=new HistoryView(async(method,params)=>{
    const current=structuredClone(state.turn);
    if(method==="host/thread/live")return {active:current.status==="inProgress",turn:current};
    state.reads.push(params.itemsView);
    if(params.itemsView==="notLoaded") current.items=[];
    return {data:[current],nextCursor:params.cursor?null:"older",itemsRevision:state.rev};
  });
  return {state,request:(op:string,params={})=>service.request({threadId:"chat",op,...params}) as Promise<any>};
}

test("compact history keeps steering and final answer in order, details are scoped to the selected turn",async()=>{
  const {request,state}=fixture();
  const page=await request("page");
  expect(page.data[0].items.map((i:any)=>i.id)).toEqual(["ask","steer","end"]);
  expect(JSON.stringify(page)).not.toContain("private log");
  expect(page.data[0].process.cursor).toBeNull();
  const stamp=page.stamp;
  expect((await request("sync",{stamp})).unchanged).toBe(true);
  expect((await request("page",{stamp})).unchanged).toBe(true);
  expect(state.reads.filter(x=>x==="full")).toHaveLength(1);
  expect((await request("detail",{turnId:"work"})).turn).toEqual(turn);
  await expect(request("detail",{turnId:"gone"})).rejects.toThrow("changed");
  state.rev="two";
  state.turn={...turn,id:"replaced"};
  expect((await request("sync",{stamp})).data[0].id).toBe("replaced");
});

test("nonfinal activity remains visible, saved command logs load on demand",async()=>{
  const {request,state}=fixture();
  state.turn={...turn,status:"inProgress"};
  const page=await request("page");
  const cmd=page.data[0].items[2];
  expect(cmd.deferredOutput).toBeDefined();
  expect(cmd.aggregatedOutput).toBeUndefined();
  expect((await request("output",{turnId:turn.id,itemId:"cmd"})).item).toEqual(command);
  await expect(request("output",{turnId:turn.id,itemId:"end"})).rejects.toThrow();
  expect(historyTurn({...turn,items:turn.items.slice(0,-1)},null).process).toBeUndefined();
  expect(historyTurn({...turn,items:[user("a"),answer("b")]},null).process).toBeUndefined();
});

test("only changed items and appended text cross the wire, mismatched or evicted bases recover",async()=>{
  const {request,state}=fixture();
  state.turn={...turn,status:"inProgress",items:[user("unchanged"),answer("prefix")]};
  const page=await request("page");
  const base={turn:page.data[0],revision:page.revision};
  const noChange=await request("sync",{revision:base.revision});
  expect(noChange.unchanged).toBe(true);
  state.turn.items[1].text+=" added";
  state.turn.items.push(user("new"));
  const patch=await request("sync",{revision:base.revision});
  expect(patch.changes.map((change:any)=>change.index)).toEqual([1,2]);
  expect(patch.changes[0].item.text).toBe(" added");
  expect(JSON.stringify(patch)).not.toContain("unchanged");
  expect(applyHistoryUpdate(base,patch)).toEqual(state.turn);
  expect(applyHistoryUpdate({...base,revision:"wrong"},patch)).toBeNull();
  expect((await request("sync",{revision:"wrong"})).turn).toEqual(state.turn);
  state.turn={...turn,status:"completed"};
  expect((await request("sync",{revision:patch.revision})).data[0].items.at(-1).id).toBe("end");
});

test("history cache is bounded and scoped to each runtime",()=>{
  const data=new Map();
  const storage={setItem:(k:string,v:string)=>data.set(k,v),getItem:(k:string)=>data.get(k),removeItem:(k:string)=>data.delete(k)};
  const cache=historyCache("wsl",storage);
  const page={stamp:"tag",data:[historyTurn(turn,null)]};
  for(let i=0;i<10;i++)cache.save(String(i),page);
  expect(cache.read("0")).toBeNull();
  expect(historyCache("windows",storage).read("9")).toBeNull();
  expect(historyCache("wsl",storage).read("9")).toEqual(page);
  cache.save("9",null);
  expect(historyCache("wsl",storage).read("9")).toBeNull();
});

test("SSH periodic sync checks headers, explicit reads and changed snapshots bypass the shortcut",async()=>{
  let rev="a", full=0;
  let current={...turn,status:"inProgress"};
  const view=new HistoryView(async(method,params)=>{
    if(method==="host/thread/live")return null;
    if(params.itemsView==="notLoaded")return {itemsRevision:rev,data:[{...current,items:[]}]};
    full++;
    return {data:[structuredClone(current)]};
  },true);
  const request=(params:any):Promise<any>=>view.request({threadId:"t",...params});
  const first=await request({op:"page"});
  const sync={op:"sync",turnId:turn.id,revision:first.revision,periodic:true};
  expect((await request(sync)).unchanged).toBe(true);
  expect(full).toBe(1);
  expect((await request({...sync,periodic:undefined})).unchanged).toBe(true);
  expect(full).toBe(1);
  expect(view.skippedSnapshots).toBe(2);
  expect((await request({...sync,periodic:false})).unchanged).toBe(true);
  expect(full).toBe(2);
  rev="b";
  current={...current,items:[...current.items,user("new")]};
  const patch=await request(sync);
  expect(patch.changes[0].item.id).toBe("new");
  expect(full).toBe(3);
  sync.revision=patch.revision;
  expect((await request(sync)).unchanged).toBe(true);
  expect(full).toBe(3);
  (view as any).running.get("t").checked-=9000;
  expect((await request(sync)).unchanged).toBe(true);
  expect(full).toBe(4);
  current={...current,status:"completed"};
  expect((await request(sync)).data[0].status).toBe("completed");
});
