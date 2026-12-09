import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";

const organizationId = "default-org";
const rootDir = resolve(fileURLToPath(new URL("../../../../", import.meta.url)));
const serverDir = join(rootDir, "apps/server");

type JsonRecord = Record<string, unknown>;

interface PendingCall {
  resolve: (payload: JsonRecord) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

class VirtualCharger {
  private readonly ws: WebSocket;
  private readonly pendingCalls = new Map<string, PendingCall>();
  private nextTransactionId: number | undefined;
  private meterWh = 100_000;
  private backgroundError: Error | undefined;
  readonly serverCalls: Array<{ action: string; payload: JsonRecord }> = [];
  readonly ready: Promise<void>;
  rejectRemoteStart = false;
  autoStartOnRemoteStart = false;
  private unavailable = false;
  private pendingInoperative = false;

  constructor(
    baseUrl: string,
    chargePointId: string,
    targetOrgId = organizationId,
    headers?: Record<string, string>
  ) {
    const url = new URL(
      `/ocpp/1.6/${targetOrgId}/${chargePointId}`,
      baseUrl.replace(/^http/, "ws")
    );
    this.ws = new WebSocket(url, "ocpp1.6", headers ? { headers } : undefined);
    this.ws.on("message", (raw) => {
      void this.handleFrame(raw.toString()).catch((error: unknown) => {
        this.backgroundError = error instanceof Error ? error : new Error(String(error));
      });
    });
    this.ws.on("error", (error) => {
      this.backgroundError = error;
      for (const pending of this.pendingCalls.values()) {
        clearTimeout(pending.timer);
        pending.reject(error);
      }
      this.pendingCalls.clear();
    });
    this.ready = new Promise<void>((resolve, reject) => {
      this.ws.once("open", () => resolve());
      this.ws.once("error", reject);
    });
  }

  async connect(): Promise<void> {
    await this.ready;
    const result = await this.call("BootNotification", {
      chargePointVendor: "DSUnit E2E",
      chargePointModel: "Virtual Charger",
      firmwareVersion: "1.0",
    });
    expect(result.status).toBe("Accepted");
  }

  async authorize(idTag: string): Promise<JsonRecord> {
    return this.call("Authorize", { idTag });
  }

  async startCharging(idTag: string): Promise<number> {
    const authorization = await this.authorize(idTag);
    expect((authorization.idTagInfo as JsonRecord | undefined)?.status).toBe("Accepted");

    await this.call("StatusNotification", {
      connectorId: 1,
      errorCode: "NoError",
      status: "Charging",
      timestamp: new Date().toISOString(),
    });
    const result = await this.call("StartTransaction", {
      connectorId: 1,
      idTag,
      meterStart: this.meterWh,
      timestamp: new Date().toISOString(),
    });
    expect((result.idTagInfo as JsonRecord | undefined)?.status).toBe("Accepted");
    if (typeof result.transactionId !== "number") {
      throw new Error("StartTransaction response did not include a transaction ID");
    }
    this.nextTransactionId = result.transactionId;
    return this.nextTransactionId;
  }

  async reportMeterValue(deltaWh: number): Promise<void> {
    if (this.nextTransactionId === undefined) {
      throw new Error("Cannot report meter values before starting a transaction");
    }
    this.meterWh += deltaWh;
    await this.call("MeterValues", {
      connectorId: 1,
      transactionId: this.nextTransactionId,
      meterValue: [
        {
          timestamp: new Date().toISOString(),
          sampledValue: [
            {
              value: String(this.meterWh),
              measurand: "Energy.Active.Import.Register",
              unit: "Wh",
            },
            { value: "7000", measurand: "Power.Active.Import", unit: "W" },
          ],
        },
      ],
    });
  }

  async reportFault(
    errorCode = "OtherError",
    info?: string,
    vendorErrorCode?: string
  ): Promise<void> {
    await this.call("StatusNotification", {
      connectorId: 1,
      errorCode,
      info,
      vendorErrorCode,
      status: "Faulted",
      timestamp: new Date().toISOString(),
    });
  }

  async stopCharging(reason: string): Promise<void> {
    const transactionId = this.nextTransactionId;
    if (transactionId === undefined) throw new Error("Cannot stop before starting a transaction");
    this.nextTransactionId = undefined;
    await this.call("StopTransaction", {
      transactionId,
      meterStop: this.meterWh,
      timestamp: new Date().toISOString(),
      reason,
    });
    if (this.pendingInoperative) {
      this.pendingInoperative = false;
      this.unavailable = true;
      await this.call("StatusNotification", {
        connectorId: 1,
        errorCode: "NoError",
        status: "Unavailable",
        timestamp: new Date().toISOString(),
      });
    }
  }

  async close(): Promise<void> {
    if (this.ws.readyState === WebSocket.CLOSED) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.ws.terminate();
        resolve();
      }, 1000);
      this.ws.once("close", () => {
        clearTimeout(timer);
        resolve();
      });
      this.ws.close();
    });
  }

  private call(action: string, payload: JsonRecord): Promise<JsonRecord> {
    if (this.backgroundError) return Promise.reject(this.backgroundError);
    const messageId = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingCalls.delete(messageId);
        reject(new Error(`Timed out waiting for ${action} response`));
      }, 5000);
      this.pendingCalls.set(messageId, { resolve, reject, timer });
      this.ws.send(JSON.stringify([2, messageId, action, payload]), (error) => {
        if (!error) return;
        clearTimeout(timer);
        this.pendingCalls.delete(messageId);
        reject(error);
      });
    });
  }

  private async handleFrame(raw: string): Promise<void> {
    const frame = JSON.parse(raw) as unknown[];
    if (frame[0] === 3) {
      const id = String(frame[1]);
      const pending = this.pendingCalls.get(id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pendingCalls.delete(id);
      pending.resolve((frame[2] ?? {}) as JsonRecord);
      return;
    }

    if (frame[0] !== 2) return;
    const messageId = String(frame[1]);
    const action = String(frame[2]);
    const payload = (frame[3] ?? {}) as JsonRecord;
    this.serverCalls.push({ action, payload });

    let response: JsonRecord = { status: "Accepted" };
    if (action === "RemoteStartTransaction" && (this.rejectRemoteStart || this.unavailable)) {
      response = { status: "Rejected" };
    } else if (action === "ChangeAvailability") {
      const reqType = String(payload.type ?? "");
      if (reqType === "Inoperative") {
        if (this.nextTransactionId !== undefined) {
          this.pendingInoperative = true;
          response = { status: "Scheduled" };
        } else {
          this.unavailable = true;
          this.pendingInoperative = false;
          response = { status: "Accepted" };
        }
      } else if (reqType === "Operative") {
        this.unavailable = false;
        this.pendingInoperative = false;
        response = { status: "Accepted" };
      } else {
        response = { status: "Rejected" };
      }
    }
    this.ws.send(JSON.stringify([3, messageId, response]));

    if (action === "ChangeAvailability" && response.status === "Accepted") {
      void this.call("StatusNotification", {
        connectorId: 1,
        errorCode: "NoError",
        status: this.unavailable ? "Unavailable" : "Available",
        timestamp: new Date().toISOString(),
      }).catch((error: unknown) => {
        this.backgroundError = error instanceof Error ? error : new Error(String(error));
      });
    }

    if (
      action === "RemoteStartTransaction" &&
      !this.rejectRemoteStart &&
      this.autoStartOnRemoteStart &&
      typeof payload.idTag === "string"
    ) {
      const idTag = payload.idTag;
      void this.call("StartTransaction", {
        connectorId: typeof payload.connectorId === "number" ? payload.connectorId : 1,
        idTag,
        meterStart: this.meterWh,
        timestamp: new Date().toISOString(),
      })
        .then((res) => {
          if (typeof res.transactionId === "number") {
            this.nextTransactionId = res.transactionId;
          }
        })
        .catch((error: unknown) => {
          this.backgroundError = error instanceof Error ? error : new Error(String(error));
        });
    }

    if (
      action === "RemoteStopTransaction" &&
      typeof payload.transactionId === "number" &&
      this.nextTransactionId === payload.transactionId
    ) {
      this.nextTransactionId = undefined;
      void this.call("StopTransaction", {
        transactionId: payload.transactionId,
        meterStop: this.meterWh,
        timestamp: new Date().toISOString(),
        reason: "Remote",
      }).catch((error: unknown) => {
        this.backgroundError = error instanceof Error ? error : new Error(String(error));
      });
    }
  }
}

class LabCharger {
  private readonly ws: WebSocket;
  private readonly pendingCalls = new Map<string, PendingCall>();
  readonly serverActions: string[] = [];
  readonly ready: Promise<void>;

  constructor(url: string) {
    this.ws = new WebSocket(url, "ocpp1.6");
    this.ws.on("message", (raw) => {
      const frame = JSON.parse(raw.toString()) as unknown[];
      if (frame[0] === 3) {
        const pending = this.pendingCalls.get(String(frame[1]));
        if (!pending) return;
        clearTimeout(pending.timer);
        this.pendingCalls.delete(String(frame[1]));
        pending.resolve((frame[2] ?? {}) as JsonRecord);
        return;
      }
      if (frame[0] !== 2) return;
      this.serverActions.push(String(frame[2]));
      this.ws.send(JSON.stringify([3, frame[1], { status: "Accepted" }]));
    });
    this.ws.on("error", (error) => {
      for (const pending of this.pendingCalls.values()) {
        clearTimeout(pending.timer);
        pending.reject(error);
      }
      this.pendingCalls.clear();
    });
    this.ready = new Promise<void>((resolve, reject) => {
      this.ws.once("open", resolve);
      this.ws.once("error", reject);
    });
  }

  async connect(): Promise<void> {
    await this.ready;
  }

  call(action: string, payload: JsonRecord): Promise<JsonRecord> {
    const messageId = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingCalls.delete(messageId);
        reject(new Error(`Timed out waiting for Lab ${action} response`));
      }, 5000);
      this.pendingCalls.set(messageId, { resolve, reject, timer });
      this.ws.send(JSON.stringify([2, messageId, action, payload]), (error) => {
        if (!error) return;
        clearTimeout(timer);
        this.pendingCalls.delete(messageId);
        reject(error);
      });
    });
  }

  async close(): Promise<void> {
    if (this.ws.readyState === WebSocket.CLOSED) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.ws.terminate();
        resolve();
      }, 1000);
      this.ws.once("close", () => {
        clearTimeout(timer);
        resolve();
      });
      this.ws.close();
    });
  }
}

async function reservePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", resolve);
  });
  const address = probe.address();
  if (!address || typeof address === "string") {
    throw new Error("Could not reserve a temporary TCP port");
  }
  const { port } = address;
  await new Promise<void>((resolve, reject) => {
    probe.close((error) => (error ? reject(error) : resolve()));
  });
  return port;
}

let serverProcess: ChildProcess | undefined;
let temporaryDirectory: string | undefined;
let baseUrl: string;
let authCookie: string;
let serverOutput = "";

async function waitForServer(): Promise<void> {
  const deadline = Date.now() + 15_000;
  let lastError: unknown;
  while (Date.now() < deadline) {
    if (serverProcess?.exitCode !== null && serverProcess?.exitCode !== undefined) {
      throw new Error(`DSUnit exited early (${serverProcess.exitCode}).\n${serverOutput}`);
    }
    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.ok) return;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`DSUnit did not become ready: ${String(lastError)}\n${serverOutput}`);
}

async function requestJson(
  path: string,
  body?: JsonRecord,
  authenticated = true
): Promise<JsonRecord> {
  const response = await fetch(`${baseUrl}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...(authenticated && authCookie ? { cookie: authCookie } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let payload: JsonRecord = {};
  if (text) payload = JSON.parse(text) as JsonRecord;
  if (!response.ok) {
    throw new Error(`${path} returned ${response.status}: ${text}`);
  }
  return payload;
}

async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  description: string,
  timeoutMs = 8000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting for ${description}`);
}

describe("OCPP 1.6J end-to-end flows", () => {
  beforeAll(async () => {
    temporaryDirectory = await mkdtemp(join(serverDir, ".tmp-e2e-"));
    const port = await reservePort();
    baseUrl = `http://127.0.0.1:${port}`;
    serverProcess = spawn(
      process.execPath,
      ["--import", "tsx", "src/index.ts"],
      {
        cwd: serverDir,
        env: {
          ...process.env,
          PORT: String(port),
          DATA_FILE: join(temporaryDirectory, "state.json"),
          COMMERCIAL_CONFIG_FILE: join(temporaryDirectory, "commercial.json"),
          MAX_CHARGERS_PER_ORG: "0",
          ADMIN_PASSWORD: "e2e-test-password",
        },
        stdio: ["ignore", "pipe", "pipe"],
      }
    );
    serverProcess.stdout?.on("data", (chunk: Buffer) => {
      serverOutput = `${serverOutput}${chunk.toString()}`.slice(-8000);
    });
    serverProcess.stderr?.on("data", (chunk: Buffer) => {
      serverOutput = `${serverOutput}${chunk.toString()}`.slice(-8000);
    });

    await waitForServer();
    const login = await fetch(`${baseUrl}/api/ops/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "e2e-test-password" }),
    });
    expect(login.ok).toBe(true);
    authCookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
    expect(authCookie).toContain("dsunit_sid=");
  }, 25_000);

  afterAll(async () => {
    if (serverProcess && serverProcess.exitCode === null) {
      const exited = new Promise<void>((resolve) => {
        serverProcess?.once("exit", () => resolve());
      });
      serverProcess.kill("SIGTERM");
      await Promise.race([
        exited,
        new Promise<void>((resolve) => setTimeout(resolve, 3000)),
      ]);
      if (serverProcess.exitCode === null) serverProcess.kill("SIGKILL");
    }
    if (temporaryDirectory) {
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  }, 10_000);

  it("rejects Authorize from an unregistered card", async () => {
    const charger = new VirtualCharger(baseUrl, "CP-UNREGISTERED");
    try {
      await charger.connect();
      const result = await charger.authorize("NOT-REGISTERED-E2E");
      expect((result.idTagInfo as JsonRecord).status).toBe("Invalid");
    } finally {
      await charger.close();
    }
  }, 15_000);

  it("serves the built frontend shell for client routes without catching API paths", async () => {
    const frontendBuilt = existsSync(join(rootDir, "apps/web/dist/index.html"));
    const [pageResponse, apiResponse] = await Promise.all([
      fetch(`${baseUrl}/lab`),
      fetch(`${baseUrl}/api/ops/auth/me`),
    ]);

    if (frontendBuilt) {
      expect(pageResponse.status).toBe(200);
      expect(pageResponse.headers.get("x-content-type-options")).toBe("nosniff");
      expect(pageResponse.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
      expect(pageResponse.headers.get("x-frame-options")).toBe("DENY");
      expect(pageResponse.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
      expect(await pageResponse.text()).toContain('<div id="root"></div>');
    } else {
      expect(pageResponse.status).toBe(404);
    }
    expect(apiResponse.status).toBe(401);

    const h5Response = await fetch(`${baseUrl}/m/pay/CP-H5-CSP?orgId=default-org`);
    expect(h5Response.status).toBe(200);
    expect(h5Response.headers.get("x-content-type-options")).toBe("nosniff");
    const h5Csp = h5Response.headers.get("content-security-policy") ?? "";
    const nonceMatch = /script-src 'nonce-([^']+)'/.exec(h5Csp);
    expect(nonceMatch).not.toBeNull();
    const h5Html = await h5Response.text();
    expect(h5Html).toContain(`<script nonce="${nonceMatch![1]}">`);
  });

  it.skipIf(!existsSync(join(rootDir, "apps/web/dist/index.html")))(
    "serves built JavaScript and CSS assets with the correct MIME types",
    async () => {
      const pageResponse = await fetch(`${baseUrl}/lab`);
      expect(pageResponse.status).toBe(200);
      const html = await pageResponse.text();
      const assetPaths = Array.from(
        html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g),
        (match) => match[1]
      );
      expect(assetPaths.some((path) => path?.endsWith(".js"))).toBe(true);
      expect(assetPaths.some((path) => path?.endsWith(".css"))).toBe(true);

      for (const assetPath of assetPaths) {
        if (!assetPath) continue;
        const response = await fetch(`${baseUrl}${assetPath}`);
        expect(response.status).toBe(200);
        const contentType = response.headers.get("content-type") ?? "";
        expect(contentType).toContain(
          assetPath.endsWith(".js") ? "application/javascript" : "text/css"
        );
        expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(0);
      }
    }
  );

  it("supports RFID card status changes and exposes daily operations metrics", async () => {
    const tagId = "RFID-STATUS-E2E";
    await requestJson("/api/ops/rfid/add", {
      organizationId,
      rawTag: tagId,
      label: "RFID status test",
      billingMode: "prepaid",
      initialBalanceYuan: 20,
      active: false,
    });

    const overview = await requestJson(`/api/ops/overview?orgId=${organizationId}`);
    const cards = overview.idTags as Array<JsonRecord>;
    expect(cards.find((card) => card.tagId === tagId)?.active).toBe(false);
    const daily = overview.daily as JsonRecord;
    expect(typeof daily.kwh).toBe("number");
    expect(typeof daily.revenueFen).toBe("number");
    expect(typeof daily.faultedChargerCount).toBe("number");
    expect(typeof (overview.monthly as JsonRecord).kwh).toBe("number");
    expect(typeof (overview.monthly as JsonRecord).revenueFen).toBe("number");

    const unauthenticatedExport = await fetch(
      `${baseUrl}/api/ops/sessions/export.csv?orgId=${organizationId}`
    );
    expect(unauthenticatedExport.status).toBe(401);
    const authenticatedExport = await fetch(
      `${baseUrl}/api/ops/sessions/export.csv?orgId=${organizationId}`,
      { headers: { cookie: authCookie } }
    );
    expect(authenticatedExport.status).toBe(200);
    expect(await authenticatedExport.text()).toContain("transaction_id");

    await requestJson("/api/ops/rfid/add", {
      organizationId,
      rawTag: tagId,
      label: "RFID status test",
      billingMode: "prepaid",
      active: true,
    });

    const enabledOverview = await requestJson(`/api/ops/overview?orgId=${organizationId}`);
    const enabledCards = enabledOverview.idTags as Array<JsonRecord>;
    expect(enabledCards.find((card) => card.tagId === tagId)?.active).toBe(true);
    expect(enabledCards.find((card) => card.tagId === tagId)?.balanceFen).toBe(2000);
  });

  it("persists StatusNotification fault details for station monitoring", async () => {
    const charger = new VirtualCharger(baseUrl, "CP-FAULT-DETAILS");
    try {
      await charger.connect();
      await charger.reportFault("HighTemperature", "散热风道温度过高", "TEMP-42");
      const overview = await requestJson(`/api/ops/overview?orgId=${organizationId}`);
      const chargers = overview.chargers as Array<JsonRecord>;
      const faulted = chargers.find((item) => item.chargePointId === "CP-FAULT-DETAILS");
      expect(faulted?.connectors).toMatchObject({
        1: {
          status: "Faulted",
          errorCode: "HighTemperature",
          info: "散热风道温度过高",
          vendorErrorCode: "TEMP-42",
        },
      });
    } finally {
      await charger.close();
    }
  });

  it("aggregates current-month session energy and records localized stop reasons", async () => {
    const tagId = `MONTHLY-KPI-${randomUUID().slice(0, 8)}`;
    await requestJson("/api/ops/rfid/add", {
      organizationId,
      rawTag: tagId,
      label: "Monthly KPI session",
      billingMode: "prepaid",
      initialBalanceYuan: 1000,
    });
    const before = await requestJson(`/api/ops/overview?orgId=${organizationId}`);
    const beforeKwh = Number((before.monthly as JsonRecord).kwh);
    const charger = new VirtualCharger(baseUrl, "CP-MONTHLY-KPI");
    try {
      await charger.connect();
      const transactionId = await charger.startCharging(tagId);
      await charger.reportMeterValue(10_000);
      await charger.stopCharging("Local");

      const overview = await requestJson(`/api/ops/overview?orgId=${organizationId}`);
      const monthly = overview.monthly as JsonRecord;
      expect(monthly.kwh).toBeCloseTo(beforeKwh + 10, 2);
      expect(Number(monthly.revenueFen)).toBeGreaterThan(0);
      const sessions = overview.sessions as Array<JsonRecord>;
      expect(sessions.find((session) => session.transactionId === transactionId)).toMatchObject({
        stopReason: "Local",
        stopReasonLabel: "刷卡/本地停止",
      });
    } finally {
      await charger.close();
    }
  });

  it("requires a reason and prevents RFID balance adjustments below zero", async () => {
    const tagId = `RFID-ADJUST-${randomUUID().slice(0, 8)}`;
    await requestJson("/api/ops/rfid/add", {
      organizationId,
      rawTag: tagId,
      label: "RFID balance adjustment test",
      billingMode: "prepaid",
      initialBalanceYuan: 1,
    });

    const debit = async (deltaYuan: number, remark?: string) =>
      fetch(`${baseUrl}/api/ops/rfid/topup`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: authCookie },
        body: JSON.stringify({ organizationId, tagId, deltaYuan, remark }),
      });

    expect((await debit(-1.01, "超过余额")).status).toBe(400);
    expect((await debit(-0.25)).status).toBe(400);
    const adjusted = await debit(-0.25, "重复发放纠正");
    expect(adjusted.status).toBe(200);
    expect(await adjusted.json()).toMatchObject({
      tag: { balanceFen: 75 },
      ledger: {
        type: "ADJUSTMENT",
        deltaFen: -25,
        balanceAfterFen: 75,
        remark: "重复发放纠正",
      },
    });
    const ledgerResponse = await fetch(
      `${baseUrl}/api/ops/rfid/ledger?orgId=${organizationId}&tagId=${tagId}`,
      { headers: { cookie: authCookie } }
    );
    expect(ledgerResponse.status).toBe(200);
    expect(await ledgerResponse.json()).toMatchObject({
      entries: expect.arrayContaining([
        expect.objectContaining({ type: "ADJUSTMENT", deltaFen: -25 }),
      ]),
    });
  });

  it("automatically stops a prepaid session at the safety buffer and records its debit", async () => {
    const tagId = "PREPAID-E2E-001";
    await requestJson("/api/ops/rfid/add", {
      organizationId,
      rawTag: tagId,
      label: "E2E prepaid card",
      billingMode: "prepaid",
      initialBalanceYuan: 10,
    });
    await requestJson("/api/ops/tariff?orgId=default-org", {
      name: "E2E high-rate tariff",
      slots: Array.from({ length: 48 }, (_, slot) => ({
        slot,
        period: "flat",
        elecPriceLi: 10_000,
        svcPriceLi: 0,
      })),
      rules: { safetyBufferFen: 300 },
    });

    const charger = new VirtualCharger(baseUrl, "CP-PREPAID");
    try {
      await charger.connect();
      const transactionId = await charger.startCharging(tagId);
      await charger.reportMeterValue(350);
      await charger.reportMeterValue(350);

      await waitUntil(
        () =>
          charger.serverCalls.some(
            (call) =>
              call.action === "RemoteStopTransaction" &&
              call.payload.transactionId === transactionId
          ),
        "server-initiated RemoteStopTransaction"
      );
      await waitUntil(async () => {
        const tagsResponse = await fetch(`${baseUrl}/api/tags/${organizationId}`, {
          headers: { cookie: authCookie },
        });
        const tags = (await tagsResponse.json()) as Array<JsonRecord>;
        const tag = tags.find((item) => item.tagId === tagId);
        return tag?.balanceFen === 300 && tag.activeTxId === null;
      }, "prepaid balance settlement");

      const ledgerResponse = await requestJson(
        `/api/ops/rfid/ledger?orgId=${organizationId}&tagId=${tagId}`
      );
      const entries = ledgerResponse.entries as Array<JsonRecord>;
      expect(entries.some((entry) => entry.type === "CONSUME")).toBe(true);
      expect(entries.find((entry) => entry.type === "CONSUME")).toMatchObject({
        deltaFen: -700,
        balanceAfterFen: 300,
        refTxId: transactionId,
      });
      const overview = await requestJson(`/api/ops/overview?orgId=${organizationId}`);
      const sessions = overview.sessions as Array<JsonRecord>;
      expect(sessions.find((session) => session.transactionId === transactionId)).toMatchObject({
        stopReason: "LOW_BALANCE_AUTO_STOP",
        stopReasonLabel: "费用耗尽停止",
      });
    } finally {
      await charger.close();
    }
  }, 25_000);

  it("throttles four simultaneous chargers below 32A under a 21 kW site limit", async () => {
    const chargePoints = ["CP-LIMIT-1", "CP-LIMIT-2", "CP-LIMIT-3", "CP-LIMIT-4"];
    const chargers = chargePoints.map((chargePointId) => new VirtualCharger(baseUrl, chargePointId));
    try {
      await Promise.all(
        chargePoints.map((chargePointId, index) =>
          requestJson(
            `/api/tags/${organizationId}`,
            { tagId: `LOAD-BALANCE-${index}`, label: `Load balance test ${index}` },
            true
          )
        )
      );
      await Promise.all(chargers.map((charger) => charger.connect()));
      await requestJson("/api/ops/load-balance", {
        orgId: organizationId,
        siteMaxPowerKw: 21,
        loadBalanceEnabled: true,
      });
      await Promise.all(
        chargers.map((charger, index) => charger.startCharging(`LOAD-BALANCE-${index}`))
      );
      const balanceState = await requestJson("/api/ops/load-balance", {
        orgId: organizationId,
        siteMaxPowerKw: 21,
        loadBalanceEnabled: true,
      });
      expect((balanceState.loadBalance as JsonRecord).siteMaxPowerKw).toBe(21);
      expect((balanceState.loadBalance as JsonRecord).targetAmpsPerCharger).toBeLessThan(32);

      await waitUntil(
        () =>
          chargers.every((charger) =>
            charger.serverCalls.some(
              (call) =>
                call.action === "SetChargingProfile" &&
                getChargingLimit(call.payload) < 32
            )
          ),
        "SetChargingProfile with a sub-32A limit for all four chargers"
      );
    } finally {
      await Promise.all(chargers.map((charger) => charger.close()));
    }
  }, 30_000);

  it("sends Reset after a charger reports Faulted", async () => {
    const chargePointId = "CP-FAULT-RESET";
    const charger = new VirtualCharger(baseUrl, chargePointId);
    try {
      await charger.connect();
      await charger.reportFault();
      await requestJson("/api/ops/charger/reset", {
        organizationId,
        chargePointId,
      });
      expect(charger.serverCalls.some((call) => call.action === "Reset")).toBe(true);
    } finally {
      await charger.close();
    }
  }, 15_000);

  it("runs isolated Lab OCPP checks, creates immutable reports, and supports both audit decisions", async () => {
    const vendorLogin = await fetch(`${baseUrl}/api/ops/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "vendor_demo", password: "vendor2026" }),
    });
    expect(vendorLogin.ok).toBe(true);
    const vendorCookie = vendorLogin.headers.get("set-cookie")?.split(";")[0] ?? "";
    const vendorRequestJson = async (path: string, body?: JsonRecord) => {
      const response = await fetch(`${baseUrl}${path}`, {
        method: body ? "POST" : "GET",
        headers: {
          ...(body ? { "content-type": "application/json" } : {}),
          cookie: vendorCookie,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const text = await response.text();
      if (!response.ok) throw new Error(`${path} returned ${response.status}: ${text}`);
      return text ? (JSON.parse(text) as JsonRecord) : {};
    };
    const adminLabAccess = await fetch(`${baseUrl}/api/lab/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: authCookie },
      body: JSON.stringify({ vendor: "Forbidden", model: "Forbidden", firmwareVersion: "1" }),
    });
    expect(adminLabAccess.status).toBe(403);

    const created = await vendorRequestJson("/api/lab/sessions", {
      vendor: "DSUnit Lab OEM",
      model: "Lab Charger One",
      firmwareVersion: "2.4.1",
    });
    const sessionId = String(created.id);
    const chargePointId = String(created.chargePointId);
    expect(created.websocketUrl).toContain(
      `/ocpp-lab/1.6/${sessionId}/${chargePointId}`
    );

    const charger = new LabCharger(String(created.websocketUrl));
    try {
      await charger.connect();
      await charger.call("BootNotification", {
        chargePointVendor: "DSUnit Lab OEM",
        chargePointModel: "Lab Charger One",
        firmwareVersion: "2.4.1",
      });
      await charger.call("Heartbeat", {});
      await charger.call("Authorize", { idTag: "LAB-TAG-001" });
      const started = await charger.call("StartTransaction", {
        connectorId: 1,
        idTag: "LAB-TAG-001",
        meterStart: 1200,
        timestamp: new Date().toISOString(),
      });
      expect((started.idTagInfo as JsonRecord).status).toBe("Accepted");
      await charger.call("MeterValues", {
        connectorId: 1,
        transactionId: started.transactionId as number,
        meterValue: [{ sampledValue: [{ value: "1350", measurand: "Energy.Active.Import.Register" }] }],
      });

      for (const action of ["SetChargingProfile", "Reset"]) {
        const command = await fetch(`${baseUrl}/api/lab/sessions/${sessionId}/commands`, {
          method: "POST",
          headers: {
            cookie: vendorCookie,
            "content-type": "application/json",
          },
          body: JSON.stringify({ action }),
        });
        expect(command.status).toBe(200);
      }
      expect(charger.serverActions).toEqual(["SetChargingProfile", "Reset"]);

      const labSessionResponse = await fetch(`${baseUrl}/api/lab/sessions/${sessionId}`, {
        headers: { cookie: vendorCookie },
      });
      const labSession = (await labSessionResponse.json()) as JsonRecord;
      const cases = labSession.cases as Array<JsonRecord>;
      expect(cases).toHaveLength(7);
      expect(cases.every((testCase) => testCase.status === "PASSED")).toBe(true);
      expect((labSession.messages as Array<JsonRecord>).some((message) => message.sha256)).toBe(true);

      const productionChargersResponse = await fetch(`${baseUrl}/api/chargers`, {
        headers: { cookie: authCookie },
      });
      const productionChargers = (await productionChargersResponse.json()) as Array<JsonRecord>;
      expect(productionChargers.some((item) => item.chargePointId === chargePointId)).toBe(false);
      const productionSessionsResponse = await fetch(`${baseUrl}/api/sessions`, {
        headers: { cookie: authCookie },
      });
      const productionSessions = (await productionSessionsResponse.json()) as Array<JsonRecord>;
      expect(productionSessions.some((item) => item.chargePointId === chargePointId)).toBe(false);

      const submitted = await vendorRequestJson(`/api/lab/sessions/${sessionId}/submit`, {});
      expect(submitted).toMatchObject({
        status: "PENDING_AUDIT",
        passRate: 100,
        passedCount: 7,
        totalCount: 7,
      });
      const integrityHash = submitted.integrityHash;
      const duplicateSubmit = await fetch(`${baseUrl}/api/lab/sessions/${sessionId}/submit`, {
        method: "POST",
        headers: { cookie: vendorCookie },
      });
      expect(duplicateSubmit.status).toBe(409);

      const unauthenticatedReports = await fetch(`${baseUrl}/api/ops/lab-reports`);
      expect(unauthenticatedReports.status).toBe(401);
      const approved = await requestJson(`/api/ops/lab-reports/${submitted.id}/review`, {
        decision: "approve",
        comment: "All seven protocol checks passed.",
      });
      expect(approved).toMatchObject({
        status: "APPROVED",
        integrityHash,
        audits: [expect.objectContaining({ comment: "All seven protocol checks passed." })],
      });
    } finally {
      await charger.close();
    }

    const rejectedSession = await vendorRequestJson("/api/lab/sessions", {
      vendor: "DSUnit Lab OEM",
      model: "Lab Charger Two",
      firmwareVersion: "1.0",
    });
    const pending = await vendorRequestJson(`/api/lab/sessions/${rejectedSession.id}/submit`, {});
    const rejected = await requestJson(`/api/ops/lab-reports/${pending.id}/review`, {
      decision: "reject",
      comment: "MeterValues evidence is incomplete.",
    });
    expect(rejected.status).toBe("REJECTED");
  }, 20_000);

  it("authenticates the demo partner and isolates the complete work-order flow", async () => {
    const login = await fetch(`${baseUrl}/api/ops/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "partner_mz", password: "123456" }),
    });
    expect(login.ok).toBe(true);
    const loginBody = (await login.json()) as JsonRecord;
    expect((loginBody.user as JsonRecord).role).toBe("partner");
    const partnerCookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
    expect(partnerCookie).toContain("dsunit_sid=");
    const currentUser = await fetch(`${baseUrl}/api/ops/auth/me`, {
      headers: { cookie: partnerCookie },
    });
    expect(currentUser.status).toBe(200);
    expect(await currentUser.json()).toMatchObject({
      user: { username: "partner_mz", role: "partner" },
    });

    await requestJson("/api/ops/chargers/register", {
      orgId: organizationId,
      chargePointId: "CP-WORK-ORDER-E2E",
      spotLabel: "E2E 服务工单测试",
    });
    const created = await requestJson("/api/ops/work-orders", {
      organizationId,
      chargePointIds: ["CP-WORK-ORDER-E2E"],
      generalFault: false,
      type: "repair",
      title: "E2E repair",
      description: "Repair and verify the charger",
    });
    const workOrderId = String(created.id);
    await requestJson(`/api/ops/work-orders/${workOrderId}/assign`, {
      assigneePartner: "partner_mz",
    });

    const partnerListResponse = await fetch(`${baseUrl}/api/partner/work-orders`, {
      headers: { cookie: partnerCookie },
    });
    expect(partnerListResponse.ok).toBe(true);
    const partnerOrders = (await partnerListResponse.json()) as Array<JsonRecord>;
    expect(partnerOrders).toContainEqual(
      expect.objectContaining({ id: workOrderId, status: "ASSIGNED" })
    );

    const tariffResponse = await fetch(
      `${baseUrl}/api/ops/tariff?orgId=${organizationId}`,
      { headers: { cookie: partnerCookie } }
    );
    expect(tariffResponse.status).toBe(403);

    const acceptResponse = await fetch(
      `${baseUrl}/api/partner/work-orders/${workOrderId}/accept`,
      { method: "POST", headers: { cookie: partnerCookie } }
    );
    expect(acceptResponse.ok).toBe(true);
    const submitResponse = await fetch(
      `${baseUrl}/api/partner/work-orders/${workOrderId}/submit`,
      {
        method: "POST",
        headers: {
          cookie: partnerCookie,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          evidenceNotes: "维修完成，设备运行正常",
          evidencePhotos: ["https://example.test/e2e/repair.jpg"],
        }),
      }
    );
    expect(submitResponse.ok).toBe(true);
    expect(await submitResponse.json()).toMatchObject({ status: "PENDING_REVIEW" });

    const approved = await requestJson(`/api/ops/work-orders/${workOrderId}/review`, {
      decision: "approve",
    });
    expect(approved.status).toBe("COMPLETED");
  }, 15_000);

  it("restricts charger registration to platform admins and hides device secrets from tenants", async () => {
    const chargePointId = `CP-ROLE-${randomUUID().slice(0, 8)}`;
    const registration = await requestJson("/api/ops/chargers/register", {
      orgId: organizationId,
      chargePointId,
      spotLabel: "权限测试车位",
      model: "DS-AC7K-3C",
      ratedKw: 7,
    });
    const charger = registration.charger as JsonRecord;
    expect(charger).toMatchObject({
      organizationId,
      chargePointId,
      spotLabel: "权限测试车位",
    });
    expect(charger.accessSecret).toMatch(/^ds_/);

    const tenantLogin = await fetch(`${baseUrl}/api/ops/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "pilot_mz", password: "123456" }),
    });
    expect(tenantLogin.ok).toBe(true);
    const tenantCookie = tenantLogin.headers.get("set-cookie")?.split(";")[0] ?? "";
    const tenantRegistration = await fetch(`${baseUrl}/api/ops/chargers/register`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: tenantCookie },
      body: JSON.stringify({
        orgId: organizationId,
        chargePointId: `${chargePointId}-TENANT`,
        spotLabel: "不应登记",
      }),
    });
    expect(tenantRegistration.status).toBe(403);

    const partnerLogin = await fetch(`${baseUrl}/api/ops/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "partner_mz", password: "123456" }),
    });
    expect(partnerLogin.ok).toBe(true);
    const partnerCookie = partnerLogin.headers.get("set-cookie")?.split(";")[0] ?? "";
    const partnerRegistration = await fetch(`${baseUrl}/api/ops/chargers/register`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: partnerCookie },
      body: JSON.stringify({
        orgId: organizationId,
        chargePointId: `${chargePointId}-PARTNER`,
        spotLabel: "不应登记",
      }),
    });
    expect(partnerRegistration.status).toBe(403);

    const tenantOverviewResponse = await fetch(
      `${baseUrl}/api/ops/overview?orgId=${organizationId}`,
      { headers: { cookie: tenantCookie } }
    );
    expect(tenantOverviewResponse.ok).toBe(true);
    const tenantOverview = (await tenantOverviewResponse.json()) as JsonRecord;
    const tenantChargers = tenantOverview.chargers as JsonRecord[];
    expect(
      tenantChargers.find((item) => item.chargePointId === chargePointId)
    ).not.toHaveProperty("accessSecret");
  });

  it("requires a usable station-admin account when creating an organization", async () => {
    const orgId = `site-${randomUUID().slice(0, 8)}`;
    const missingAdmin = await fetch(`${baseUrl}/api/ops/orgs`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: authCookie },
      body: JSON.stringify({ orgId, name: "必需管理员测试场站" }),
    });
    expect(missingAdmin.status).toBe(400);

    const created = await requestJson("/api/ops/orgs", {
      orgId,
      name: "必需管理员测试场站",
      adminUsername: `site_admin_${randomUUID().slice(0, 8)}`,
      adminPassword: "station-test-password",
    });
    expect(created.org).toMatchObject({ id: orgId, name: "必需管理员测试场站" });
    const duplicate = await fetch(`${baseUrl}/api/ops/orgs`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: authCookie },
      body: JSON.stringify({
        orgId,
        name: "重复场站",
        adminUsername: `other_admin_${randomUUID().slice(0, 8)}`,
        adminPassword: "station-test-password",
      }),
    });
    expect(duplicate.status).toBe(409);

    const username = (created.createdAccount as JsonRecord).username;
    const login = await fetch(`${baseUrl}/api/ops/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password: "station-test-password" }),
    });
    expect(login.ok).toBe(true);
    const stationCookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
    const overviewResponse = await fetch(`${baseUrl}/api/ops/overview`, {
      headers: { cookie: stationCookie },
    });
    expect(overviewResponse.ok).toBe(true);
    expect(await overviewResponse.json()).toMatchObject({
      orgId,
      user: { username, role: "tenant_admin", orgId },
    });
    const crossSiteOverview = await fetch(
      `${baseUrl}/api/ops/overview?orgId=default-org`,
      { headers: { cookie: stationCookie } }
    );
    expect(crossSiteOverview.status).toBe(200);
    expect(await crossSiteOverview.json()).toMatchObject({ orgId });
  });

  it("locks session CSV exports to the signed-in tenant", async () => {
    const login = await fetch(`${baseUrl}/api/ops/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "pilot_mz", password: "123456" }),
    });
    expect(login.ok).toBe(true);
    const tenantCookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
    const response = await fetch(
      `${baseUrl}/api/ops/sessions/export.csv?orgId=meizhou-gov-01`,
      { headers: { cookie: tenantCookie } }
    );
    expect(response.ok).toBe(true);
    const rows = (await response.text()).split("\n").slice(1);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.split(",")[1] === '"default-org"')).toBe(true);
  });

  it("supports admin all-sites overview, test remote-start, and connection-params with strict RBAC", async () => {
    const tenantLogin = await fetch(`${baseUrl}/api/ops/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "pilot_mz", password: "123456" }),
    });
    expect(tenantLogin.ok).toBe(true);
    const tenantCookie = tenantLogin.headers.get("set-cookie")?.split(";")[0] ?? "";

    // Non-admin cannot access all-sites aggregated overview or billing summary
    const tenantAllSites = await fetch(`${baseUrl}/api/ops/overview?orgId=all`, {
      headers: { cookie: tenantCookie },
    });
    expect(tenantAllSites.status).toBe(403);

    const tenantAllReports = await fetch(`${baseUrl}/api/ops/reports?orgId=all`, {
      headers: { cookie: tenantCookie },
    });
    expect(tenantAllReports.status).toBe(403);

    const adminAllReports = await requestJson("/api/ops/reports?orgId=all");
    expect(adminAllReports.orgId).toBe("all");
    expect(Array.isArray(adminAllReports.sites)).toBe(true);
    expect((adminAllReports.sites as Array<JsonRecord>).length).toBeGreaterThanOrEqual(2);

    const cpSiteA = "CP-ALL-SITE-A";
    const cpSiteB = "CP-ALL-SITE-B";
    const chargerA = new VirtualCharger(baseUrl, cpSiteA, "default-org");
    const chargerB = new VirtualCharger(baseUrl, cpSiteB, "meizhou-gov-01");
    try {
      await chargerA.connect();
      await chargerB.connect();

      // Admin all-sites overview aggregates chargers across organizations with siteName
      const allOverview = await requestJson("/api/ops/overview?orgId=all");
      expect(allOverview.orgId).toBe("all");
      expect(allOverview.siteName).toBe("全部场站（平台总视图）");
      const allChargers = allOverview.chargers as Array<JsonRecord>;
      const foundA = allChargers.find(
        (item) => item.organizationId === "default-org" && item.chargePointId === cpSiteA
      );
      const foundB = allChargers.find(
        (item) => item.organizationId === "meizhou-gov-01" && item.chargePointId === cpSiteB
      );
      expect(foundA).toBeDefined();
      expect(foundB).toBeDefined();
      expect(typeof foundA?.siteName).toBe("string");
      expect(typeof foundB?.siteName).toBe("string");
      expect(foundA?.siteName).not.toBe(foundB?.siteName);

      // Non-admin blocked from connection-params and remote-start (403)
      const tenantParams = await fetch(
        `${baseUrl}/api/ops/charger/connection-params?orgId=default-org&chargePointId=${cpSiteA}`,
        { headers: { cookie: tenantCookie } }
      );
      expect(tenantParams.status).toBe(403);

      const tenantRemoteStart = await fetch(`${baseUrl}/api/ops/charger/remote-start`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: tenantCookie },
        body: JSON.stringify({ orgId: "default-org", chargePointId: cpSiteA }),
      });
      expect(tenantRemoteStart.status).toBe(403);

      const tenantLegacyRemoteStart = await fetch(
        `${baseUrl}/api/chargers/default-org/${cpSiteA}/command`,
        {
          method: "POST",
          headers: { "content-type": "application/json", cookie: tenantCookie },
          body: JSON.stringify({ action: "RemoteStartTransaction", payload: { connectorId: 1, idTag: "TEST" } }),
        }
      );
      expect(tenantLegacyRemoteStart.status).toBe(403);

      // Reject orgId="all" on single-charger endpoints (400)
      const allParamsRes = await fetch(
        `${baseUrl}/api/ops/charger/connection-params?orgId=all&chargePointId=${cpSiteA}`,
        { headers: { cookie: authCookie } }
      );
      expect(allParamsRes.status).toBe(400);

      const allRemoteStartRes = await fetch(`${baseUrl}/api/ops/charger/remote-start`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: authCookie },
        body: JSON.stringify({ orgId: "all", chargePointId: cpSiteA }),
      });
      expect(allRemoteStartRes.status).toBe(400);

      // Admin connection-params succeeds for cross-site charger with real organizationId
      const adminParams = await requestJson(
        `/api/ops/charger/connection-params?orgId=meizhou-gov-01&chargePointId=${cpSiteB}`
      );
      expect(adminParams).toMatchObject({
        ok: true,
        organizationId: "meizhou-gov-01",
        chargePointId: cpSiteB,
        ocppPath: `/ocpp/1.6/meizhou-gov-01/${cpSiteB}`,
        payPath: `/m/pay/${cpSiteB}?orgId=meizhou-gov-01`,
      });
      expect(typeof adminParams.accessSecret).toBe("string");

      // Admin test remote-start succeeds on online idle charger with platform test idTag
      const remoteStartResult = await requestJson("/api/ops/charger/remote-start", {
        orgId: "meizhou-gov-01",
        chargePointId: cpSiteB,
        connectorId: 1,
      });
      expect(remoteStartResult).toMatchObject({
        ok: true,
        status: "Accepted",
        idTag: "DSUNIT-ADMIN-TEST",
        source: "platform_admin_test",
      });
      expect(
        chargerB.serverCalls.some(
          (call) =>
            call.action === "RemoteStartTransaction" &&
            call.payload.idTag === "DSUNIT-ADMIN-TEST"
        )
      ).toBe(true);
    } finally {
      await chargerA.close();
      await chargerB.close();
    }
  });

  it("blocks anonymous access to /api/* routes, isolates tenant_admin, and preserves RFID balance on tag upsert", async () => {
    const anonChargers = await fetch(`${baseUrl}/api/chargers`);
    expect(anonChargers.status).toBe(401);
    const anonSessions = await fetch(`${baseUrl}/api/sessions`);
    expect(anonSessions.status).toBe(401);
    const anonTraces = await fetch(`${baseUrl}/api/traces`);
    expect(anonTraces.status).toBe(401);
    const anonCmd = await fetch(`${baseUrl}/api/chargers/default-org/CP-X/command`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "Reset", payload: { type: "Soft" } }),
    });
    expect(anonCmd.status).toBe(401);

    // Public health endpoint stays accessible
    const apiHealth = await fetch(`${baseUrl}/api/health`);
    expect(apiHealth.status).toBe(200);

    // tenant_admin cannot read/write another tenant's resources
    const tenantLogin = await fetch(`${baseUrl}/api/ops/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "pilot_mz", password: "123456" }),
    });
    const tenantCookie = tenantLogin.headers.get("set-cookie")?.split(";")[0] ?? "";
    const crossTags = await fetch(`${baseUrl}/api/tags/meizhou-gov-01`, {
      headers: { cookie: tenantCookie },
    });
    expect(crossTags.status).toBe(403);
    const crossChargers = await fetch(`${baseUrl}/api/chargers?orgId=meizhou-gov-01`, {
      headers: { cookie: tenantCookie },
    });
    expect(crossChargers.status).toBe(403);

    // POST /api/tags/:orgId preserves existing prepaid billingMode and balanceFen
    const tagId = "PRESERVE-BAL-01";
    await requestJson("/api/ops/rfid/add", {
      organizationId,
      rawTag: tagId,
      label: "Prepaid Card",
      billingMode: "prepaid",
      initialBalanceYuan: 25,
    });
    const updatedTag = await requestJson(`/api/tags/${organizationId}`, {
      tagId,
      label: "Renamed Card",
    });
    expect(updatedTag).toMatchObject({
      tagId,
      label: "Renamed Card",
      billingMode: "prepaid",
      balanceFen: 2500,
    });
  });

  it("enforces OCPP WebSocket Basic Auth for registered chargers with accessSecret", async () => {
    const cpId = "CP-AUTH-SECRET-01";
    const reg = await requestJson("/api/ops/chargers/register", {
      orgId: organizationId,
      chargePointId: cpId,
      spotLabel: "Auth Bay 01",
      model: "DS-AC7K-3C",
      ratedKw: 7,
    });
    const secret = String((reg.charger as JsonRecord).accessSecret);
    expect(secret).toMatch(/^ds_/);

    // Missing Authorization header -> 401
    await expect(
      new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(
          new URL(`/ocpp/1.6/${organizationId}/${cpId}`, baseUrl.replace(/^http/, "ws")),
          "ocpp1.6"
        );
        ws.once("open", () => {
          ws.close();
          resolve();
        });
        ws.once("unexpected-response", (_req, res) => {
          reject(new Error(`HTTP ${res.statusCode}`));
        });
        ws.once("error", reject);
      })
    ).rejects.toThrow("HTTP 401");

    // Wrong secret -> 401
    await expect(
      new Promise<void>((resolve, reject) => {
        const badAuth = Buffer.from(`${cpId}:wrong-secret`).toString("base64");
        const ws = new WebSocket(
          new URL(`/ocpp/1.6/${organizationId}/${cpId}`, baseUrl.replace(/^http/, "ws")),
          "ocpp1.6",
          { headers: { Authorization: `Basic ${badAuth}` } }
        );
        ws.once("open", () => {
          ws.close();
          resolve();
        });
        ws.once("unexpected-response", (_req, res) => {
          reject(new Error(`HTTP ${res.statusCode}`));
        });
        ws.once("error", reject);
      })
    ).rejects.toThrow("HTTP 401");

    // Valid Basic Auth -> accepted
    const goodAuth = Buffer.from(`${cpId}:${secret}`).toString("base64");
    const authedCharger = new VirtualCharger(baseUrl, cpId, organizationId, {
      Authorization: `Basic ${goodAuth}`,
    });
    try {
      await authedCharger.connect();
    } finally {
      await authedCharger.close();
    }
  });

  it("enforces H5 driverToken ownership, prepay rejection refund, normal refund, and HTML XSS escaping", async () => {
    // Reflected XSS escaping on /m/pay/:cpId
    const xssRes = await fetch(
      `${baseUrl}/m/pay/${encodeURIComponent('<img src=x onerror=alert(1)>')}?orgId=${encodeURIComponent('<script>x</script>')}`
    );
    expect(xssRes.status).toBe(200);
    const xssHtml = await xssRes.text();
    expect(xssHtml).not.toContain("<script>x</script>");
    expect(xssHtml).not.toContain("<img src=x onerror=alert(1)>");
    expect(xssHtml).toContain("&lt;img src=x onerror=alert(1)&gt;");

    // Prepay rejected by charger immediately marks START_FAILED & triggers refund
    const rejectCp = "CP-H5-REJECT";
    const rejectCharger = new VirtualCharger(baseUrl, rejectCp);
    rejectCharger.rejectRemoteStart = true;
    try {
      await rejectCharger.connect();
      const rejRes = await fetch(`${baseUrl}/api/ops/pay/prepay`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ organizationId, chargePointId: rejectCp, prepaidYuan: 20 }),
      });
      expect(rejRes.status).toBe(400);
      const rejData = (await rejRes.json()) as { order: JsonRecord };
      expect(rejData.order.status).toBe("REFUNDING");
      expect(rejData.order.refundFen).toBe(2000);
    } finally {
      await rejectCharger.close();
    }

    // Normal H5 prepay -> CHARGING -> cross-driver stop blocked (403) -> owner stop -> refund
    const h5Cp = "CP-H5-FLOW";
    const h5Charger = new VirtualCharger(baseUrl, h5Cp);
    h5Charger.autoStartOnRemoteStart = true;
    try {
      await h5Charger.connect();
      const prepayRes = await fetch(`${baseUrl}/api/ops/pay/prepay`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ organizationId, chargePointId: h5Cp, prepaidYuan: 30 }),
      });
      expect(prepayRes.status).toBe(200);
      const prepayBody = (await prepayRes.json()) as {
        ok: boolean;
        order: JsonRecord;
        driverToken: string;
      };
      const outTradeNo = String(prepayBody.order.outTradeNo);
      const driverToken = prepayBody.driverToken;
      expect(driverToken).toBeTruthy();
      expect(prepayBody.order).not.toHaveProperty("driverToken");
      expect(prepayBody.order).not.toHaveProperty("openid");

      await waitUntil(async () => {
        const stateRes = await fetch(
          `${baseUrl}/api/mobile/charger-state?orgId=${organizationId}&cpId=${h5Cp}&orderNo=${outTradeNo}&driverToken=${driverToken}`
        );
        const state = (await stateRes.json()) as { activeOrder: JsonRecord | null };
        return state.activeOrder?.status === "CHARGING";
      }, "H5 order to reach CHARGING");

      // Unauthenticated visitor sees busy=true but NOT another driver's activeOrder
      const anonStateRes = await fetch(
        `${baseUrl}/api/mobile/charger-state?orgId=${organizationId}&cpId=${h5Cp}`
      );
      const anonState = (await anonStateRes.json()) as { busy: boolean; activeOrder: unknown };
      expect(anonState.busy).toBe(true);
      expect(anonState.activeOrder).toBeNull();

      // Stopping with wrong driverToken -> 403
      const badStop = await fetch(`${baseUrl}/api/ops/pay/stop`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ outTradeNo, driverToken: "wrong-token" }),
      });
      expect(badStop.status).toBe(403);

      // Stopping with valid driverToken -> 200 -> REFUNDING/COMPLETED
      const goodStop = await fetch(`${baseUrl}/api/ops/pay/stop`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ outTradeNo, driverToken }),
      });
      expect(goodStop.status).toBe(200);

      await waitUntil(async () => {
        const stateRes = await fetch(
          `${baseUrl}/api/mobile/charger-state?orgId=${organizationId}&cpId=${h5Cp}&orderNo=${outTradeNo}&driverToken=${driverToken}`
        );
        const state = (await stateRes.json()) as { activeOrder: JsonRecord | null };
        return (
          state.activeOrder?.status === "REFUNDING" ||
          state.activeOrder?.status === "COMPLETED"
        );
      }, "H5 order settlement & refund");

      // Re-stopping already settled order returns 409 and does NOT corrupt status to STALE_SESSION
      const secondStop = await fetch(`${baseUrl}/api/ops/pay/stop`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ outTradeNo, driverToken }),
      });
      expect(secondStop.status).toBe(409);
      const afterStateRes = await fetch(
        `${baseUrl}/api/mobile/charger-state?orgId=${organizationId}&cpId=${h5Cp}&orderNo=${outTradeNo}&driverToken=${driverToken}`
      );
      const afterState = (await afterStateRes.json()) as { activeOrder: JsonRecord | null };
      expect(["REFUNDING", "COMPLETED"]).toContain(afterState.activeOrder?.status);
    } finally {
      await h5Charger.close();
    }
  });

  it("handles duplicate StopTransaction idempotently, parses KWH/3-phase MeterValues, and blocks mid-session RFID deduction & concurrent starts", async () => {
    const tagId = "PREPAID-LOCK-01";
    await requestJson("/api/ops/rfid/add", {
      organizationId,
      rawTag: tagId,
      label: "Prepaid Lock Card",
      billingMode: "prepaid",
      initialBalanceYuan: 500,
    });

    const cp1 = "CP-IDEMP-01";
    const cp2 = "CP-IDEMP-02";
    const charger1 = new VirtualCharger(baseUrl, cp1);
    const charger2 = new VirtualCharger(baseUrl, cp2);
    try {
      await charger1.connect();
      await charger2.connect();
      const txId = await charger1.startCharging(tagId);

      // Concurrent StartTransaction on second charger with same prepaid RFID card -> ConcurrentTx
      const concurrentStart = await charger2["call"]("StartTransaction", {
        connectorId: 1,
        idTag: tagId,
        meterStart: 0,
        timestamp: new Date().toISOString(),
      });
      expect((concurrentStart.idTagInfo as JsonRecord)?.status).toBe("ConcurrentTx");

      // Mid-session negative RFID adjustment -> 409
      const midSessionDebit = await fetch(`${baseUrl}/api/ops/rfid/topup`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: authCookie },
        body: JSON.stringify({
          organizationId,
          tagId,
          deltaYuan: -10,
          remark: "在充扣款应被拦截",
        }),
      });
      expect(midSessionDebit.status).toBe(409);

      // Uppercase KWH + 3-phase power MeterValues parsing (105.5 KWH = 105500 Wh, L1+L2+L3 = 6600 W)
      await charger1["call"]("MeterValues", {
        connectorId: 1,
        transactionId: txId,
        meterValue: [
          {
            timestamp: new Date().toISOString(),
            sampledValue: [
              { value: "105.5", measurand: "Energy.Active.Import.Register", unit: "KWH" },
              { value: "2.2", measurand: "Power.Active.Import", unit: "KW", phase: "L1" },
              { value: "2.2", measurand: "Power.Active.Import", unit: "KW", phase: "L2" },
              { value: "2.2", measurand: "Power.Active.Import", unit: "KW", phase: "L3" },
            ],
          },
        ],
      });

      const sessionsAfterMv = (await requestJson(
        `/api/sessions?orgId=${organizationId}`
      )) as unknown as Array<JsonRecord>;
      const activeSession = sessionsAfterMv.find((s) => s.transactionId === txId);
      expect(activeSession?.lastMeterWh).toBe(105_500);
      expect(activeSession?.currentPowerW).toBe(6600);

      // First StopTransaction
      await charger1["call"]("StopTransaction", {
        transactionId: txId,
        meterStop: 105_500,
        timestamp: new Date().toISOString(),
        reason: "Local",
      });

      const sessionsAfterFirstStop = (await requestJson(
        `/api/sessions?orgId=${organizationId}`
      )) as unknown as Array<JsonRecord>;
      const stoppedFirst = sessionsAfterFirstStop.find((s) => s.transactionId === txId);
      const firstEstimatedCost = stoppedFirst?.estimatedCost;
      const firstStoppedAt = stoppedFirst?.stoppedAt;

      // Duplicate StopTransaction with inflated meterStop & different reason -> idempotently ignored
      const dupRes = await charger1["call"]("StopTransaction", {
        transactionId: txId,
        meterStop: 999_999,
        timestamp: new Date(Date.now() + 5000).toISOString(),
        reason: "EmergencyStop",
      });
      expect((dupRes.idTagInfo as JsonRecord)?.status).toBe("Accepted");

      const sessionsAfterDupStop = (await requestJson(
        `/api/sessions?orgId=${organizationId}`
      )) as unknown as Array<JsonRecord>;
      const stoppedAfterDup = sessionsAfterDupStop.find((s) => s.transactionId === txId);
      expect(stoppedAfterDup?.meterStopWh).toBe(105_500);
      expect(stoppedAfterDup?.stopReason).toBe("Local");
      expect(stoppedAfterDup?.stoppedAt).toBe(firstStoppedAt);
      expect(stoppedAfterDup?.estimatedCost).toBe(firstEstimatedCost);
    } finally {
      await charger1.close();
      await charger2.close();
    }
  });

  it("allows super_admin to create/toggle partner and vendor accounts, blocks tenant_admin, and dispatches to new partner", async () => {
    const tenantLogin = await fetch(`${baseUrl}/api/ops/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "pilot_mz", password: "123456" }),
    });
    const tenantCookie = tenantLogin.headers.get("set-cookie")?.split(";")[0] ?? "";

    // tenant_admin gets 403 on account management APIs
    const tenantList = await fetch(`${baseUrl}/api/ops/accounts`, {
      headers: { cookie: tenantCookie },
    });
    expect(tenantList.status).toBe(403);
    const tenantCreate = await fetch(`${baseUrl}/api/ops/accounts`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: tenantCookie },
      body: JSON.stringify({
        username: "unauth_partner",
        displayName: "Unauthorized",
        role: "partner",
        password: "password123",
      }),
    });
    expect(tenantCreate.status).toBe(403);

    const newPartnerUser = `partner_${randomUUID().slice(0, 6)}`;
    const newVendorUser = `vendor_${randomUUID().slice(0, 6)}`;

    // super_admin creates partner & vendor accounts
    const createdPartner = await requestJson("/api/ops/accounts", {
      username: newPartnerUser,
      displayName: "梅州兴宁维保队",
      role: "partner",
      password: "partner-pass-2026",
    });
    expect(createdPartner.account).toMatchObject({
      username: newPartnerUser,
      displayName: "梅州兴宁维保队",
      role: "partner",
      active: true,
    });

    const createdVendor = await requestJson("/api/ops/accounts", {
      username: newVendorUser,
      displayName: "新星桩企测试部",
      role: "vendor",
      password: "vendor-pass-2026",
    });
    expect(createdVendor.account).toMatchObject({
      username: newVendorUser,
      role: "vendor",
      active: true,
    });

    // New partner appears in assignable partner list
    const partnersList = await requestJson("/api/ops/accounts?role=partner");
    const partnerAccounts = partnersList.accounts as Array<JsonRecord>;
    expect(partnerAccounts.some((a) => a.username === newPartnerUser && a.active === true)).toBe(true);

    // New vendor can log in and create a lab session
    const vendorLogin = await fetch(`${baseUrl}/api/ops/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: newVendorUser, password: "vendor-pass-2026" }),
    });
    expect(vendorLogin.ok).toBe(true);
    const vendorCookie = vendorLogin.headers.get("set-cookie")?.split(";")[0] ?? "";
    const vendorLabRes = await fetch(`${baseUrl}/api/lab/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: vendorCookie },
      body: JSON.stringify({ vendor: "NewStar", model: "NS-7K", firmwareVersion: "2.0" }),
    });
    expect(vendorLabRes.status).toBe(201);

    // Create work order and dispatch to new partner, then verify partner sees it on /api/partner/work-orders
    const wo = await requestJson("/api/ops/work-orders", {
      organizationId,
      generalFault: true,
      type: "repair",
      title: "动态派单测试工单",
      description: "测试新建维护商接单流程",
    });
    const assigned = await requestJson(`/api/ops/work-orders/${String(wo.id)}/assign`, {
      assigneePartner: newPartnerUser,
    });
    expect(assigned).toMatchObject({
      status: "ASSIGNED",
      assigneePartner: newPartnerUser,
      partnerName: "梅州兴宁维保队",
    });

    const partnerLogin = await fetch(`${baseUrl}/api/ops/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: newPartnerUser, password: "partner-pass-2026" }),
    });
    expect(partnerLogin.ok).toBe(true);
    const partnerCookie = partnerLogin.headers.get("set-cookie")?.split(";")[0] ?? "";
    const partnerOrdersRes = await fetch(`${baseUrl}/api/partner/work-orders`, {
      headers: { cookie: partnerCookie },
    });
    expect(partnerOrdersRes.ok).toBe(true);
    const partnerOrders = (await partnerOrdersRes.json()) as Array<JsonRecord>;
    expect(partnerOrders.some((item) => item.id === wo.id)).toBe(true);

    // Disabling vendor account blocks subsequent login with 403
    const disableRes = await fetch(`${baseUrl}/api/ops/accounts/${newVendorUser}/status`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: authCookie },
      body: JSON.stringify({ active: false }),
    });
    expect(disableRes.status).toBe(200);
    const blockedLogin = await fetch(`${baseUrl}/api/ops/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: newVendorUser, password: "vendor-pass-2026" }),
    });
    expect(blockedLogin.status).toBe(403);
  });

  it("supports OCPP ChangeAvailability (Accepted/Operative/Scheduled) and blocks H5 prepay when Unavailable", async () => {
    const cpIdle = "CP-AVAIL-IDLE";
    const idleCharger = new VirtualCharger(baseUrl, cpIdle);
    try {
      await idleCharger.connect();
      // Idle -> Inoperative => Accepted + StatusNotification: Unavailable
      const pauseRes = await requestJson("/api/ops/charger/availability", {
        orgId: organizationId,
        chargePointId: cpIdle,
        type: "Inoperative",
      });
      expect(pauseRes).toMatchObject({ ok: true, status: "Accepted", type: "Inoperative" });

      await waitUntil(async () => {
        const overview = await requestJson(`/api/ops/overview?orgId=${organizationId}`);
        const chargers = overview.chargers as Array<JsonRecord>;
        const target = chargers.find((c) => c.chargePointId === cpIdle);
        const conn1 = (target?.connectors as Record<string, JsonRecord> | undefined)?.["1"];
        return conn1?.status === "Unavailable";
      }, "idle charger becomes Unavailable");

      // H5 prepay blocked with 409 while Unavailable
      const h5Blocked = await fetch(`${baseUrl}/api/ops/pay/prepay`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ organizationId, chargePointId: cpIdle, prepaidYuan: 20 }),
      });
      expect(h5Blocked.status).toBe(409);

      // Operative => Accepted + StatusNotification: Available
      const resumeRes = await requestJson("/api/ops/charger/availability", {
        orgId: organizationId,
        chargePointId: cpIdle,
        type: "Operative",
      });
      expect(resumeRes).toMatchObject({ ok: true, status: "Accepted", type: "Operative" });

      await waitUntil(async () => {
        const overview = await requestJson(`/api/ops/overview?orgId=${organizationId}`);
        const chargers = overview.chargers as Array<JsonRecord>;
        const target = chargers.find((c) => c.chargePointId === cpIdle);
        const conn1 = (target?.connectors as Record<string, JsonRecord> | undefined)?.["1"];
        return conn1?.status === "Available";
      }, "idle charger becomes Available");
    } finally {
      await idleCharger.close();
    }

    // Charging -> Inoperative => Scheduled, then transitions to Unavailable after StopTransaction
    const cpBusy = "CP-AVAIL-BUSY";
    const busyTag = "AVAIL-BUSY-TAG";
    await requestJson("/api/ops/rfid/add", {
      organizationId,
      rawTag: busyTag,
      label: "Availability Busy Card",
      billingMode: "postpaid",
    });
    const busyCharger = new VirtualCharger(baseUrl, cpBusy);
    try {
      await busyCharger.connect();
      await busyCharger.startCharging(busyTag);

      const scheduledRes = await requestJson("/api/ops/charger/availability", {
        orgId: organizationId,
        chargePointId: cpBusy,
        type: "Inoperative",
      });
      expect(scheduledRes).toMatchObject({ ok: true, status: "Scheduled", type: "Inoperative" });

      await busyCharger.stopCharging("Local");

      await waitUntil(async () => {
        const overview = await requestJson(`/api/ops/overview?orgId=${organizationId}`);
        const chargers = overview.chargers as Array<JsonRecord>;
        const target = chargers.find((c) => c.chargePointId === cpBusy);
        const conn1 = (target?.connectors as Record<string, JsonRecord> | undefined)?.["1"];
        return conn1?.status === "Unavailable";
      }, "charging charger becomes Unavailable after StopTransaction");
    } finally {
      await busyCharger.close();
    }
  });

  it("disables/enables organizations with immediate tenant session revocation and revokes active partner/vendor sessions when disabled", async () => {
    const loginCookie = async (username: string, password: string): Promise<string> => {
      const res = await fetch(`${baseUrl}/api/ops/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      expect(res.status).toBe(200);
      return res.headers.get("set-cookie")?.split(";")[0] ?? "";
    };

    const orgId = "site-toggle-e2e";
    const tenantUsername = "tenant_toggle_e2e";
    const tenantPassword = "toggle123456";

    // 1. super_admin creates a dedicated org + tenant_admin
    const createOrgRes = await fetch(`${baseUrl}/api/ops/orgs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: authCookie },
      body: JSON.stringify({
        orgId,
        name: "启停测试场站",
        billingMode: "b2c",
        adminUsername: tenantUsername,
        adminPassword: tenantPassword,
      }),
    });
    expect(createOrgRes.status).toBe(200);

    // tenant_admin logs in
    const tenantCookie = await loginCookie(tenantUsername, tenantPassword);

    // tenant_admin cannot list orgs or toggle org status (403)
    const tenantListOrgs = await fetch(`${baseUrl}/api/ops/orgs`, {
      headers: { Cookie: tenantCookie },
    });
    expect(tenantListOrgs.status).toBe(403);

    const tenantToggleOrg = await fetch(`${baseUrl}/api/ops/orgs/${orgId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: tenantCookie },
      body: JSON.stringify({ active: false }),
    });
    expect(tenantToggleOrg.status).toBe(403);

    // super_admin lists orgs and verifies active=true
    const adminListOrgs = await fetch(`${baseUrl}/api/ops/orgs`, {
      headers: { Cookie: authCookie },
    });
    expect(adminListOrgs.status).toBe(200);
    const adminListPayload = (await adminListOrgs.json()) as {
      ok: boolean;
      orgs: Array<{ id: string; active: boolean; status: string }>;
    };
    expect(adminListPayload.orgs.find((o) => o.id === orgId)).toMatchObject({
      id: orgId,
      active: true,
      status: "active",
    });

    // super_admin disables org -> existing tenant_admin session immediately invalidated & new login returns 403
    const disableOrgRes = await fetch(`${baseUrl}/api/ops/orgs/${orgId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: authCookie },
      body: JSON.stringify({ active: false }),
    });
    expect(disableOrgRes.status).toBe(200);

    const revokedOverview = await fetch(`${baseUrl}/api/ops/overview?orgId=${orgId}`, {
      headers: { Cookie: tenantCookie },
    });
    expect(revokedOverview.status).toBe(401);

    const blockedLogin = await fetch(`${baseUrl}/api/ops/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: tenantUsername, password: tenantPassword }),
    });
    expect(blockedLogin.status).toBe(403);
    const blockedPayload = (await blockedLogin.json()) as { error?: string };
    expect(blockedPayload.error).toContain("已停用");

    // super_admin re-enables org -> tenant_admin can log in and access overview again
    const enableOrgRes = await fetch(`${baseUrl}/api/ops/orgs/${orgId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: authCookie },
      body: JSON.stringify({ active: true }),
    });
    expect(enableOrgRes.status).toBe(200);

    const restoredTenantCookie = await loginCookie(tenantUsername, tenantPassword);
    const restoredOverview = await fetch(`${baseUrl}/api/ops/overview?orgId=${orgId}`, {
      headers: { Cookie: restoredTenantCookie },
    });
    expect(restoredOverview.status).toBe(200);

    // 2. Disabling partner & vendor accounts immediately revokes active sessions and blocks re-login
    const partnerUser = "partner_revoke_e2e";
    const vendorUser = "vendor_revoke_e2e";
    await fetch(`${baseUrl}/api/ops/accounts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: authCookie },
      body: JSON.stringify({
        username: partnerUser,
        displayName: "会话失效测试维护商",
        role: "partner",
        password: "secret123",
      }),
    });
    await fetch(`${baseUrl}/api/ops/accounts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: authCookie },
      body: JSON.stringify({
        username: vendorUser,
        displayName: "会话失效测试集成账号",
        role: "vendor",
        password: "secret123",
      }),
    });

    const partnerCookie = await loginCookie(partnerUser, "secret123");
    const vendorCookie = await loginCookie(vendorUser, "secret123");

    expect(
      (await fetch(`${baseUrl}/api/partner/work-orders`, { headers: { Cookie: partnerCookie } })).status
    ).toBe(200);
    expect(
      (
        await fetch(`${baseUrl}/api/lab/sessions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: vendorCookie },
          body: JSON.stringify({ vendor: "RevokeVendor", model: "M1", firmwareVersion: "1.0" }),
        })
      ).status
    ).toBe(201);

    // Disable partner & vendor
    expect(
      (
        await fetch(`${baseUrl}/api/ops/accounts/${partnerUser}/status`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Cookie: authCookie },
          body: JSON.stringify({ active: false }),
        })
      ).status
    ).toBe(200);
    expect(
      (
        await fetch(`${baseUrl}/api/ops/accounts/${vendorUser}/status`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Cookie: authCookie },
          body: JSON.stringify({ active: false }),
        })
      ).status
    ).toBe(200);

    // Active sessions are immediately invalidated (401)
    expect(
      (await fetch(`${baseUrl}/api/partner/work-orders`, { headers: { Cookie: partnerCookie } })).status
    ).toBe(401);
    expect(
      (
        await fetch(`${baseUrl}/api/lab/sessions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: vendorCookie },
          body: JSON.stringify({ vendor: "RevokeVendor", model: "M2", firmwareVersion: "1.0" }),
        })
      ).status
    ).toBe(401);

    // Subsequent logins are rejected (403)
    expect(
      (
        await fetch(`${baseUrl}/api/ops/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: partnerUser, password: "secret123" }),
        })
      ).status
    ).toBe(403);
    expect(
      (
        await fetch(`${baseUrl}/api/ops/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: vendorUser, password: "secret123" }),
        })
      ).status
    ).toBe(403);
  }, 15_000);

  it("edits organizations and partner/vendor accounts with password reset session revocation and exposes bound offline chargers to tenant work orders", async () => {
    const loginCookie = async (username: string, password: string): Promise<string> => {
      const res = await fetch(`${baseUrl}/api/ops/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      expect(res.status).toBe(200);
      return res.headers.get("set-cookie")?.split(";")[0] ?? "";
    };

    const orgId = "site-edit-e2e";
    const tenantUser = "tenant_edit_e2e";
    const oldTenantPwd = "oldpass123";
    const newTenantPwd = "newpass456";

    // Create org + register an offline (PENDING) charger for it
    expect(
      (
        await fetch(`${baseUrl}/api/ops/orgs`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: authCookie },
          body: JSON.stringify({
            orgId,
            name: "待修改测试场站",
            billingMode: "b2c",
            adminUsername: tenantUser,
            adminPassword: oldTenantPwd,
          }),
        })
      ).status
    ).toBe(200);

    expect(
      (
        await fetch(`${baseUrl}/api/ops/chargers/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: authCookie },
          body: JSON.stringify({
            orgId,
            chargePointId: "CP-OFFLINE-WO-01",
            spotLabel: "B1-08",
            model: "DS-AC7K-3C",
            ratedKw: 7,
          }),
        })
      ).status
    ).toBe(200);

    const oldTenantCookie = await loginCookie(tenantUser, oldTenantPwd);

    // Tenant sees bound offline charger in overview for work-order dropdown
    const tenantOverviewRes = await fetch(`${baseUrl}/api/ops/overview?orgId=${orgId}`, {
      headers: { Cookie: oldTenantCookie },
    });
    expect(tenantOverviewRes.status).toBe(200);
    const tenantOverview = (await tenantOverviewRes.json()) as {
      chargers: Array<{ organizationId: string; chargePointId: string; online: boolean }>;
    };
    expect(
      tenantOverview.chargers.some(
        (cp) => cp.organizationId === orgId && cp.chargePointId === "CP-OFFLINE-WO-01" && !cp.online
      )
    ).toBe(true);

    // tenant_admin cannot edit org or accounts (403)
    expect(
      (
        await fetch(`${baseUrl}/api/ops/orgs/${orgId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Cookie: oldTenantCookie },
          body: JSON.stringify({ name: "越权改名" }),
        })
      ).status
    ).toBe(403);
    expect(
      (
        await fetch(`${baseUrl}/api/ops/accounts/partner_mz`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Cookie: oldTenantCookie },
          body: JSON.stringify({ displayName: "越权改名" }),
        })
      ).status
    ).toBe(403);

    // super_admin edits org name, admin displayName, and resets admin password
    const editOrgRes = await fetch(`${baseUrl}/api/ops/orgs/${orgId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: authCookie },
      body: JSON.stringify({
        name: "已修改测试场站",
        adminDisplayName: "新场站负责人",
        adminPassword: newTenantPwd,
      }),
    });
    expect(editOrgRes.status).toBe(200);
    const editOrgPayload = (await editOrgRes.json()) as {
      ok: boolean;
      org: { id: string; name: string; admins: Array<{ username: string; displayName: string }> };
    };
    expect(editOrgPayload.org.id).toBe(orgId);
    expect(editOrgPayload.org.name).toBe("已修改测试场站");
    expect(editOrgPayload.org.admins[0]).toMatchObject({
      username: tenantUser,
      displayName: "新场站负责人",
    });

    // Old tenant session immediately invalidated (401) & old password rejected (401)
    expect(
      (await fetch(`${baseUrl}/api/ops/overview?orgId=${orgId}`, { headers: { Cookie: oldTenantCookie } })).status
    ).toBe(401);
    expect(
      (
        await fetch(`${baseUrl}/api/ops/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: tenantUser, password: oldTenantPwd }),
        })
      ).status
    ).toBe(401);

    // New password logs in successfully
    const newTenantCookie = await loginCookie(tenantUser, newTenantPwd);
    expect(
      (await fetch(`${baseUrl}/api/ops/overview?orgId=${orgId}`, { headers: { Cookie: newTenantCookie } })).status
    ).toBe(200);

    // Create & edit partner + vendor accounts with password reset
    const pUser = "partner_edit_e2e";
    const vUser = "vendor_edit_e2e";
    await fetch(`${baseUrl}/api/ops/accounts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: authCookie },
      body: JSON.stringify({
        username: pUser,
        displayName: "原维护商名称",
        role: "partner",
        password: "p_old_123",
      }),
    });
    await fetch(`${baseUrl}/api/ops/accounts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: authCookie },
      body: JSON.stringify({
        username: vUser,
        displayName: "原集成测试名称",
        role: "vendor",
        password: "v_old_123",
      }),
    });

    const oldPCookie = await loginCookie(pUser, "p_old_123");
    const oldVCookie = await loginCookie(vUser, "v_old_123");

    expect(
      (
        await fetch(`${baseUrl}/api/ops/accounts/${pUser}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Cookie: authCookie },
          body: JSON.stringify({ displayName: "新维护商名称", password: "p_new_456" }),
        })
      ).status
    ).toBe(200);
    expect(
      (
        await fetch(`${baseUrl}/api/ops/accounts/${vUser}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Cookie: authCookie },
          body: JSON.stringify({ displayName: "新集成测试名称", password: "v_new_456" }),
        })
      ).status
    ).toBe(200);

    // Old sessions invalidated immediately
    expect(
      (await fetch(`${baseUrl}/api/partner/work-orders`, { headers: { Cookie: oldPCookie } })).status
    ).toBe(401);
    expect(
      (await fetch(`${baseUrl}/api/ops/auth/me`, { headers: { Cookie: oldVCookie } })).status
    ).toBe(401);

    // New passwords work and displayName updated
    const newPCookie = await loginCookie(pUser, "p_new_456");
    const newVCookie = await loginCookie(vUser, "v_new_456");
    const pMe = (await (await fetch(`${baseUrl}/api/ops/auth/me`, { headers: { Cookie: newPCookie } })).json()) as {
      user: { displayName: string };
    };
    const vMe = (await (await fetch(`${baseUrl}/api/ops/auth/me`, { headers: { Cookie: newVCookie } })).json()) as {
      user: { displayName: string };
    };
    expect(pMe.user.displayName).toBe("新维护商名称");
    expect(vMe.user.displayName).toBe("新集成测试名称");
  }, 15_000);

  it("assigns immutable accountIds, migrates work orders and lab sessions on username rename, and binds/renames org admins", async () => {
    const loginCookie = async (username: string, password: string): Promise<string> => {
      const res = await fetch(`${baseUrl}/api/ops/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      expect(res.status).toBe(200);
      return res.headers.get("set-cookie")?.split(";")[0] ?? "";
    };

    // 1. Verify builtin partner/vendor have deterministic PT-001 / IT-001 accountIds
    const listAccountsRes = await fetch(`${baseUrl}/api/ops/accounts`, {
      headers: { Cookie: authCookie },
    });
    expect(listAccountsRes.status).toBe(200);
    const listAccountsPayload = (await listAccountsRes.json()) as {
      accounts: Array<{ accountId: string; username: string; role: string }>;
    };
    expect(listAccountsPayload.accounts.find((a) => a.username === "partner_mz")?.accountId).toBe("PT-001");
    expect(listAccountsPayload.accounts.find((a) => a.username === "vendor_demo")?.accountId).toBe("IT-001");

    // 2. Create partner + assign a work order, then rename partner by accountId
    const pOld = "partner_rename_old";
    const pNew = "partner_rename_new";
    const createPRes = await fetch(`${baseUrl}/api/ops/accounts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: authCookie },
      body: JSON.stringify({
        username: pOld,
        displayName: "重命名前维护商",
        role: "partner",
        password: "rename123",
      }),
    });
    expect(createPRes.status).toBe(201);
    const createdP = ((await createPRes.json()) as { account: { accountId: string } }).account;
    expect(createdP.accountId).toMatch(/^PT-\d{3}$/);

    // Create & assign work order to pOld
    const woRes = await fetch(`${baseUrl}/api/ops/work-orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: authCookie },
      body: JSON.stringify({
        organizationId: "default-org",
        generalFault: true,
        type: "repair",
        title: "重命名归属迁移测试工单",
        description: "验证维护商改名后工单归属不断链",
      }),
    });
    expect(woRes.status).toBe(201);
    const wo = (await woRes.json()) as { id: string };
    expect(
      (
        await fetch(`${baseUrl}/api/ops/work-orders/${wo.id}/assign`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: authCookie },
          body: JSON.stringify({ assigneePartner: pOld }),
        })
      ).status
    ).toBe(200);

    const oldPCookie = await loginCookie(pOld, "rename123");

    // Duplicate username conflict -> 409 with specific occupying role/name
    const conflictPartnerRes = await fetch(`${baseUrl}/api/ops/accounts/${createdP.accountId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: authCookie },
      body: JSON.stringify({ username: "partner_mz", displayName: "冲突名" }),
    });
    expect(conflictPartnerRes.status).toBe(409);
    expect(((await conflictPartnerRes.json()) as { error?: string }).error).toContain("安装维护商：梅州演示电工");

    const conflictVendorRes = await fetch(`${baseUrl}/api/ops/accounts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: authCookie },
      body: JSON.stringify({
        username: "vendor_demo",
        displayName: "重复测试",
        role: "partner",
        password: "secret123",
      }),
    });
    expect(conflictVendorRes.status).toBe(409);
    expect(((await conflictVendorRes.json()) as { error?: string }).error).toContain("集成测试账号：");

    const conflictSiteRes = await fetch(`${baseUrl}/api/ops/accounts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: authCookie },
      body: JSON.stringify({
        username: "pilot_mz",
        displayName: "重复测试",
        role: "vendor",
        password: "secret123",
      }),
    });
    expect(conflictSiteRes.status).toBe(409);
    expect(((await conflictSiteRes.json()) as { error?: string }).error).toContain("场站：");

    // Rename pOld -> pNew via accountId (keeping password unchanged)
    const renamePRes = await fetch(`${baseUrl}/api/ops/accounts/${createdP.accountId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: authCookie },
      body: JSON.stringify({ username: pNew, displayName: "重命名后维护商" }),
    });
    expect(renamePRes.status).toBe(200);
    const renamedP = ((await renamePRes.json()) as { account: { accountId: string; username: string } }).account;
    expect(renamedP.accountId).toBe(createdP.accountId);
    expect(renamedP.username).toBe(pNew);

    // Old session immediately invalidated (401); new username logs in with original password & sees migrated work order
    expect(
      (await fetch(`${baseUrl}/api/partner/work-orders`, { headers: { Cookie: oldPCookie } })).status
    ).toBe(401);
    const newPCookie = await loginCookie(pNew, "rename123");
    const partnerOrders = (await (
      await fetch(`${baseUrl}/api/partner/work-orders`, { headers: { Cookie: newPCookie } })
    ).json()) as Array<{ id: string; assigneePartner?: string }>;
    expect(partnerOrders.some((item) => item.id === wo.id && item.assigneePartner === pNew)).toBe(true);

    // 3. Create vendor + lab session, then rename vendor by accountId and verify session ownership migrates
    const vOld = "vendor_rename_old";
    const vNew = "vendor_rename_new";
    const createVRes = await fetch(`${baseUrl}/api/ops/accounts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: authCookie },
      body: JSON.stringify({
        username: vOld,
        displayName: "重命名前集成账号",
        role: "vendor",
        password: "vrename123",
      }),
    });
    expect(createVRes.status).toBe(201);
    const createdV = ((await createVRes.json()) as { account: { accountId: string } }).account;
    expect(createdV.accountId).toMatch(/^IT-\d{3}$/);

    const oldVCookie = await loginCookie(vOld, "vrename123");
    const labSessionRes = await fetch(`${baseUrl}/api/lab/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: oldVCookie },
      body: JSON.stringify({ vendor: "MigrateOEM", model: "M-9", firmwareVersion: "1.0" }),
    });
    expect(labSessionRes.status).toBe(201);
    const labSession = (await labSessionRes.json()) as { id: string };

    const renameVRes = await fetch(`${baseUrl}/api/ops/accounts/${createdV.accountId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: authCookie },
      body: JSON.stringify({ username: vNew, displayName: "重命名后集成账号" }),
    });
    expect(renameVRes.status).toBe(200);
    expect(
      ((await renameVRes.json()) as { account: { accountId: string } }).account.accountId
    ).toBe(createdV.accountId);

    // Old vendor session invalidated; new vendor username accesses migrated lab session
    expect(
      (await fetch(`${baseUrl}/api/lab/sessions/${labSession.id}`, { headers: { Cookie: oldVCookie } })).status
    ).toBe(401);
    const newVCookie = await loginCookie(vNew, "vrename123");
    expect(
      (await fetch(`${baseUrl}/api/lab/sessions/${labSession.id}`, { headers: { Cookie: newVCookie } })).status
    ).toBe(200);

    // 4. Unbound org (auto-discovered via charger) -> bind new admin -> rename admin username
    const unboundOrgId = "auto-unbound-org";
    const autoCharger = new VirtualCharger(baseUrl, "CP-UNBOUND-01", unboundOrgId);
    try {
      await autoCharger.connect();
      const bindRes = await fetch(`${baseUrl}/api/ops/orgs/${unboundOrgId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: authCookie },
        body: JSON.stringify({
          name: "补绑管理员场站",
          adminUsername: "unbound_admin_1",
          adminDisplayName: "补绑负责人",
          newPassword: "bindpass123",
        }),
      });
      expect(bindRes.status).toBe(200);

      const boundCookie1 = await loginCookie("unbound_admin_1", "bindpass123");
      expect(
        (await fetch(`${baseUrl}/api/ops/overview?orgId=${unboundOrgId}`, { headers: { Cookie: boundCookie1 } })).status
      ).toBe(200);

      // Rename bound org admin username -> old session revoked, new username logs in
      const renameOrgAdminRes = await fetch(`${baseUrl}/api/ops/orgs/${unboundOrgId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: authCookie },
        body: JSON.stringify({
          name: "补绑管理员场站(更名)",
          adminUsername: "unbound_admin_2",
        }),
      });
      expect(renameOrgAdminRes.status).toBe(200);

      expect(
        (await fetch(`${baseUrl}/api/ops/overview?orgId=${unboundOrgId}`, { headers: { Cookie: boundCookie1 } })).status
      ).toBe(401);
      const boundCookie2 = await loginCookie("unbound_admin_2", "bindpass123");
      expect(
        (await fetch(`${baseUrl}/api/ops/overview?orgId=${unboundOrgId}`, { headers: { Cookie: boundCookie2 } })).status
      ).toBe(200);
    } finally {
      await autoCharger.close();
    }
  }, 20_000);
});

function getChargingLimit(payload: JsonRecord): number {
  const profile = payload.csChargingProfiles as JsonRecord | undefined;
  const schedule = profile?.chargingSchedule as JsonRecord | undefined;
  const periods = schedule?.chargingSchedulePeriod as Array<JsonRecord> | undefined;
  const limit = periods?.[0]?.limit;
  return typeof limit === "number" ? limit : Number.POSITIVE_INFINITY;
}
