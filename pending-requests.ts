import { randomUUID } from "node:crypto";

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
