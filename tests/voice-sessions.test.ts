import { expect, test } from "bun:test";
import { VoiceSessions } from "../voice-sessions";
import { isAllowedBrowserRpcMethod } from "../server-security.js";

const start = "host/voice/start", stop = "host/voice/stop";
const offer = {threadId:"alpha", sdp:"v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n",
  settings:{model:"model", sandboxPolicy:{type:"readOnly"}, cwd:"ignored"}, prompt:"ignored"};
function socket() {
  const received:any[] = [];
  return {received, owner:{readyState:1, send:(text:string) => received.push(JSON.parse(text).payload)} as any};
}
function fixture() {
  const requests:any[] = [];
  let releases = 0;
  const sessions = new VoiceSessions(() => ({
    shared:false,
    request: async (method, params) => { requests.push({method,params}); return {}; },
    release:() => { releases++; },
  }));
  return {requests, sessions, releases:() => releases};
}
test("scope realtime RPC to the browser WebSocket and a fixed native handoff mode", async () => {
  const {sessions, requests} = fixture(), {owner} = socket();
  expect(isAllowedBrowserRpcMethod(start)).toBe(true);
  expect(isAllowedBrowserRpcMethod(stop)).toBe(true);
  for (const method of ["thread/realtime/start","thread/realtime/stop","thread/realtime/list","thread/settings/update"])
    expect(isAllowedBrowserRpcMethod(method)).toBe(false);
  await expect(sessions.handle(undefined,start,offer)).rejects.toThrow("WebSocket");
  await expect(sessions.handle(owner,start,{...offer,sdp:"invalid"})).rejects.toThrow("offer");
  expect(requests).toHaveLength(0);
  await sessions.handle(owner,start,offer);
  expect(requests[0].method).toBe("thread/settings/update");
  expect(requests[0].params.sandboxPolicy).toEqual({type:"readOnly"});
  expect(requests[0].params.cwd).toBeUndefined();
  expect(requests[1]).toEqual({method:"thread/realtime/start",params:{
    threadId:"alpha",transport:{type:"webrtc",sdp:offer.sdp},version:"v3",outputModality:"audio",
    clientManagedHandoffs:false,codexResponseHandoffMode:"commentary",flushTranscriptTailOnSessionEnd:false,
  }});
});
test("only the initiating socket receives signaling, captions and hangup rights", async () => {
  const {sessions,requests,releases} = fixture(), a = socket(), b = socket();
  await sessions.handle(a.owner,start,offer);
  await sessions.handle(b.owner,start,{...offer,threadId:"beta"});
  await expect(sessions.handle(b.owner,start,offer)).rejects.toThrow("already in use");
  await sessions.handle(b.owner,stop,offer);
  expect(requests).toHaveLength(4);
  const event = (kind:string, shared = false) => sessions.event("thread/realtime/"+kind,{threadId:"alpha"},shared);
  event("sdp",true);
  event("itemAdded");
  event("sdp");
  event("transcript/delta");
  event("transcript/done");
  expect(a.received.map(p=>p.method)).toEqual(["thread/realtime/sdp","thread/realtime/transcript/delta","thread/realtime/transcript/done"]);
  expect(b.received).toHaveLength(0);
  sessions.disconnect(a.owner);
  await sessions.handle(a.owner,stop,offer);
  expect(requests.slice(4)).toEqual([{method:"thread/realtime/stop",params:{threadId:"alpha"}}]);
  event("transcript/delta");
  expect(a.received).toHaveLength(3);
  event("closed");
  expect(releases()).toBe(1);
  sessions.reset(false);
  expect(b.received[0].method).toBe("thread/realtime/closed");
  expect(releases()).toBe(2);
});
test("disconnect during preparation never starts the microphone session", async () => {
  const {sessions,requests,releases} = fixture(), a = socket();
  const task = sessions.handle(a.owner,start,offer);
  sessions.disconnect(a.owner);
  await expect(task).rejects.toThrow("Could not start");
  expect(requests.map(r=>r.method)).toEqual(["thread/settings/update"]);
  expect(releases()).toBe(1);
  await sessions.handle(socket().owner,start,offer);
});
test("V3 timeline captions stream to the owner without duplicate legacy events or handoff data", async () => {
  const {sessions} = fixture(), a = socket(), b = socket();
  await sessions.handle(a.owner,start,offer);
  await sessions.handle(b.owner,start,{...offer,threadId:"beta"});
  const send = (kind:string, params:any, shared=false) =>
    sessions.event("thread/realtime/"+kind,{threadId:"alpha",...params},shared);
  const item = {type:"transcriptSegment",role:"user",id:"u",text:"",extra:"hidden"};
  send("item/started",{item},true);
  send("item/transcript/delta",{itemId:"u",delta:"ignored"});
  send("item/started",{item:{...item,type:"turnInputAccepted",text:"private"}});
  send("item/started",{item});
  send("item/transcript/delta",{itemId:"u",delta:"你"});
  send("transcript/delta",{role:"user",delta:"你"});
  send("item/completed",{item:{...item,text:"你好"}});
  send("transcript/done",{role:"user",text:"你好"});
  send("item/transcript/delta",{itemId:"u",delta:"late"});
  send("transcript/done",{role:"assistant",text:"好"});
  send("item/completed",{item:{...item,id:"a",role:"assistant",text:"好"}});
  expect(a.received).toEqual([
    {method:"thread/realtime/transcript/delta",params:{threadId:"alpha",role:"user",itemId:"u",delta:"你"}},
    {method:"thread/realtime/transcript/done",params:{threadId:"alpha",role:"user",itemId:"u",text:"你好"}},
    {method:"thread/realtime/transcript/done",params:{threadId:"alpha",role:"assistant",text:"好"}},
  ]);
  expect(b.received).toEqual([]);
});
