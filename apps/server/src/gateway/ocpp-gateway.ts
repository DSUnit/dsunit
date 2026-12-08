import { randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type {
  AuthResolver,
  EventBus,
  PowerArbiter,
  PowerLimitSource,
  SessionTriggerSource,
  VendorQuirk,
} from "@dsunit/ocpp-core";
import { WebSocket, WebSocketServer } from "ws";
import { TraceInspector } from "../inspector/trace-stream.js";
import { validateOcpp16Payload } from "../inspector/validator.js";
import type { ChargerRecord, StorageRepository } from "../storage/types.js";
import { stopReasonLabel } from "../utils/stop-reason.js";

const CALL = 2;
const CALLRESULT = 3;
const CALLERROR = 4;

interface PendingOutboundCall {
  action: string;
  resolve: (payload: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

interface PendingRemoteStart {
  triggerSource: SessionTriggerSource;
  externalRefId?: string;
  idTag: string;
  expiresAt: number;
}

interface ActiveConnection {
  organizationId: string;
  chargePointId: string;
  ws: WebSocket;
  pendingCalls: Map<string, PendingOutboundCall>;
}

export interface GatewayOptions {
  maxChargersPerOrg: number;
  electricityRate: number;
}

export class OcppGateway {
  public readonly wss: WebSocketServer;
  private connections = new Map<string, ActiveConnection>();
  private pendingRemoteStarts = new Map<string, PendingRemoteStart>();
  private inflightPrepaidLocks = new Set<string>();
  private quirks: VendorQuirk[] = [];
  private authResolvers: AuthResolver[] = [];
  private accessSecretResolver?: (orgId: string, cpId: string) => string | undefined;
  private disconnectListeners: Array<(orgId: string, cpId: string) => void> = [];

  constructor(
    private readonly repo: StorageRepository,
    private readonly inspector: TraceInspector,
    private readonly eventBus: EventBus,
    private readonly powerArbiter: PowerArbiter,
    private readonly options: GatewayOptions
  ) {
    this.wss = new WebSocketServer({
      noServer: true,
      handleProtocols: (protocols) => {
        if (protocols.has("ocpp1.6")) return "ocpp1.6";
        return false;
      },
    });
  }

  registerVendorQuirk(quirk: VendorQuirk): void {
    this.quirks.push(quirk);
  }

  registerAuthResolver(resolver: AuthResolver): void {
    this.authResolvers.push(resolver);
    this.authResolvers.sort((a, b) => a.priority - b.priority);
  }

  setAccessSecretResolver(resolver: (orgId: string, cpId: string) => string | undefined): void {
    this.accessSecretResolver = resolver;
  }

  onDisconnect(listener: (orgId: string, cpId: string) => void): void {
    this.disconnectListeners.push(listener);
  }

  private verifyBasicAuth(authHeader: string | undefined, expectedSecret: string): boolean {
    if (!authHeader || !authHeader.startsWith("Basic ")) return false;
    let decoded: string;
    try {
      decoded = Buffer.from(authHeader.slice(6).trim(), "base64").toString("utf-8");
    } catch {
      return false;
    }
    const sep = decoded.indexOf(":");
    if (sep < 0) return false;
    const providedSecret = decoded.slice(sep + 1);
    const a = Buffer.from(providedSecret, "utf-8");
    const b = Buffer.from(expectedSecret, "utf-8");
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  }

  private connKey(orgId: string, cpId: string): string {
    return `${orgId}::${cpId}`;
  }

  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    const url = new URL(request.url ?? "/", "http://localhost");
    // Expected path: /ocpp/1.6/:organizationId/:chargePointId
    const match = /^\/ocpp\/1\.6\/([^/]+)\/([^/]+)$/.exec(url.pathname);
    if (!match || !match[1] || !match[2]) {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }

    let organizationId: string;
    let chargePointId: string;
    try {
      organizationId = decodeURIComponent(match[1]);
      chargePointId = decodeURIComponent(match[2]);
    } catch {
      socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
      socket.destroy();
      return;
    }

    const expectedSecret = this.accessSecretResolver?.(organizationId, chargePointId);
    if (expectedSecret && process.env.OCPP_ALLOW_ANON !== "true") {
      if (!this.verifyBasicAuth(request.headers.authorization, expectedSecret)) {
        socket.write(
          'HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Basic realm="DSUnit OCPP"\r\n\r\n'
        );
        socket.destroy();
        return;
      }
    }

    // Enforce free-tier quota if configured (> 0)
    if (this.options.maxChargersPerOrg > 0) {
      const existing = this.repo.getCharger(organizationId, chargePointId);
      const orgChargers = this.repo.listChargers(organizationId);
      if (!existing && orgChargers.length >= this.options.maxChargersPerOrg) {
        socket.write("HTTP/1.1 403 Forbidden\r\nX-DSUnit-Reason: Free tier charger quota reached\r\n\r\n");
        socket.destroy();
        return;
      }
    }

    this.wss.handleUpgrade(request, socket, head, (ws) => {
      this.onConnection(organizationId, chargePointId, ws);
    });
  }

  private onConnection(organizationId: string, chargePointId: string, ws: WebSocket): void {
    const key = this.connKey(organizationId, chargePointId);
    const previous = this.connections.get(key);
    if (previous) {
      previous.ws.close(1001, "Replaced by newer connection");
    }

    const conn: ActiveConnection = {
      organizationId,
      chargePointId,
      ws,
      pendingCalls: new Map(),
    };
    this.connections.set(key, conn);

    const now = new Date().toISOString();
    const existing = this.repo.getCharger(organizationId, chargePointId);
    const charger: ChargerRecord = existing
      ? { ...existing, online: true, connectedAt: now }
      : {
          id: randomUUID(),
          organizationId,
          chargePointId,
          name: chargePointId,
          authMode: "whitelist",
          online: true,
          connectedAt: now,
          connectors: {},
          chaosConfig: { delayMs: 0, forceReject: false, dropNextMessage: false },
        };
    this.repo.upsertCharger(charger);

    console.info(`[OCPP] Connected: ${organizationId}/${chargePointId}`);

    let isAlive = true;
    ws.on("pong", () => {
      isAlive = true;
    });
    const pingTimer = setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (!isAlive) {
        console.warn(`[OCPP] Heartbeat timeout, terminating: ${organizationId}/${chargePointId}`);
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

    ws.on("error", (err) => {
      console.warn(`[OCPP] WebSocket error on ${organizationId}/${chargePointId}:`, err.message);
    });

    ws.on("message", (raw) => {
      isAlive = true;
      void this.handleRawMessage(conn, raw.toString("utf-8"));
    });

    ws.on("close", () => {
      clearInterval(pingTimer);
      if (this.connections.get(key) === conn) {
        this.connections.delete(key);
        const current = this.repo.getCharger(organizationId, chargePointId);
        if (current) {
          this.repo.upsertCharger({ ...current, online: false });
        }
        for (const listener of this.disconnectListeners) {
          try {
            listener(organizationId, chargePointId);
          } catch (err) {
            console.warn("[OCPP] Disconnect listener failed:", err);
          }
        }
      }
      for (const pending of conn.pendingCalls.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error("Charger disconnected"));
      }
      conn.pendingCalls.clear();
      console.info(`[OCPP] Disconnected: ${organizationId}/${chargePointId}`);
    });
  }

  private matchQuirk(charger: ChargerRecord | undefined): VendorQuirk | undefined {
    if (!charger?.vendor || !charger?.model) return undefined;
    return this.quirks.find((q) =>
      q.matches({
        vendor: charger.vendor ?? "",
        model: charger.model ?? "",
        firmwareVersion: charger.firmwareVersion,
      })
    );
  }

  private async handleRawMessage(conn: ActiveConnection, raw: string): Promise<void> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.inspector.record({
        organizationId: conn.organizationId,
        chargePointId: conn.chargePointId,
        direction: "inbound",
        messageType: "CALLERROR",
        messageId: "invalid-json",
        action: "ParseError",
        payload: { raw },
        validationIssues: [
          {
            field: "$",
            severity: "error",
            message: "Received malformed JSON over WebSocket.",
            remediation: "Ensure charger serializes valid UTF-8 JSON arrays per OCPP-J specification.",
          },
        ],
      });
      return;
    }

    if (!Array.isArray(parsed) || parsed.length < 3) {
      return;
    }

    const msgType = parsed[0];
    const messageId = String(parsed[1] ?? "");

    if (msgType === CALL) {
      const action = String(parsed[2] ?? "");
      const rawPayload = (parsed[3] ?? {}) as Record<string, unknown>;
      await this.handleInboundCall(conn, messageId, action, rawPayload);
    } else if (msgType === CALLRESULT) {
      const payload = (parsed[2] ?? {}) as Record<string, unknown>;
      const pending = conn.pendingCalls.get(messageId);
      const action = pending?.action ?? "UnknownResult";
      this.inspector.record({
        organizationId: conn.organizationId,
        chargePointId: conn.chargePointId,
        direction: "inbound",
        messageType: "CALLRESULT",
        messageId,
        action,
        payload,
      });
      if (pending) {
        clearTimeout(pending.timer);
        conn.pendingCalls.delete(messageId);
        pending.resolve(payload);
      }
    } else if (msgType === CALLERROR) {
      const errorCode = String(parsed[2] ?? "InternalError");
      const errorDescription = String(parsed[3] ?? "");
      const errorDetails = parsed[4] ?? {};
      const pending = conn.pendingCalls.get(messageId);
      const action = pending?.action ?? "UnknownError";
      this.inspector.record({
        organizationId: conn.organizationId,
        chargePointId: conn.chargePointId,
        direction: "inbound",
        messageType: "CALLERROR",
        messageId,
        action,
        payload: { errorCode, errorDescription, errorDetails },
      });
      if (pending) {
        clearTimeout(pending.timer);
        conn.pendingCalls.delete(messageId);
        pending.reject(new Error(`${errorCode}: ${errorDescription}`));
      }
    }
  }

  private async handleInboundCall(
    conn: ActiveConnection,
    messageId: string,
    action: string,
    rawPayload: Record<string, unknown>
  ): Promise<void> {
    const charger = this.repo.getCharger(conn.organizationId, conn.chargePointId);
    const quirk = this.matchQuirk(charger);

    // Validate BEFORE quirk normalization so OEMs still see raw spec violations
    const validationIssues = validateOcpp16Payload(action, rawPayload);

    let payload = rawPayload;
    let quirkApplied: string | undefined;
    if (quirk?.normalizeInbound) {
      payload = quirk.normalizeInbound(action, rawPayload);
      if (payload !== rawPayload) {
        quirkApplied = quirk.id;
      }
    }

    this.inspector.record({
      organizationId: conn.organizationId,
      chargePointId: conn.chargePointId,
      direction: "inbound",
      messageType: "CALL",
      messageId,
      action,
      payload: rawPayload,
      validationIssues,
      quirkApplied,
    });

    // Chaos Fault Injection Middleware
    const chaos = charger?.chaosConfig;
    if (chaos?.dropNextMessage && charger) {
      this.repo.upsertCharger({
        ...charger,
        chaosConfig: { ...chaos, dropNextMessage: false },
      });
      conn.ws.close(1011, "DSUnit Chaos: Simulated connection drop");
      return;
    }
    if (chaos && chaos.delayMs > 0) {
      await new Promise((r) => setTimeout(r, chaos.delayMs));
    }

    try {
      const responsePayload = await this.dispatchInboundAction(
        conn,
        action,
        payload,
        Boolean(chaos?.forceReject),
        quirk
      );
      this.sendFrame(conn, [CALLRESULT, messageId, responsePayload], "CALLRESULT", messageId, action, responsePayload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Internal error";
      this.sendFrame(
        conn,
        [CALLERROR, messageId, "InternalError", msg, {}],
        "CALLERROR",
        messageId,
        action,
        { errorCode: "InternalError", errorDescription: msg }
      );
    }
  }

  private async dispatchInboundAction(
    conn: ActiveConnection,
    action: string,
    payload: Record<string, unknown>,
    forceReject: boolean,
    quirk?: VendorQuirk
  ): Promise<Record<string, unknown>> {
    const now = new Date().toISOString();
    const charger = this.repo.getCharger(conn.organizationId, conn.chargePointId);

    switch (action) {
      case "BootNotification": {
        if (charger) {
          this.repo.upsertCharger({
            ...charger,
            vendor: typeof payload.chargePointVendor === "string" ? payload.chargePointVendor : charger.vendor,
            model: typeof payload.chargePointModel === "string" ? payload.chargePointModel : charger.model,
            firmwareVersion:
              typeof payload.firmwareVersion === "string"
                ? payload.firmwareVersion
                : charger.firmwareVersion,
            lastHeartbeatAt: now,
          });
        }
        return {
          status: forceReject ? "Rejected" : "Accepted",
          currentTime: now,
          interval: 30,
        };
      }

      case "Heartbeat": {
        if (charger) {
          this.repo.upsertCharger({ ...charger, lastHeartbeatAt: now });
        }
        return { currentTime: now };
      }

      case "StatusNotification": {
        const connectorId = typeof payload.connectorId === "number" ? payload.connectorId : 0;
        const status = typeof payload.status === "string" ? payload.status : "Available";
        const errorCode = typeof payload.errorCode === "string" ? payload.errorCode : "NoError";
        const vendorErrorCode =
          typeof payload.vendorErrorCode === "string" ? payload.vendorErrorCode : undefined;
        const info = typeof payload.info === "string" ? payload.info : undefined;

        if (charger) {
          charger.connectors[connectorId] = {
            connectorId,
            status,
            errorCode,
            vendorErrorCode,
            info,
            updatedAt: now,
          };
          this.repo.upsertCharger({ ...charger });
        }

        if (status === "Faulted" || errorCode !== "NoError") {
          const faultDef = vendorErrorCode ? quirk?.errorCodes?.[vendorErrorCode] : undefined;
          await this.eventBus.publish({
            eventId: randomUUID(),
            type: "charger.faulted",
            occurredAt: now,
            organizationId: conn.organizationId,
            chargePointId: conn.chargePointId,
            payload: {
              connectorId,
              errorCode,
              vendorId: typeof payload.vendorId === "string" ? payload.vendorId : charger?.vendor,
              vendorErrorCode,
              info,
              remediationHint: faultDef?.remediation,
            },
          });
        }
        return {};
      }

      case "Authorize": {
        const idTag = typeof payload.idTag === "string" ? payload.idTag : "";
        if (forceReject) {
          return { idTagInfo: { status: "Invalid" } };
        }
        const decision = await this.authorizeTag(conn.organizationId, conn.chargePointId, idTag);
        return {
          idTagInfo: {
            status: decision.status,
            ...(decision.expiryDate ? { expiryDate: decision.expiryDate } : {}),
            ...(decision.parentIdTag ? { parentIdTag: decision.parentIdTag } : {}),
          },
        };
      }

      case "StartTransaction": {
        const connectorId = typeof payload.connectorId === "number" ? payload.connectorId : 1;
        const idTag = typeof payload.idTag === "string" ? payload.idTag : "UNKNOWN";
        const meterStartWh = typeof payload.meterStart === "number" ? payload.meterStart : 0;

        if (forceReject) {
          return { transactionId: 0, idTagInfo: { status: "Invalid" } };
        }

        const remoteKey = `${conn.organizationId}::${conn.chargePointId}::${connectorId}`;
        const pendingRemote = this.pendingRemoteStarts.get(remoteKey);
        let triggerSource: SessionTriggerSource = "rfid";
        let externalRefId: string | undefined;

        if (
          pendingRemote &&
          pendingRemote.expiresAt > Date.now() &&
          pendingRemote.idTag === idTag
        ) {
          triggerSource = pendingRemote.triggerSource;
          externalRefId = pendingRemote.externalRefId;
          this.pendingRemoteStarts.delete(remoteKey);
        }

        const prepaidLockKey = `${conn.organizationId}::${idTag.toUpperCase()}`;
        let acquiredPrepaidLock = false;
        if (triggerSource === "rfid") {
          const existingTag = this.repo.getIdTag(conn.organizationId, idTag);
          if (existingTag?.billingMode === "prepaid") {
            if (
              (existingTag.activeTxId !== null && existingTag.activeTxId !== undefined) ||
              this.inflightPrepaidLocks.has(prepaidLockKey)
            ) {
              return { transactionId: 0, idTagInfo: { status: "ConcurrentTx" } };
            }
            this.inflightPrepaidLocks.add(prepaidLockKey);
            acquiredPrepaidLock = true;
          }
        }

        try {
          const decision =
            triggerSource === "rfid"
              ? await this.authorizeTag(conn.organizationId, conn.chargePointId, idTag)
              : { status: "Accepted" as const, resolvedBy: triggerSource };

          const transactionId = this.repo.nextTransactionId();
          const sessionId = randomUUID();

          if (decision.status === "Accepted") {
            if (triggerSource === "rfid") {
              const tagRec = this.repo.getIdTag(conn.organizationId, idTag);
              if (tagRec?.billingMode === "prepaid") {
                this.repo.upsertIdTag({ ...tagRec, activeTxId: transactionId });
              }
            }

            this.repo.upsertSession({
              id: sessionId,
              organizationId: conn.organizationId,
              chargePointId: conn.chargePointId,
              transactionId,
              connectorId,
              idTag,
              triggerSource,
              externalRefId,
              meterStartWh,
              lastMeterWh: meterStartWh,
              startedAt: typeof payload.timestamp === "string" ? payload.timestamp : now,
            });

            await this.eventBus.publish({
              eventId: randomUUID(),
              type: "session.started",
              occurredAt: now,
              organizationId: conn.organizationId,
              chargePointId: conn.chargePointId,
              payload: {
                sessionId,
                transactionId,
                connectorId,
                idTag,
                meterStartWh,
                triggerSource,
                externalRefId,
              },
            });
          }

          return {
            transactionId,
            idTagInfo: { status: decision.status },
          };
        } finally {
          if (acquiredPrepaidLock) {
            this.inflightPrepaidLocks.delete(prepaidLockKey);
          }
        }
      }

      case "MeterValues": {
        const transactionId =
          typeof payload.transactionId === "number" ? payload.transactionId : undefined;
        const session = transactionId
          ? this.repo.getSessionByTransactionId(transactionId)
          : undefined;

        if (
          session &&
          !session.stoppedAt &&
          session.organizationId === conn.organizationId &&
          session.chargePointId === conn.chargePointId &&
          Array.isArray(payload.meterValue)
        ) {
          let aggregateEnergyWh: number | undefined;
          let fallbackEnergyWh: number | undefined;
          let aggregatePowerW: number | undefined;
          let phasePowerSumW = 0;
          let hasPhasePower = false;

          for (const mv of payload.meterValue) {
            if (!mv || typeof mv !== "object") continue;
            const sampled = (mv as Record<string, unknown>).sampledValue;
            if (!Array.isArray(sampled)) continue;
            for (const sv of sampled) {
              if (!sv || typeof sv !== "object") continue;
              const svObj = sv as Record<string, unknown>;
              const val = Number(svObj.value);
              if (Number.isNaN(val)) continue;
              const measurand =
                typeof svObj.measurand === "string"
                  ? svObj.measurand
                  : "Energy.Active.Import.Register";
              const unit = (typeof svObj.unit === "string" ? svObj.unit : "Wh").toLowerCase();
              const phase = typeof svObj.phase === "string" ? svObj.phase : undefined;

              if (measurand === "Energy.Active.Import.Register") {
                const wh = unit === "kwh" ? Math.round(val * 1000) : Math.round(val);
                if (phase === undefined) {
                  aggregateEnergyWh = wh;
                } else {
                  fallbackEnergyWh = wh;
                }
              } else if (measurand === "Power.Active.Import") {
                const watts = unit === "kw" ? Math.round(val * 1000) : Math.round(val);
                if (phase === undefined) {
                  aggregatePowerW = watts;
                } else {
                  phasePowerSumW += watts;
                  hasPhasePower = true;
                }
              }
            }
          }

          const candidateEnergyWh = aggregateEnergyWh ?? fallbackEnergyWh;
          const candidatePowerW = aggregatePowerW ?? (hasPhasePower ? phasePowerSumW : undefined);

          if (candidateEnergyWh !== undefined || candidatePowerW !== undefined) {
            const latestEnergyWh =
              candidateEnergyWh !== undefined
                ? Math.max(session.lastMeterWh, candidateEnergyWh)
                : session.lastMeterWh;
            const latestPowerW = candidatePowerW ?? session.currentPowerW;

            this.repo.upsertSession({
              ...session,
              lastMeterWh: latestEnergyWh,
              currentPowerW: latestPowerW,
            });

            await this.eventBus.publish({
              eventId: randomUUID(),
              type: "session.meter_updated",
              occurredAt: now,
              organizationId: conn.organizationId,
              chargePointId: conn.chargePointId,
              payload: {
                sessionId: session.id,
                transactionId: session.transactionId,
                connectorId: session.connectorId,
                energyWh: latestEnergyWh,
                powerW: latestPowerW,
              },
            });
          }
        }
        return {};
      }

      case "StopTransaction": {
        const transactionId = typeof payload.transactionId === "number" ? payload.transactionId : 0;
        const meterStopWh = typeof payload.meterStop === "number" ? payload.meterStop : 0;
        const stopReason = typeof payload.reason === "string" ? payload.reason : "Local";
        const session = this.repo.getSessionByTransactionId(transactionId);

        if (
          session &&
          session.organizationId === conn.organizationId &&
          session.chargePointId === conn.chargePointId
        ) {
          if (session.stoppedAt) {
            return { idTagInfo: { status: "Accepted" } };
          }

          const effectiveStopWh = Math.max(session.lastMeterWh, meterStopWh);
          const totalEnergyWh = Math.max(0, effectiveStopWh - session.meterStartWh);
          const estimatedCost = Number(
            ((totalEnergyWh / 1000) * this.options.electricityRate).toFixed(4)
          );

          this.repo.upsertSession({
            ...session,
            meterStopWh: effectiveStopWh,
            lastMeterWh: effectiveStopWh,
            currentPowerW: 0,
            stoppedAt: typeof payload.timestamp === "string" ? payload.timestamp : now,
            stopReason,
            stopReasonLabel: stopReasonLabel(stopReason),
            estimatedCost,
          });

          await this.eventBus.publish({
            eventId: randomUUID(),
            type: "session.stopped",
            occurredAt: now,
            organizationId: conn.organizationId,
            chargePointId: conn.chargePointId,
            payload: {
              sessionId: session.id,
              transactionId: session.transactionId,
              connectorId: session.connectorId,
              meterStartWh: session.meterStartWh,
              meterStopWh: effectiveStopWh,
              totalEnergyWh,
              stopReason,
              triggerSource: session.triggerSource,
              externalRefId: session.externalRefId,
            },
          });
        }

        return { idTagInfo: { status: "Accepted" } };
      }

      default:
        return {};
    }
  }

  private async authorizeTag(organizationId: string, chargePointId: string, idTag: string) {
    for (const resolver of this.authResolvers) {
      const result = await resolver.resolve({ organizationId, chargePointId, idTag });
      if (result) return result;
    }
    return { status: "Invalid" as const, resolvedBy: "default-deny" };
  }

  private sendFrame(
    conn: ActiveConnection,
    frame: unknown[],
    messageType: "CALL" | "CALLRESULT" | "CALLERROR",
    messageId: string,
    action: string,
    payload: unknown
  ): void {
    if (conn.ws.readyState !== WebSocket.OPEN) {
      throw new Error(`Charger ${conn.chargePointId} is not connected`);
    }
    conn.ws.send(JSON.stringify(frame));
    this.inspector.record({
      organizationId: conn.organizationId,
      chargePointId: conn.chargePointId,
      direction: "outbound",
      messageType,
      messageId,
      action,
      payload,
    });
  }

  /**
   * Send an outbound OCPP 1.6J CALL to a connected charger and await CALLRESULT.
   * Supports all 7 v0.1 outbound commands:
   * RemoteStartTransaction, RemoteStopTransaction, Reset, UnlockConnector,
   * GetConfiguration, ChangeConfiguration, SetChargingProfile.
   */
  async sendCommand(
    organizationId: string,
    chargePointId: string,
    action: string,
    payload: Record<string, unknown>,
    timeoutMs = 15_000
  ): Promise<Record<string, unknown>> {
    const conn = this.connections.get(this.connKey(organizationId, chargePointId));
    if (!conn || conn.ws.readyState !== WebSocket.OPEN) {
      throw new Error(`Charger ${organizationId}/${chargePointId} is offline`);
    }

    const charger = this.repo.getCharger(organizationId, chargePointId);
    const quirk = this.matchQuirk(charger);
    const adaptedPayload = quirk?.adaptOutbound ? quirk.adaptOutbound(action, payload) : payload;

    const messageId = randomUUID();

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        conn.pendingCalls.delete(messageId);
        reject(new Error(`OCPP command ${action} timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      conn.pendingCalls.set(messageId, { action, resolve, reject, timer });
      try {
        this.sendFrame(conn, [CALL, messageId, action, adaptedPayload], "CALL", messageId, action, adaptedPayload);
      } catch (err) {
        clearTimeout(timer);
        conn.pendingCalls.delete(messageId);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  async remoteStart(params: {
    organizationId: string;
    chargePointId: string;
    connectorId: number;
    idTag: string;
    triggerSource: SessionTriggerSource;
    externalRefId?: string;
  }): Promise<Record<string, unknown>> {
    const remoteKey = `${params.organizationId}::${params.chargePointId}::${params.connectorId}`;
    this.pendingRemoteStarts.set(remoteKey, {
      triggerSource: params.triggerSource,
      externalRefId: params.externalRefId,
      idTag: params.idTag,
      expiresAt: Date.now() + 60_000,
    });

    try {
      const response = await this.sendCommand(
        params.organizationId,
        params.chargePointId,
        "RemoteStartTransaction",
        {
          connectorId: params.connectorId,
          idTag: params.idTag,
        }
      );
      if (response?.status !== "Accepted") {
        this.pendingRemoteStarts.delete(remoteKey);
      }
      return response;
    } catch (err) {
      this.pendingRemoteStarts.delete(remoteKey);
      throw err;
    }
  }

  async setCurrentLimit(params: {
    organizationId: string;
    chargePointId: string;
    connectorId: number;
    limitAmps: number;
    source: PowerLimitSource;
  }): Promise<{ effective: { limitValue: number; unit: "A" | "W"; winningSource: PowerLimitSource }; response: Record<string, unknown> }> {
    const effective = await this.powerArbiter.submitLimit({
      chargePointId: params.chargePointId,
      connectorId: params.connectorId,
      source: params.source,
      priority: params.source === "grid_safety" ? 100 : 50,
      limitValue: params.limitAmps,
      unit: "A",
    });

    const response = await this.sendCommand(
      params.organizationId,
      params.chargePointId,
      "SetChargingProfile",
      {
        connectorId: params.connectorId,
        csChargingProfiles: {
          chargingProfileId: 1,
          stackLevel: 1,
          chargingProfilePurpose: "TxDefaultProfile",
          chargingProfileKind: "Absolute",
          chargingSchedule: {
            chargingRateUnit: effective.unit,
            chargingSchedulePeriod: [{ startPeriod: 0, limit: effective.limitValue }],
          },
        },
      }
    );

    return { effective, response };
  }
}
