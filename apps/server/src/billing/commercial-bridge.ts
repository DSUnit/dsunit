import { randomUUID } from "node:crypto";
import type { Hono } from "hono";
import type { EventBus } from "@dsunit/ocpp-core";
import type { OcppGateway } from "../gateway/ocpp-gateway.js";
import type { StorageRepository } from "../storage/types.js";
import type { TariffSnapshot } from "../db/schema.js";
import {
  applyMeterSample,
  calculateMonthlySiteSettlement,
  calculateSettlementRefund,
  createAccumulator,
  createMeizhouCommercialTariff,
  generateRfidVariants,
  getSlotIndex,
  shouldTriggerLowBalanceStop,
  type BillingSliceAccumulator,
} from "./slice-engine.js";
import { renderOpsDashboardHtml } from "../api/ops-ui.js";

export type OrderStatus =
  | "PENDING_PAY"
  | "CLOSED"
  | "PAID"
  | "STARTING"
  | "START_FAILED"
  | "CHARGING"
  | "STOPPING"
  | "STALE_SESSION"
  | "SETTLING"
  | "REFUNDING"
  | "REFUND_FAILED"
  | "COMPLETED";

export interface PaymentOrderState {
  outTradeNo: string;
  organizationId: string;
  chargePointId: string;
  connectorId: number;
  openid: string;
  ocppTransactionId?: number;
  status: OrderStatus;
  prepaidFen: number;
  elecFeeFen: number;
  svcFeeFen: number;
  actualFen: number;
  refundFen: number;
  writeOffFen: number;
  totalEnergyWh: number;
  tariffSnapshot: TariffSnapshot;
  createdAt: string;
  startedAt?: string;
  stoppedAt?: string;
  stopReason?: string;
}

export interface RefundRecordState {
  outRefundNo: string;
  outTradeNo: string;
  refundFen: number;
  reason: "START_FAILED" | "SETTLEMENT_CHANGE" | "STALE_FORCE_CLOSE";
  status: "PENDING" | "SUCCESS" | "FAILED";
  createdAt: string;
  completedAt?: string;
}

interface FrozenSessionSnapshot {
  meterStopWh: number;
  stoppedAt: string;
  stopReason: string;
}

export function mountCommercialRoutes(
  app: Hono,
  repo: StorageRepository,
  gateway: OcppGateway,
  eventBus: EventBus
): void {
  const orders = new Map<string, PaymentOrderState>();
  const refunds = new Map<string, RefundRecordState>();
  const txToOrderNo = new Map<number, string>();
  const accumulators = new Map<number, BillingSliceAccumulator>();
  const frozenSessions = new Map<number, FrozenSessionSnapshot>();
  const startTimers = new Map<string, NodeJS.Timeout>();
  const stopTimers = new Map<string, NodeJS.Timeout>();

  // 默认梅州工商业 48 时段模板（服务费默认 0.20 元/度 用于 B2C 扫码演示）
  const defaultTariff = createMeizhouCommercialTariff(200, "梅州工商业48时段(B2C演示)");

  function triggerRefund(
    order: PaymentOrderState,
    refundFen: number,
    reason: RefundRecordState["reason"]
  ): void {
    const outRefundNo = `RF_${order.outTradeNo}`;
    if (refunds.has(outRefundNo)) return; // 唯一键防重退

    order.status = "REFUNDING";
    order.refundFen = refundFen;

    const record: RefundRecordState = {
      outRefundNo,
      outTradeNo: order.outTradeNo,
      refundFen,
      reason,
      status: "PENDING",
      createdAt: new Date().toISOString(),
    };
    refunds.set(outRefundNo, record);

    // 模拟微信支付原路退款异步回调（1.2 秒后到账）
    setTimeout(() => {
      record.status = "SUCCESS";
      record.completedAt = new Date().toISOString();
      order.status = "COMPLETED";
    }, 1200);
  }

  function armStopTimeout(order: PaymentOrderState): void {
    const prev = stopTimers.get(order.outTradeNo);
    if (prev) clearTimeout(prev);
    const timer = setTimeout(() => {
      if (order.status === "STOPPING") {
        order.status = "STALE_SESSION";
        order.stopReason = "STOP_TIMEOUT_30S";
        console.warn(`[PayBridge] Order ${order.outTradeNo} stop timed out -> STALE_SESSION`);
      }
    }, 30_000);
    stopTimers.set(order.outTradeNo, timer);
  }

  // 1. 监听 session.started：绑定外部支付订单，拦截超时后延迟启桩
  eventBus.subscribe("session.started", async (evt) => {
    const { transactionId, meterStartWh, externalRefId, connectorId } = evt.payload;
    const acc = createAccumulator(meterStartWh, new Date(evt.occurredAt));
    accumulators.set(transactionId, acc);

    if (!externalRefId) return;
    const order = orders.get(externalRefId);
    if (!order) return;

    const timer = startTimers.get(order.outTradeNo);
    if (timer) {
      clearTimeout(timer);
      startTimers.delete(order.outTradeNo);
    }

    // 逆向拦截：若订单已超时失败并退款，立刻强停防止白充
    if (order.status === "START_FAILED" || order.status === "REFUNDING" || order.status === "COMPLETED") {
      console.warn(`[PayBridge] Intercepted late StartTransaction for refunded order ${order.outTradeNo}, forcing stop.`);
      await gateway
        .sendCommand(evt.organizationId, evt.chargePointId, "RemoteStopTransaction", {
          transactionId,
        })
        .catch(() => undefined);
      return;
    }

    order.ocppTransactionId = transactionId;
    order.status = "CHARGING";
    order.startedAt = evt.occurredAt;
    txToOrderNo.set(transactionId, order.outTradeNo);
    console.info(`[PayBridge] Order ${order.outTradeNo} -> CHARGING (tx=${transactionId}, conn=${connectorId})`);
  });

  // 2. 监听 session.meter_updated：实时 48 时段切片计费 + 3 元安全垫自动停机
  eventBus.subscribe("session.meter_updated", async (evt) => {
    const { transactionId } = evt.payload;
    if (frozenSessions.has(transactionId)) return; // 已强结会话忽略迟到电表帧

    const session = repo.getSessionByTransactionId(transactionId);
    const acc = accumulators.get(transactionId);
    if (!acc || !session) return;

    const orderNo = txToOrderNo.get(transactionId);
    const order = orderNo ? orders.get(orderNo) : undefined;
    const snapshot = order?.tariffSnapshot ?? defaultTariff;

    const breakdown = applyMeterSample(acc, snapshot, session.lastMeterWh, new Date(evt.occurredAt));

    if (order) {
      order.totalEnergyWh = acc.totalEnergyWh;
      order.elecFeeFen = breakdown.elecFeeFen;
      order.svcFeeFen = breakdown.svcFeeFen;
      order.actualFen = breakdown.totalFen;

      // 3 元安全垫防欠费自动停机
      if (order.status === "CHARGING" && shouldTriggerLowBalanceStop(order.prepaidFen, breakdown.totalFen, 300)) {
        order.status = "STOPPING";
        order.stopReason = "LOW_BALANCE_AUTO_STOP";
        armStopTimeout(order);
        console.info(
          `[PayBridge] Order ${order.outTradeNo} hit 3.00 CNY safety buffer (used=${breakdown.totalFen} fen). Auto-stopping...`
        );
        await gateway
          .sendCommand(order.organizationId, order.chargePointId, "RemoteStopTransaction", {
            transactionId,
          })
          .catch((err) => {
            console.error(`[PayBridge] Auto-stop failed for ${order.outTradeNo}:`, err);
            order.status = "STALE_SESSION";
          });
      }
    }
  });

  // 3. 监听 session.stopped：最终核算与触发部分退款（防迟到停机帧覆写已强结账单）
  eventBus.subscribe("session.stopped", (evt) => {
    const { transactionId, meterStopWh, stopReason } = evt.payload;

    // 若该会话已被后台强结冻结，恢复冻结时的电量与时间，防止迟到报文覆写
    const frozen = frozenSessions.get(transactionId);
    if (frozen) {
      const session = repo.getSessionByTransactionId(transactionId);
      if (session) {
        session.meterStopWh = frozen.meterStopWh;
        session.stoppedAt = frozen.stoppedAt;
        session.stopReason = frozen.stopReason;
        repo.upsertSession(session);
      }
      accumulators.delete(transactionId);
      console.info(`[PayBridge] Ignored late StopTransaction for force-closed session #${transactionId}`);
      return;
    }

    const acc = accumulators.get(transactionId);
    const orderNo = txToOrderNo.get(transactionId);
    const order = orderNo ? orders.get(orderNo) : undefined;

    if (order) {
      const stTimer = stopTimers.get(order.outTradeNo);
      if (stTimer) {
        clearTimeout(stTimer);
        stopTimers.delete(order.outTradeNo);
      }

      if (order.status !== "COMPLETED" && order.status !== "REFUNDING") {
        order.status = "SETTLING";
        order.stoppedAt = evt.occurredAt;
        order.stopReason = order.stopReason ?? stopReason ?? "Normal";

        if (acc) {
          const finalCost = applyMeterSample(acc, order.tariffSnapshot, meterStopWh, new Date(evt.occurredAt));
          order.totalEnergyWh = acc.totalEnergyWh;
          order.elecFeeFen = finalCost.elecFeeFen;
          order.svcFeeFen = finalCost.svcFeeFen;
          order.actualFen = finalCost.totalFen;
        }

        const { refundFen, writeOffFen } = calculateSettlementRefund(order.prepaidFen, order.actualFen);
        order.writeOffFen = writeOffFen;

        if (refundFen > 0) {
          triggerRefund(order, refundFen, "SETTLEMENT_CHANGE");
        } else {
          order.refundFen = 0;
          order.status = "COMPLETED";
        }
      }
    }
    accumulators.delete(transactionId);
  });

  // --- 商业运营后台页面 ---
  app.get("/ops", (c) => c.html(renderOpsDashboardHtml()));

  // --- 运营总览 API ---
  app.get("/api/ops/overview", (c) => {
    const orgId = c.req.query("orgId") ?? "default-org";
    const chargerCountParam = Number(c.req.query("chargerCount") ?? 10);
    const simulatedExtraKwh = Number(c.req.query("extraKwh") ?? 0);

    const chargers = repo.listChargers(orgId);
    const sessions = repo.listSessions(orgId);
    const idTags = repo.listIdTags(orgId);

    const knownTagSet = new Set(idTags.map((t) => t.tagId.toUpperCase()));
    const traces = repo.listTraces(orgId, undefined, 200);
    const unrecognizedMap = new Map<
      string,
      { idTag: string; chargePointId: string; lastSeenAt: string; count: number }
    >();
    for (const tr of traces) {
      if (tr.direction === "inbound" && tr.action === "Authorize" && tr.payload && typeof tr.payload === "object") {
        const rawTag = String((tr.payload as Record<string, unknown>).idTag ?? "").toUpperCase();
        if (rawTag && !knownTagSet.has(rawTag)) {
          const existing = unrecognizedMap.get(rawTag);
          if (existing) {
            existing.count += 1;
          } else {
            unrecognizedMap.set(rawTag, {
              idTag: rawTag,
              chargePointId: tr.chargePointId,
              lastSeenAt: tr.timestamp,
              count: 1,
            });
          }
        }
      }
    }

    const totalRecordedWh = sessions.reduce(
      (sum, s) => sum + Math.max(0, (s.meterStopWh ?? s.lastMeterWh) - s.meterStartWh),
      0
    );
    const settlement = calculateMonthlySiteSettlement({
      chargerCount: Math.max(1, chargerCountParam),
      totalEnergyWh: totalRecordedWh + Math.round(simulatedExtraKwh * 1000),
      minFeePerChargerFen: 5000,
      unitRateLi: 150,
    });

    const nowSlot = getSlotIndex(new Date(), 480);
    const currentRule = defaultTariff.slots[nowSlot];

    return c.json({
      now: new Date().toISOString(),
      currentSlot: currentRule,
      chargers,
      sessions: sessions.slice(0, 20),
      orders: Array.from(orders.values()).reverse(),
      refunds: Array.from(refunds.values()).reverse(),
      idTags,
      unrecognizedSwipes: Array.from(unrecognizedMap.values()),
      settlement,
    });
  });

  // --- 模拟微信 JSAPI 扫码预付启动 ---
  app.post("/api/ops/pay/prepay", async (c) => {
    const body = (await c.req.json()) as {
      organizationId?: string;
      chargePointId: string;
      connectorId?: number;
      prepaidYuan: number;
    };

    const organizationId = body.organizationId ?? "default-org";
    const connectorId = body.connectorId ?? 1;
    const prepaidFen = Math.round((body.prepaidYuan || 50) * 100);
    const outTradeNo = `DS${Date.now().toString().slice(-8)}${Math.floor(Math.random() * 90 + 10)}`;

    const order: PaymentOrderState = {
      outTradeNo,
      organizationId,
      chargePointId: body.chargePointId,
      connectorId,
      openid: `wx_mock_${randomUUID().slice(0, 8)}`,
      status: "PAID",
      prepaidFen,
      elecFeeFen: 0,
      svcFeeFen: 0,
      actualFen: 0,
      refundFen: 0,
      writeOffFen: 0,
      totalEnergyWh: 0,
      tariffSnapshot: structuredClone(defaultTariff),
      createdAt: new Date().toISOString(),
    };
    orders.set(outTradeNo, order);

    try {
      order.status = "STARTING";

      const timer = setTimeout(() => {
        if (order.status === "STARTING") {
          order.status = "START_FAILED";
          order.stopReason = "START_TIMEOUT_45S";
          triggerRefund(order, order.prepaidFen, "START_FAILED");
        }
      }, 45_000);
      startTimers.set(outTradeNo, timer);

      await gateway.remoteStart({
        organizationId,
        chargePointId: body.chargePointId,
        connectorId,
        idTag: `WX_${outTradeNo.slice(-6)}`,
        triggerSource: "payment_kiosk",
        externalRefId: outTradeNo,
      });

      return c.json({ ok: true, order });
    } catch (err) {
      const timer = startTimers.get(outTradeNo);
      if (timer) clearTimeout(timer);
      startTimers.delete(outTradeNo);
      order.status = "START_FAILED";
      order.stopReason = err instanceof Error ? err.message : "Start failed";
      triggerRefund(order, order.prepaidFen, "START_FAILED");
      return c.json({ ok: false, error: order.stopReason, order }, 400);
    }
  });

  // --- 手动结束充电 ---
  app.post("/api/ops/pay/stop", async (c) => {
    const body = (await c.req.json()) as { outTradeNo: string };
    const order = orders.get(body.outTradeNo);
    if (!order || !order.ocppTransactionId) {
      return c.json({ ok: false, error: "Order not active" }, 404);
    }
    order.status = "STOPPING";
    order.stopReason = "USER_MANUAL_STOP";
    armStopTimeout(order);

    await gateway
      .sendCommand(order.organizationId, order.chargePointId, "RemoteStopTransaction", {
        transactionId: order.ocppTransactionId,
      })
      .catch((err) => {
        console.warn(`[PayBridge] RemoteStop failed for ${order.outTradeNo}:`, err);
        order.status = "STALE_SESSION";
      });
    return c.json({ ok: true, order });
  });

  // --- 幽灵订单 / 会话强制结单并退差（同步下发停机 + 冻结防覆写） ---
  app.post("/api/ops/pay/force-close", async (c) => {
    const body = (await c.req.json()) as { outTradeNo?: string; transactionId?: number };
    const nowIso = new Date().toISOString();

    let order = body.outTradeNo ? orders.get(body.outTradeNo) : undefined;
    const txId = body.transactionId ?? order?.ocppTransactionId;

    if (!order && txId !== undefined) {
      const mappedNo = txToOrderNo.get(txId);
      if (mappedNo) order = orders.get(mappedNo);
    }

    if (txId !== undefined) {
      const session = repo.getSessionByTransactionId(txId);
      if (session && !session.stoppedAt) {
        const snapshot: FrozenSessionSnapshot = {
          meterStopWh: session.lastMeterWh,
          stoppedAt: nowIso,
          stopReason: "FORCE_CLOSED_BY_OPS",
        };
        frozenSessions.set(txId, snapshot);

        session.meterStopWh = snapshot.meterStopWh;
        session.stoppedAt = snapshot.stoppedAt;
        session.stopReason = snapshot.stopReason;
        repo.upsertSession(session);

        // 同步下发 RemoteStopTransaction，让仍在线的桩端/模拟器真正停机
        void gateway
          .sendCommand(session.organizationId, session.chargePointId, "RemoteStopTransaction", {
            transactionId: txId,
          })
          .catch(() => undefined);
      }
      accumulators.delete(txId);
    }

    if (order && order.status !== "COMPLETED" && order.status !== "REFUNDING") {
      const stTimer = stopTimers.get(order.outTradeNo);
      if (stTimer) {
        clearTimeout(stTimer);
        stopTimers.delete(order.outTradeNo);
      }
      order.stoppedAt = nowIso;
      order.stopReason = "FORCE_CLOSED_BY_OPS";

      const { refundFen, writeOffFen } = calculateSettlementRefund(order.prepaidFen, order.actualFen);
      order.writeOffFen = writeOffFen;

      if (refundFen > 0) {
        triggerRefund(order, refundFen, "STALE_FORCE_CLOSE");
      } else {
        order.refundFen = 0;
        order.status = "COMPLETED";
      }
    }

    return c.json({ ok: true, order, transactionId: txId });
  });

  // --- 零成本 RFID 手动录入（自动三态变体）或一键认领 ---
  app.post("/api/ops/rfid/add", async (c) => {
    const body = (await c.req.json()) as {
      organizationId?: string;
      rawTag: string;
      label: string;
    };
    const orgId = body.organizationId ?? "default-org";
    const variants = generateRfidVariants(body.rawTag);
    const saved = repo.upsertIdTag({
      id: `rfid-${Date.now()}`,
      organizationId: orgId,
      tagId: variants.tagRaw,
      label: body.label || `员工卡 (${variants.tagHexBe})`,
      active: true,
      createdAt: new Date().toISOString(),
    });
    return c.json({ ok: true, saved, variants });
  });
}