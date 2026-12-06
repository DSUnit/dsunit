import { randomUUID } from "node:crypto";
import readline from "node:readline";
import { WebSocket } from "ws";

const WS_URL = process.env.OCPP_URL ?? "ws://localhost:3000/ocpp/1.6/default-org/MEIZHOU-AC-01";
const STEP_WH = Number(process.env.STEP_WH ?? 1500);

let activeTxId: number | null = null;
let meterWh = 10000;
let currentLimitA = 32;
let faulted = false;
let meterTimer: NodeJS.Timeout | null = null;

const pendingAuth = new Map<string, { idTag: string; autoStart: boolean }>();
const pendingStartTx = new Set<string>();

const ws = new WebSocket(WS_URL, ["ocpp1.6"]);

function sendCall(action: string, payload: Record<string, unknown>): string {
  const id = randomUUID();
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify([2, id, action, payload]));
    console.info(`[SIM -> CSMS] ${action}`, JSON.stringify(payload));
  }
  return id;
}

function sendResult(id: string, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify([3, id, payload]));
  }
}

function startCharging(idTag: string): void {
  sendCall("StatusNotification", {
    connectorId: 1,
    errorCode: "NoError",
    status: "Charging",
    timestamp: new Date().toISOString(),
  });
  const startMsgId = sendCall("StartTransaction", {
    connectorId: 1,
    idTag,
    meterStart: meterWh,
    timestamp: new Date().toISOString(),
  });
  pendingStartTx.add(startMsgId);
}

function swipeRfid(idTag: string, autoStart: boolean): void {
  if (ws.readyState !== WebSocket.OPEN || faulted) return;
  if (autoStart && activeTxId !== null) {
    console.info("[SIM] 当前已在充电中，请先按 s 停止");
    return;
  }
  const msgId = sendCall("Authorize", { idTag });
  pendingAuth.set(msgId, { idTag, autoStart });
}

function stopCharging(reason = "Local", fallbackTxId?: number): void {
  if (meterTimer) {
    clearInterval(meterTimer);
    meterTimer = null;
  }
  const txId =
    activeTxId ??
    (typeof fallbackTxId === "number" && !Number.isNaN(fallbackTxId) ? fallbackTxId : null);
  activeTxId = null;

  if (txId !== null) {
    sendCall("StopTransaction", {
      transactionId: txId,
      meterStop: meterWh,
      timestamp: new Date().toISOString(),
      reason,
    });
  }
  if (!faulted) {
    sendCall("StatusNotification", {
      connectorId: 1,
      errorCode: "NoError",
      status: "Available",
      timestamp: new Date().toISOString(),
    });
  }
}

ws.on("open", () => {
  console.info(`\n⚡ [MEIZHOU 7kW SIM] 已连接: ${WS_URL}`);
  console.info(
    "快捷键: [u] 刷未登记门禁卡 | [r] 刷卡 DEADBEEF01（鉴权通过才启充） | [f] 模拟故障 | [s] 拔枪停机\n"
  );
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
    const msgId = String(frame[1]);
    const payload = (frame[2] ?? {}) as Record<string, unknown>;

    // 1. 处理 Authorize 返回结果：严格校验 Accepted 才启桩
    const authCtx = pendingAuth.get(msgId);
    if (authCtx) {
      pendingAuth.delete(msgId);
      const idTagInfo = payload.idTagInfo as { status?: string } | undefined;
      const status = idTagInfo?.status ?? "Invalid";
      if (status === "Accepted") {
        console.info(`[SIM] ✅ 卡号 ${authCtx.idTag} 鉴权通过 (Accepted)`);
        if (authCtx.autoStart) startCharging(authCtx.idTag);
      } else {
        console.warn(`[SIM] ❌ 卡号 ${authCtx.idTag} 鉴权被拒绝 (${status})，已阻止启动充电`);
      }
      return;
    }

    // 2. 处理 StartTransaction 返回结果：若被拒则立刻回滚枪口状态为 Available
    if (pendingStartTx.has(msgId)) {
      pendingStartTx.delete(msgId);
      const idTagInfo = payload.idTagInfo as { status?: string } | undefined;
      const status = idTagInfo?.status ?? "Invalid";
      const txId = typeof payload.transactionId === "number" ? payload.transactionId : 0;

      if (status !== "Accepted" || txId <= 0) {
        console.warn(`[SIM] ❌ StartTransaction 被网关拒绝 (${status})，恢复枪口 Available`);
        activeTxId = null;
        sendCall("StatusNotification", {
          connectorId: 1,
          errorCode: "NoError",
          status: "Available",
          timestamp: new Date().toISOString(),
        });
        return;
      }

      activeTxId = txId;
      if (meterTimer) clearInterval(meterTimer);
      meterTimer = setInterval(() => {
        if (activeTxId === null || ws.readyState !== WebSocket.OPEN) return;
        const scaledStep = Math.max(200, Math.round(STEP_WH * (currentLimitA / 32)));
        const livePowerW = Math.round(currentLimitA * 220);
        meterWh += scaledStep;
        sendCall("MeterValues", {
          connectorId: 1,
          transactionId: activeTxId,
          meterValue: [
            {
              timestamp: new Date().toISOString(),
              sampledValue: [
                { value: String(meterWh), measurand: "Energy.Active.Import.Register", unit: "Wh" },
                { value: String(livePowerW), measurand: "Power.Active.Import", unit: "W" },
              ],
            },
          ],
        });
      }, 2000);
      return;
    }

    // 3. 处理 BootNotification 返回结果
    if (payload.interval && payload.status === "Accepted") {
      sendCall("StatusNotification", {
        connectorId: 1,
        errorCode: "NoError",
        status: faulted ? "Faulted" : "Available",
        timestamp: new Date().toISOString(),
      });
    }
  } else if (type === 2) {
    const msgId = String(frame[1]);
    const action = String(frame[2]);
    const payload = (frame[3] ?? {}) as Record<string, unknown>;
    console.info(`[CSMS -> SIM] ${action}`, JSON.stringify(payload));

    if (action === "RemoteStartTransaction") {
      if (faulted) {
        sendResult(msgId, { status: "Rejected" });
      } else {
        sendResult(msgId, { status: "Accepted" });
        startCharging(String(payload.idTag ?? "WX_GUEST"));
      }
    } else if (action === "RemoteStopTransaction") {
      sendResult(msgId, { status: "Accepted" });
      stopCharging("Remote", Number(payload.transactionId));
    } else if (action === "SetChargingProfile") {
      const profiles = payload.csChargingProfiles as Record<string, unknown> | undefined;
      const schedule = profiles?.chargingSchedule as Record<string, unknown> | undefined;
      const periods = schedule?.chargingSchedulePeriod as Array<{ limit?: number }> | undefined;
      const newLimit = periods?.[0]?.limit;
      if (typeof newLimit === "number" && newLimit > 0) {
        currentLimitA = newLimit;
        console.info(`[SIM] ⚡ 收到限流指令 -> ${currentLimitA}A`);
      }
      sendResult(msgId, { status: "Accepted" });
    } else if (action === "UnlockConnector") {
      console.info("[SIM] 🔓 收到远程解锁指令，枪口已弹开");
      sendResult(msgId, { status: "Unlocked" });
    } else if (action === "Reset") {
      console.info("[SIM] 🔄 收到远程软重启指令，正在自检恢复...");
      sendResult(msgId, { status: "Accepted" });
      if (activeTxId !== null) stopCharging("SoftReset");
      faulted = false;
      currentLimitA = 32;
      setTimeout(() => {
        sendCall("BootNotification", {
          chargePointVendor: "DongshanYouneng",
          chargePointModel: "DS-AC7K-3C",
          firmwareVersion: "1.6J-MZ-SIM",
        });
      }, 1500);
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
    swipeRfid(fakeCard, false);
  } else if (key.name === "r") {
    swipeRfid("DEADBEEF01", true);
  } else if (key.name === "f") {
    if (activeTxId !== null) stopCharging("EmergencyStop");
    faulted = true;
    sendCall("StatusNotification", {
      connectorId: 1,
      errorCode: "HighTemperature",
      status: "Faulted",
      timestamp: new Date().toISOString(),
    });
  } else if (key.name === "s") {
    stopCharging("Local");
  }
});