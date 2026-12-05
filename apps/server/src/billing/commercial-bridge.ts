import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Context, Hono } from "hono";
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
import { renderLoginHtml } from "../api/login-ui.js";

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
  siteMaxPowerKw: number; // 场站变压器配电红线（kW）
  loadBalanceEnabled: boolean; // 是否启用动态防跳闸限流
  wxFeeRateBp: number; // 微信支付通道费率（基点，60 = 0.6%）
  hostSharePct: number; // 场地甲方/酒店服务费分成比例（%），默认 30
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

interface OpsUserAccount {
  username: string;
  password: string;
  displayName: string;
  role: "super_admin" | "tenant_admin";
  orgId?: string;
}

interface AuthSession {
  token: string;
  username: string;
  displayName: string;
  role: "super_admin" | "tenant_admin";
  orgId?: string;
  createdAt: string;
}

const PRESET_ORGS: Array<{ id: string; name: string }> = [
  { id: "default-org", name: "梅州东山优能 · 试点1号场 (default-org)" },
  { id: "meizhou-gov-01", name: "梅州某单位内部车棚 (B2B托管)" },
  { id: "meizhou-hotel-01", name: "梅州客天下酒店停车场 (B2C自营)" },
];

const DEMO_ACCOUNTS: OpsUserAccount[] = [
  {
    username: "admin",
    password: process.env.ADMIN_PASSWORD ?? "dsunit2026",
    displayName: "东山优能 · 总控管理员",
    role: "super_admin",
  },
  {
    username: "pilot_mz",
    password: process.env.PILOT_PASSWORD ?? "123456",
    displayName: "试点1号场 · 场站管理员",
    role: "tenant_admin",
    orgId: "default-org",
  },
  {
    username: "gov_mz",
    password: process.env.GOV_PASSWORD ?? "123456",
    displayName: "梅州某单位 · 行政主管",
    role: "tenant_admin",
    orgId: "meizhou-gov-01",
  },
  {
    username: "hotel_mz",
    password: process.env.HOTEL_PASSWORD ?? "123456",
    displayName: "客天下酒店 · 业主管理员",
    role: "tenant_admin",
    orgId: "meizhou-hotel-01",
  },
];

const CONFIG_FILE = process.env.COMMERCIAL_CONFIG_FILE ?? "./data/dsunit-commercial-config.json";
const SESSION_COOKIE_NAME = "dsunit_sid";

function getCookieValue(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const [rawKey, ...rest] = part.trim().split("=");
    if (rawKey === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

function normalizeRules(raw?: Partial<CommercialRuleConfig>): CommercialRuleConfig {
  return {
    safetyBufferFen: Math.max(0, Math.round(Number(raw?.safetyBufferFen ?? 300))),
    minFeePerChargerFen: Math.max(0, Math.round(Number(raw?.minFeePerChargerFen ?? 5000))),
    b2bUnitRateLi: Math.max(1, Math.round(Number(raw?.b2bUnitRateLi ?? 150))),
    siteMaxPowerKw: Math.max(7, Number(raw?.siteMaxPowerKw ?? 35)),
    loadBalanceEnabled: raw?.loadBalanceEnabled ?? true,
    wxFeeRateBp: Math.max(0, Math.round(Number(raw?.wxFeeRateBp ?? 60))),
    hostSharePct: Math.min(100, Math.max(0, Number(raw?.hostSharePct ?? 30))),
  };
}

function createDefaultOrgConfig(orgId: string): PersistedCommercialConfig {
  const isB2b = orgId.includes("gov");
  return {
    tariff: createMeizhouCommercialTariff(
      isB2b ? 150 : 200,
      isB2b ? "梅州单位内部48时段(B2B托管)" : "梅州工商业48时段(B2C标准)"
    ),
    rules: normalizeRules(),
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
        if (val?.tariff?.slots?.length === 48) {
          map.set(orgId, {
            tariff: val.tariff,
            rules: normalizeRules(val.rules),
            updatedAt: val.updatedAt ?? new Date().toISOString(),
          });
        }
      }
    } else if (parsed.tariff) {
      const legacy = parsed as unknown as PersistedCommercialConfig;
      map.set("default-org", {
        tariff: legacy.tariff,
        rules: normalizeRules(legacy.rules),
        updatedAt: legacy.updatedAt ?? new Date().toISOString(),
      });
    }
  } catch {
    // fallback to defaults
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
  const authSessions = new Map<string, AuthSession>();
  const chargerAllocatedAmps = new Map<string, number>();

  const orgConfigs = loadAllOrgConfigs();

  function getAuthSession(c: Context): AuthSession | null {
    const token = getCookieValue(c.req.header("cookie"), SESSION_COOKIE_NAME);
    if (!token) return null;
    return authSessions.get(token) ?? null;
  }

  function resolveAuthorizedOrgId(session: AuthSession, requestedOrgId?: string): string {
    if (session.role === "tenant_admin" && session.orgId) {
      return session.orgId;
    }
    return requestedOrgId || "default-org";
  }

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

  // --- 动态负载均衡引擎（防跳闸） ---
  async function rebalanceSiteLoad(orgId: string): Promise<{
    enabled: boolean;
    siteMaxPowerKw: number;
    activeChargerCount: number;
    targetAmpsPerCharger: number;
    estimatedTotalKw: number;
    throttled: boolean;
  }> {
    const cfg = getOrgConfig(orgId);
    const { siteMaxPowerKw, loadBalanceEnabled } = cfg.rules;
    const chargers = repo.listChargers(orgId);
    const activeSessions = repo.listSessions(orgId).filter((s) => !s.stoppedAt);
    const activeCpSet = new Set(activeSessions.map((s) => s.chargePointId));

    const onlineCharging = chargers.filter((cp) => cp.online && activeCpSet.has(cp.chargePointId));
    const activeCount = onlineCharging.length;
    const maxTotalAmps = Math.floor((siteMaxPowerKw * 1000) / 220);

    let targetAmps = 32;
    if (loadBalanceEnabled && activeCount > 0) {
      targetAmps = Math.max(6, Math.min(32, Math.floor(maxTotalAmps / activeCount)));
    }

    for (const cp of onlineCharging) {
      const key = `${orgId}::${cp.chargePointId}`;
      const prev = chargerAllocatedAmps.get(key);
      chargerAllocatedAmps.set(key, targetAmps);
      if (prev !== targetAmps) {
        void gateway
          .sendCommand(orgId, cp.chargePointId, "SetChargingProfile", {
            connectorId: 1,
            csChargingProfiles: {
              chargingProfileId: 1,
              stackLevel: 1,
              chargingProfilePurpose: "TxDefaultProfile",
              chargingProfileKind: "Absolute",
              chargingSchedule: {
                chargingRateUnit: "A",
                chargingSchedulePeriod: [{ startPeriod: 0, limit: targetAmps }],
              },
            },
          })
          .catch(() => undefined);
      }
    }

    for (const cp of chargers) {
      if (!activeCpSet.has(cp.chargePointId)) {
        chargerAllocatedAmps.set(`${orgId}::${cp.chargePointId}`, 32);
      }
    }

    const estimatedTotalKw = Number(((activeCount * targetAmps * 220) / 1000).toFixed(1));
    return {
      enabled: loadBalanceEnabled,
      siteMaxPowerKw,
      activeChargerCount: activeCount,
      targetAmpsPerCharger: targetAmps,
      estimatedTotalKw,
      throttled: loadBalanceEnabled && activeCount > 0 && targetAmps < 32,
    };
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

  // 1. 监听 session.started：绑定支付订单 + 触发动态负载均衡
  eventBus.subscribe("session.started", async (evt) => {
    const { transactionId, meterStartWh, externalRefId, connectorId } = evt.payload;
    const acc = createAccumulator(meterStartWh, new Date(evt.occurredAt));
    accumulators.set(transactionId, acc);

    void rebalanceSiteLoad(evt.organizationId);

    if (!externalRefId) return;
    const order = orders.get(externalRefId);
    if (!order) return;

    const timer = startTimers.get(order.outTradeNo);
    if (timer) {
      clearTimeout(timer);
      startTimers.delete(order.outTradeNo);
    }

    if (order.status === "START_FAILED" || order.status === "REFUNDING" || order.status === "COMPLETED") {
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

  // 3. 监听 session.stopped：最终核算 + 释放功率给其余充电桩
  eventBus.subscribe("session.stopped", (evt) => {
    const { transactionId, meterStopWh, stopReason } = evt.payload;
    void rebalanceSiteLoad(evt.organizationId);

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

  // ==================== 认证路由 ====================
  app.get("/ops/login", (c) => {
    if (getAuthSession(c)) return c.redirect("/ops");
    return c.html(renderLoginHtml());
  });

  app.post("/api/ops/auth/login", async (c) => {
    const body = (await c.req.json()) as { username?: string; password?: string };
    const account = DEMO_ACCOUNTS.find(
      (a) => a.username === (body.username ?? "").trim() && a.password === body.password
    );
    if (!account) {
      return c.json({ ok: false, error: "账号或密码错误，请重新输入" }, 401);
    }

    const token = randomUUID();
    const session: AuthSession = {
      token,
      username: account.username,
      displayName: account.displayName,
      role: account.role,
      orgId: account.orgId,
      createdAt: new Date().toISOString(),
    };
    authSessions.set(token, session);
    c.header("Set-Cookie", `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax`);
    return c.json({
      ok: true,
      user: {
        username: session.username,
        displayName: session.displayName,
        role: session.role,
        orgId: session.orgId,
      },
    });
  });

  app.post("/api/ops/auth/logout", (c) => {
    const token = getCookieValue(c.req.header("cookie"), SESSION_COOKIE_NAME);
    if (token) authSessions.delete(token);
    c.header("Set-Cookie", `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Max-Age=0; SameSite=Lax`);
    return c.json({ ok: true });
  });

  // --- 商业运营后台页面（未登录自动跳 /ops/login） ---
  app.get("/ops", (c) => {
    const session = getAuthSession(c);
    if (!session) return c.redirect("/ops/login");
    return c.html(renderOpsDashboardHtml());
  });

  // ==================== 公开车主扫码 H5 路由 ====================
  app.get("/m/pay/:cpId", (c) => {
    const cpId = c.req.param("cpId");
    const orgId = c.req.query("orgId") ?? "default-org";
    return c.html(renderMobilePayHtml({ orgId, siteName: getSiteName(orgId), cpId }));
  });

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

  // ==================== 费率与规则 API（需登录） ====================
  app.get("/api/ops/tariff", (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const orgId = resolveAuthorizedOrgId(session, c.req.query("orgId"));
    return c.json(getOrgConfig(orgId));
  });

  app.post("/api/ops/tariff", async (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const orgId = resolveAuthorizedOrgId(session, c.req.query("orgId"));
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
      rules: normalizeRules({ ...currentCfg.rules, ...body.rules }),
      updatedAt: new Date().toISOString(),
    };

    orgConfigs.set(orgId, nextCfg);
    saveAllOrgConfigs(orgConfigs);
    await rebalanceSiteLoad(orgId);

    return c.json({ ok: true, config: nextCfg });
  });

  // --- 动态负载均衡参数快捷设置 ---
  app.post("/api/ops/load-balance", async (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = (await c.req.json()) as {
      orgId?: string;
      siteMaxPowerKw?: number;
      loadBalanceEnabled?: boolean;
    };
    const orgId = resolveAuthorizedOrgId(session, body.orgId);
    const cfg = getOrgConfig(orgId);
    cfg.rules = normalizeRules({
      ...cfg.rules,
      siteMaxPowerKw: body.siteMaxPowerKw ?? cfg.rules.siteMaxPowerKw,
      loadBalanceEnabled: body.loadBalanceEnabled ?? cfg.rules.loadBalanceEnabled,
    });
    cfg.updatedAt = new Date().toISOString();
    saveAllOrgConfigs(orgConfigs);
    const state = await rebalanceSiteLoad(orgId);
    return c.json({ ok: true, loadBalance: state });
  });

  // --- 远程急救：解锁枪口 / 软重启 ---
  app.post("/api/ops/charger/unlock", async (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = (await c.req.json()) as { orgId?: string; chargePointId: string; connectorId?: number };
    const orgId = resolveAuthorizedOrgId(session, body.orgId);
    try {
      const response = await gateway.sendCommand(orgId, body.chargePointId, "UnlockConnector", {
        connectorId: body.connectorId ?? 1,
      });
      return c.json({ ok: true, response });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : "Unlock failed" }, 400);
    }
  });

  app.post("/api/ops/charger/reset", async (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = (await c.req.json()) as { orgId?: string; chargePointId: string };
    const orgId = resolveAuthorizedOrgId(session, body.orgId);
    try {
      const response = await gateway.sendCommand(orgId, body.chargePointId, "Reset", { type: "Soft" });
      return c.json({ ok: true, response });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : "Reset failed" }, 400);
    }
  });

  // --- 员工分卡报表 & 月度利润分账单 API ---
  app.get("/api/ops/reports", (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const orgId = resolveAuthorizedOrgId(session, c.req.query("orgId"));
    const chargerCountParam = Number(c.req.query("chargerCount") ?? 10);
    const simulatedExtraKwh = Number(c.req.query("extraKwh") ?? 0);

    const cfg = getOrgConfig(orgId);
    const sessions = repo.listSessions(orgId);
    const idTags = repo.listIdTags(orgId);
    const tagLabelMap = new Map(idTags.map((t) => [t.tagId.toUpperCase(), t.label]));

    const empMap = new Map<
      string,
      { idTag: string; label: string; sessionCount: number; totalWh: number; lastChargedAt: string }
    >();
    let rfidTotalWh = 0;
    let scanTotalWh = 0;

    for (const s of sessions) {
      const wh = Math.max(0, (s.meterStopWh ?? s.lastMeterWh) - s.meterStartWh);
      if (s.triggerSource === "rfid") {
        rfidTotalWh += wh;
        const key = s.idTag.toUpperCase();
        const cur = empMap.get(key);
        if (cur) {
          cur.sessionCount += 1;
          cur.totalWh += wh;
          if (s.startedAt > cur.lastChargedAt) cur.lastChargedAt = s.startedAt;
        } else {
          empMap.set(key, {
            idTag: key,
            label: tagLabelMap.get(key) ?? "未命名员工卡",
            sessionCount: 1,
            totalWh: wh,
            lastChargedAt: s.startedAt,
          });
        }
      } else {
        scanTotalWh += wh;
      }
    }

    const flatSlot = cfg.tariff.slots.find((sl) => sl.period === "flat") ?? cfg.tariff.slots[0];
    const refElecLi = flatSlot?.elecPriceLi ?? 679;

    const employeeReport = Array.from(empMap.values())
      .map((item) => {
        const totalKwh = Number((item.totalWh / 1000).toFixed(2));
        const estElecFen = Math.round((item.totalWh * refElecLi) / 10000);
        return { ...item, totalKwh, estElecFen };
      })
      .sort((a, b) => b.totalWh - a.totalWh);

    const orgOrders = Array.from(orders.values()).filter((o) => o.organizationId === orgId);
    let b2cElecFen = 0;
    let b2cSvcFen = 0;
    let b2cActualFen = 0;
    let b2cRefundFen = 0;
    for (const o of orgOrders) {
      b2cElecFen += o.elecFeeFen;
      b2cSvcFen += o.svcFeeFen;
      b2cActualFen += o.actualFen;
      b2cRefundFen += o.refundFen;
    }

    const wxFeeFen = Math.round((b2cActualFen * cfg.rules.wxFeeRateBp) / 10000);
    const netSvcAfterWxFen = Math.max(0, b2cSvcFen - wxFeeFen);
    const hostShareFen = Math.round((netSvcAfterWxFen * cfg.rules.hostSharePct) / 100);
    const dsunitNetFen = netSvcAfterWxFen - hostShareFen;

    const b2bSettlement = calculateMonthlySiteSettlement({
      chargerCount: Math.max(1, chargerCountParam),
      totalEnergyWh: rfidTotalWh + scanTotalWh + Math.round(simulatedExtraKwh * 1000),
      minFeePerChargerFen: cfg.rules.minFeePerChargerFen,
      unitRateLi: cfg.rules.b2bUnitRateLi,
    });

    return c.json({
      orgId,
      siteName: getSiteName(orgId),
      generatedAt: new Date().toISOString(),
      employeeReport,
      finance: {
        rfidTotalKwh: Number((rfidTotalWh / 1000).toFixed(2)),
        scanTotalKwh: Number((scanTotalWh / 1000).toFixed(2)),
        b2cOrderCount: orgOrders.length,
        b2cActualFen,
        b2cElecFen,
        b2cSvcFen,
        b2cRefundFen,
        wxFeeRateBp: cfg.rules.wxFeeRateBp,
        wxFeeFen,
        hostSharePct: cfg.rules.hostSharePct,
        hostShareFen,
        dsunitNetFen,
        b2bSettlement,
      },
    });
  });

  // --- 导出员工分卡用电 CSV ---
  app.get("/api/ops/reports/employees.csv", (c) => {
    const session = getAuthSession(c);
    if (!session) return c.text("Unauthorized", 401);
    const orgId = resolveAuthorizedOrgId(session, c.req.query("orgId"));
    const sessions = repo.listSessions(orgId).filter((s) => s.triggerSource === "rfid");
    const tagMap = new Map(repo.listIdTags(orgId).map((t) => [t.tagId.toUpperCase(), t.label]));

    const agg = new Map<string, { count: number; wh: number; lastAt: string }>();
    for (const s of sessions) {
      const k = s.idTag.toUpperCase();
      const wh = Math.max(0, (s.meterStopWh ?? s.lastMeterWh) - s.meterStartWh);
      const prev = agg.get(k);
      if (prev) {
        prev.count += 1;
        prev.wh += wh;
        if (s.startedAt > prev.lastAt) prev.lastAt = s.startedAt;
      } else {
        agg.set(k, { count: 1, wh, lastAt: s.startedAt });
      }
    }

    const lines = ["\uFEFF卡号,员工姓名/备注,充电次数,累计电量(kWh),最近充电时间"];
    for (const [idTag, v] of agg.entries()) {
      const label = (tagMap.get(idTag) ?? "未命名员工卡").replaceAll(",", " ");
      lines.push(`${idTag},${label},${v.count},${(v.wh / 1000).toFixed(2)},${v.lastAt}`);
    }
    c.header("Content-Type", "text/csv; charset=utf-8");
    c.header("Content-Disposition", `attachment; filename="employees-${orgId}.csv"`);
    return c.body(lines.join("\n"));
  });

  // ==================== 运营总览 API（需登录 + 租户强隔离） ====================
  app.get("/api/ops/overview", (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);

    const orgId = resolveAuthorizedOrgId(session, c.req.query("orgId"));
    const chargerCountParam = Number(c.req.query("chargerCount") ?? 10);
    const simulatedExtraKwh = Number(c.req.query("extraKwh") ?? 0);

    const cfg = getOrgConfig(orgId);
    const rawChargers = repo.listChargers(orgId);
    const sessions = repo.listSessions(orgId);
    const idTags = repo.listIdTags(orgId);

    const activeCpSet = new Set(sessions.filter((s) => !s.stoppedAt).map((s) => s.chargePointId));
    const chargers = rawChargers.map((cp) => {
      const allocatedAmps = chargerAllocatedAmps.get(`${orgId}::${cp.chargePointId}`) ?? 32;
      const isCharging = cp.online && activeCpSet.has(cp.chargePointId);
      return {
        ...cp,
        allocatedAmps,
        livePowerKw: isCharging ? Number(((allocatedAmps * 220) / 1000).toFixed(1)) : 0,
      };
    });

    const activeChargingChargers = chargers.filter((cp) => cp.livePowerKw > 0);
    const estimatedTotalKw = Number(
      activeChargingChargers.reduce((sum, cp) => sum + cp.livePowerKw, 0).toFixed(1)
    );
    const targetAmps = activeChargingChargers[0]?.allocatedAmps ?? 32;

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

    const visibleOrgs =
      session.role === "super_admin"
        ? listOrganizations()
        : [{ id: orgId, name: getSiteName(orgId) }];

    return c.json({
      now: new Date().toISOString(),
      user: {
        username: session.username,
        displayName: session.displayName,
        role: session.role,
        orgId: session.orgId ?? null,
      },
      orgId,
      siteName: getSiteName(orgId),
      organizations: visibleOrgs,
      currentSlot: currentRule,
      tariffMeta: {
        version: cfg.tariff.version,
        name: cfg.tariff.name,
        updatedAt: cfg.updatedAt,
      },
      rules: cfg.rules,
      loadBalance: {
        enabled: cfg.rules.loadBalanceEnabled,
        siteMaxPowerKw: cfg.rules.siteMaxPowerKw,
        activeChargerCount: activeChargingChargers.length,
        targetAmpsPerCharger: targetAmps,
        estimatedTotalKw,
        throttled: cfg.rules.loadBalanceEnabled && activeChargingChargers.length > 0 && targetAmps < 32,
      },
      chargers,
      sessions: sessions.slice(0, 20),
      orders: orgOrders,
      refunds: orgRefunds,
      idTags,
      unrecognizedSwipes: Array.from(unrecognizedMap.values()),
      settlement,
    });
  });

  // --- 微信 JSAPI 扫码预付启动（公开给车主 H5 与已登录后台共用） ---
  app.post("/api/ops/pay/prepay", async (c) => {
    const body = (await c.req.json()) as {
      organizationId?: string;
      chargePointId: string;
      connectorId?: number;
      prepaidYuan: number;
    };

    const session = getAuthSession(c);
    const organizationId = session
      ? resolveAuthorizedOrgId(session, body.organizationId)
      : body.organizationId ?? "default-org";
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

  // --- 手动结束充电（公开给车主 H5 与后台共用） ---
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

  // --- 幽灵订单 / 会话强结（需登录） ---
  app.post("/api/ops/pay/force-close", async (c) => {
    const auth = getAuthSession(c);
    if (!auth) return c.json({ ok: false, error: "Unauthorized" }, 401);

    const body = (await c.req.json()) as { outTradeNo?: string; transactionId?: number };
    const nowIso = new Date().toISOString();

    let order = body.outTradeNo ? orders.get(body.outTradeNo) : undefined;
    const txId = body.transactionId ?? order?.ocppTransactionId;

    if (!order && txId !== undefined) {
      const mappedNo = txToOrderNo.get(txId);
      if (mappedNo) order = orders.get(mappedNo);
    }

    let affectedOrgId: string | undefined;

    if (txId !== undefined) {
      const session = repo.getSessionByTransactionId(txId);
      if (session && !session.stoppedAt) {
        if (auth.role === "tenant_admin" && auth.orgId && session.organizationId !== auth.orgId) {
          return c.json({ ok: false, error: "Forbidden" }, 403);
        }
        affectedOrgId = session.organizationId;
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
      if (auth.role === "tenant_admin" && auth.orgId && order.organizationId !== auth.orgId) {
        return c.json({ ok: false, error: "Forbidden" }, 403);
      }
      affectedOrgId = affectedOrgId ?? order.organizationId;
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

    if (affectedOrgId) {
      void rebalanceSiteLoad(affectedOrgId);
    }

    return c.json({ ok: true, order, transactionId: txId });
  });

  // --- 零成本 RFID 录入/认领（需登录） ---
  app.post("/api/ops/rfid/add", async (c) => {
    const auth = getAuthSession(c);
    if (!auth) return c.json({ ok: false, error: "Unauthorized" }, 401);

    const body = (await c.req.json()) as {
      organizationId?: string;
      rawTag: string;
      label: string;
    };
    const orgId = resolveAuthorizedOrgId(auth, body.organizationId);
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