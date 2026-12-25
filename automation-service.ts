import { automationResults, canPause, isAutomationId, recordedAutomations } from "./public/automation-data.js";

type Request = (method:string, params:object) => Promise<any>;

// Never pass a browser-provided tool name, server, prompt or schedule through
// to MCP. Calls use a private ephemeral thread so opening history cannot
// resume the user's conversation or acquire its writer lock.
export class AutomationService {
  private observed = new Set<string>();
  private context?: Promise<string>;
  private pending = new Set<string>();

  constructor(private request:Request) {}

  reset() {
    this.observed.clear();
    this.context = undefined;
  }

  record(turnId:string, item:any) {
    if (!turnId) return;
    for (const entry of recordedAutomations(item)) {
      const key = turnId + ":" + entry.id;
      this.observed.delete(key);
      this.observed.add(key);
      if (this.observed.size > 1024) this.observed.delete(this.observed.values().next().value!);
    }
  }

  private async call(id:string, pause = false) {
    this.context ??= this.request("thread/start", {
      ephemeral:true, approvalPolicy:"never", sandbox:"read-only",
    }).then(({thread}) => {
      if (!thread?.ephemeral || !thread.id) throw new Error("Temporary thread unavailable");
      return thread.id;
    });
    try {
      const threadId = await this.context;
      return await this.request("mcpServer/tool/call", {
        threadId, server:"codex_apps",
        tool:pause ? "automations.update" : "automations.peek",
        arguments:pause ? {jawbone_id:id, is_enabled:false} : {jawbone_id:id},
      });
    } catch {
      this.context = undefined;
      throw new Error("Scheduled task unavailable");
    }
  }

  private async read(id:string) {
    const task = automationResults(await this.call(id)).find((entry:any) => entry.id === id);
    if (!task) throw new Error("Scheduled task unavailable");
    const {title, schedule_status, is_enabled, display_schedule, schedule, next_run_time, updated_at} = task;
    return {id, title, schedule_status, is_enabled, display_schedule, schedule, next_run_time, updated_at};
  }

  async handle(method:string, params:any) {
    const {turnId, id} = params;
    if (!isAutomationId(id) || typeof turnId !== "string" || !this.observed.has(turnId + ":" + id))
      throw new Error("Unrecognized scheduled task");
    if (method === "host/automation/read") return this.read(id);
    if (method !== "host/automation/pause" || params.confirmed !== true || this.pending.has(id))
      throw new Error("Pause not confirmed or already pending");
    this.pending.add(id);
    try {
      const current = await this.read(id);
      if (!canPause(current)) return current;
      if (!current.title || current.title !== params.title || current.updated_at !== params.updatedAt)
        throw new Error("Scheduled task changed");
      const update = await this.call(id,true);
      if (update?.isError || update?.structuredContent?.isError) throw new Error("Pause failed");
      // The scheduler is authoritative, even if the write response was sparse.
      const task = await this.read(id);
      if (task.is_enabled !== false || task.schedule_status !== "paused") throw new Error("Pause not verified");
      return task;
    } finally {
      this.pending.delete(id);
    }
  }
}
