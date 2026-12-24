import { expect, test } from "bun:test";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, createServer, type ClientHttp2Session } from "node:http2";
import { APNs, apnsConfig, apnsSender } from "../apns-service";
import { notificationText } from "../public/notification-text.js";

test("notification previews keep readable words and literal code without Markdown", () => {
  expect(notificationText("## **发布**\n> 已完成。\n- [x] [详情](./report.md)\n- ![结果](img.png)"))
    .toBe("发布 已完成。 详情 结果");
  expect(notificationText("**完成！**刷新页面。\n\n---\n\n~~旧版~~ *新版* &amp; `a_b`"))
    .toBe("完成！刷新页面。 旧版 新版 & a_b");
  expect(notificationText("列 A | 列 B\n--- | ---\n1 | 2\n\n```js\nx = a ** b\n```"))
    .toBe("列 A 列 B 1 2 x = a ** b");
  expect(notificationText("PR #12: a * b + C:\\src\\my_file.ts")).toBe("PR #12: a * b + C:\\src\\my_file.ts");
  expect(notificationText("[**成功**](" + "a".repeat(520) + ") 🚀继续", 4)).toBe("成功 🚀");
  expect(notificationText("---\n\n![](image.png)")).toBe("");
});

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const env = {
  CODEX_WEBUI_APNS_TEAM_ID: "AAAAAAAAAA", CODEX_WEBUI_APNS_KEY_ID: "BBBBBBBBBB",
  CODEX_WEBUI_APNS_TOPIC: "org.example.mobile",
  CODEX_WEBUI_APNS_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString().replaceAll("\n", "\\n"),
};

test("APNs requires complete configuration and caches a valid ES256 token", () => {
  expect(apnsConfig({})).toBeNull();
  expect(() => apnsConfig({ CODEX_WEBUI_APNS_TOPIC: "org.example.mobile" })).toThrow();
  expect(() => apnsConfig({ ...env, CODEX_WEBUI_APNS_KEY_FILE: "/bad" })).toThrow();
  const config = apnsConfig(env)!;
  const jwt = config.jwt();
  expect(config.jwt()).toBe(jwt);
  const [header, body, signature] = jwt.split(".");
  expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual({ alg: "ES256", kid: env.CODEX_WEBUI_APNS_KEY_ID });
  expect(verify("sha256", Buffer.from(header + "." + body), { key: publicKey, dsaEncoding: "ieee-p1363" },
    Buffer.from(signature, "base64url"))).toBe(true);
});

test("authenticated device records support refresh, fanout, deduplication, expiry and opt-out", async () => {
  const dir = mkdtempSync(join(tmpdir(), "apns-registry-"));
  try {
    const config = apnsConfig({ ...env, CODEX_WEBUI_APNS_DEVICES_FILE: join(dir, "devices.json") })!;
    const input = (letter: string) => ({ installation: letter.repeat(64), token: letter.repeat(64),
      topic: config.topic, environment: "production" });
    const calls: string[] = [];
    const payloads: string[] = [];
    const send = async (token: string, payload: string) => {
      calls.push(token);
      payloads.push(payload);
      return token === input("a").token ? { status: 410, reason: "Unregistered" } : { status: 200 };
    };
    const service = new APNs(config, send);
    expect(service.update("PUT", { ...input("a"), token: "not a token" })).toBe(400);
    expect(service.update("PUT", { ...input("a"), environment: "sandbox" })).toBe(409);
    expect(service.update("PUT", { ...input("a"), topic: "org.example.other" })).toBe(409);
    expect(service.update("PUT", input("a"))).toBe(204);
    expect(service.update("PUT", input("b"))).toBe(204);
    expect(service.update("PUT", { ...input("b"), token: input("c").token })).toBe(204);
    expect(statSync(config.file).mode & 0o777).toBe(0o600);
    expect(readFileSync(config.file, "utf8")).not.toContain(input("b").installation);
    const restored = new APNs(config, send);
    const event = { threadId: "private", turn: { id: "sensitive", status: "failed" } };
    await restored.completed(event);
    await restored.completed(event);
    expect(calls.sort()).toEqual([input("a").token, input("c").token]);
    expect(payloads[0]).toContain("失败");
    expect(payloads[0]).not.toMatch(/private|sensitive/);
    await restored.completed({ turn: { id: "two", status: "interrupted" } });
    expect(calls.length).toBe(3);
    expect(payloads[2]).toContain("中断");
    expect(restored.update("DELETE", input("b"))).toBe(204);
    await restored.completed({ turn: { id: "three" } });
    expect(calls.length).toBe(3);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("APNs HTTP/2 client sends signed alerts and parses token expiry without contacting Apple", async () => {
  const config = apnsConfig(env)!;
  const server = createServer();
  const received: any[] = [];
  server.on("stream", (stream, headers) => {
    let text = "";
    stream.on("data", data => { text += data.toString(); });
    stream.on("end", () => {
      received.push({ headers, text });
      stream.respond({ ":status": 410 });
      stream.end(JSON.stringify({ reason: "Unregistered" }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  let client: ClientHttp2Session | undefined;
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing local test port");
    const send = apnsSender(config, origin => {
      expect(origin).toBe("https://api.push.apple.com");
      client = connect("http://127.0.0.1:" + address.port);
      return client;
    });
    const token = "a".repeat(64);
    const result = await send(token, '{"aps":{"alert":"test"}}', "test-id");
    expect(result).toEqual({ status: 410, reason: "Unregistered" });
    expect(received[0].headers[":path"]).toBe("/3/device/" + token);
    expect(received[0].headers[":method"]).toBe("POST");
    expect(received[0].headers["apns-topic"]).toBe(config.topic);
    expect(received[0].headers["apns-push-type"]).toBe("alert");
    expect(received[0].headers.authorization).toBe("bearer " + config.jwt());
    expect(JSON.parse(received[0].text).aps.alert).toBe("test");
  } finally { client?.destroy(); server.close(); }
});

test("request alerts respect device settings, redact private questions and route without answers", async () => {
  const dir = mkdtempSync(join(tmpdir(), "apns-prefs-"));
  try {
    const config = apnsConfig({ ...env, CODEX_WEBUI_APNS_DEVICES_FILE: join(dir, "devices.json") })!;
    const alerts: any[] = [];
    const service = new APNs(config, async (token, payload) => {
      alerts.push({ device: token[0], ...JSON.parse(payload) });
      return { status: 200 };
    });
    const register = (id: string, preferences: any) => service.update("PUT", { installation: id.repeat(64),
      token: id.repeat(64), topic: config.topic, environment: config.environment, preferences });
    expect(register("a", {showContent:"yes"})).toBe(400);
    expect(register("a", {})).toBe(204);
    expect(register("b", {showTitle:false, showContent:true, approval:false, interrupted:false})).toBe(204);
    const params = {threadId:"thread",turnId:"turn",questions:[{question:"choose color"}]};
    const request = {method:"item/tool/requestUserInput", params, requestKey:"one"};
    await service.requested(request, "Project");
    await service.requested(request, "Project");
    expect(alerts.length).toBe(2);
    expect(alerts[0].aps.category).toBe("CODEX_THREAD");
    expect(alerts[0].aps.alert.title).toBe("Project");
    expect(alerts[0].aps.alert.body).not.toContain("choose");
    expect(alerts[1].aps.alert.title).toBe("Codex Mobile");
    expect(alerts[1].aps.alert.body).toContain("choose color");
    expect(alerts[1].requestKey).toBe("one");
    await service.requested({...request,requestKey:"two",params:{...params,questions:[{question:"hidden",isSecret:true}]}}, "hidden");
    expect(JSON.stringify(alerts.slice(2))).not.toContain("hidden");
    await service.requested({method:"item/fileChange/requestApproval", params, requestKey:"three"});
    expect(alerts.length).toBe(5);
    expect(alerts[4].event).toBe("approval");
    await service.completed({threadId:"thread",turn:{id:"turn",status:"interrupted"}});
    expect(alerts.length).toBe(6);
    expect(alerts[5]).toMatchObject({device:"a",threadId:"thread",turnId:"turn",event:"interrupted"});
    await service.completed({threadId:"thread",turn:{id:"new",status:"completed"}}, "Project", "final message");
    expect(alerts[6].aps.alert.body).not.toContain("final");
    expect(alerts[7].aps.alert.body).toContain("final message");
    expect(register("c", {showTitle:true, showContent:true})).toBe(204);
    await service.completed({threadId:"thread",turn:{id:"result",status:"completed",items:[
      { type:"agentMessage", phase:"commentary", text:"Working" },
      { type:"agentMessage", phase:"final_answer", text:"All tests passed. " + "好".repeat(200) },
    ]}}, "Mobile layout");
    const preview = alerts.find(alert => alert.device === "c").aps.alert;
    expect(preview.title).toBe("Mobile layout");
    expect(preview.body).toBe("任务已完成\nAll tests passed. " + "好".repeat(122));
    await service.completed({threadId:"thread",turn:{id:"markdown",status:"completed"}},
      "# **Mobile** layout", "已修复 `test_file.js`，请看[说明](./doc.md)。");
    const result = alerts.find(a => a.device === "c" && a.turnId === "markdown");
    expect(result.aps.alert).toEqual({title:"Mobile layout", body:"任务已完成\n已修复 test_file.js，请看说明。"});
    expect(result.threadId).toBe("thread");
    await service.requested({...request,requestKey:"formatted",params:{...params,questions:[{question:"**选择** `A`？"}]}});
    expect(alerts.find(a => a.device === "c" && a.requestKey === "formatted").aps.alert.body).toBe("等待你回答问题\n选择 A？");
    await service.completed({threadId:"thread",turn:{id:"failed",status:"failed",error:{message:"**失败**\n> 重试"}}});
    expect(alerts.find(a => a.device === "c" && a.turnId === "failed").aps.alert.body).toBe("任务执行失败\n失败 重试");
  } finally { rmSync(dir, {recursive:true,force:true}); }
});
