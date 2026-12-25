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

function scheduler() {
  let task = {...active,id:'b'.repeat(32)};
  const calls:any[] = [];
  let fail = false;
  const service = new AutomationService(async (method,params:any) => {
    if (method === "thread/start") return {thread:{id:"temp",ephemeral:true}};
    expect(method).toBe("mcpServer/tool/call");
    expect(params.server).toBe("codex_apps");
    calls.push(params);
    const args = params.arguments;
    if (fail) return {structuredContent:{structuredContent:{success:false,automations:[]}}};
    if (params.tool === "automations.peek") return result(task);
    if (params.tool === "automations.create") {
      task = {...task,...args};
      return {structuredContent:{automation:task,success:true}};
    }
    expect(params.tool).toBe("automations.update");
    task = {...task,...args,updated_at:String(Number(task.updated_at)+1)};
    task.schedule_status = task.is_enabled ? "active" : "paused";
    return {structuredContent:{success:true}};
  });
  return {service,calls,id:task.id,fail:()=>{fail=true;}};
}

const action = (name:string) => 'host/automation/'+name;
const timing = {zone:'Asia/Shanghai',start:'2099-02-03T08:30',repeat:'weekdays'};
const creation = {confirmed:true,title:'Reminder',prompt:'Send the summary',timing};

test("only listed IDs expose editor details and the list never includes prompts",async()=>{
  const {service,calls,id,fail}=scheduler();
  for (const name of ["list","details","create","update"]) expect(isAllowedBrowserRpcMethod(action(name))).toBe(true);
  await expect(service.handle(action("details"),{id})).rejects.toThrow();
  const list=await service.handle(action("list"),{});
  expect(calls[0].arguments).toEqual({});
  expect(list.tasks[0].id).toBe(id);
  expect(list.tasks[0]).not.toHaveProperty('prompt');
  expect((await service.handle(action("details"),{id})).prompt).toBe('private');
  service.reset();
  await expect(service.handle(action("details"),{id})).rejects.toThrow();
  fail();
  await expect(service.handle(action("list"),{})).rejects.toThrow();
});

test("panel updates check the version and confirmation, then send only changed fields",async()=>{
  const {service,calls,id}=scheduler();
  const update = (changes:object)=>service.handle(action('update'),{id,updatedAt:'1',confirmed:true,...changes});
  await expect(update({enabled:false})).rejects.toThrow();
  await service.handle(action('list'),{});
  await expect(update({confirmed:false,enabled:false})).rejects.toThrow();
  await expect(update({updatedAt:'old',enabled:false})).rejects.toThrow();
  await expect(update({schedule:'not allowed'})).rejects.toThrow();
  expect(calls.every(c=>c.tool==='automations.peek')).toBe(true);
  await update({prompt:'New content',server:'other',tool:'other'});
  expect(calls.at(-2).arguments).toEqual({jawbone_id:id,prompt:'New content'});
  expect(calls.at(-1).tool).toBe('automations.peek');
  expect((await update({updatedAt:'2',enabled:false})).schedule_status).toBe('paused');
  expect((await update({updatedAt:'3',enabled:true})).schedule_status).toBe('active');
  expect(calls.at(-2).arguments).toEqual({jawbone_id:id,is_enabled:true});
  await update({updatedAt:'4',timing:{...timing,repeat:'once'}});
  expect(calls.at(-2).arguments.schedule).toBe('BEGIN:VEVENT\nDTSTART:20990203T083000\nEND:VEVENT');
});

test("create accepts future wall times in an IANA zone and verifies the returned task",async()=>{
  const {service,calls,id}=scheduler();
  const create = (args:object)=>service.handle(action('create'),{...creation,...args});
  await expect(create({confirmed:false})).rejects.toThrow();
  for (const invalid of [{zone:'invalid'}, {start:'2001-02-03T00:00'}, {start:'2099-02-31T09:00'},
    {repeat:'daily\nEND:VEVENT'}, {zone:'America/New_York',start:'2035-03-11T02:30'}]) {
    await expect(create({timing:{...timing,...invalid}})).rejects.toThrow();
  }
  expect(calls.length).toBe(0);
  const pending=create({schedule:'bad rule',tool:'other'});
  await expect(create({})).rejects.toThrow();
  expect((await pending).id).toBe(id);
  expect(calls.map(c=>c.tool)).toEqual(['automations.create','automations.peek']);
  expect(calls[0].arguments).toEqual({title:creation.title,prompt:creation.prompt,default_timezone:timing.zone,
    timing_mode:'exact_schedule',thread_mode:'new_chat',schedule:'BEGIN:VEVENT\nDTSTART:20990203T083000\nRRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR\nEND:VEVENT'});
});
