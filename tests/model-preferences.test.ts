import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelPreferences } from "../model-preferences";
import { sharedModels } from "../public/model-preferences.js";

const base = { model:"base", effort:"low", fast:false };
const updated = { model:"next", effort:"high", fast:true };
function fixture(run:(store:ModelPreferences,dir:string)=>void) {
  const dir = mkdtempSync(join(tmpdir(),"webui-model-test-"));
  try { run(new ModelPreferences(dir),dir); }
  finally { rmSync(dir,{recursive:true,force:true}); }
}

test("preferences persist per environment, broadcast updates and keep existing threads pinned", () => fixture((store,dir) => {
  const frames:any[] = [];
  const unsubscribe = store.watch("wsl",frame=>frames.push(frame));
  store.save("wsl",{threadId:"old",...base,initial:true});
  store.save("wsl",{threadId:"open",...updated,extra:"ignored"});
  const state = store.save("wsl",{threadId:"open",...base,initial:true});
  expect(state).toEqual({revision:2,latest:updated,threads:{old:base,open:updated},models:{next:updated}});
  expect(statSync(join(dir,"wsl.json")).mode & 0o777).toBe(0o600);
  expect(new ModelPreferences(dir).read("wsl")).toEqual(state);
  expect(store.read("windows").latest).toBeNull();
  store.save("r"+"f".repeat(20),{threadId:"open",...base});
  unsubscribe();
  store.save("wsl",{threadId:null,...base});
  expect(frames.length).toBe(3);
  expect(frames[0].snapshot.revision).toBe(0);
  expect(frames[2].value).toEqual(updated);
  expect(store.read("wsl").threads.open).toEqual(updated);
  expect(store.read("wsl").latest).toEqual(base);
}));

test("invalid runtime or malformed selection cannot write preferences", () => fixture(store => {
  expect(()=>store.read("../wsl")).toThrow();
  for (const change of [{threadId:"a/b"},{effort:""},{fast:1},{model:"x\ny"},{initial:true,threadId:null}])
    expect(()=>store.save("wsl",{threadId:"a",...base,...change})).toThrow();
  expect(store.read("wsl").revision).toBe(0);
}));

test("rapid changes survive late responses, navigation, live updates and an older snapshot", async () => {
  let thread:string|undefined="a";
  const writes:any[]=[];
  const empty={revision:0,threads:{},models:{},latest:null};
  const client=sharedModels({
    current:()=>thread, changed:()=>{}, warn:()=>{throw Error("sync failed")},
    fetch:(_:string,init:any)=>new Promise(resolve=>writes.push({value:JSON.parse(init.body),resolve})),
  });
  client.receive({snapshot:empty});
  client.save("a",base);
  client.save("a",updated);
  expect(client.selected()).toEqual(updated);
  expect(writes.length).toBe(1);
  thread="b";
  client.receive({revision:1,threadId:"b",value:base});
  expect(client.selected()).toEqual(base);
  const reply=(revision:number,value:typeof base)=>({ok:true,json:()=>({
    revision,threads:{a:value,b:base},models:{[value.model]:value},latest:value,
  })});
  writes[0].resolve(reply(2,base));
  await Bun.sleep(0);
  expect(writes[1].value.threadId).toBe("a");
  thread=undefined;
  expect(client.selected()).toEqual(updated);
  writes[1].resolve(reply(3,updated));
  await client.flush();
  client.receive({snapshot:empty});
  expect(client.selected("a")).toEqual(updated);
  expect(client.remembered("next")).toEqual(updated);
  expect(client.selected("b")).toEqual(base);
});
