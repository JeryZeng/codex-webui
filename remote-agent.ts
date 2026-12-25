// Runs inside the selected Unix host/container. Neither listener binds a TCP
// port. A short-lived ssh/docker exec process can reconnect to this agent.
import { createServer as httpServer, request } from "node:http";
import { createServer, type Socket } from "node:net";
import { createInterface } from "node:readline";
import { WebSocket } from "ws";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";

const channels = new Set<Socket>();
// A broken SSH session may still accept writes until its keepalive expires.
// Retain only notification events until acknowledged. Never replay commands.
const events = new Map<string,string>();
function push(kind: string, value: any, title?: string, summary?: string) {
  const event = randomUUID();
  const line = JSON.stringify({kind, event, value, title, summary}) + "\n";
  events.set(event,line);
  if (events.size > 64) events.delete(events.keys().next().value!);
  for (const channel of channels) channel.write(line);
}
export const remoteNotifications = {
  config: {file: undefined},
  async completed(p: any, title?: string, summary?: string) {
    const {id, status, error} = p.turn || {};
    push("completed", {threadId:p.threadId, turn:{id,status,error:{message:error?.message}}}, title, summary);
  },
  async requested(req: any, title?: string) {
    const {threadId, turnId, questions, reason} = req.params;
    const secret = questions?.some((q:any) => q.isSecret);
    push("requested", {method:req.method, requestKey:req.requestKey, params:{
      threadId, turnId, questions:secret ? [{isSecret:true}] : questions, reason:secret ? undefined : reason,
    }}, secret ? undefined : title);
  },
};

function attach(channel: Socket, socketPath: string, config:object) {
  channels.add(channel);
  const streams = new Map<number, () => void>();
  channel.on("error", () => channel.destroy());
  channel.once("close", () => {
    channels.delete(channel);
    for (const close of streams.values()) close();
    streams.clear();
  });
  channel.write(JSON.stringify({kind:"ready",config})+"\n");
  for (const event of events.values()) channel.write(event);
  const messages = new Map<number, (data:string, binary:boolean) => void>();
  const lines = createInterface({input:channel, crlfDelay:Infinity});
  lines.on("error", () => channel.destroy());
  lines.on("line", line => {
    try {
      const {id, kind, path, data, binary, method, contentType} = JSON.parse(line);
      if (kind === "ack") return events.delete(id);
      if (kind === "close") return streams.get(id)?.();
      if (kind === "data") return messages.get(id)?.(data, binary);
      const send = (frame: object) => channel.write(JSON.stringify({id,...frame}) + "\n");
      const finish = (kind = "end") => {
        messages.delete(id);
        if (streams.delete(id) && !channel.destroyed) send({kind});
      };
      if (kind === "open") {
        const ws = new WebSocket("ws+unix://" + socketPath + ":" + path);
        streams.set(id, () => ws.terminate());
        const queued: [string, boolean][] = [];
        const deliver = (value:string, binary:boolean) => {
          if (ws.readyState === WebSocket.CONNECTING) queued.push([value,binary]);
          else if (ws.readyState === WebSocket.OPEN) ws.send(binary ? Buffer.from(value,"base64") : value);
        };
        messages.set(id, deliver);
        ws.on("open", () => { for (const item of queued.splice(0)) deliver(...item); });
        ws.on("message", (data,binary) => send({kind:"data", data:data.toString(binary ? "base64" : "utf8"), binary}));
        ws.on("close", () => finish());
        ws.on("error", () => finish("error"));
      } else if (kind === "http") {
        const req = request({socketPath, path, method, headers:contentType ? {"content-type":contentType} : {}}, res => {
          send({kind:"head", status:res.statusCode, headers:res.headers});
          res.on("data", chunk => {
            if (!send({kind:"data",data:chunk.toString("base64")})) {
              res.pause();
              channel.once("drain", () => res.resume());
            }
          });
          res.on("end", () => finish());
          res.on("error", () => finish("error"));
        });
        streams.set(id, () => req.destroy());
        req.on("error", () => finish("error"));
        req.end(data ? Buffer.from(data,"base64") : undefined);
      }
    } catch { channel.destroy(); }
  });
}

export function runAgent(backend: any) {
  const path = process.env.CODEX_WEBUI_SOCKET!;
  const api = path + ".api";
  const server = httpServer(backend.http);
  server.on("upgrade", backend.upgrade);
  const relay = createServer(channel => attach(channel,api,backend.clientConfig));
  server.listen(api, () => {
    backend.startCodex();
    relay.listen(path);
  });
  let idleSince = Date.now();
  const timer = setInterval(() => {
    if (channels.size || backend.busy()) idleSince = Date.now();
    if (Date.now() - idleSince > 10 * 60_000) shutdown();
  }, 15_000);
  function shutdown() {
    clearInterval(timer);
    relay.close();
    server.close();
    backend.shutdown();
    setTimeout(() => process.exit(0), 1500).unref();
  }
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

// Remote images need no native npm modules. Prefer a PTY where script(1)
// exists, and retain a usable interactive shell in minimal containers.
export function remoteTerminal({cwd, cols, rows, onData, onExit}: any) {
  const child = spawn("sh", ["-c", `
    if command -v script >/dev/null; then
      if [ "$(uname)" = Darwin ]; then exec script -q /dev/null "\${SHELL:-/bin/sh}" -i; fi
      exec script -qec '"\${SHELL:-/bin/sh}" -i' /dev/null
    fi
    exec "\${SHELL:-/bin/sh}" -i
  `], {cwd, env:{...process.env, TERM:"xterm-256color", COLUMNS:String(cols), LINES:String(rows)},detached:true});
  child.stdout.setEncoding("utf8").on("data",onData);
  child.stderr.setEncoding("utf8").on("data",onData);
  child.stdin.on("error", () => {});
  child.on("error", error => onData(error.message));
  child.on("close", exitCode => onExit({exitCode}));
  return {pid:child.pid, write:(data:string) => child.stdin.write(data), resize:() => false,
    kill:() => { child.stdin.end(); if (child.pid) try { process.kill(-child.pid,"SIGHUP"); } catch {} }};
}
