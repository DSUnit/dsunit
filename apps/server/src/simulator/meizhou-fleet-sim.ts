import { randomUUID } from "node:crypto";
import readline from "node:readline";
import { WebSocket } from "ws";

const BASE_WS_URL = process.env.OCPP_BASE_URL ?? "ws://localhost:3000/ocpp/1.6";
const ORG_ID = process.env.ORG_ID ?? "default-org";
const CP_PREFIX = process.env.CP_PREFIX ?? "MEIZHOU-AC";
const COUNT = Math.max(1, Number(process.env.COUNT ?? 10));
const STEP_WH = Number(process.env.STEP_WH ?? 1500);

class VirtualCharger {
  public readonly cpId: string;
  private readonly wsUrl: string;
  private ws: WebSocket | null = null;
  private activeTxId: number | null = null;
  private meterWh = 10000 + Math.floor(Math.random() * 5000);
  private meterTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private destroyed = false;

  constructor(index: number) {
    this.cpId = `${CP_PREFIX}-${String(index).padStart(2, "0")}`;
    this.wsUrl = `${BASE_WS_URL}/${ORG_ID}/${this.cpId}`;
  }

  public isCharging(): boolean {
    return this.activeTxId !== null;
  }

  public connect(): void {
    if (this.destroyed) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const ws = new WebSocket(this.wsUrl, ["ocpp1.6"]);
    this.ws = ws;

    ws.on("open", () => {
      console.info(`[${this.cpId}] 已上线`);
      this.sendCall("BootNotification", {
        chargePointVendor: "DongshanYouneng",
        chargePointModel: "DS-AC7K-3C",
        firmwareVersion: "1.6J-MZ-FLEET",
      });
    });

    ws.on("message", (raw) => {
      try {
        const frame = JSON.parse(raw.toString("utf-8")) as unknown[];
        this.handleFrame(frame);
      } catch {
        // ignore malformed frame
      }
    });

    ws.on("close", () => {
      this.clearMeterTimer();
      this.activeTxId = null;
      if (!this.destroyed) {
        this.reconnectTimer = setTimeout(() => this.connect(), 3000);
      }
    });

    ws.on("error", () => {
      // close event will handle reconnect
    });
  }

  public destroy(): void {
    this.destroyed = true;
    this.clearMeterTimer();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.ws?.close();
  }

  public swipeRfidAndCharge(idTag = "DEADBEEF01"): void {
    if (this.ws?.readyState !== WebSocket.OPEN || this.activeTxId !== null) return;
    this.sendCall("Authorize", { idTag });
    this.startCharging(idTag);
  }

  public swipeUnregistered(): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    const fakeCard = `A1B2${Math.floor(1000 + Math.random() * 8999)}`;
    console.info(`[${this.cpId}] 模拟未登记员工贴卡: ${fakeCard}`);
    this.sendCall("Authorize", { idTag: fakeCard });
  }

  public stopCharging(reason = "Local", fallbackTxId?: number): void {
    this.clearMeterTimer();
    const txId =
      this.activeTxId ??
      (typeof fallbackTxId === "number" && !Number.isNaN(fallbackTxId) ? fallbackTxId : null);
    this.activeTxId = null;

    if (txId !== null && this.ws?.readyState === WebSocket.OPEN) {
      this.sendCall("StopTransaction", {
        transactionId: txId,
        meterStop: this.meterWh,
        timestamp: new Date().toISOString(),
        reason,
      });
    }
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.sendCall("StatusNotification", {
        connectorId: 1,
        errorCode: "NoError",
        status: "Available",
        timestamp: new Date().toISOString(),
      });
    }
  }

  private startCharging(idTag: string): void {
    this.sendCall("StatusNotification", {
      connectorId: 1,
      errorCode: "NoError",
      status: "Charging",
      timestamp: new Date().toISOString(),
    });
    this.sendCall("StartTransaction", {
      connectorId: 1,
      idTag,
      meterStart: this.meterWh,
      timestamp: new Date().toISOString(),
    });
  }

  private handleFrame(frame: unknown[]): void {
    const type = frame[0];
    if (type === 3) {
      const payload = (frame[2] ?? {}) as Record<string, unknown>;
      if (payload.interval && payload.status === "Accepted") {
        this.sendCall("StatusNotification", {
          connectorId: 1,
          errorCode: "NoError",
          status: "Available",
          timestamp: new Date().toISOString(),
        });
      }
      if (typeof payload.transactionId === "number" && payload.transactionId > 0) {
        this.activeTxId = payload.transactionId;
        this.clearMeterTimer();
        this.meterTimer = setInterval(() => {
          if (this.activeTxId === null || this.ws?.readyState !== WebSocket.OPEN) return;
          this.meterWh += STEP_WH;
          this.sendCall("MeterValues", {
            connectorId: 1,
            transactionId: this.activeTxId,
            meterValue: [
              {
                timestamp: new Date().toISOString(),
                sampledValue: [
                  { value: String(this.meterWh), measurand: "Energy.Active.Import.Register", unit: "Wh" },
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

      if (action === "RemoteStartTransaction") {
        this.sendResult(msgId, { status: "Accepted" });
        this.startCharging(String(payload.idTag ?? "WX_GUEST"));
      } else if (action === "RemoteStopTransaction") {
        this.sendResult(msgId, { status: "Accepted" });
        this.stopCharging("Remote", Number(payload.transactionId));
      } else {
        this.sendResult(msgId, { status: "Accepted" });
      }
    }
  }

  private sendCall(action: string, payload: Record<string, unknown>): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    const id = randomUUID();
    this.ws.send(JSON.stringify([2, id, action, payload]));
  }

  private sendResult(id: string, payload: Record<string, unknown>): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify([3, id, payload]));
  }

  private clearMeterTimer(): void {
    if (this.meterTimer) {
      clearInterval(this.meterTimer);
      this.meterTimer = null;
    }
  }
}

const fleet: VirtualCharger[] = [];
console.info(`\n⚡ 正在启动梅州 ${COUNT} 桩群控模拟器 (${CP_PREFIX}-01 ~ ${CP_PREFIX}-${String(COUNT).padStart(2, "0")})`);
console.info("快捷键:");
console.info("  [a] 随机让 4 台空闲桩同时 RFID 刷卡充电（模拟上班高峰）");
console.info("  [o] 随机让 1 台充电中的桩本地停机（测试错峰分批停机）");
console.info("  [u] 随机 1 台桩模拟新员工刷未登记门禁卡");
console.info("  [s] 停止全部剩余正在充电的模拟桩");
console.info("  [Ctrl+C] 退出群控\n");

for (let i = 1; i <= COUNT; i += 1) {
  const charger = new VirtualCharger(i);
  fleet.push(charger);
  setTimeout(() => charger.connect(), i * 150);
}

readline.emitKeypressEvents(process.stdin);
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.on("keypress", (_, key: { name?: string; ctrl?: boolean }) => {
  if (key.ctrl && key.name === "c") {
    console.info("\n正在断开全部模拟桩...");
    for (const c of fleet) c.destroy();
    process.exit(0);
  }
  if (key.name === "a") {
    const idle = fleet.filter((c) => !c.isCharging());
    const batch = idle.sort(() => Math.random() - 0.5).slice(0, 4);
    console.info(`[FLEET] 启动 ${batch.length} 台桩并发 RFID 刷卡充电: ${batch.map((c) => c.cpId).join(", ")}`);
    for (const c of batch) c.swipeRfidAndCharge("DEADBEEF01");
  } else if (key.name === "o") {
    const active = fleet.filter((c) => c.isCharging());
    const pick = active[Math.floor(Math.random() * active.length)];
    if (pick) {
      console.info(`[FLEET] 单桩本地停机: ${pick.cpId}`);
      pick.stopCharging("Local");
    } else {
      console.info("[FLEET] 当前没有正在充电的桩");
    }
  } else if (key.name === "u") {
    const pick = fleet[Math.floor(Math.random() * fleet.length)];
    pick?.swipeUnregistered();
  } else if (key.name === "s") {
    const active = fleet.filter((c) => c.isCharging());
    console.info(`[FLEET] 正在停止全部剩余 ${active.length} 台充电中的桩...`);
    for (const c of active) c.stopCharging("Local");
  }
});