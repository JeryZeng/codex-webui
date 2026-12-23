import { test, expect } from "bun:test";
import { PendingRequests } from "../pending-requests";

test("requests resolve once, survive reconnect, and reject stale reused IDs after restart", () => {
  const pending = new PendingRequests();
  const message = {id:"q",method:"item/tool/requestUserInput",params:{threadId:"t",turnId:"turn"}};
  const first = pending.add(message)!;
  expect(pending.add(message)).toBeUndefined();
  expect(pending.snapshot()).toEqual([first]);
  pending.clear();
  const second = pending.add(message)!;
  let writes = 0;
  const answer = (key: string) => pending.answer(message.id,key,()=>{writes++});
  expect(()=>answer(first.requestKey)).toThrow();
  expect(()=>pending.answer(message.id,second.requestKey,()=>{throw Error("offline")})).toThrow();
  expect(answer(second.requestKey)).toEqual({requestId:message.id,threadId:"t"});
  expect(()=>answer(second.requestKey)).toThrow();
  expect(writes).toBe(1);
  expect(pending.snapshot()).toEqual([]);
  pending.add({...message,id:1,method:"item/permissions/requestApproval"});
  pending.add({...message,id:2,method:"item/commandExecution/requestApproval"});
  pending.resolve(1,"wrong");
  pending.end("t","wrong");
  expect(pending.snapshot().length).toBe(2);
  pending.resolve(1,"t");
  expect(pending.snapshot().length).toBe(1);
  pending.end("t","turn");
  expect(pending.snapshot()).toEqual([]);
});
