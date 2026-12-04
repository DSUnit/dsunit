import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";

/**
 * Built-in Virtual OCPP 1.6J Charger Simulator.
 * Lets developers test DSUnit end-to-end without physical hardware.
 * Usage: pnpm --filter @dsunit/server sim
 */

const WS_URL = process.env.OCPP_URL ?? "ws://localhost:3000/ocpp/1.6/default-org/SIM-AC-01";
const ID_TAG = process.env.ID_TAG ?? "DEADBEEF01";

let activeTxId: number | null = null;
let meterWh = 12500;
let currentLimitA = 16;
let meterTimer: NodeJS.Timeout | null = null;

const ws = new WebSocket(WS_URL, ["ocpp1.6"]);

function sendCall(action: string, payload: Record<string, unknown>): string {
  const id = randomUUID();
  ws.send(JSON.stringify([2, id, action, payload]));
  console.info(`[SIM -> CSMS] ${action}`, payload);
  return id;
}

function sendResult(id: string, payload: Record<string, unknown>): void {
  ws.send(JSON.stringify([3, id, payload]));
  console.info(`[SIM -> CSMS] CALLRESULT`, payload);
}

function startCharging(idTag: string) {
  sendCall("StatusNotification", {
    connectorId: 1,
    errorCode: "NoError",
    status: "Charging",
    timestamp: new Date().toISOString(),
  });
  sendCall("StartTransaction", {
    connectorId: 1,
    idTag,
    meterStart: meterWh,
    timestamp: new Date().toISOString(),
  });
}

function stopCharging(reason = "Remote") {
  if (meterTimer) {
    clearInterval(meterTimer);
    meterTimer = null;
  }
  if (activeTxId !== null) {
    const txId = activeTxId;
    activeTxId = null;
    sendCall("StopTransaction", {
      transactionId: txId,
      meterStop: meterWh,
      timestamp: new Date().toISOString(),
      reason,
    });
  }
  sendCall("StatusNotification", {
    connectorId: 1,
    errorCode: "NoError",
    status: "Available",
    timestamp: new Date().toISOString(),
  });
}

ws.on("open", () => {
  console.info(`[SIM] Connected to ${WS_URL}`);
  sendCall("BootNotification", {
    chargePointVendor: "AcmeEV",
    chargePointModel: "WB-AC-11",
    firmwareVersion: "1.0.0-sim",
  });
});

ws.on("message", (raw) => {
  const frame = JSON.parse(raw.toString("utf-8")) as unknown[];
  const type = frame[0];

  if (type === 3) {
    const payload = (frame[2] ?? {}) as Record<string, unknown>;
    console.info("[CSMS -> SIM] CALLRESULT", payload);

    // BootNotification accepted -> report Available and run a demo session after 2s
    if (payload.interval && payload.status === "Accepted") {
      sendCall("StatusNotification", {
        connectorId: 1,
        errorCode: "NoError",
        status: "Available",
        timestamp: new Date().toISOString(),
      });
      setTimeout(() => {
        sendCall("Authorize", { idTag: ID_TAG });
        startCharging(ID_TAG);
      }, 2000);
    }

    // StartTransaction response -> emit periodic MeterValues
    if (typeof payload.transactionId === "number" && payload.transactionId > 0) {
      activeTxId = payload.transactionId;
      if (meterTimer) clearInterval(meterTimer);
      meterTimer = setInterval(() => {
        if (activeTxId === null) return;
        const powerW = Math.round(currentLimitA * 230 * 3);
        meterWh += Math.round(powerW / 720); // ~5s slice
        sendCall("MeterValues", {
          connectorId: 1,
          transactionId: activeTxId,
          meterValue: [
            {
              timestamp: new Date().toISOString(),
              sampledValue: [
                { value: String(meterWh), measurand: "Energy.Active.Import.Register", unit: "Wh" },
                { value: String(powerW), measurand: "Power.Active.Import", unit: "W" },
              ],
            },
          ],
        });
      }, 5000);
    }
  } else if (type === 2) {
    const msgId = String(frame[1]);
    const action = String(frame[2]);
    const payload = (frame[3] ?? {}) as Record<string, unknown>;
    console.info(`[CSMS -> SIM] ${action}`, payload);

    switch (action) {
      case "RemoteStartTransaction":
        sendResult(msgId, { status: "Accepted" });
        startCharging(String(payload.idTag ?? ID_TAG));
        break;
      case "RemoteStopTransaction":
        sendResult(msgId, { status: "Accepted" });
        stopCharging("Remote");
        break;
      case "Reset":
        sendResult(msgId, { status: "Accepted" });
        stopCharging("SoftReset");
        break;
      case "UnlockConnector":
        sendResult(msgId, { status: "Unlocked" });
        break;
      case "GetConfiguration":
        sendResult(msgId, {
          configurationKey: [
            { key: "HeartbeatInterval", readonly: false, value: "30" },
            { key: "MeterValueSampleInterval", readonly: false, value: "5" },
            { key: "SupportedFeatureProfiles", readonly: true, value: "Core,SmartCharging" },
          ],
          unknownKey: [],
        });
        break;
      case "ChangeConfiguration":
        sendResult(msgId, { status: "Accepted" });
        break;
      case "SetChargingProfile": {
        const profiles = payload.csChargingProfiles as Record<string, unknown> | undefined;
        const schedule = profiles?.chargingSchedule as Record<string, unknown> | undefined;
        const periods = schedule?.chargingSchedulePeriod as Array<{ limit?: number }> | undefined;
        const newLimit = periods?.[0]?.limit;
        if (typeof newLimit === "number") {
          currentLimitA = newLimit;
          console.info(`[SIM] Adjusted charging current limit to ${currentLimitA}A`);
        }
        sendResult(msgId, { status: "Accepted" });
        break;
      }
      default:
        sendResult(msgId, { status: "NotImplemented" });
    }
  }
});

ws.on("close", (code, reason) => {
  console.warn(`[SIM] Connection closed (${code}): ${reason.toString()}`);
  if (meterTimer) clearInterval(meterTimer);
});
