import { commandSuggestions, submittedCommand, loadAgentThreads } from "../public/slash-commands.js";
import { describe, expect, test } from "bun:test";
import { DEFAULT_TURN_PAGE_SIZE, applyComposerSuggestion, createLatestRequestGate, createTurnWindow, filterAppModels, formatMessageTime, getComposerAutocomplete, resolveComposerPlaceholder, selectModelState, workingHeading } from "../public/ui-core.js";

test("message times shorten by local calendar day and year", () => {
  const date = new Date(2025, 11, 31, 9, 7, 4);
  const format = (now: Date) => formatMessageTime(date, now, "昨天");
  expect(format(new Date(2025, 11, 31, 23, 59))).toEqual({short:"09:07", full:"2025-12-31 09:07:04"});
  expect(format(new Date(2026, 0, 1, 23, 59)).short).toBe("昨天 09:07");
  expect(format(new Date(2026, 0, 2)).short).toBe("2025-12-31 09:07");
  expect(formatMessageTime(new Date(2026, 1, 1, 0, 5), new Date(2026, 1, 3), "Yesterday").short).toBe("02-01 00:05");
});

describe("conversation turn window", () => {
  test("uses a small default page for fast first paint", () => {
    expect(DEFAULT_TURN_PAGE_SIZE).toBe(5);
  });

  test("opens a long conversation with only the newest turns", () => {
    const turns = Array.from({ length: 2693 }, (_, i) => ({ id: `turn-${i}` }));
    const view = createTurnWindow(turns, 80);
    expect(view.visible).toHaveLength(80);
    expect(view.visible[0].id).toBe("turn-2613");
    expect(view.hiddenCount).toBe(2613);
  });

  test("loads an older page without losing the newest turns", () => {
    const turns = Array.from({ length: 200 }, (_, i) => ({ id: `turn-${i}` }));
    const first = createTurnWindow(turns, 80);
    const second = createTurnWindow(turns, 80, first.start, 80);
    expect(second.visible).toHaveLength(160);
    expect(second.visible[0].id).toBe("turn-40");
    expect(second.visible.at(-1)?.id).toBe("turn-199");
    expect(second.hiddenCount).toBe(40);
  });
});

describe("latest request gate", () => {
  test("invalidates an older async response when a new request starts", () => {
    const gate = createLatestRequestGate();
    const oldRequest = gate.next();
    const currentRequest = gate.next();
    expect(gate.isCurrent(oldRequest)).toBe(false);
    expect(gate.isCurrent(currentRequest)).toBe(true);
  });
});

describe("model selection", () => {
  test("keeps the full catalog for the desktop model picker", () => {
    const models = [
      { model: "gpt-6-astra", displayName: "GPT-6-Astra" },
      { model: "o3", displayName: "o3" },
      { model: "codex-mini", displayName: "Codex Mini" },
      { id: "gpt-6.1-sol", displayName: "GPT-6.1-Sol" },
      { id: "group/fast", displayName: "Fast routing group" },
    ];
    expect(filterAppModels(models)).toEqual(models);
    expect(filterAppModels(models)).not.toBe(models);
    expect(filterAppModels(null)).toEqual([]);
  });

  test("selects a model and its advertised default effort", () => {
    const models = [
      { model: "gpt-6-luna", defaultReasoningEffort: "medium", supportedReasoningEfforts: [{ reasoningEffort: "medium" }] },
      { model: "gpt-6.1-sol", defaultReasoningEffort: "low", supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "xhigh" }] },
    ];
    expect(selectModelState(models, "gpt-6.1-sol")).toEqual({ model: "gpt-6.1-sol", effort: "low", efforts: ["low", "xhigh"] });
  });

  test("falls back to the catalog default when saved model is missing", () => {
    const models = [
      { model: "gpt-6-astra", isDefault: true, defaultReasoningEffort: "medium", supportedReasoningEfforts: [{ reasoningEffort: "medium" }] },
    ];
    expect(selectModelState(models, "removed-model").model).toBe("gpt-6-astra");
  });

  test("uses configured defaults only for the intended model and supported efforts", () => {
    const efforts = ["medium", "xhigh"].map(reasoningEffort => ({ reasoningEffort }));
    const models = [
      { model: "other", isDefault: true, defaultReasoningEffort: "medium", supportedReasoningEfforts: efforts },
      { model: "gpt-6.3-astra", defaultReasoningEffort: "medium", supportedReasoningEfforts: efforts },
    ];
    const defaults = { model: "gpt-6.3-astra", effort: "xhigh" };
    expect(selectModelState(models, null, defaults)).toMatchObject({ model: defaults.model, effort: "xhigh" });
    expect(selectModelState(models, "removed", defaults).model).toBe(defaults.model);
    expect(selectModelState(models, "other", defaults)).toMatchObject({ model: "other", effort: "medium" });
    expect(selectModelState(models, null, { ...defaults, effort: "invalid" }).effort).toBe("medium");
    expect(selectModelState(models.slice(0, 1), null, defaults).effort).toBe("medium");
  });
});

describe("composer placeholder", () => {
  test("matches the native state priority and follow-up variants", () => {
    expect(resolveComposerPlaceholder({ isGoalModeActive: true, isPlanModeActive: true })).toBe("Describe your goal, define measurable outcomes for best results");
    expect(resolveComposerPlaceholder({ isPlanModeActive: true })).toBe("Describe your task to generate a plan...");
    expect(resolveComposerPlaceholder({ placeholderText: "Waiting for worktree setup…" })).toBe("Waiting for worktree setup…");
    expect(resolveComposerPlaceholder({ followUpType: "local", composerMode: "local" })).toBe("Ask for follow-up changes");
    expect(resolveComposerPlaceholder({ followUpType: "local", composerMode: "local", isBackgroundSubagentsPanelVisible: true })).toBe("Ask for follow up changes or @ to tag an agent");
    expect(resolveComposerPlaceholder({ followUpType: "cloud", composerMode: "local" })).toBe("Create a new local task that references this cloud task");
    expect(resolveComposerPlaceholder({ followUpType: "cloud", composerMode: "cloud", cloudStartingState: "working-tree" })).toBe("Create a new cloud task that includes your current code and will reference this task");
    expect(resolveComposerPlaceholder({ composerMode: "cloud" })).toBe("Ask Codex to do anything in the cloud");
    expect(resolveComposerPlaceholder({ isHome: true, composerMode: "local" })).toBe("Do anything");
  });
});

describe("composer autocomplete", () => {
  test("recognizes slash commands only in the leading composer token", () => {
    expect(getComposerAutocomplete("/pla", 4)).toEqual({ type: "slash", query: "pla", start: 0, end: 4 });
    expect(getComposerAutocomplete("  /model", 8)).toEqual({ type: "slash", query: "model", start: 2, end: 8 });
    expect(getComposerAutocomplete("explain /plan", 13)).toBeNull();
  });

  test("mobile slash suggestions include /new and keep chat-only actions scoped", () => {
    expect(getComposerAutocomplete("／new ")).toEqual({type:"slash",query:"new",start:0,end:5});
    expect(commandSuggestions("ne", true)[0].id).toBe("new");
    expect(commandSuggestions("", false).map(i=>i.id)).not.toContain("fork");
    const ids=commandSuggestions("", true).map(i=>i.id);
    expect(new Set(ids).size).toBe(ids.length);
    for(const id of ids) expect(submittedCommand("/"+id)?.id).toBe(id);
    expect(submittedCommand(" ／NEW ")?.id).toBe("new");
    expect(commandSuggestions("subagent", true).map(i=>i.id)).toEqual(["subagents"]);
    expect(commandSuggestions("sub", false)).toEqual([]);
    expect(submittedCommand("／SubAgent")?.id).toBe("subagents");
    for (const value of ["/ne", "see /new", "/new/file", "/new message", "/new\ntext", "@new"]) {
      expect(submittedCommand(value)).toBeNull();
    }
  });

  test("subagents follow spawn links through paginated descendants, ignoring forks and unrelated trees", async () => {
    const main={id:"main",forkedFromId:"another"};
    const parent={id:"agent",parentThreadId:"main"};
    const active={id:"nested",sessionId:"nested",source:{subAgent:{thread_spawn:{parent_thread_id:"agent"}}}};
    const result=await loadAgentThreads(active, async (method:string,params:any)=>{
      if(method==="thread/read"){
        expect(params.includeTurns).toBe(false);
        return {thread:params.threadId==="main"?main:parent};
      }
      expect(method).toBe("thread/list");
      expect(params.ancestorThreadId).toBe("main");
      expect(params.sourceKinds).toEqual(["subAgentThreadSpawn"]);
      return params.cursor
        ? {data:[parent,active,{id:"sibling",parentThreadId:"main"}]}
        : {data:[{id:"child",parentThreadId:"sibling"},{id:"other",parentThreadId:"another"}],nextCursor:"page2"};
    },()=>true);
    expect(result[0]).toBe(main);
    expect(result.map(t=>t.id).sort()).toEqual(["agent","child","main","nested","sibling"]);
  });

  test("recognizes an at mention at the cursor and replaces only that token", () => {
    const match = getComposerAutocomplete("review @pack next", 12);
    expect(match).toEqual({ type: "mention", query: "pack", start: 7, end: 12 });
    expect(applyComposerSuggestion("review @pack next", match!, "@package.json")).toEqual({ text: "review @package.json next", cursor: 20 });
  });

  test("adds a trailing space when completing at the end", () => {
    const slash = getComposerAutocomplete("/plan", 5)!;
    expect(applyComposerSuggestion("/plan", slash, "/plan")).toEqual({ text: "/plan ", cursor: 6 });
  });
});

test("working titles use complete headings only, across summary parts", () => {
  expect(workingHeading(["**Checking files**\n\nDetails", "**Verifying"])).toBe("Checking files");
  expect(workingHeading(["**Checking files**\n\nDetails\n\n**Running tests**"])).toBe("Running tests");
  expect(workingHeading(["## 校验结果\n\nDetails"])).toBe("校验结果");
  expect(workingHeading(["plain text with **emphasis**", "**unfinished"])).toBe("");
  expect(workingHeading(undefined)).toBe("");
});
