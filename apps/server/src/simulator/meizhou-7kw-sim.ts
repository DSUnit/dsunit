import { randomUUID } from "node:crypto";
import readline from "node:readline";
import { WebSocket } from "ws";

const WS_URL = process.env.OCPP_URL ?? "ws://localhost:3000/ocpp/1.6/default-org/MEIZHOU-AC-01";
const STEP_WH = Number(process.env.STEP_WH ?? 1500);

let activeTxId: number | null = null;
let meterWh = 10000;
let meterTimer: NodeJS.Timeout | null = null;

const ws = new WebSocket(WS_URL, ["ocpp1.6"]);

function sendCall(action: string, payload: Record<string, unknown>): void {
  const id = randomUUID();
  ws.send(JSON.stringify([2, id, action, payload]));
  console.info(`[SIM -> CSMS] ${action}`, JSON.stringify(payload));
}

function sendResult(id: string, payload: Record<string, unknown>): void {
  ws.send(JSON.stringify([3, id, payload]));
}

function startCharging(idTag: string): void {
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

function stopCharging(reason = "Remote", fallbackTxId?: number): void {
  if (meterTimer) {
    clearInterval(meterTimer);
    meterTimer = null;
  }
  const txId = activeTxId ?? (typeof fallbackTxId === "number" && !Number.isNaN(fallbackTxId) ? fallbackTxId : null);
  activeTxId = null;

  if (txId !== null) {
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
  console.info(`\n⚡ [MEIZHOU 7kW SIM] 已连接: ${WS_URL}`);
  console.info("快捷键: [u] 模拟新员工刷未登记门禁卡 | [r] 刷白名单卡 DEADBEEF01 | [s] 拔枪停机\n");
  sendCall("BootNotification", {
    chargePointVendor: "DongshanYouneng",
    chargePointModel: "DS-AC7K-3C",
    firmwareVersion: "1.6J-MZ-SIM",
  });
});

ws.on("message", (raw) => {
  const frame = JSON.parse(raw.toString("utf-8")) as unknown[];
  const type = frame[0];

  if (type === 3) {
    const payload = (frame[2] ?? {}) as Record<string, unknown>;
    if (payload.interval && payload.status === "Accepted") {
      sendCall("StatusNotification", {
        connectorId: 1,
        errorCode: "NoError",
        status: "Available",
        timestamp: new Date().toISOString(),
      });
    }
    if (typeof payload.transactionId === "number" && payload.transactionId > 0) {
      activeTxId = payload.transactionId;
      if (meterTimer) clearInterval(meterTimer);
      meterTimer = setInterval(() => {
        if (activeTxId === null) return;
        meterWh += STEP_WH;
        sendCall("MeterValues", {
          connectorId: 1,
          transactionId: activeTxId,
          meterValue: [
            {
              timestamp: new Date().toISOString(),
              sampledValue: [
                { value: String(meterWh), measurand: "Energy.Active.Import.Register", unit: "Wh" },
                { value: "7000", measurand: "Power.Active.Import", unit: "W" },
              ],
            },
          ],
        });
      }, 2000);
    }
  } else if (type === 2) {
    const msgId = String(frame[1]);
    const action = String(frame[2]);
    const payload = (frame[3] ?? {}) as Record<string, unknown>;
    console.info(`[CSMS -> SIM] ${action}`, JSON.stringify(payload));

    if (action === "RemoteStartTransaction") {
      sendResult(msgId, { status: "Accepted" });
      startCharging(String(payload.idTag ?? "WX_GUEST"));
    } else if (action === "RemoteStopTransaction") {
      sendResult(msgId, { status: "Accepted" });
      stopCharging("Remote", Number(payload.transactionId));
    } else {
      sendResult(msgId, { status: "Accepted" });
    }
  }
});

readline.emitKeypressEvents(process.stdin);
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.on("keypress", (_, key: { name?: string; ctrl?: boolean }) => {
  if (key.ctrl && key.name === "c") process.exit(0);
  if (key.name === "u") {
    const fakeCard = `A1B2${Math.floor(1000 + Math.random() * 8999)}`;
    console.info(`[SIM] 模拟未登记员工贴卡: ${fakeCard}`);
    sendCall("Authorize", { idTag: fakeCard });
  } else if (key.name === "r") {
    sendCall("Authorize", { idTag: "DEADBEEF01" });
    startCharging("DEADBEEF01");
  } else if (key.name === "s") {
    stopCharging("Local");
  }
});