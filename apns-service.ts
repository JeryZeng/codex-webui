import { createHash, createPrivateKey, randomUUID, sign } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { connect, type ClientHttp2Session } from "node:http2";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { notificationText } from "./public/notification-text.js";

type Config = { team: string; keyId: string; topic: string; environment: string; file: string; jwt: () => string };
type Result = { status: number; reason?: string };
const labels = {
  completed: "任务已完成", failed: "任务执行失败", interrupted: "任务已中断",
  question: "等待你回答问题", approval: "等待你审批操作",
};
type Event = keyof typeof labels;
const defaults = {
  completed: true, failed: true, interrupted: true, question: true, approval: true,
  showTitle: true, showContent: false,
};
type Device = { id: string; token: string; updated: number; preferences?: typeof defaults };
type Route = { threadId: string; turnId: string; requestKey?: string };
type Sender = (token: string, payload: string, collapse: string) => Promise<Result>;
const encode = (obj: object) => Buffer.from(JSON.stringify(obj)).toString("base64url");
const hash = (id: string) => createHash("sha256").update(id).digest("hex");
const validToken = (value: unknown): value is string => typeof value === "string" && /^(?:[a-f0-9]{2}){16,256}$/.test(value);

export function apnsConfig(env: NodeJS.ProcessEnv): Config | null {
  if (!Object.keys(env).some(k => k.startsWith("CODEX_WEBUI_APNS_") && env[k])) return null;
  const team = env.CODEX_WEBUI_APNS_TEAM_ID || "";
  const keyId = env.CODEX_WEBUI_APNS_KEY_ID || "";
  const topic = env.CODEX_WEBUI_APNS_TOPIC || "";
  const environment = env.CODEX_WEBUI_APNS_ENVIRONMENT || "production";
  const path = env.CODEX_WEBUI_APNS_KEY_FILE;
  const secret = env.CODEX_WEBUI_APNS_PRIVATE_KEY;
  if (!/^[A-Z0-9]{10}$/.test(team) || !/^[A-Z0-9]{10}$/.test(keyId) ||
      !/^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/.test(topic) ||
      !["production", "sandbox"].includes(environment) || !!path === !!secret) throw new Error("Invalid APNs configuration");
  const key = createPrivateKey(path ? readFileSync(path) : secret!.replace(/\\n/g, "\n"));
  if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") throw new Error("APNs requires P-256");
  const file = resolve(env.CODEX_WEBUI_APNS_DEVICES_FILE || join(env.CODEX_HOME || join(homedir(), ".codex"), "webui-apns-devices.json"));
  if (path && resolve(path) === file) throw new Error("Device registry must have its own path");
  let token = "", issued = 0;
  function jwt() {
    const now = Math.floor(Date.now() / 1000);
    if (token && now >= issued && now - issued < 3000) return token;
    const data = encode({ alg: "ES256", kid: keyId }) + "." + encode({ iss: team, iat: now });
    const signature = sign("sha256", Buffer.from(data), { key, dsaEncoding: "ieee-p1363" });
    if (signature.length !== 64) throw new Error("Invalid provider signature");
    token = data + "." + signature.toString("base64url");
    issued = now;
    return token;
  }
  jwt();
  return { team, keyId, topic, environment, file, jwt };
}

export function apnsSender(config: Config, open: (address: string) => ClientHttp2Session = connect): Sender {
  const host = config.environment === "production" ? "api.push.apple.com" : "api.sandbox.push.apple.com";
  let session: ClientHttp2Session | undefined;
  return (token, payload, collapse) => new Promise((resolve, reject) => {
    if (!session || session.closed || session.destroyed) {
      const client = open("https://" + host);
      client.on("error", () => client.destroy());
      client.on("goaway", () => client.close());
      client.setTimeout(60_000, () => client.close());
      session = client;
    }
    const stream = session.request({
      ":method": "POST", ":path": "/3/device/" + token,
      authorization: "bearer " + config.jwt(), "apns-topic": config.topic,
      "apns-push-type": "alert", "apns-priority": "10", "apns-collapse-id": collapse,
      "apns-expiration": String(Math.floor(Date.now() / 1000) + 3600),
      "content-type": "application/json",
    });
    let status = 0, body = "";
    const timeout = setTimeout(() => { stream.close(); reject(new Error("APNs timeout")); }, 12000);
    stream.on("response", headers => { status = Number(headers[":status"]); });
    stream.on("data", data => { body += data.toString(); });
    stream.on("end", () => {
      try { resolve({ status, reason: body ? JSON.parse(body).reason : undefined }); }
      catch { reject(new Error("Invalid APNs response")); }
    });
    stream.on("error", reject);
    stream.on("close", () => { clearTimeout(timeout); reject(new Error("APNs stream closed")); });
    stream.end(payload);
  });
}

export class APNs {
  private devices: Device[] = [];
  private recent = new Set<string>();
  constructor(readonly config: Config, private send: Sender = apnsSender(config)) {
    try {
      const data = JSON.parse(readFileSync(config.file, "utf8"));
      if (data.topic !== config.topic || data.environment !== config.environment || data.team !== config.team ||
          !Array.isArray(data.devices) || !data.devices.every((d: Device) =>
            validToken(d.token) && /^[0-9a-f]{64}$/.test(d.id) && Number.isSafeInteger(d.updated))) {
        throw new Error("Invalid APNs registry");
      }
      this.devices = data.devices;
    } catch (e: any) { if (e.code !== "ENOENT") throw e; }
  }

  private save(devices: Device[]) {
    const { file, team, environment, topic } = this.config;
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const tmp = file + "." + randomUUID();
    writeFileSync(tmp, JSON.stringify({ team, environment, topic, devices }), { flag: "wx", mode: 0o600 });
    renameSync(tmp, file);
    this.devices = devices;
  }

  update(method: string, input: any) {
    if (typeof input?.installation !== "string" || !/^[a-f0-9]{64}$/.test(input.installation)) return 400;
    const id = hash(input.installation);
    const devices = this.devices.filter(d => d.id !== id);
    if (method === "DELETE") {
      if (devices.length !== this.devices.length) this.save(devices);
      return 204;
    }
    if (method !== "PUT" || !validToken(input.token)) return 400;
    if (input.topic !== this.config.topic || input.environment !== this.config.environment) return 409;
    const unique = devices.filter(d => d.token !== input.token);
    if (unique.length >= 1000) return 429;
    let preferences;
    if (input.preferences !== undefined) {
      if (!input.preferences || typeof input.preferences !== "object" || Array.isArray(input.preferences)) return 400;
      preferences = { ...defaults };
      for (const key of Object.keys(defaults) as Array<keyof typeof defaults>) {
        if (!(key in input.preferences)) continue;
        if (typeof input.preferences[key] !== "boolean") return 400;
        preferences[key] = input.preferences[key];
      }
    }
    this.save([...unique, { id, token: input.token, updated: Date.now(), preferences }]);
    return 204;
  }

  async completed(params: any, title?: string, summary?: string) {
    const turn = params?.turn;
    const event = turn?.status === "failed" || turn?.status === "interrupted" ? turn.status : "completed";
    const content = event === "failed" ? turn.error?.message : summary ||
      turn?.items?.findLast((item: any) => item.type === "agentMessage")?.text;
    await this.publish(event, { threadId: params?.threadId, turnId: turn?.id }, title, content);
  }

  async requested(request: any, title?: string) {
    const { threadId, turnId, questions, reason } = request.params;
    const question = request.method === "item/tool/requestUserInput";
    const secret = question && questions?.some((q: any) => q.isSecret);
    const content = question ? questions?.[0]?.question : reason;
    await this.publish(question ? "question" : "approval", { threadId, turnId, requestKey: request.requestKey },
      secret ? undefined : title, secret ? undefined : content);
  }

  private async publish(event: Event, route: Route, title?: string, content?: string) {
    if (!this.devices.length) return;
    const id = hash(JSON.stringify([route.threadId, route.turnId || randomUUID(), route.requestKey]));
    if (this.recent.has(id)) return;
    this.recent.add(id);
    if (this.recent.size > 1024) this.recent.delete(this.recent.values().next().value!);
    const queue = this.devices.filter(device => device.preferences?.[event] !== false);
    const heading = queue.some(d => d.preferences?.showTitle) ? notificationText(title, 48) : "";
    const preview = queue.some(d => d.preferences?.showContent) ? notificationText(content, 140) : "";
    let failures = 0;
    const worker = async () => {
      while (queue.length) {
        const device = queue.shift()!;
        if (!this.devices.includes(device)) continue;
        try {
          const prefs = device.preferences;
          const detail = prefs?.showContent ? preview : "";
          const alert = {
            title: (prefs?.showTitle && heading) || "Codex Mobile",
            body: labels[event] + (detail ? "\n" + detail : ""),
          };
          // Older installations opted in to status text only.
          const payload = JSON.stringify({ aps: { alert, sound: "default", category: prefs && route.threadId ? "CODEX_THREAD" : undefined }, ...(prefs ? { event, ...route } : {}) });
          const result = await this.send(device.token, payload, id);
          if (result.status === 200) continue;
          if (result.status === 410 && result.reason === "Unregistered" && this.devices.includes(device)) {
            this.save(this.devices.filter(d => d !== device));
          } else failures++;
        } catch { failures++; }
      }
    };
    await Promise.all(Array.from({ length: Math.min(queue.length, 8) }, worker));
    if (failures) console.warn("[APNs] Delivery failed for %d device(s)", failures);
  }
}

export function loadAPNs(env: NodeJS.ProcessEnv) {
  try {
    const config = apnsConfig(env);
    return config && new APNs(config);
  } catch {
    console.error("[APNs] Disabled. Check the provider configuration and device registry.");
    return null;
  }
}
