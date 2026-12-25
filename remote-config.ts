import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";

export type Environment = {
  id: string; name: string; container: string; containerUser: string; cwd: string; codex: string;
};
export type Server = {
  id: string; name: string; host: string; user: string; port: number | null; identity: string;
  environments: Environment[];
};
export type Target = { server: Server; env: Environment };
const uid = () => "r" + randomBytes(10).toString("hex");
const idPattern = /^r[0-9a-f]{20}$/;
const identifier = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/;
function field(value: unknown, label: string, pattern?: RegExp, required = false, limit = 128) {
  const text = typeof value === "string" ? value.trim() : "";
  if ((!text && required) || text.length > limit || /[\x00-\x1f\x7f]/.test(text) || (text && pattern && !pattern.test(text)))
    throw new Error("请检查" + label);
  return text;
}
export function serverFields(s: any) {
  const port = s.port == null || s.port === "" ? null : Number(s.port);
  if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535)) throw new Error("SSH 端口无效");
  return {
    name: field(s.name, "服务器名称", undefined, true, 40),
    host: field(s.host, "主机名或 SSH 别名", /^[a-zA-Z0-9_:][a-zA-Z0-9_.:-]*$/, true, 253),
    user: field(s.user, "SSH 用户名", identifier), port,
    identity: field(s.identity, "密钥文件名（仅限 ~/.ssh 下的文件名）", identifier),
  };
}
export function environmentFields(e: any) {
  const container = field(e.container, "容器名", identifier);
  return {
    name: field(e.name, "环境名称", undefined, true, 40), container,
    containerUser: container ? field(e.containerUser, "容器用户", /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*(?::[a-zA-Z0-9_.-]+)?$/) : "",
    cwd: field(e.cwd, "工作目录（绝对路径）", /^\//, false, 1024),
    codex: field(e.codex, "Codex 路径（绝对路径）", /^\//, false, 1024),
  };
}

export function sshArgs(s: Server, command: string) {
  return [
    "-T", "-C", "-oBatchMode=yes", "-oStrictHostKeyChecking=yes", "-oForwardAgent=no",
    "-oClearAllForwardings=yes", "-oForwardX11=no", "-oPermitLocalCommand=no",
    "-oConnectTimeout=10", "-oServerAliveInterval=15", "-oServerAliveCountMax=3",
    ...(process.env.CODEX_WEBUI_SSH_CONFIG ? ["-F", process.env.CODEX_WEBUI_SSH_CONFIG] : []),
    ...(s.identity ? ["-oIdentitiesOnly=yes", "-i", join(homedir(), ".ssh", s.identity)] : []),
    ...(s.port ? ["-p", String(s.port)] : []), ...(s.user ? ["-l", s.user] : []),
    "--", s.host, command,
  ];
}
export const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
export function remoteCommand(env: Environment, script: string) {
  const args = env.container ? ["docker", "exec", "-i", ...(env.containerUser ? ["-u", env.containerUser] : []), env.container] : [];
  // A non-interactive SSH shell does not necessarily load the user's profile.
  const path = 'export PATH="$PATH:$HOME/.local/bin:$HOME/.npm-global/bin:/usr/local/bin:/opt/homebrew/bin"; ';
  return [...args, "sh", "-c", path + script].map(quote).join(" ");
}
export function codexCommand(env: Environment, script:string) {
  const cd = env.cwd ? "cd "+quote(env.cwd) : 'cd "$HOME"';
  const path = env.codex ? 'export PATH='+quote(dirname(env.codex))+':"$PATH"; ' : "";
  return remoteCommand(env, path + 'bin='+quote(env.codex || "codex")+'; ' +
    'if ! command -v "$bin" >/dev/null; then for dir in "$HOME"/.nvm/versions/node/v*/bin; do ' +
    'if test -x "$dir/codex"; then export PATH="$dir:$PATH"; fi; done; fi; ' +
    cd+' || exit 1; '+script);
}
export function nodeCommand(env: Environment, script: string) {
  const path = env.codex ? 'export PATH=' + quote(dirname(env.codex)) + ':$PATH; ' : "";
  const nvm = 'for dir in "$HOME"/.nvm/versions/node/v*/bin; do if [ -x "$dir/node" ]; then PATH="$dir:$PATH"; fi; done; ';
  return remoteCommand(env, nvm + path + "exec node -e " + quote(script) + " -- " + quote(env.cwd) + " " + quote(env.codex || "codex"));
}
export function sshError(message: string) {
  if (/node: (?:command )?not found|Node.js 20\+ required/.test(message))
    return "目标环境需要 Node.js 20 或更高版本，请检查非交互式 shell 的 PATH";
  if (/spawnSync .* ENOENT|Codex unavailable/.test(message))
    return "找不到可执行的 Codex，请检查目标环境的 PATH 或填写 Codex 绝对路径";
  if (/host key verification failed|host identification has changed/i.test(message))
    return "SSH 主机密钥未信任或已变更，请先在 WebUI 主机上核对指纹并更新 known_hosts";
  return message.trim().slice(-600) || "SSH 连接已断开，请检查地址、密钥和目标环境";
}
export function probe(server: Server, command: string) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn("ssh", sshArgs(server, command), {stdio:["ignore","pipe","pipe"],timeout:20000});
    let output = "", error = "";
    child.stdout.setEncoding("utf8").on("data", data => {
      output += data;
      if (output.length > 128000) child.kill();
    });
    child.stderr.setEncoding("utf8").on("data", data => error = (error + data).slice(-2048));
    child.on("error", reject);
    child.on("close", (code, signal) => code === 0 ? resolve(output.trim()) :
      reject(new Error(signal ? "SSH 测试超时或响应过大" : sshError(error))));
  });
}

export class RemoteStore {
  servers: Server[] = [];
  private loadError = false;
  check() {
    if (this.loadError) throw new Error("无法读取 servers.json，请检查文件内容和权限并重启 WebUI");
  }
  constructor(private file = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "codex-webui", "servers.json")) {
    try {
      const data = JSON.parse(readFileSync(file, "utf8"));
      const ids = new Set<string>();
      const id = (v: string) => {
        if (!idPattern.test(v) || ids.has(v)) throw new Error("无效或重复的远程环境 ID");
        ids.add(v);
        return v;
      };
      this.servers = data.servers.map((s: Server) => ({id:id(s.id), ...serverFields(s),
        environments:s.environments.map(e => ({id:id(e.id), ...environmentFields(e)}))}));
    } catch (err: any) {
      if (err.code !== "ENOENT") {
        this.loadError = true;
        console.error("[codex-webui] Failed to read remote server settings");
      }
    }
  }
  get(id: string): Target | undefined {
    for (const server of this.servers) {
      const env = server.environments.find(e => e.id === id);
      if (env) return {server, env};
    }
  }
  menu() {
    return this.servers.map(s => ({name:s.name, environments:s.environments.map(e => ({
      id:e.id, name:e.name, docker:!!e.container,
    }))}));
  }
  async action(input: any) {
    this.check();
    const { action, serverId, envId } = input;
    if (action === "testSSH") {
      await probe({...serverFields(input), id:"", environments:[]}, "true");
      return {message:"SSH 连接成功"};
    }
    const next = structuredClone(this.servers);
    const server = next.find(s => s.id === serverId);
    if (action === "saveServer" && !serverId) {
      next.push({id:uid(), ...serverFields(input), environments:[]});
    } else if (!server) throw new Error("请先保存服务器");
    else if (action === "containers") {
      const output = await probe(server, "docker ps --format '{{.Names}}'");
      return {containers:output.split(/\r?\n/).filter(name => identifier.test(name))};
    } else if (action === "testEnv") {
      const env = {id:"", ...environmentFields(input)};
      const version = await probe(server, codexCommand(env, `
        "$bin" --version && "$bin" app-server proxy --help >/dev/null &&
        "$bin" app-server daemon version && pwd
      `));
      return {message:version.slice(-500)};
    } else if (action === "saveServer") {
      const fields = serverFields(input);
      // A tab opened before a destination change must not send the old
      // conversation, file paths or drafts to the replacement machine.
      if (server.host !== fields.host || server.user !== fields.user || server.port !== fields.port || server.identity !== fields.identity) {
        for (const env of server.environments) env.id = uid();
      }
      Object.assign(server, fields);
    }
    else if (action === "removeServer") next.splice(next.indexOf(server), 1);
    else {
      const env = server.environments.find(e => e.id === envId);
      if (action === "saveEnv" && !envId) server.environments.push({id:uid(), ...environmentFields(input)});
      else if (!env) throw new Error("环境不存在");
      else if (action === "saveEnv") {
        const fields = environmentFields(input);
        if (env.container !== fields.container || env.containerUser !== fields.containerUser ||
            env.cwd !== fields.cwd || env.codex !== fields.codex) env.id = uid();
        Object.assign(env,fields);
      }
      else if (action === "removeEnv") server.environments.splice(server.environments.indexOf(env), 1);
      else throw new Error("未知操作");
    }
    mkdirSync(dirname(this.file), {mode:0o700, recursive:true});
    const tmp = this.file + "." + uid();
    try {
      writeFileSync(tmp, JSON.stringify({servers:next}, null, 2) + "\n", {mode:0o600,flag:"wx"});
      renameSync(tmp, this.file);
    } finally { rmSync(tmp, {force:true}); }
    this.servers = next;
    return {servers:next};
  }
}
