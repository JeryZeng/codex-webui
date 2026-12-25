import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

type Choice = { model: string; effort: string; fast: boolean };
type Snapshot = {
  revision: number;
  latest: Choice | null;
  threads: Record<string, Choice>;
  models: Record<string, Choice>;
};
type Listener = (message: any) => void;

export class ModelPreferences {
  private cache = new Map<string, Snapshot>();
  private listeners = new Map<string, Set<Listener>>();

  constructor(private directory = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"),
    "codex-webui", "model-preferences")) {}

  private file(runtime: string) {
    if (!/^(?:wsl|windows|r[0-9a-f]{20})$/.test(runtime)) throw new Error("Invalid runtime");
    return join(this.directory, runtime + ".json");
  }

  read(runtime: string): Snapshot {
    const cached = this.cache.get(runtime);
    if (cached) return cached;
    let state: Snapshot;
    try {
      state = JSON.parse(readFileSync(this.file(runtime), "utf8"));
      if (!Number.isSafeInteger(state.revision) || !state.threads || !state.models)
        throw new Error("Invalid model preferences");
    } catch (error:any) {
      if (error.code !== "ENOENT") throw error;
      state = {revision:0, latest:null, threads:{}, models:{}};
    }
    this.cache.set(runtime, state);
    return state;
  }

  watch(runtime: string, send: Listener) {
    const listeners = this.listeners.get(runtime) ?? new Set();
    this.listeners.set(runtime, listeners);
    listeners.add(send);
    try { send({type:"model/preferences", snapshot:this.read(runtime)}); }
    catch { send({type:"model/preferences", error:true}); }
    return () => {
      listeners.delete(send);
      if (!listeners.size) this.listeners.delete(runtime);
    };
  }

  save(runtime: string, input: any) {
    const { threadId, model, effort, fast, initial = false } = input || {};
    if (!(threadId === null || (typeof threadId === "string" && /^[\w-]{1,128}$/.test(threadId))) ||
        typeof model !== "string" || !/^[^\s\x00-\x1f\x7f]{1,200}$/.test(model) ||
        typeof effort !== "string" || !/^[\w-]{1,32}$/.test(effort) ||
        typeof fast !== "boolean" || typeof initial !== "boolean" || (initial && !threadId))
      throw new TypeError("Invalid model preference");
    const current = this.read(runtime);
    // A delayed first send must never overwrite a newer explicit choice or
    // change what the next new chat will inherit.
    if (initial && Object.hasOwn(current.threads, threadId)) return current;
    const value = {model, effort, fast};
    const next: Snapshot = {
      revision: current.revision + 1,
      latest: initial ? current.latest : value,
      threads: threadId ? {...current.threads, [threadId]:value} : current.threads,
      models: initial ? current.models : {...current.models, [model]:value},
    };
    const file = this.file(runtime);
    const temp = file + "." + randomUUID();
    mkdirSync(this.directory, {recursive:true, mode:0o700});
    try {
      writeFileSync(temp, JSON.stringify(next), {flag:"wx",mode:0o600});
      renameSync(temp,file);
    } finally { rmSync(temp,{force:true}); }
    this.cache.set(runtime,next);
    const change = {type:"model/preferences", revision:next.revision, threadId, initial, value};
    for (const send of this.listeners.get(runtime) || []) {
      try { send(change); } catch { /* A reconnect receives a complete snapshot. */ }
    }
    return next;
  }
}

// Only the authenticated gateway uses this store, including for SSH and Docker.
export const modelPreferences = new ModelPreferences();
