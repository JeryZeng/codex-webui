import { test, expect, afterEach } from "bun:test";
import { mkdtempSync, rmSync, statSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NativeFiles, byteRange } from "../remote-files";
import { codexCommand, RemoteStore, environmentFields, nodeCommand, serverFields, sshArgs, sshError } from "../remote-config";

const dirs:string[] = [];
afterEach(() => { for (const path of dirs.splice(0)) rmSync(path,{recursive:true,force:true}); });

test("server credentials stay outside a private, atomic store and the runtime menu", async () => {
  const root = mkdtempSync(join(tmpdir(),"webui-config-"));
  dirs.push(root);
  const path = join(root,"private","servers.json");
  const store = new RemoteStore(path);
  const input = {name:"Box",host:"alias",identity:"id_example",port:"2222"};
  await store.action({action:"saveServer",...input,password:"never-store",privateKey:"never-store"});
  const serverId = store.servers[0].id;
  const host = {action:"saveEnv",serverId,name:"Host"};
  await store.action(host);
  await store.action({...host, name:"Container", container:"dev", containerUser:"1000:1000", cwd:"/workspace"});
  const [a,b] = store.servers[0].environments;
  expect(a.id).not.toBe(b.id);
  expect(store.get(a.id)?.env.container).toBe("");
  expect(store.get(b.id)?.env.container).toBe("dev");
  expect(store.get("windows")).toBeUndefined();
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(statSync(join(root,"private")).mode & 0o777).toBe(0o700);
  expect(readFileSync(path,"utf8")).not.toContain("never-store");
  expect(JSON.stringify(store.menu())).not.toMatch(/id_example|alias|workspace/);
  expect(new RemoteStore(path).servers).toEqual(store.servers);
  await store.action({...host,envId:a.id,name:"Renamed"});
  expect(store.get(a.id)?.env.name).toBe("Renamed");
  await store.action({...host,envId:b.id,container:"other"});
  expect(store.get(b.id)).toBeUndefined();
  await store.action({action:"saveServer",...input,serverId,host:"other"});
  expect(store.get(a.id)).toBeUndefined();
  const envId = store.servers[0].environments[0].id;
  await store.action({action:"removeEnv",serverId,envId});
  expect(store.servers[0].environments).toHaveLength(1);
  await store.action({action:"removeServer",serverId});
  expect(new RemoteStore(path).servers).toEqual([]);
});

test("SSH arguments reject options, shell metacharacters and paths outside ~/.ssh", () => {
  const base = {name:"Box",host:"example.test"};
  for (const field of [{host:"-Fconfig"},{host:"a;echo"},{host:"a b"},{user:"u\nx"},{port:65536},
    {port:0},{port:-1},{identity:"../key"},{identity:"/tmp/key"}]) {
    expect(()=>serverFields({...base,...field})).toThrow();
  }
  for (const field of [{container:"--privileged"},{container:"a;echo"},{container:"test",containerUser:"-i"},
    {cwd:"relative"},{codex:"./bin"}]) {
    expect(()=>environmentFields({name:"Test",...field})).toThrow();
  }
  const args = sshArgs({...serverFields(base),id:"",environments:[]},"true");
  expect(args.slice(-3)).toEqual(["--","example.test","true"]);
  expect(args).toContain("-oBatchMode=yes");
  expect(args).toContain("-oStrictHostKeyChecking=yes");
  expect(args).toContain("-oForwardAgent=no");
  expect(sshError("Host key verification failed")).toContain("known_hosts");
});

test("nested SSH shell quoting preserves literal paths", () => {
  const cwd = "/workspace/a b ' test $(printf changed)";
  const codex = "/a ' path/code";
  const cmd = nodeCommand({id:"",...environmentFields({name:"Demo",cwd,codex})},
    "process.stdout.write(JSON.stringify(process.argv.slice(1)))");
  const result = Bun.spawnSync(["sh","-c",cmd]);
  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout.toString())).toEqual([cwd,codex]);
});


test("direct Codex commands quote the configured executable and cwd without an agent",()=>{
  const env={id:"", ...environmentFields({name:"Host",cwd:"/tmp",codex:"/bin/echo"})};
  const line=codexCommand(env,'exec "$bin" app-server proxy');
  expect(line).not.toContain('node -e');
  expect(Bun.spawnSync(["sh","-c",line]).stdout.toString().trim()).toBe("app-server proxy");
  expect(sshArgs({id:"",...serverFields({name:"Test",host:"server"}),environments:[]},"true")).toContain("-C");
});

test("SSH streaming supports byte ranges without accepting unbounded offsets",()=>{
  expect(byteRange("bytes=20-39",100)).toEqual({start:20,length:20});
  expect(byteRange("bytes=80-",100)).toEqual({start:80,length:20});
  expect(byteRange("bytes=-12",100)).toEqual({start:88,length:12});
  expect(byteRange("bytes=10-150",100)).toEqual({start:10,length:90});
  for(const val of ["bytes=-0","bytes=100-","bytes=1-2,4-5","bytes=-","bytes=3-1","bytes=1-2; echo"])
    expect(byteRange(val,100)).toBeNull();
});

test("native file views use remote cwd and reject unsafe HTML subresources",async()=>{
  const files=new NativeFiles({cwd:"/remote/work",home:"/remote/home"} as any,async(method,{path})=>{
    if(method==="fs/getMetadata")return {isSymlink:path.endsWith("/link"),isFile:true,sizeBytes:3};
    expect(method).toBe("fs/readFile");
    expect(path).toBe("/remote/work/site/js/app.js");
    return {dataBase64:"YWJj"};
  });
  expect(files.path("~/dir")).toBe("/remote/home/dir");
  const read=async(asset:string)=>{
    let status=0;
    const res={setHeader(){},writeHead(code:number){status=code},end(){}};
    const url=new URL("http://localhost/api/files/preview-asset?path=site/index.html");
    url.searchParams.set("asset",asset);
    await files.http({method:"GET",headers:{}} as any,res as any,url);
    return status;
  };
  expect(await read("js/app.js")).toBe(200);
  for(const asset of ["../outside.js","link/app.js","/outside.js",".secret.js","script.sh"])
    expect(await read(asset)).toBe(404);
});
