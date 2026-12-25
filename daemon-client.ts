import { realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { spawn } from "node:child_process";
import { Duplex } from "node:stream";
import { mountPath, type windowsRuntime } from "./windows-runtime";
import { WebSocket } from "ws";

type Pending = { resolve(value: any): void; reject(error: Error): void };

// Bun's built-in ws shim doesn't implement ws+unix. Load the installed Node
// implementation only when connecting to the local Codex control socket.
type Windows = ReturnType<typeof windowsRuntime>;
function openSocket(home: string, win: Windows, command?:string[]) {
  const load = createRequire(import.meta.url);
  const NodeWS: typeof WebSocket = typeof Bun === "undefined" ? WebSocket : load(join(dirname(load.resolve("ws/package.json")), "lib/websocket.js"));
  if (win || command) {
    // Codex's proxy bridges the Windows control socket to stdio. Run the
    // WebSocket handshake over these pipes, without opening a TCP listener.
    const proxy = spawn(command ? "ssh" : win!.executable, command || ["app-server", "proxy"], {
      cwd: win?.roots[0], stdio: ["pipe", "pipe", "ignore"],
    });
    proxy.stdin.on("error", () => {});
    const stream = Duplex.from({ readable: proxy.stdout, writable: proxy.stdin });
    stream.on("error", () => {});
    const pipe = Object.assign(stream, { setTimeout: () => stream, setNoDelay: () => stream });
    proxy.on("error", error => pipe.destroy(error));
    const socket = new NodeWS("ws://localhost/", {
      handshakeTimeout: command ? 20000 : 3000, createConnection: () => pipe,
    });
    socket.once("close", () => { pipe.destroy(); proxy.kill(); });
    return socket;
  }
  const path = realpathSync(join(home, "app-server-control", "app-server-control.sock"));
  const stat = statSync(path);
  if (!stat.isSocket() || stat.uid !== process.getuid?.() || path.includes(":"))
    throw new Error("Invalid Codex control socket");
  return new NodeWS("ws+unix://" + path + ":/", { handshakeTimeout: 3000 });
}

export class DaemonClient {
  private socket?: WebSocket;
  private connecting?: Promise<void>;
  private pending = new Map<number, Pending>();
  private seq = 0;
  private stopped = false;
  onMessage = (_message: any) => {};
  onDisconnect = () => {};

  constructor(private home: () => string, private win: Windows = null,
    private ssh?: {args:string[]; ready:(info:any)=>void}) {}

  async ready() {
    if (this.stopped) throw new Error("Codex WebUI is shutting down");
    const attempt = this.connecting ??= this.connect();
    try { await attempt; }
    catch (error) {
      if (this.connecting === attempt) this.connecting = undefined;
      throw error;
    }
  }

  private async connect() {
    const home = this.home();
    const socket = this.socket = openSocket(home, this.win, this.ssh?.args);
    let ready = false;
    socket.on("error", () => socket.terminate());
    socket.on("close", () => {
      if (this.socket !== socket) return;
      this.socket = undefined;
      this.connecting = undefined;
      for (const pending of this.pending.values()) pending.reject(new Error("Codex daemon connection exited"));
      this.pending.clear();
      if (ready && !this.stopped) this.onDisconnect();
    });
    socket.on("message", data => {
      let msg;
      try { msg = JSON.parse(data.toString()); } catch { socket.terminate(); return; }
      if (msg?.method) {
        if (ready) this.onMessage(msg);
        return;
      }
      const pending = this.pending.get(msg?.id);
      if (!pending) return;
      this.pending.delete(msg.id);
      if (msg.error) pending.reject(new Error(msg.error.message || "Codex daemon request failed"));
      else pending.resolve(msg.result);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        socket.once("open", resolve);
        socket.once("close", () => reject(new Error("Codex daemon unavailable")));
      });
      const info = await this.rpc("initialize", {
        clientInfo: { name: "codex-webui", title: "Codex WebUI", version: "0.2.0" },
        capabilities: { experimentalApi: true },
      }, 4000);
      if (!this.ssh && realpathSync(this.win ? mountPath(info.codexHome) : info.codexHome) !== realpathSync(home)) throw new Error("Unexpected Codex home");
      this.send({ method: "initialized", params: {} });
      ready = true;
      this.ssh?.ready(info);
    } catch (error) {
      socket.terminate();
      throw error;
    }
  }

  send(message: any) {
    if (this.stopped || this.socket?.readyState !== 1) throw new Error("Codex daemon connection exited");
    this.socket.send(JSON.stringify(message));
  }

  private rpc(method: string, params: any, timeout: number) {
    const id = ++this.seq;
    return new Promise<any>((resolve, reject) => {
      this.send({ id, method, params });
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Codex daemon request timed out: ${method}`));
      }, timeout);
      this.pending.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value); },
        reject: error => { clearTimeout(timer); reject(error); },
      });
    });
  }

  async request(method: string, params: any) {
    await this.ready();
    return this.rpc(method, params, 30000);
  }

  close() {
    this.stopped = true;
    this.socket?.terminate();
  }
}
