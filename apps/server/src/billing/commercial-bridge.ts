import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Hono } from "hono";
import type { EventBus } from "@dsunit/ocpp-core";
import type { OcppGateway } from "../gateway/ocpp-gateway.js";
import type { StorageRepository } from "../storage/types.js";
import type { TariffSnapshot, TariffSlotRule } from "../db/schema.js";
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
import { renderMobilePayHtml } from "../api/mobile-pay-ui.js";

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
  organizationId: string;
  refundFen: number;
  reason: "START_FAILED" | "SETTLEMENT_CHANGE" | "STALE_FORCE_CLOSE";
  status: "PENDING" | "SUCCESS" | "FAILED";
  createdAt: string;
  completedAt?: string;
}

export interface CommercialRuleConfig {
  safetyBufferFen: number;
  minFeePerChargerFen: number;
  b2bUnitRateLi: number;
}

interface PersistedCommercialConfig {
  tariff: TariffSnapshot;
  rules: CommercialRuleConfig;
  updatedAt: string;
}

interface FrozenSessionSnapshot {
  meterStopWh: number;
  stoppedAt: string;
  stopReason: string;
}

const PRESET_ORGS: Array<{ id: string; name: string }> = [
  { id: "default-org", name: "梅州东山优能 · 试点1号场 (default-org)" },
  { id: "meizhou-gov-01", name: "梅州某单位内部车棚 (B2B托管)" },
  { id: "meizhou-hotel-01", name: "梅州客天下酒店停车场 (B2C自营)" },
];

const CONFIG_FILE = process.env.COMMERCIAL_CONFIG_FILE ?? "./data/dsunit-commercial-config.json";

function createDefaultOrgConfig(orgId: string): PersistedCommercialConfig {
  const isB2b = orgId.includes("gov");
  return {
    tariff: createMeizhouCommercialTariff(
      isB2b ? 150 : 200,
      isB2b ? "梅州单位内部48时段(B2B托管)" : "梅州工商业48时段(B2C标准)"
    ),
    rules: {
      safetyBufferFen: 300,
      minFeePerChargerFen: 5000,
      b2bUnitRateLi: 150,
    },
    updatedAt: new Date().toISOString(),
  };
}

function loadAllOrgConfigs(): Map<string, PersistedCommercialConfig> {
  const map = new Map<string, PersistedCommercialConfig>();
  try {
    const raw = readFileSync(CONFIG_FILE, "utf-8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed.byOrg && typeof parsed.byOrg === "object") {
      for (const [orgId, val] of Object.entries(parsed.byOrg as Record<string, PersistedCommercialConfig>)) {
        if (val?.tariff?.slots?.length === 48 && val.rules) {
          map.set(orgId, val);
        }
      }
    } else if (parsed.tariff && parsed.rules) {
      // 兼容旧版单租户配置文件，自动迁移到 default-org
      map.set("default-org", parsed as unknown as PersistedCommercialConfig);
    }
  } catch {
    // ignore missing file
  }
  return map;
}

function saveAllOrgConfigs(map: Map<string, PersistedCommercialConfig>): void {
  try {
    mkdirSync(dirname(CONFIG_FILE), { recursive: true });
    const byOrg: Record<string, PersistedCommercialConfig> = {};
    for (const [k, v] of map.entries()) byOrg[k] = v;
    writeFileSync(CONFIG_FILE, JSON.stringify({ byOrg }, null, 2), "utf-8");
  } catch (err) {
    console.error("[CommercialConfig] Failed to persist config:", err);
  }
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

  const orgConfigs = loadAllOrgConfigs();

  function getOrgConfig(orgId: string): PersistedCommercialConfig {
    let cfg = orgConfigs.get(orgId);
    if (!cfg) {
      cfg = createDefaultOrgConfig(orgId);
      orgConfigs.set(orgId, cfg);
    }
    return cfg;
  }

  function listOrganizations(): Array<{ id: string; name: string }> {
    const known = new Map<string, string>();
    for (const item of PRESET_ORGS) known.set(item.id, item.name);
    for (const cp of repo.listChargers()) {
      if (!known.has(cp.organizationId)) {
        known.set(cp.organizationId, `${cp.organizationId} (自动发现场站)`);
      }
    }
    return Array.from(known.entries()).map(([id, name]) => ({ id, name }));
  }

  function getSiteName(orgId: string): string {
    return listOrganizations().find((o) => o.id === orgId)?.name ?? orgId;
  }

  function triggerRefund(
    order: PaymentOrderState,
    refundFen: number,
    reason: RefundRecordState["reason"]
  ): void {
    const outRefundNo = `RF_${order.outTradeNo}`;
    if (refunds.has(outRefundNo)) return;

    order.status = "REFUNDING";
    order.refundFen = refundFen;

    const record: RefundRecordState = {
      outRefundNo,
      outTradeNo: order.outTradeNo,
      organizationId: order.organizationId,
      refundFen,
      reason,
      status: "PENDING",
      createdAt: new Date().toISOString(),
    };
    refunds.set(outRefundNo, record);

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

  // 1. 监听 session.started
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
    console.info(
      `[PayBridge] Order ${order.outTradeNo} -> CHARGING (org=${evt.organizationId}, tx=${transactionId}, conn=${connectorId})`
    );
  });

  // 2. 监听 session.meter_updated
  eventBus.subscribe("session.meter_updated", async (evt) => {
    const { transactionId } = evt.payload;
    if (frozenSessions.has(transactionId)) return;

    const session = repo.getSessionByTransactionId(transactionId);
    const acc = accumulators.get(transactionId);
    if (!acc || !session) return;

    const orgCfg = getOrgConfig(session.organizationId);
    const orderNo = txToOrderNo.get(transactionId);
    const order = orderNo ? orders.get(orderNo) : undefined;
    const snapshot = order?.tariffSnapshot ?? orgCfg.tariff;

    const breakdown = applyMeterSample(acc, snapshot, session.lastMeterWh, new Date(evt.occurredAt));

    if (order) {
      order.totalEnergyWh = acc.totalEnergyWh;
      order.elecFeeFen = breakdown.elecFeeFen;
      order.svcFeeFen = breakdown.svcFeeFen;
      order.actualFen = breakdown.totalFen;

      const bufferFen = orgCfg.rules.safetyBufferFen;
      if (order.status === "CHARGING" && shouldTriggerLowBalanceStop(order.prepaidFen, breakdown.totalFen, bufferFen)) {
        order.status = "STOPPING";
        order.stopReason = "LOW_BALANCE_AUTO_STOP";
        armStopTimeout(order);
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

  // 3. 监听 session.stopped
  eventBus.subscribe("session.stopped", (evt) => {
    const { transactionId, meterStopWh, stopReason } = evt.payload;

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

  // --- 车主微信扫码 H5 页面 ---
  app.get("/m/pay/:cpId", (c) => {
    const cpId = c.req.param("cpId");
    const orgId = c.req.query("orgId") ?? "default-org";
    return c.html(renderMobilePayHtml({ orgId, siteName: getSiteName(orgId), cpId }));
  });

  // --- 手机 H5 实时状态轮询接口 ---
  app.get("/api/mobile/charger-state", (c) => {
    const orgId = c.req.query("orgId") ?? "default-org";
    const cpId = c.req.query("cpId") ?? "";
    const orderNo = c.req.query("orderNo");

    const charger = repo.getCharger(orgId, cpId);
    const cfg = getOrgConfig(orgId);
    const nowSlot = getSlotIndex(new Date(), cfg.tariff.timezoneOffsetMinutes);
    const currentSlot = cfg.tariff.slots[nowSlot];

    let activeOrder: PaymentOrderState | undefined;
    if (orderNo) {
      activeOrder = orders.get(orderNo);
    } else {
      // 若页面刷新，自动寻找该桩当前仍在充电/停机中的订单
      const list = Array.from(orders.values()).reverse();
      activeOrder = list.find(
        (o) =>
          o.organizationId === orgId &&
          o.chargePointId === cpId &&
          (o.status === "STARTING" || o.status === "CHARGING" || o.status === "STOPPING" || o.status === "REFUNDING")
      );
    }

    return c.json({
      orgId,
      siteName: getSiteName(orgId),
      charger,
      currentSlot,
      tariffVersion: cfg.tariff.version,
      safetyBufferFen: cfg.rules.safetyBufferFen,
      activeOrder: activeOrder ?? null,
    });
  });

  // --- 获取指定租户费率与商业规则 ---
  app.get("/api/ops/tariff", (c) => {
    const orgId = c.req.query("orgId") ?? "default-org";
    return c.json(getOrgConfig(orgId));
  });

  // --- 保存指定租户费率与商业规则 ---
  app.post("/api/ops/tariff", async (c) => {
    const orgId = c.req.query("orgId") ?? "default-org";
    const currentCfg = getOrgConfig(orgId);
    const body = (await c.req.json()) as {
      name?: string;
      slots?: TariffSlotRule[];
      idleGraceSec?: number;
      idlePricePerMinLi?: number;
      idleCapFen?: number;
      idleFreeStartHour?: number;
      idleFreeEndHour?: number;
      flatFeeFen?: number;
      rules?: Partial<CommercialRuleConfig>;
    };

    if (!Array.isArray(body.slots) || body.slots.length !== 48) {
      return c.json({ ok: false, error: "必须提供完整的 48 个时段配置" }, 400);
    }

    const validPeriods = new Set(["valley", "flat", "peak", "super_peak"]);
    const sanitizedSlots: TariffSlotRule[] = body.slots.map((s, idx) => ({
      slot: idx,
      period: validPeriods.has(s.period) ? s.period : "flat",
      elecPriceLi: Math.max(0, Math.round(Number(s.elecPriceLi) || 0)),
      svcPriceLi: Math.max(0, Math.round(Number(s.svcPriceLi) || 0)),
    }));

    const nextVersion = currentCfg.tariff.version + 1;
    const nextCfg: PersistedCommercialConfig = {
      tariff: {
        ...currentCfg.tariff,
        version: nextVersion,
        name: (body.name ?? currentCfg.tariff.name).trim() || "自定义48时段模板",
        slots: sanitizedSlots,
        idleGraceSec: Math.max(0, Math.round(Number(body.idleGraceSec ?? currentCfg.tariff.idleGraceSec))),
        idlePricePerMinLi: Math.max(
          0,
          Math.round(Number(body.idlePricePerMinLi ?? currentCfg.tariff.idlePricePerMinLi))
        ),
        idleCapFen: Math.max(0, Math.round(Number(body.idleCapFen ?? currentCfg.tariff.idleCapFen))),
        idleFreeStartHour: Math.min(
          23,
          Math.max(0, Math.round(Number(body.idleFreeStartHour ?? currentCfg.tariff.idleFreeStartHour)))
        ),
        idleFreeEndHour: Math.min(
          23,
          Math.max(0, Math.round(Number(body.idleFreeEndHour ?? currentCfg.tariff.idleFreeEndHour)))
        ),
        flatFeeFen: Math.max(0, Math.round(Number(body.flatFeeFen ?? currentCfg.tariff.flatFeeFen))),
      },
      rules: {
        safetyBufferFen: Math.max(
          0,
          Math.round(Number(body.rules?.safetyBufferFen ?? currentCfg.rules.safetyBufferFen))
        ),
        minFeePerChargerFen: Math.max(
          0,
          Math.round(Number(body.rules?.minFeePerChargerFen ?? currentCfg.rules.minFeePerChargerFen))
        ),
        b2bUnitRateLi: Math.max(
          1,
          Math.round(Number(body.rules?.b2bUnitRateLi ?? currentCfg.rules.b2bUnitRateLi))
        ),
      },
      updatedAt: new Date().toISOString(),
    };

    orgConfigs.set(orgId, nextCfg);
    saveAllOrgConfigs(orgConfigs);
    console.info(`[CommercialConfig] Saved tariff for ${orgId} -> v${nextVersion}`);

    return c.json({ ok: true, config: nextCfg });
  });

  // --- 运营总览 API（按 orgId 强隔离） ---
  app.get("/api/ops/overview", (c) => {
    const orgId = c.req.query("orgId") ?? "default-org";
    const chargerCountParam = Number(c.req.query("chargerCount") ?? 10);
    const simulatedExtraKwh = Number(c.req.query("extraKwh") ?? 0);

    const cfg = getOrgConfig(orgId);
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
      minFeePerChargerFen: cfg.rules.minFeePerChargerFen,
      unitRateLi: cfg.rules.b2bUnitRateLi,
    });

    const nowSlot = getSlotIndex(new Date(), cfg.tariff.timezoneOffsetMinutes);
    const currentRule = cfg.tariff.slots[nowSlot];

    const orgOrders = Array.from(orders.values())
      .filter((o) => o.organizationId === orgId)
      .reverse();
    const orgRefunds = Array.from(refunds.values())
      .filter((r) => r.organizationId === orgId)
      .reverse();

    return c.json({
      now: new Date().toISOString(),
      orgId,
      organizations: listOrganizations(),
      currentSlot: currentRule,
      tariffMeta: {
        version: cfg.tariff.version,
        name: cfg.tariff.name,
        updatedAt: cfg.updatedAt,
      },
      rules: cfg.rules,
      chargers,
      sessions: sessions.slice(0, 20),
      orders: orgOrders,
      refunds: orgRefunds,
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
    const orgCfg = getOrgConfig(organizationId);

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
      tariffSnapshot: structuredClone(orgCfg.tariff),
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

  // --- 幽灵订单 / 会话强制结单并退差 ---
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

  // --- 零成本 RFID 录入/认领 ---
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