import { createHash, randomUUID } from "node:crypto";

const supported = new Set([
  "item/tool/requestUserInput", "item/commandExecution/requestApproval",
  "item/fileChange/requestApproval", "item/permissions/requestApproval",
]);
type RequestId = string | number;
type Request = { id: RequestId; method: string; params: { threadId: string; turnId: string }; requestKey: string };

// Requests belong to a single live app-server process. Never persist questions or answers.
export class PendingRequests {
  private entries = new Map<RequestId, Request>();

  add(message: any) {
    if (!supported.has(message.method) || !message.params?.threadId || this.entries.has(message.id)) return;
    const request: Request = { ...message, requestKey: randomUUID() };
    this.entries.set(message.id, request);
    return request;
  }

  has(id: RequestId) { return this.entries.has(id); }
  snapshot() { return [...this.entries.values()]; }
  clear() { this.entries.clear(); }

  resolve(id: RequestId, threadId: string) {
    const request = this.entries.get(id);
    if (request && (!threadId || threadId === request.params.threadId)) this.entries.delete(id);
  }

  end(threadId: string, turnId?: string) {
    for (const { id, params } of this.entries.values()) {
      if (threadId === params.threadId && (!turnId || turnId === params.turnId)) this.entries.delete(id);
    }
  }

  // Check and write synchronously so two connected clients cannot both respond.
  answer(id: RequestId, key: string, write: () => void) {
    const request = this.entries.get(id);
    if (!request || request.requestKey !== key) throw new Error("Request expired or already answered");
    write();
    this.entries.delete(id);
    return { requestId: id, threadId: request.params.threadId };
  }
}

// Daemon and stdio JSON-RPC ids overlap. Rotate the browser id on disconnect
// so stale cards cannot answer a new request, while keeping the notification
// target for an identical outstanding question replayed by thread/resume.
export class DaemonRequests extends PendingRequests {
  private generation = 0;
  private replay = new Map<string, string>();

  private key(message: any) {
    return createHash("sha256").update(JSON.stringify([message.method, message.params])).digest("hex");
  }

  browserId(id: RequestId) {
    return `daemon:${this.generation}:${JSON.stringify(id)}`;
  }

  originalId(id: string): RequestId {
    return JSON.parse(id.slice(`daemon:${this.generation}:`.length));
  }

  override add(message: any) {
    const request = super.add(message);
    if (!request || !this.replay.size) return request;
    const key = this.key(request);
    request.requestKey = this.replay.get(key) ?? request.requestKey;
    this.replay.delete(key);
    return request;
  }

  disconnect() {
    const stale = this.snapshot();
    for (const request of stale) {
      this.replay.set(this.key(request), request.requestKey);
      if (this.replay.size > 512) this.replay.delete(this.replay.keys().next().value!);
    }
    this.clear();
    this.generation++;
    return stale;
  }
}
