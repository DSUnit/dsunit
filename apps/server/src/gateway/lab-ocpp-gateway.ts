import { createHash, randomInt, randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import { LAB_TEST_ACTIONS, type LabMessageSummary, type LabRepository, type LabSessionRecord, type LabTestAction } from "../storage/lab-types.js";

const CALL = 2;
const CALLRESULT = 3;
const CALLERROR = 4;
const MAX_MESSAGES_PER_SESSION = 1000;

interface PendingCommand {
  action: "SetChargingProfile" | "Reset";
  resolve: (payload: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

interface LabConnection {
  sessionId: string;
  chargePointId: string;
  ws: WebSocket;
  pendingCalls: Map<string, PendingCommand>;
  messageQueue: Promise<void>;
}

export class LabOcppGateway {
  private readonly wss: WebSocketServer;
  private readonly connections = new Map<string, LabConnection>();

  constructor(private readonly repo: LabRepository) {
    this.wss = new WebSocketServer({
      noServer: true,
      handleProtocols: (protocols) => (protocols.has("ocpp1.6") ? "ocpp1.6" : false),
    });
  }

  async handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const url = new URL(request.url ?? "/", "http://localhost");
    const match = /^\/ocpp-lab\/1\.6\/([^/]+)\/([^/]+)$/.exec(url.pathname);
    if (!match?.[1] || !match[2]) {
      rejectUpgrade(socket, 404, "Not Found");
      return;
    }

    let sessionId: string;
    let chargePointId: string;
    try {
      sessionId = decodeURIComponent(match[1]);
      chargePointId = decodeURIComponent(match[2]);
    } catch {
      rejectUpgrade(socket, 400, "Bad Request");
      return;
    }
    const session = await this.repo.getSession(sessionId);
    if (!session || session.chargePointId !== chargePointId || session.status !== "ACTIVE") {
      rejectUpgrade(socket, 404, "Not Found");
      return;
    }

    this.wss.handleUpgrade(request, socket, head, (ws) => {
      this.onConnection(session, ws);
    });
  }

  async sendTestCommand(
    sessionId: string,
    action: "SetChargingProfile" | "Reset",
    payload: Record<string, unknown>,
    timeoutMs = 15_000
  ): Promise<Record<string, unknown>> {
    const connection = this.connections.get(sessionId);
    if (!connection || connection.ws.readyState !== WebSocket.OPEN) {
      throw new Error("Lab charger is offline");
    }

    const messageId = randomUUID();
    const frame = [CALL, messageId, action, payload];
    const promise = new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        connection.pendingCalls.delete(messageId);
        void this.enqueueConnectionWork(connection, () =>
          this.updateCase(sessionId, action, "FAILED", `${action} response timed out.`)
        ).catch((error: unknown) =>
          console.error("[LabOCPP] Failed to record command timeout:", error)
        );
        reject(new Error(`Timed out waiting for ${action} response`));
      }, timeoutMs);
      connection.pendingCalls.set(messageId, { action, resolve, reject, timer });
    });

    try {
      await this.enqueueConnectionWork(connection, async () => {
        const session = await this.repo.getSession(sessionId);
        if (!session || session.status !== "ACTIVE") {
          throw new Error("Lab session is no longer active");
        }
        await this.recordMessage(sessionId, {
          direction: "outbound",
          messageType: "CALL",
          messageId,
          action,
          raw: JSON.stringify(frame),
          payload,
        });
      });
      connection.ws.send(JSON.stringify(frame), (error) => {
        if (!error) return;
        const pending = connection.pendingCalls.get(messageId);
        if (pending) {
          clearTimeout(pending.timer);
          connection.pendingCalls.delete(messageId);
          void this.enqueueConnectionWork(connection, () =>
            this.updateCase(
              sessionId,
              action,
              "FAILED",
              `${action} command could not be sent to the test charger.`
            )
          ).catch((persistError: unknown) =>
            console.error("[LabOCPP] Failed to record command send failure:", persistError)
          );
          pending.reject(error);
        }
      });
    } catch (error) {
      const pending = connection.pendingCalls.get(messageId);
      if (pending) clearTimeout(pending.timer);
      connection.pendingCalls.delete(messageId);
      throw error;
    }
    return promise;
  }

  private onConnection(session: LabSessionRecord, ws: WebSocket): void {
    const previous = this.connections.get(session.id);
    if (previous) previous.ws.close(1001, "Replaced by newer test connection");

    const connection: LabConnection = {
      sessionId: session.id,
      chargePointId: session.chargePointId,
      ws,
      pendingCalls: new Map(),
      messageQueue: Promise.resolve(),
    };
    this.connections.set(session.id, connection);

    connection.messageQueue = this.updateConnectionTime(session.id, "connectedAt").catch((error: unknown) => {
      console.error("[LabOCPP] Failed to record connection:", error);
      ws.close(1011, "Unable to initialize lab session");
    });

    let isAlive = true;
    ws.on("pong", () => {
      isAlive = true;
    });
    const pingTimer = setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (!isAlive) {
        ws.terminate();
        return;
      }
      isAlive = false;
      try {
        ws.ping();
      } catch {
        ws.terminate();
      }
    }, 30_000);
    pingTimer.unref();

    ws.on("error", (error) => {
      console.warn(`[LabOCPP] WebSocket error on session ${session.id}:`, error.message);
    });

    ws.on("message", (raw) => {
      isAlive = true;
      void this.enqueueConnectionWork(connection, () =>
        this.handleFrame(connection, raw.toString("utf-8"))
      )
        .catch((error: unknown) => {
          console.error("[LabOCPP] Failed to process test message:", error);
          if (ws.readyState === WebSocket.OPEN) ws.close(1011, "Lab message processing failed");
        });
    });
    ws.on("close", () => {
      clearInterval(pingTimer);
      if (this.connections.get(session.id) === connection) {
        this.connections.delete(session.id);
      }
      const pendingActions = Array.from(connection.pendingCalls.values());
      for (const pending of connection.pendingCalls.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error("Lab charger disconnected"));
      }
      connection.pendingCalls.clear();
      void this.enqueueConnectionWork(connection, async () => {
        await this.updateConnectionTime(session.id, "disconnectedAt");
        for (const pending of pendingActions) {
          await this.updateCase(
            session.id,
            pending.action,
            "FAILED",
            `${pending.action} test ended because the charger disconnected.`
          );
        }
      }).catch((error: unknown) => {
        console.error("[LabOCPP] Failed to record disconnection:", error);
      });
    });
  }

  private enqueueConnectionWork(
    connection: LabConnection,
    work: () => Promise<void>
  ): Promise<void> {
    const queued = connection.messageQueue.catch((error: unknown) => {
      console.error("[LabOCPP] Continuing after queued persistence failure:", error);
    }).then(work);
    connection.messageQueue = queued;
    return queued;
  }

  private async updateConnectionTime(
    sessionId: string,
    field: "connectedAt" | "disconnectedAt"
  ): Promise<void> {
    const session = await this.repo.getSession(sessionId);
    if (!session || session.status !== "ACTIVE") return;
    await this.repo.saveSession({ ...session, [field]: new Date().toISOString() });
  }

  private async handleFrame(connection: LabConnection, raw: string): Promise<void> {
    let frame: unknown;
    try {
      frame = JSON.parse(raw);
    } catch {
      return;
    }
    if (!Array.isArray(frame) || frame.length < 3) return;

    const type = frame[0];
    const messageId = String(frame[1] ?? "");
    if (type === CALL) {
      const action = String(frame[2] ?? "");
      const payload =
        typeof frame[3] === "object" && frame[3] !== null && !Array.isArray(frame[3])
          ? (frame[3] as Record<string, unknown>)
          : {};
      await this.handleInboundCall(connection, messageId, action, payload, raw);
      return;
    }
    if (type === CALLRESULT || type === CALLERROR) {
      const pending = connection.pendingCalls.get(messageId);
      const action = pending?.action ?? "UnknownResult";
      const payload =
        type === CALLRESULT && typeof frame[2] === "object" && frame[2] !== null
          ? (frame[2] as Record<string, unknown>)
          : { errorCode: String(frame[2] ?? "InternalError") };
      await this.recordMessage(connection.sessionId, {
        direction: "inbound",
        messageType: type === CALLRESULT ? "CALLRESULT" : "CALLERROR",
        messageId,
        action,
        raw,
        payload,
      });
      if (pending) {
        clearTimeout(pending.timer);
        connection.pendingCalls.delete(messageId);
        const accepted = type === CALLRESULT && payload.status === "Accepted";
        try {
          await this.updateCase(
            connection.sessionId,
            action,
            accepted ? "PASSED" : "FAILED",
            accepted ? `${action} was accepted by the test charger.` : `${action} was not accepted.`
          );
          if (accepted) pending.resolve(payload);
          else pending.reject(new Error(`${action} was not accepted by the test charger`));
        } catch (error) {
          pending.reject(error instanceof Error ? error : new Error(String(error)));
          throw error;
        }
      }
    }
  }

  private async handleInboundCall(
    connection: LabConnection,
    messageId: string,
    action: string,
    payload: Record<string, unknown>,
    raw: string
  ): Promise<void> {
    await this.recordMessage(connection.sessionId, {
      direction: "inbound",
      messageType: "CALL",
      messageId,
      action,
      raw,
      payload,
    });

    const session = await this.repo.getSession(connection.sessionId);
    if (!session || session.status !== "ACTIVE") {
      connection.ws.close(1008, "Lab session is not active");
      return;
    }

    const now = new Date().toISOString();
    let response: Record<string, unknown> = {};
    let caseOutcome: { status: "PASSED" | "FAILED"; detail: string } | undefined;
    switch (action) {
      case "BootNotification": {
        const vendor = nonEmptyString(payload.chargePointVendor);
        const model = nonEmptyString(payload.chargePointModel);
        const firmware = nonEmptyString(payload.firmwareVersion);
        const matches = vendor === session.vendor && model === session.model &&
          (!firmware || firmware === session.firmwareVersion);
        caseOutcome = {
          status: vendor && model && matches ? "PASSED" : "FAILED",
          detail: matches ? "BootNotification identity matches the submitted test device." :
            "BootNotification vendor/model/firmware does not match the test session.",
        };
        response = { status: "Accepted", currentTime: now, interval: 30 };
        break;
      }
      case "Heartbeat":
        caseOutcome = { status: "PASSED", detail: "Heartbeat received." };
        response = { currentTime: now };
        break;
      case "Authorize": {
        const valid = Boolean(nonEmptyString(payload.idTag));
        caseOutcome = {
          status: valid ? "PASSED" : "FAILED",
          detail: valid ? "Authorize request contains an idTag and was accepted." : "Authorize idTag is missing.",
        };
        response = { idTagInfo: { status: valid ? "Accepted" : "Invalid" } };
        break;
      }
      case "StartTransaction": {
        const valid =
          typeof payload.connectorId === "number" &&
          Number.isFinite(payload.connectorId) &&
          payload.connectorId >= 0 &&
          typeof payload.meterStart === "number" &&
          Number.isFinite(payload.meterStart) &&
          Boolean(nonEmptyString(payload.idTag));
        const transactionId = valid ? randomInt(1, 2_147_483_647) : undefined;
        caseOutcome = {
          status: valid ? "PASSED" : "FAILED",
          detail: valid ? "StartTransaction accepted in the isolated lab context." :
            "StartTransaction requires connectorId, idTag, and numeric meterStart.",
        };
        response = {
          transactionId: transactionId ?? 0,
          idTagInfo: { status: valid ? "Accepted" : "Invalid" },
        };
        if (transactionId) {
          const current = await this.repo.getSession(connection.sessionId);
          if (current?.status === "ACTIVE") {
            await this.repo.saveSession({ ...current, transactionId });
          }
        }
        break;
      }
      case "MeterValues": {
        const valid =
          typeof session.transactionId === "number" &&
          payload.transactionId === session.transactionId &&
          Array.isArray(payload.meterValue) &&
          payload.meterValue.some(
            (sample) =>
              typeof sample === "object" &&
              sample !== null &&
              Array.isArray((sample as Record<string, unknown>).sampledValue) &&
              ((sample as Record<string, unknown>).sampledValue as unknown[]).length > 0
          );
        caseOutcome = {
          status: valid ? "PASSED" : "FAILED",
          detail: valid ? "MeterValues received for the isolated lab transaction." :
            "MeterValues must include samples for the active lab transaction.",
        };
        break;
      }
      default:
        if (isLabTestAction(action)) {
          caseOutcome = { status: "FAILED", detail: `Unexpected inbound ${action} call.` };
        }
    }

    if (caseOutcome) {
      await this.updateCase(connection.sessionId, action, caseOutcome.status, caseOutcome.detail);
    }
    const resultFrame = [CALLRESULT, messageId, response];
    if (connection.ws.readyState === WebSocket.OPEN) connection.ws.send(JSON.stringify(resultFrame));
    await this.recordMessage(connection.sessionId, {
      direction: "outbound",
      messageType: "CALLRESULT",
      messageId,
      action,
      raw: JSON.stringify(resultFrame),
      payload: response,
    });
  }

  private async updateCase(
    sessionId: string,
    action: string,
    status: "PASSED" | "FAILED",
    detail: string
  ): Promise<void> {
    if (!isLabTestAction(action)) return;
    const session = await this.repo.getSession(sessionId);
    if (!session || session.status !== "ACTIVE") return;
    const updatedAt = new Date().toISOString();
    await this.repo.saveSession({
      ...session,
      cases: session.cases.map((testCase) =>
        testCase.action === action ? { action: testCase.action, status, detail, updatedAt } : testCase
      ),
    });
  }

  private async recordMessage(
    sessionId: string,
    message: Omit<LabMessageSummary, "sha256" | "timestamp" | "payloadSummary"> & {
      raw: string;
      payload: unknown;
    }
  ): Promise<void> {
    const session = await this.repo.getSession(sessionId);
    if (!session || session.status !== "ACTIVE") return;
    const summary: LabMessageSummary = {
      direction: message.direction,
      messageType: message.messageType,
      messageId: message.messageId,
      action: message.action,
      sha256: createHash("sha256").update(message.raw).digest("hex"),
      payloadSummary: JSON.stringify(message.payload).slice(0, 512),
      timestamp: new Date().toISOString(),
    };
    await this.repo.saveSession({
      ...session,
      messages: [...session.messages, summary].slice(-MAX_MESSAGES_PER_SESSION),
    });
  }
}

function isLabTestAction(action: string): action is LabTestAction {
  return (LAB_TEST_ACTIONS as readonly string[]).includes(action);
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function rejectUpgrade(socket: Duplex, status: number, message: string): void {
  socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}
