import { automationResults, canPause, isAutomationId, recordedAutomations, wallTime } from "./public/automation-data.js";

type Request = (method:string, params:object) => Promise<any>;

function text(value:unknown, limit:number) {
  if (typeof value !== "string" || !value.trim() || value.length > limit) throw new Error("Invalid task details");
  return value.trim();
}

// Only accept form fields. Never interpolate an arbitrary RRULE or timezone.
function scheduleFields({start, repeat, zone}:any) {
  const rules = new Map([
    ["once", ""], ["daily","FREQ=DAILY"], ["weekly","FREQ=WEEKLY"],
    ["weekdays","FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"], ["monthly","FREQ=MONTHLY"],
  ]);
  const rule = rules.get(repeat);
  if (rule === undefined || typeof start !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(start)
      || typeof zone !== "string" || !/^[A-Za-z][\w+./-]{0,80}$/.test(zone)) throw new Error("Invalid schedule");
  const local = (date:Date) => wallTime(date,zone);
  const wall = Date.parse(start + ":00Z");
  if (!Number.isFinite(wall) || new Date(wall).toISOString().slice(0,16) !== start) throw new Error("Invalid schedule");
  // Resolve the UTC offset at the chosen date, including DST transitions.
  let instant = wall;
  for (let i = 0; i < 3; i++) {
    const offset = wall - Date.parse(local(new Date(instant)) + ":00Z");
    if (!offset) break;
    instant += offset;
  }
  if (local(new Date(instant)) !== start || instant <= Date.now()) throw new Error("Choose a valid future time");
  const lines = ["BEGIN:VEVENT", "DTSTART:" + start.replace(/[-:]/g,"") + "00"];
  if (rule) lines.push("RRULE:" + rule);
  return {schedule:[...lines,"END:VEVENT"].join("\n"), default_timezone:zone, timing_mode:"exact_schedule"};
}

function summary(task:any) {
  const {id, title, schedule_status, is_enabled, display_schedule, schedule, next_run_time, updated_at,
    default_timezone, timing_mode} = task;
  return {id, title, schedule_status, is_enabled, display_schedule, schedule, next_run_time, updated_at,
    default_timezone, timing_mode};
}

// Only fixed scheduler operations are exposed. Keep the private context separate
// from the conversation so opening the panel never takes its writer lock.
export class AutomationService {
  private observed = new Set<string>();
  private listed = new Set<string>();
  private context?: Promise<string>;
  private pending = new Set<string>();
  private generation = 0;

  constructor(private request:Request) {}

  reset() {
    this.observed.clear();
    this.listed.clear();
    this.context = undefined;
    this.generation++;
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

  private async call(operation:"peek"|"create"|"update", args:object) {
    const context = this.context ??= this.request("thread/start", {
      ephemeral:true, approvalPolicy:"never", sandbox:"read-only",
    }).then(({thread}) => {
      if (!thread?.ephemeral || !thread.id) throw new Error("Temporary thread unavailable");
      return thread.id;
    });
    let result;
    try {
      const threadId = await context;
      if (this.context !== context) throw new Error("Account changed");
      result = await this.request("mcpServer/tool/call", {
        threadId, server:"codex_apps", tool:"automations." + operation, arguments:args,
      });
    } catch {
      if (this.context === context) this.context = undefined;
      throw new Error("Scheduled task unavailable");
    }
    const outer = result?.structuredContent;
    const data = outer?.structuredContent ?? outer;
    if (this.context !== context || !data || result.isError || outer.isError || data.success === false || data.status === "ERROR")
      throw new Error("Scheduled task unavailable");
    return {data, tasks:automationResults(result)};
  }

  private async read(id:string) {
    const {tasks} = await this.call("peek",{jawbone_id:id});
    const task = tasks.find((entry:any) => entry.id === id);
    if (!task) throw new Error("Scheduled task unavailable");
    return task;
  }

  async handle(method:string, params:any) {
    const {turnId, id} = params;
    if (method === "host/automation/list") {
      const {data,tasks} = await this.call("peek",{});
      if (!Array.isArray(data.automations)) throw new Error("Scheduled task unavailable");
      this.listed = new Set(tasks.map((task:any)=>task.id));
      return {tasks:tasks.map(summary), partial:!!data.cursor || tasks.length !== data.automations.length};
    }
    const creating = method === "host/automation/create";
    const fromCard = method === "host/automation/read" || method === "host/automation/pause";
    if (!creating && (!isAutomationId(id) || (fromCard
      ? typeof turnId !== "string" || !this.observed.has(turnId + ":" + id)
      : !this.listed.has(id)))) throw new Error("Unrecognized scheduled task");
    if (method === "host/automation/read") return summary(await this.read(id));
    if (method === "host/automation/details") {
      const task = await this.read(id);
      return {...summary(task), prompt:task.prompt};
    }
    const key = creating ? "create" : id;
    if (params.confirmed !== true || this.pending.has(key)) throw new Error("Action not confirmed or already pending");
    this.pending.add(key);
    const generation = this.generation;
    try {
      if (creating) {
        const fields = {thread_mode:"new_chat", title:text(params.title,160), prompt:text(params.prompt,16000), ...scheduleFields(params.timing)};
        const {tasks,data} = await this.call("create",fields);
        const created = tasks[0]?.id ?? data.automation_id ?? data.jawbone_id;
        if (!isAutomationId(created) || generation !== this.generation) throw new Error("Creation not verified");
        const task = await this.read(created);
        this.listed.add(created);
        return summary(task);
      }
      if (method !== "host/automation/update" && !fromCard) throw new Error("Invalid task action");
      const current = await this.read(id);
      if (fromCard && !canPause(current)) return summary(current);
      if (generation !== this.generation || !current.updated_at || current.updated_at !== params.updatedAt ||
          (fromCard && (!current.title || current.title !== params.title))) throw new Error("Scheduled task changed");
      const fields:Record<string,unknown> = {};
      const enabled = fromCard ? false : params.enabled;
      if (typeof enabled === "boolean") {
        if (enabled ? current.schedule_status !== "paused" || current.is_enabled !== false : !canPause(current))
          throw new Error("Scheduled task changed");
        fields.is_enabled = enabled;
      } else {
        if (params.title !== undefined) fields.title = text(params.title,160);
        if (params.prompt !== undefined) fields.prompt = text(params.prompt,16000);
        if (params.timing) Object.assign(fields,scheduleFields(params.timing));
        if (!Object.keys(fields).length) throw new Error("No changes");
      }
      await this.call("update",{jawbone_id:id,...fields});
      if (generation !== this.generation) throw new Error("Account changed");
      const task = await this.read(id);
      if (typeof enabled === "boolean" && (task.is_enabled !== enabled || task.schedule_status !== (enabled ? "active" : "paused")))
        throw new Error("Status not verified");
      if (fields.title && task.title !== fields.title || fields.prompt && task.prompt !== fields.prompt ||
          fields.schedule && current.updated_at === task.updated_at && current.schedule === task.schedule)
        throw new Error("Edit not verified");
      return summary(task);
    } finally {
      this.pending.delete(key);
    }
  }
}
