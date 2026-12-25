import { expect, test } from "bun:test";
import { AutomationService } from "../automation-service";
import { renderAssistantMarkdown, copyAssistantText } from "../public/rendering.js";
import { isAllowedBrowserRpcMethod } from "../server-security.js";

const id = "Automation_" + "a".repeat(32);
const marker = "\ue200genui\ue202" + JSON.stringify({display_automation:{automation_id:id}}) + "\ue201";
const active = {id,title:"Scheduled <check>",schedule_status:"active",is_enabled:true,
  schedule:"RRULE:FREQ=DAILY;INTERVAL=2",next_run_time:"2030-12-01T14:00:00+08:00",updated_at:"1",prompt:"private"};
const paused = {...active,schedule_status:"paused",is_enabled:false};
const result = (task:any) => ({structuredContent:{structuredContent:{automations:[task]}}});
const item = {server:"codex_apps",type:"mcpToolCall",tool:"automations.peek",status:"completed",result:result(active)};
const params = {turnId:"turn", id, title:active.title, updatedAt:"1", confirmed:true};

test("render the recorded task without exposing tool input or creating fake controls from prose", () => {
  const activities = [item];
  const body = renderAssistantMarkdown("Done\n\n" + marker, {activities});
  expect(body).toContain('class="automation-card"');
  expect(body).toContain("Scheduled &lt;check&gt;");
  expect(body).toContain("Every 2 days");
  expect(body).toContain("2030-12-01 14:00 UTC+08:00");
  expect(body).not.toMatch(/private|display_automation|genui|<button/);
  expect(copyAssistantText(marker,activities)).not.toContain(id);
  expect(renderAssistantMarkdown(marker)).not.toContain("data-automation-id");
  expect(renderAssistantMarkdown(marker.slice(0,-3))).not.toContain("genui");
  expect(renderAssistantMarkdown("`" + marker + "`")).toContain("display_automation");
  const old = renderAssistantMarkdown(marker,{activities:[item,{...item,result:result(paused)}]});
  expect(old).toContain("Paused at the time");
  expect(old).not.toContain("2030");
});

function fixture() {
  const calls:any[] = [];
  let task = active;
  const service = new AutomationService(async (method,params:any) => {
    if (method === "thread/start") {
      expect(params.ephemeral).toBe(true);
      return {thread:{id:"temp",ephemeral:true}};
    }
    expect(method).toBe("mcpServer/tool/call");
    expect(params.server).toBe("codex_apps");
    calls.push(params);
    if (params.tool === "automations.update") task=paused;
    return result(task);
  });
  service.record("turn",item);
  return {service,calls,setTask:(value:typeof active)=>task=value};
}

test("only an observed task can be read, and pausing requires confirmation and an unchanged active task", async () => {
  const {service,calls,setTask}=fixture();
  const pause = (overrides = {}) => service.handle("host/automation/pause",{...params,...overrides});
  expect(isAllowedBrowserRpcMethod("mcpServer/tool/call")).toBe(false);
  expect(isAllowedBrowserRpcMethod("host/automation/pause")).toBe(true);
  await expect(pause({turnId:"other"})).rejects.toThrow();
  await expect(pause({confirmed:false})).rejects.toThrow();
  expect(calls).toHaveLength(0);
  const read = await service.handle("host/automation/read",params);
  expect(read.title).toBe(active.title);
  expect(read).not.toHaveProperty("prompt");
  await expect(pause({updatedAt:"0"})).rejects.toThrow();
  await expect(pause({title:"different"})).rejects.toThrow();
  setTask(paused);
  expect((await pause()).schedule_status).toBe("paused");
  expect(calls.every(call=>call.tool==="automations.peek")).toBe(true);
  service.reset();
  await expect(service.handle("host/automation/read",params)).rejects.toThrow();
});

test("pause submits only is_enabled=false once and reads the result back", async () => {
  const {service,calls}=fixture();
  const operation=service.handle("host/automation/pause",{...params,prompt:"ignored",is_enabled:true});
  await expect(service.handle("host/automation/pause",params)).rejects.toThrow();
  expect((await operation).is_enabled).toBe(false);
  expect(calls.map(call=>call.tool)).toEqual(["automations.peek","automations.update","automations.peek"]);
  expect(calls[1].arguments).toEqual({jawbone_id:id,is_enabled:false});
});
