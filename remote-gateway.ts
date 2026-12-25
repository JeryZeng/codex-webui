import { HistoryView } from "./thread-history-view";
import { rpcErrorPayload } from "./public/bridge-errors.js";
import { modelPreferences } from "./model-preferences";
import { createHash } from "node:crypto";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { gzipSync } from "node:zlib";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import { codexCommand, probe, nodeCommand, RemoteStore, sshArgs, sshError, type Target } from "./remote-config";

let bundle: Promise<Buffer> | undefined;
async function build(root:string) {
  const result = await Bun.build({
    entrypoints:[join(root,"server.ts")], target:"node", format:"esm", minify:true,
    banner:'import {createRequire as makeRequire} from "node:module"; const require = makeRequire(import.meta.url);',
  });
  if (!result.success) throw new Error("无法打包远程服务");
  return gzipSync(Buffer.from(await result.outputs[0].arrayBuffer()));
}

// The agent is streamed to node's stdin, never installed into a project.
// Only the private Unix sockets remain while it is alive.
function bootstrap(key:string, push:boolean) {
  return String.raw`
    const fs=require("fs"), net=require("net"), cp=require("child_process");
    if (+process.versions.node.split(".")[0] < 20) throw Error("Node.js 20+ required");
    const [cwd,bin]=process.argv.slice(1);
    process.chdir(cwd || require("os").homedir());
    const root="/tmp/codex-webui-"+process.getuid();
    fs.mkdirSync(root,{recursive:true,mode:0o700});
    const st=fs.lstatSync(root);
    if(!st.isDirectory() || st.uid!==process.getuid() || (st.mode&0o077)) throw Error("Unsafe socket directory");
    const path=root+"/${key}";
    function connect(attempt) {
      const socket=net.connect(path);
      socket.once("connect",()=>{
        socket.removeAllListeners("error");
        socket.on("error",()=>process.exit(1));
        socket.on("close",()=>process.exit(0));
        process.stdin.pipe(socket).pipe(process.stdout);
      });
      socket.once("error",err=>{
        if(!["ECONNREFUSED","ENOENT"].includes(err.code)) throw err;
        if(attempt===0) return start();
        if(attempt>100) throw Error("Remote agent unavailable");
        setTimeout(()=>connect(attempt+1),80);
      });
    }
    function start() {
      const version=cp.spawnSync(bin,["--version"],{timeout:8000});
      if(version.status!==0) throw Error(version.error?.message || "Codex unavailable");
      console.log(JSON.stringify({kind:"bundle"}));
      let input="";
      function receive(chunk) {
        input+=chunk;
        if(!input.endsWith("\n")) return;
        process.stdin.pause();
        process.stdin.off("data",receive);
        for (const file of [path,path+".api"]) fs.rmSync(file,{force:true});
        const env={...process.env,CODEX_WEBUI_SOCKET:path,CODEX_WEBUI_CWD:process.cwd(),CODEX_WEBUI_BIN:bin,CODEX_WEBUI_NOTIFY:"${push}"};
        const child=cp.spawn(process.execPath,["--input-type=module","-"],{env,detached:true,stdio:["pipe","ignore","ignore"]});
        child.stdin.end(require("zlib").gunzipSync(Buffer.from(input,"base64")));
        child.unref();
        connect(1);
      }
      process.stdin.on("data",receive);
    }
    connect(0);
  `;
}
const apiPaths = new Set(["/api/events","/api/rpc","/api/codex/respond","/api/health","/api/config",
  "/api/workspace/context","/api/files/search","/api/files/upload","/api/files/download",
  "/api/files/preview-asset","/api/images/local","/api/account","/api/account/avatar","/api/folders","/api/review/patch"]);
const errorText = (e:any) => e instanceof Error ? e.message : "远程连接失败";
function failure(res: ServerResponse, message:string, code=502) {
  if (res.headersSent) { res.destroy(); return; }
  res.writeHead(code,{"content-type":"application/json","cache-control":"no-store"});
  res.end(JSON.stringify({error:message}));
}
export const targetKey = ({server,env}:Target) => JSON.stringify([server.host,server.user,server.port,server.identity,env.id,env.container,env.containerUser,env.cwd,env.codex]);

class Link {
  private child?: ChildProcessWithoutNullStreams;
  private opening?: Promise<any>;
  private seq = 0;
  private streams = new Map<number, (frame:any)=>void>();
  private retry?: ReturnType<typeof setTimeout>;
  private closed = false;
  private connectedBefore = false;
  private delay = 2000;
  constructor(public target:Target, private root:string, private apns:any) {}
  private send(frame:any) { this.child?.stdin.write(JSON.stringify(frame) + "\n"); }
  private release(id:number) {
    if (this.streams.delete(id)) this.send({id,kind:"close"});
  }
  close() {
    this.closed = true;
    clearTimeout(this.retry);
    this.child?.kill();
  }
  private async notify(frame:any) {
    if (this.closed) return;
    const {env,server} = this.target;
    const p = frame.kind === "completed" ? frame.value : frame.value?.params;
    if (!this.apns || !/^[\w-]{1,100}$/.test(p?.threadId)) return;
    p.threadId = env.id + "_" + p.threadId;
    const title = "[" + server.name + " · " + env.name + "] " + (frame.title || "");
    if (frame.kind === "completed") await this.apns.completed(frame.value,title,frame.summary);
    else await this.apns.requested(frame.value,title);
  }
  connect() {
    if (this.closed) return Promise.reject(new Error("环境已更改"));
    if (!this.opening) this.opening = this.open().catch(error => {this.opening = undefined; throw error;});
    return this.opening;
  }
  private async open() {
    clearTimeout(this.retry);
    const payload = await (bundle ??= build(this.root).catch(err => { bundle=undefined; throw err; }));
    if (this.closed) throw new Error("环境配置已更改");
    const key = createHash("sha256").update("relay-v3.1").update(targetKey(this.target)).digest("hex").slice(0,32);
    const command = nodeCommand(this.target.env,bootstrap(key,!!this.apns));
    return new Promise<any>((resolve,reject) => {
      const child = this.child = spawn("ssh",sshArgs(this.target.server,command));
      let error = "", ready = false;
      const timeout = setTimeout(() => { error = "远程环境连接超时"; child.kill(); }, 30000);
      child.stderr.setEncoding("utf8").on("data",data => error=(error+data).slice(-2000));
      child.on("error", err => error=err.message);
      child.stdin.on("error", () => child.kill());
      const lines = createInterface({input:child.stdout,crlfDelay:Infinity});
      lines.on("error", () => child.kill());
      lines.on("line", line => {
        try {
          const frame = JSON.parse(line);
          if (frame.kind === "bundle" && !ready) child.stdin.write(payload.toString("base64")+"\n");
          else if (frame.kind === "ready") {
            clearTimeout(timeout);
            ready = this.connectedBefore = true;
            this.delay = 2000;
            resolve(frame.config);
          } else if (frame.kind === "completed" || frame.kind === "requested") {
            void this.notify(frame).then(() => {
              if (child === this.child) this.send({kind:"ack",id:frame.event});
            }).catch(() => console.error("[APNs] Remote notification failed"));
          } else {
            const handle = this.streams.get(frame.id);
            if (frame.kind === "end" || frame.kind === "error") this.streams.delete(frame.id);
            handle?.(frame);
          }
        } catch { if (ready) child.kill(); }
      });
      child.on("close", () => {
        clearTimeout(timeout);
        this.opening = this.child = undefined;
        reject(new Error(sshError(error)));
        for (const handle of this.streams.values()) handle({kind:"error"});
        this.streams.clear();
        if (!this.closed && this.connectedBefore) {
          this.retry = setTimeout(() => this.connect().catch(()=>{}),this.delay);
          this.delay = Math.min(60000,this.delay*2);
        }
      });
    });
  }
  // Existing remote sessions can outlive a gateway update. Keep their
  // writer and queue intact, projecting read-only history on this side of
  // SSH until the agent restarts with native history support.
  private history = new HistoryView(async (method,params) => {
    await this.connect();
    return new Promise((resolve,reject)=>{
      const id=++this.seq, parts:Buffer[]=[];
      const timer=setTimeout(()=>{
        this.release(id);
        reject(new Error("Remote history timed out"));
      },30000);
      this.streams.set(id,frame=>{
        if (frame.kind==="head") return;
        if (frame.kind==="data") { parts.push(Buffer.from(frame.data,"base64")); return; }
        clearTimeout(timer);
        try {
          const reply=JSON.parse(Buffer.concat(parts).toString());
          if (!reply.result) throw new Error(reply.error || "Remote history unavailable");
          resolve(reply.result);
        } catch (error) { reject(error); }
      });
      const data=Buffer.from(JSON.stringify({id,method,params})).toString("base64");
      this.send({kind:"http",id,method:"POST",path:"/api/rpc",contentType:"application/json",data});
    });
  });

  async http(req:IncomingMessage,res:ServerResponse,url:URL) {
    if (!apiPaths.has(url.pathname)) return failure(res,"未知接口",404);
    if (!["POST","GET"].includes(req.method || "")) return failure(res,"请求方法不支持",405);
    try {
      const body:Buffer[] = [];
      let bytes = 0;
      for await (const chunk of req.iterator({destroyOnReturn:false})) {
        if ((bytes += chunk.length) > 35 * 1024 * 1024) {
          req.resume();
          return failure(res,"请求过大",413);
        }
        body.push(chunk);
      }
      const config = await this.connect();
      if (res.destroyed) return;
      if (!config.historyView && url.pathname==="/api/rpc" && req.method==="POST" && bytes<32768) {
        const call=JSON.parse(Buffer.concat(body).toString());
        if (call.method==="host/thread/history") {
          const reply=await this.history.request(call.params || {}).then(
            result=>({type:"rpc/result",id:call.id,result}),
            error=>rpcErrorPayload(call.id,error));
          const json=JSON.stringify(reply);
          const gzip=json.length>=16384 && req.headers["accept-encoding"]?.split(",").some(v=>v.trim()==="gzip");
          if (gzip) res.setHeader("content-encoding","gzip");
          res.writeHead(200,{"content-type":"application/json","cache-control":"no-store"});
          res.end(gzip?gzipSync(json,{level:1}):json);
          return;
        }
      }
      if (url.pathname === "/api/config") {
        res.writeHead(200,{"content-type":"application/json","cache-control":"no-store"});
        res.end(JSON.stringify({...config,runtime:this.target.env.id}));
        return;
      }
      const id = ++this.seq;
      res.on("close", () => this.release(id));
      this.streams.set(id, frame => {
        if (res.destroyed) return;
        if (frame.kind === "head") {
          const headers:any = {"cache-control":"no-store","x-content-type-options":"nosniff","cross-origin-resource-policy":"same-origin"};
          const type = String(frame.headers["content-type"]);
          if (url.pathname === "/api/files/download" || url.pathname === "/api/files/preview-asset") {
            headers["content-type"] = "application/octet-stream";
            headers["content-disposition"] = frame.headers["content-disposition"] || "attachment";
          } else if (url.pathname === "/api/events") headers["content-type"] = "text/event-stream";
          else if (["/api/images/local","/api/account/avatar"].includes(url.pathname) && /^image\/(?:png|jpeg|gif|webp|avif|bmp)$/i.test(type)) headers["content-type"] = type;
          else headers["content-type"] = "application/json; charset=utf-8";
          if (/^\d+$/.test(frame.headers["content-length"])) headers["content-length"] = frame.headers["content-length"];
          res.writeHead(frame.status,headers);
          if (url.pathname === "/api/events" && frame.status === 200) {
            res.once("close", modelPreferences.watch(this.target.env.id,
              message => res.write("data: " + JSON.stringify(message) + "\n\n")));
          }
        } else if (frame.kind === "data" && res.headersSent) {
          const output = this.child?.stdout;
          if (!res.write(Buffer.from(frame.data,"base64")) && output && !output.isPaused()) {
            output.pause();
            const resume = () => {
              res.off("drain",resume);
              res.off("close",resume);
              output.resume();
            };
            res.once("drain",resume);
            res.once("close",resume);
          }
        }
        else if (frame.kind === "end" && res.headersSent) res.end();
        else failure(res,"远程连接中断");
      });
      this.send({kind:"http",id,method:req.method,path:url.pathname+url.search,
        contentType:req.headers["content-type"],data:bytes ? Buffer.concat(body).toString("base64") : undefined});
    } catch (error) { failure(res,errorText(error)); }
  }
  socket(ws:WebSocket, path:string) {
    const id = ++this.seq;
    const bridge = path.split("?")[0] === "/ws";
    let gzip = false;
    this.streams.set(id, frame => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (frame.kind !== "data") return ws.close(1011,"Remote disconnected");
      // Older agents stay alive across gateway upgrades. Compress their text
      // replies here, and pass through already compressed frames unchanged.
      if (gzip && !frame.binary && frame.data.length >= 16384)
        ws.send(gzipSync(frame.data,{level:1}));
      else ws.send(frame.binary ? Buffer.from(frame.data,"base64") : frame.data);
    });
    if (bridge) {
      ws.once("close", modelPreferences.watch(this.target.env.id,
        message => ws.send(JSON.stringify(message))));
    }
    this.send({kind:"open",id,path});
    ws.on("message",(value,binary) => {
      const data = value.toString(binary?"base64":"utf8");
      if (bridge && !gzip && !binary && data.length < 4096) {
        try { gzip = JSON.parse(data)?.acceptEncoding === "gzip"; }
        catch { /* The agent handles malformed requests. */ }
      }
      this.send({kind:"data",id,binary,data});
    });
    ws.on("close", () => this.release(id));
    ws.on("error", () => ws.terminate());
  }
}

export type NativeTarget = {target:Target; home:string; cwd:string; args:string[]};
type NativeBackend = {
  connect:()=>Promise<any>;
  shutdown:()=>void;
  http:(req:IncomingMessage,res:ServerResponse)=>Promise<any>;
  upgrade:(req:IncomingMessage,socket:any,head:Buffer)=>void;
};
type Factory = (remote:NativeTarget)=>NativeBackend;

// Keep the entire WebUI backend here. On the other end of this SSH pipe
// only Codex's own proxy talks to its private daemon socket.
class NativeLink {
  private backend?:NativeBackend;
  private opening?:Promise<NativeBackend>;
  private closed=false;
  constructor(public target:Target, private create:Factory) {}
  private async open() {
    const {server,env}=this.target;
    const info=await probe(server,codexCommand(env,`
      "$bin" app-server proxy --help >/dev/null || exit 1
      printf '%s\n%s\n' "$HOME" "$PWD"
    `));
    const [home,cwd]=info.split("\n");
    if (!home?.startsWith("/") || !cwd?.startsWith("/")) throw Error("无法读取 Codex 远程工作目录");
    if (this.closed) throw Error("环境已更改");
    const args=sshArgs(server,codexCommand(env,`
      if ! test -S "\${CODEX_HOME:-$HOME/.codex}/app-server-control/app-server-control.sock"; then
        "$bin" app-server daemon start >/dev/null || exit 1
      fi
      exec "$bin" app-server proxy
    `));
    this.backend=this.create({target:this.target,home,cwd,args});
    return this.backend;
  }
  async connect(){
    if (this.closed) throw Error("环境已更改");
    const pending=this.opening??=this.open();
    let backend;
    try { backend=await pending; }
    catch (error) { if(this.opening===pending)this.opening=undefined; throw error; }
    return backend.connect();
  }
  async http(req:IncomingMessage,res:ServerResponse,url:URL){
    if(!apiPaths.has(url.pathname))return failure(res,"未知接口",404);
    if(!["GET","POST"].includes(req.method||""))return failure(res,"请求方法不支持",405);
    try {
      await this.connect();
      if(!res.destroyed && !this.closed)await this.backend!.http(req,res);
      else if(!res.destroyed)failure(res,"环境已更改",409);
    } catch(error){failure(res,errorText(error))}
  }
  upgrade(req:IncomingMessage,socket:any,head:Buffer){
    if(this.closed || !this.backend)return socket.destroy();
    this.backend.upgrade(req,socket,head);
  }
  close(){this.closed=true;this.backend?.shutdown()}
}

export class RemoteGateway {
  readonly store = new RemoteStore();
  private links = new Map<string,Link|NativeLink>();
  private wss = new WebSocketServer({noServer:true});
  constructor(private root:string, private apns:any, private create:Factory) {}
  link(target:Target) {
    const key = target.env.id;
    let link = this.links.get(key);
    if (!link) {
      // Explicit rollback only. A transport error must never create a second writer.
      const legacy=process.env.CODEX_WEBUI_LEGACY_REMOTE_IDS?.split(",").includes(key);
      link=legacy ? new Link(target,this.root,this.apns) : new NativeLink(target,this.create);
      this.links.set(key,link);
    }
    return link;
  }
  async manage(input:any) {
    const result = await this.store.action(input);
    for (const [id,link] of this.links) {
      const target = this.store.get(id);
      if (target && targetKey(target) === targetKey(link.target)) link.target = target;
      else { link.close(); this.links.delete(id); }
    }
    return result;
  }
  async upgrade(target:Target,req:IncomingMessage,socket:any,head:Buffer,url:URL) {
    try {
      const link = this.link(target);
      await link.connect();
      if (link instanceof NativeLink) return link.upgrade(req,socket,head);
      if (!socket.destroyed) this.wss.handleUpgrade(req,socket,head,ws => link.socket(ws,url.pathname+url.search));
    } catch { socket.destroy(); }
  }
  shutdown() {
    for (const link of this.links.values()) link.close();
    this.wss.close();
  }
}
