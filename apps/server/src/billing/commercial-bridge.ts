import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Context, Hono } from "hono";
import type { EventBus } from "@dsunit/ocpp-core";
import type { LocalAuthResolver } from "../engine/auth-power.js";
import type { OcppGateway } from "../gateway/ocpp-gateway.js";
import type {
  CardBillingMode,
  PersistentDataTable,
  StorageRepository,
} from "../storage/types.js";
import type { LabRepository } from "../storage/lab-types.js";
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
import {
  AuthSessionStore,
  getCookieValue,
  SESSION_COOKIE_NAME,
  type AuthSession,
  type UserRole,
} from "../api/auth-session.js";
import { mountWorkOrderRoutes } from "../api/work-orders.js";
import { hasWebBuild, readWebIndex } from "../web-frontend.js";
import { stopReasonLabel } from "../utils/stop-reason.js";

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
  driverToken?: string;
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
  stopReasonLabel?: string;
  startFailed?: boolean;
  startFailureReason?: string;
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
  siteMaxPowerKw: number;
  loadBalanceEnabled: boolean;
  wxFeeRateBp: number;
  hostSharePct: number;
}

export interface ProvisionedCharger {
  organizationId: string;
  chargePointId: string;
  spotLabel: string;
  model: string;
  ratedKw: number;
  accessSecret: string;
  createdAt: string;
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
  estimatedCost?: number;
}

interface ActiveCardSessionTracker {
  organizationId: string;
  chargePointId: string;
  tagId: string;
  tariffSnapshot: TariffSnapshot;
  lastActualFen: number;
  autoStopTriggered: boolean;
  settled: boolean;
}

interface OpsUserAccount {
  accountId?: string;
  username: string;
  password: string;
  displayName: string;
  role: UserRole;
  orgId?: string;
  active?: boolean;
}

interface PersistedStoreData {
  byOrg: Map<string, PersistedCommercialConfig>;
  customOrgs: Array<{ id: string; name: string }>;
  customAccounts: OpsUserAccount[];
  provisionedChargers: ProvisionedCharger[];
  disabledUsernames: string[];
  disabledOrgIds: string[];
  replacedBuiltinUsernames: string[];
}

const PRESET_ORGS: Array<{ id: string; name: string }> = [
  { id: "default-org", name: "梅州东山优能 · 试点1号场" },
  { id: "meizhou-gov-01", name: "梅州某单位内部车棚 (B2B托管)" },
  { id: "meizhou-hotel-01", name: "梅州客天下酒店停车场 (B2C自营)" },
];

const DRIVER_COOKIE_NAME = "dsunit_drv";
const PASSWORD_HASH_PREFIX = "scrypt:";

function hashPassword(plain: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(plain, salt, 32).toString("hex");
  return `${PASSWORD_HASH_PREFIX}${salt}:${derived}`;
}

function verifyPassword(plain: string, stored: string): boolean {
  if (!plain || !stored) return false;
  if (stored.startsWith(PASSWORD_HASH_PREFIX)) {
    const rest = stored.slice(PASSWORD_HASH_PREFIX.length);
    const sep = rest.indexOf(":");
    if (sep < 0) return false;
    const salt = rest.slice(0, sep);
    const expectedHex = rest.slice(sep + 1);
    const derived = scryptSync(plain, salt, 32);
    const expected = Buffer.from(expectedHex, "hex");
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  }
  const a = Buffer.from(plain, "utf-8");
  const b = Buffer.from(stored, "utf-8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function safeTokenEqual(provided: string | undefined, expected: string | undefined): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, "utf-8");
  const b = Buffer.from(expected, "utf-8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function sanitizePublicOrder(order: PaymentOrderState): Omit<PaymentOrderState, "driverToken" | "openid"> {
  const { driverToken: _token, openid: _openid, ...rest } = order;
  return rest;
}

function isHttpsRequest(c: Context): boolean {
  const forwarded = c.req.header("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (forwarded === "https") return true;
  return c.req.url.startsWith("https:");
}

function formatCookie(c: Context, name: string, value: string, maxAgeSec: number): string {
  const secure = isHttpsRequest(c) ? "; Secure" : "";
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`;
}

const DEMO_ACCOUNTS: OpsUserAccount[] = [
  {
    username: "admin",
    password: hashPassword(process.env.ADMIN_PASSWORD ?? "dsunit2026"),
    displayName: "东山优能 · 总控管理员",
    role: "super_admin",
  },
  {
    username: "pilot_mz",
    password: hashPassword(process.env.PILOT_PASSWORD ?? "123456"),
    displayName: "试点1号场 · 场站管理员",
    role: "tenant_admin",
    orgId: "default-org",
  },
  {
    username: "gov_mz",
    password: hashPassword(process.env.GOV_PASSWORD ?? "123456"),
    displayName: "梅州某单位 · 行政主管",
    role: "tenant_admin",
    orgId: "meizhou-gov-01",
  },
  {
    username: "hotel_mz",
    password: hashPassword(process.env.HOTEL_PASSWORD ?? "123456"),
    displayName: "客天下酒店 · 业主管理员",
    role: "tenant_admin",
    orgId: "meizhou-hotel-01",
  },
  {
    accountId: "PT-001",
    username: "partner_mz",
    password: hashPassword(process.env.PARTNER_PASSWORD ?? "123456"),
    displayName: "梅州演示电工",
    role: "partner",
  },
  {
    accountId: "IT-001",
    username: "vendor_demo",
    password: hashPassword(process.env.VENDOR_PASSWORD ?? "vendor2026"),
    displayName: "DSUnit 集成测试演示账号",
    role: "vendor",
  },
];

const CONFIG_FILE = process.env.COMMERCIAL_CONFIG_FILE ?? "./data/dsunit-commercial-config.json";

function normalizeRules(raw?: Partial<CommercialRuleConfig>): CommercialRuleConfig {
  const parsedMaxKw = Number(raw?.siteMaxPowerKw ?? 35);
  return {
    safetyBufferFen: Math.max(0, Math.round(Number(raw?.safetyBufferFen ?? 300))),
    minFeePerChargerFen: Math.max(0, Math.round(Number(raw?.minFeePerChargerFen ?? 5000))),
    b2bUnitRateLi: Math.max(1, Math.round(Number(raw?.b2bUnitRateLi ?? 150))),
    siteMaxPowerKw: Math.max(1.5, Number.isFinite(parsedMaxKw) && parsedMaxKw > 0 ? parsedMaxKw : 35),
    loadBalanceEnabled: raw?.loadBalanceEnabled ?? true,
    wxFeeRateBp: Math.max(0, Math.round(Number(raw?.wxFeeRateBp ?? 60))),
    hostSharePct: Math.min(100, Math.max(0, Number(raw?.hostSharePct ?? 30))),
  };
}

function createDefaultOrgConfig(orgId: string, billingMode?: "b2b" | "b2c"): PersistedCommercialConfig {
  const isB2b = billingMode ? billingMode === "b2b" : orgId.includes("gov");
  return {
    tariff: createMeizhouCommercialTariff(
      isB2b ? 150 : 200,
      isB2b ? "梅州单位内部48时段(B2B托管)" : "梅州工商业48时段(B2C标准)"
    ),
    rules: normalizeRules(),
    updatedAt: new Date().toISOString(),
  };
}

function loadPersistedStore(repo: StorageRepository): PersistedStoreData {
  const byOrg = new Map<string, PersistedCommercialConfig>();
  const customOrgs: Array<{ id: string; name: string }> = [];
  const customAccounts: OpsUserAccount[] = [];
  const provisionedChargers: ProvisionedCharger[] = [];
  const disabledUsernames: string[] = [];
  const disabledOrgIds: string[] = [];
  const replacedBuiltinUsernames: string[] = [];

  try {
    const raw = readFileSync(CONFIG_FILE, "utf-8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;

    if (parsed.byOrg && typeof parsed.byOrg === "object") {
      for (const [orgId, val] of Object.entries(parsed.byOrg as Record<string, PersistedCommercialConfig>)) {
        if (val?.tariff?.slots?.length === 48) {
          byOrg.set(orgId, {
            tariff: val.tariff,
            rules: normalizeRules(val.rules),
            updatedAt: val.updatedAt ?? new Date().toISOString(),
          });
        }
      }
    } else if (parsed.tariff) {
      const legacy = parsed as unknown as PersistedCommercialConfig;
      byOrg.set("default-org", {
        tariff: legacy.tariff,
        rules: normalizeRules(legacy.rules),
        updatedAt: legacy.updatedAt ?? new Date().toISOString(),
      });
    }

    if (Array.isArray(parsed.customOrgs)) {
      for (const item of parsed.customOrgs as Array<{ id?: string; name?: string }>) {
        if (item?.id && item?.name) customOrgs.push({ id: item.id, name: item.name });
      }
    }

    if (Array.isArray(parsed.customAccounts)) {
      for (const acc of parsed.customAccounts as OpsUserAccount[]) {
        if (acc?.username && acc?.password && acc?.displayName) customAccounts.push(acc);
      }
    }

    if (Array.isArray(parsed.provisionedChargers)) {
      for (const cp of parsed.provisionedChargers as ProvisionedCharger[]) {
        if (cp?.organizationId && cp?.chargePointId) provisionedChargers.push(cp);
      }
    }
    if (Array.isArray(parsed.disabledUsernames)) {
      for (const u of parsed.disabledUsernames as unknown[]) {
        if (typeof u === "string" && u.trim()) disabledUsernames.push(u.trim());
      }
    }
    if (Array.isArray(parsed.disabledOrgIds)) {
      for (const id of parsed.disabledOrgIds as unknown[]) {
        if (typeof id === "string" && id.trim()) disabledOrgIds.push(id.trim());
      }
    }
    if (Array.isArray(parsed.replacedBuiltinUsernames)) {
      for (const u of parsed.replacedBuiltinUsernames as unknown[]) {
        if (typeof u === "string" && u.trim()) replacedBuiltinUsernames.push(u.trim());
      }
    }
  } catch {
    // fallback to defaults
  }

  const persistedConfigs = repo.loadPersistentData?.("commercial_configs") ?? [];
  const persistedAccounts = repo.loadPersistentData?.("ops_accounts") ?? [];
  if (persistedConfigs.length > 0 || persistedAccounts.length > 0) {
    byOrg.clear();
    customOrgs.length = 0;
    customAccounts.length = 0;
    provisionedChargers.length = 0;
    disabledUsernames.length = 0;
    disabledOrgIds.length = 0;
    replacedBuiltinUsernames.length = 0;
    for (const { key, value } of persistedConfigs) {
      if (key.startsWith("org:")) {
        const config = value as PersistedCommercialConfig;
        if (config.tariff?.slots?.length === 48) byOrg.set(key.slice(4), config);
      } else if (key === "custom-orgs") {
        const items = (value as { items?: Array<{ id: string; name: string }> }).items;
        if (Array.isArray(items)) customOrgs.push(...items);
      } else if (key === "provisioned-chargers") {
        const items = (value as { items?: ProvisionedCharger[] }).items;
        if (Array.isArray(items)) provisionedChargers.push(...items);
      } else if (key === "disabled-accounts") {
        const items = (value as { items?: string[] }).items;
        if (Array.isArray(items)) disabledUsernames.push(...items);
      } else if (key === "disabled-orgs") {
        const items = (value as { items?: string[] }).items;
        if (Array.isArray(items)) disabledOrgIds.push(...items);
      } else if (key === "replaced-builtin-accounts") {
        const items = (value as { items?: string[] }).items;
        if (Array.isArray(items)) replacedBuiltinUsernames.push(...items);
      }
    }
    for (const { value } of persistedAccounts) {
      const account = value as OpsUserAccount;
      if (account.username && account.password && account.displayName) customAccounts.push(account);
    }
  } else if (repo.upsertPersistentData) {
    savePersistedStore(
      {
        byOrg,
        customOrgs,
        customAccounts,
        provisionedChargers,
        disabledUsernames,
        disabledOrgIds,
        replacedBuiltinUsernames,
      },
      repo
    );
  }

  return {
    byOrg,
    customOrgs,
    customAccounts,
    provisionedChargers,
    disabledUsernames,
    disabledOrgIds,
    replacedBuiltinUsernames,
  };
}

function savePersistedStore(store: PersistedStoreData, repo?: StorageRepository): void {
  if (repo?.upsertPersistentData) {
    for (const [organizationId, value] of store.byOrg) {
      repo.upsertPersistentData("commercial_configs", `org:${organizationId}`, {
        ...value,
        organizationId,
      });
    }
    repo.upsertPersistentData("commercial_configs", "custom-orgs", {
      items: store.customOrgs,
    });
    repo.upsertPersistentData("commercial_configs", "provisioned-chargers", {
      items: store.provisionedChargers,
    });
    repo.upsertPersistentData("commercial_configs", "disabled-accounts", {
      items: store.disabledUsernames,
    });
    repo.upsertPersistentData("commercial_configs", "disabled-orgs", {
      items: store.disabledOrgIds,
    });
    repo.upsertPersistentData("commercial_configs", "replaced-builtin-accounts", {
      items: store.replacedBuiltinUsernames,
    });
    for (const account of store.customAccounts) {
      repo.upsertPersistentData("ops_accounts", account.username, account);
    }
    return;
  }

  try {
    mkdirSync(dirname(CONFIG_FILE), { recursive: true });
    const byOrgObj: Record<string, PersistedCommercialConfig> = {};
    for (const [k, v] of store.byOrg.entries()) byOrgObj[k] = v;
    writeFileSync(
      CONFIG_FILE,
      JSON.stringify(
        {
          byOrg: byOrgObj,
          customOrgs: store.customOrgs,
          customAccounts: store.customAccounts,
          provisionedChargers: store.provisionedChargers,
          disabledUsernames: store.disabledUsernames,
          disabledOrgIds: store.disabledOrgIds,
          replacedBuiltinUsernames: store.replacedBuiltinUsernames,
        },
        null,
        2
      ),
      "utf-8"
    );
  } catch (err) {
    console.error("[CommercialConfig] Failed to persist store:", err);
  }
}

function createPersistentMap<T extends object>(
  repo: StorageRepository,
  table: PersistentDataTable,
  keyOf: (value: T) => string
): Map<string, T> {
  const map = new Map<string, T>();
  const set = map.set.bind(map);
  const save = repo.upsertPersistentData;
  const track = (key: string, value: T): T =>
    new Proxy(value, {
      set(target, property, nextValue) {
        Reflect.set(target, property, nextValue);
        save?.call(repo, table, key, target);
        return true;
      },
    });
  if (save) {
    map.set = (key: string, value: T): Map<string, T> => {
      const tracked = track(key, value);
      set(key, tracked);
      save.call(repo, table, key, tracked);
      return map;
    };
  }
  for (const record of repo.loadPersistentData?.(table) ?? []) {
    if (record.value && typeof record.value === "object") {
      const value = record.value as T;
      set(record.key || keyOf(value), save ? track(record.key || keyOf(value), value) : value);
    }
  }
  return map;
}

export function mountCommercialRoutes(
  app: Hono,
  repo: StorageRepository,
  gateway: OcppGateway,
  eventBus: EventBus,
  authSessions: AuthSessionStore,
  localAuthResolver?: LocalAuthResolver,
  labRepo?: LabRepository
): void {
  const orders = createPersistentMap<PaymentOrderState>(
    repo,
    "payment_orders",
    (order) => order.outTradeNo
  );
  const refunds = createPersistentMap<RefundRecordState>(
    repo,
    "refunds",
    (refund) => refund.outRefundNo
  );
  const txToOrderNo = new Map<number, string>();
  const accumulators = new Map<number, BillingSliceAccumulator>();
  const frozenSessions = new Map<number, FrozenSessionSnapshot>();
  const cardSessions = new Map<number, ActiveCardSessionTracker>();
  const startTimers = new Map<string, NodeJS.Timeout>();
  const stopTimers = new Map<string, NodeJS.Timeout>();
  const chargerAllocatedAmps = new Map<string, number>();

  const store = loadPersistedStore(repo);
  for (const organization of [
    ...PRESET_ORGS,
    ...store.customOrgs,
    ...store.provisionedChargers.map((charger) => ({
      id: charger.organizationId,
      name: charger.organizationId,
    })),
  ]) {
    repo.upsertOrganization?.(organization);
  }
  const savedBillingSessions = new Map(
    (repo.loadPersistentData?.("billing_sessions") ?? []).map(({ key, value }) => [
      Number(key),
      value as {
        accumulator: Omit<BillingSliceAccumulator, "lastSampledAt"> & { lastSampledAt: string };
        cardTracker?: ActiveCardSessionTracker;
      },
    ])
  );

  function persistBillingSession(transactionId: number): void {
    if (!repo.upsertPersistentData) return;
    const accumulator = accumulators.get(transactionId);
    if (!accumulator) return;
    const tracker = cardSessions.get(transactionId);
    repo.upsertPersistentData("billing_sessions", String(transactionId), {
      accumulator: {
        ...accumulator,
        lastSampledAt: accumulator.lastSampledAt.toISOString(),
      },
      ...(tracker ? { cardTracker: tracker } : {}),
    });
  }

  function restoreActiveSessions(): void {
    for (const session of repo.listSessions().filter((item) => !item.stoppedAt)) {
      const order = session.externalRefId ? orders.get(session.externalRefId) : undefined;
      const saved = savedBillingSessions.get(session.transactionId);
      const config = getOrgConfig(session.organizationId);
      const snapshot = order?.tariffSnapshot ?? saved?.cardTracker?.tariffSnapshot ?? config.tariff;
      let accumulator: BillingSliceAccumulator;
      let restoredBreakdown: ReturnType<typeof applyMeterSample> | undefined;
      if (saved) {
        accumulator = {
          ...saved.accumulator,
          lastSampledAt: new Date(saved.accumulator.lastSampledAt),
        };
        if (saved.cardTracker) cardSessions.set(session.transactionId, saved.cardTracker);
      } else {
        accumulator = createAccumulator(session.meterStartWh, new Date(session.startedAt));
        if (session.lastMeterWh > session.meterStartWh) {
          restoredBreakdown = applyMeterSample(
            accumulator,
            snapshot,
            session.lastMeterWh,
            new Date()
          );
        }
      }
      accumulators.set(session.transactionId, accumulator);

      if (!order && !cardSessions.has(session.transactionId) && session.triggerSource === "rfid" && session.idTag) {
        const tag = repo.getIdTag(session.organizationId, session.idTag);
        if (tag) {
          cardSessions.set(session.transactionId, {
            organizationId: session.organizationId,
            chargePointId: session.chargePointId,
            tagId: tag.tagId,
            tariffSnapshot: structuredClone(snapshot),
            lastActualFen:
              saved?.cardTracker?.lastActualFen ?? restoredBreakdown?.totalFen ?? 0,
            autoStopTriggered: false,
            settled: false,
          });
        }
      }

      if (order) {
        order.ocppTransactionId = session.transactionId;
        if (order.status === "STARTING") order.status = "CHARGING";
        order.startedAt ??= session.startedAt;
        txToOrderNo.set(session.transactionId, order.outTradeNo);
        if (!saved && restoredBreakdown) {
          order.totalEnergyWh = accumulator.totalEnergyWh;
          order.elecFeeFen = restoredBreakdown.elecFeeFen;
          order.svcFeeFen = restoredBreakdown.svcFeeFen;
          order.actualFen = restoredBreakdown.totalFen;
        }
        if (order.status === "STOPPING") {
          armStopTimeout(order);
        }
      }
      persistBillingSession(session.transactionId);
    }

    for (const order of orders.values()) {
      if (
        order.ocppTransactionId !== undefined &&
        order.status !== "COMPLETED" &&
        !txToOrderNo.has(order.ocppTransactionId)
      ) {
        txToOrderNo.set(order.ocppTransactionId, order.outTradeNo);
      }

      if ((order.status === "STARTING" || order.status === "PAID") && !order.ocppTransactionId) {
        order.status = "START_FAILED";
        order.startFailed = true;
        order.stopReason = "SERVER_RESTARTED_BEFORE_SESSION_START";
        order.stopReasonLabel = stopReasonLabel(order.stopReason);
        order.startFailureReason = order.stopReasonLabel ?? order.stopReason;
        order.stoppedAt = new Date().toISOString();
        triggerRefund(order, order.prepaidFen, "START_FAILED");
      } else if (order.status === "SETTLING") {
        const { refundFen, writeOffFen } = calculateSettlementRefund(order.prepaidFen, order.actualFen);
        order.writeOffFen = writeOffFen;
        if (refundFen > 0) {
          triggerRefund(order, refundFen, "SETTLEMENT_CHANGE");
        } else {
          order.refundFen = 0;
          order.status = "COMPLETED";
        }
      } else if (
        (order.status === "CHARGING" || order.status === "STOPPING") &&
        !repo.listSessions().some(
          (session) =>
            !session.stoppedAt &&
            (session.externalRefId === order.outTradeNo ||
              session.transactionId === order.ocppTransactionId)
        )
      ) {
        order.status = "STALE_SESSION";
        order.stopReason ??= "ACTIVE_SESSION_NOT_FOUND_AFTER_RESTART";
      }
    }

    for (const refund of refunds.values()) {
      if (refund.status !== "PENDING") continue;
      setTimeout(() => {
        const trackedRefund = refunds.get(refund.outRefundNo);
        if (trackedRefund) {
          trackedRefund.status = "SUCCESS";
          trackedRefund.completedAt = new Date().toISOString();
        }
        const order = orders.get(refund.outTradeNo);
        if (order) order.status = "COMPLETED";
      }, 1200);
    }
  }

  restoreActiveSessions();

  gateway.setAccessSecretResolver((orgId, cpId) => {
    const prov = store.provisionedChargers.find(
      (item) => item.organizationId === orgId && item.chargePointId === cpId
    );
    return prov?.accessSecret;
  });
  gateway.onDisconnect((orgId) => {
    void rebalanceSiteLoad(orgId);
  });
  localAuthResolver?.setSafetyBufferResolver(
    (orgId) => getOrgConfigReadOnly(orgId).rules.safetyBufferFen
  );

  function getAuthSession(c: Context): AuthSession | null {
    return authSessions.getFromCookie(c.req.header("cookie"));
  }

  function resolveAuthorizedOrgId(session: AuthSession, requestedOrgId?: string): string {
    if (session.role === "tenant_admin" && session.orgId) {
      return session.orgId;
    }
    return requestedOrgId || "default-org";
  }

  function getOrgConfigReadOnly(orgId: string): PersistedCommercialConfig {
    return store.byOrg.get(orgId) ?? createDefaultOrgConfig(orgId);
  }

  function getOrgConfig(orgId: string): PersistedCommercialConfig {
    let cfg = store.byOrg.get(orgId);
    if (!cfg) {
      cfg = createDefaultOrgConfig(orgId);
      store.byOrg.set(orgId, cfg);
    }
    return cfg;
  }

  function listOrganizations(): Array<{ id: string; name: string }> {
    const known = new Map<string, string>();
    for (const item of PRESET_ORGS) known.set(item.id, item.name);
    for (const item of store.customOrgs) known.set(item.id, item.name);
    for (const cp of store.provisionedChargers) {
      if (!known.has(cp.organizationId)) {
        known.set(cp.organizationId, `${cp.organizationId} (已登记场站)`);
      }
    }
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

  function getAllAccounts(): OpsUserAccount[] {
    const byUsername = new Map<string, OpsUserAccount>();
    for (const acc of DEMO_ACCOUNTS) {
      if (!store.replacedBuiltinUsernames.includes(acc.username)) {
        byUsername.set(acc.username, acc);
      }
    }
    for (const acc of store.customAccounts) {
      if (acc.accountId) {
        for (const [uname, existing] of byUsername.entries()) {
          if (existing.accountId === acc.accountId && uname !== acc.username) {
            byUsername.delete(uname);
          }
        }
      }
      byUsername.set(acc.username, acc);
    }
    return Array.from(byUsername.values());
  }

  function nextAccountId(role: "partner" | "vendor"): string {
    const prefix = role === "partner" ? "PT-" : "IT-";
    const pattern = role === "partner" ? /^PT-(\d+)$/ : /^IT-(\d+)$/;
    let maxNum = 0;
    for (const acc of getAllAccounts()) {
      const m = acc.accountId ? pattern.exec(acc.accountId) : null;
      if (m?.[1]) {
        maxNum = Math.max(maxNum, Number(m[1]));
      }
    }
    return `${prefix}${String(maxNum + 1).padStart(3, "0")}`;
  }

  function ensureAccountIdsBackfilled(): void {
    let changed = false;
    for (const acc of store.customAccounts) {
      if ((acc.role === "partner" || acc.role === "vendor") && !acc.accountId) {
        acc.accountId = nextAccountId(acc.role);
        changed = true;
      }
    }
    if (changed) {
      savePersistedStore(store, repo);
    }
  }
  ensureAccountIdsBackfilled();

  function upsertCustomAccount(nextAccount: OpsUserAccount, previousUsername?: string): void {
    if (previousUsername && previousUsername !== nextAccount.username) {
      if (
        DEMO_ACCOUNTS.some((a) => a.username === previousUsername) &&
        !store.replacedBuiltinUsernames.includes(previousUsername)
      ) {
        store.replacedBuiltinUsernames.push(previousUsername);
      }
      const oldIdx = store.customAccounts.findIndex((a) => a.username === previousUsername);
      if (oldIdx >= 0) {
        store.customAccounts.splice(oldIdx, 1);
      }
      const disabledIdx = store.disabledUsernames.indexOf(previousUsername);
      if (disabledIdx >= 0) {
        store.disabledUsernames[disabledIdx] = nextAccount.username;
      }
      repo.deletePersistentData?.("ops_accounts", previousUsername);
    }
    const idx = store.customAccounts.findIndex((a) => a.username === nextAccount.username);
    if (idx >= 0) {
      store.customAccounts[idx] = nextAccount;
    } else {
      store.customAccounts.push(nextAccount);
    }
  }

  function formatUsernameConflict(username: string): string | null {
    const existing = getAllAccounts().find((a) => a.username === username);
    if (!existing) return null;
    if (existing.role === "partner") {
      return `登录账号 ${username} 已被占用（安装维护商：${existing.displayName}）`;
    }
    if (existing.role === "vendor") {
      return `登录账号 ${username} 已被占用（集成测试账号：${existing.displayName}）`;
    }
    if (existing.role === "tenant_admin") {
      const siteLabel = existing.orgId ? getSiteName(existing.orgId) : existing.displayName;
      return `登录账号 ${username} 已被占用（场站：${siteLabel}）`;
    }
    return `登录账号 ${username} 已被占用（平台总控管理员：${existing.displayName}）`;
  }

  function isAccountActive(account: OpsUserAccount): boolean {
    if (account.active === false) return false;
    return !store.disabledUsernames.includes(account.username);
  }

  function isOrgActive(orgId: string): boolean {
    return !store.disabledOrgIds.includes(orgId);
  }

  authSessions.setValidator((session) => {
    const account = getAllAccounts().find((a) => a.username === session.username);
    if (!account || !isAccountActive(account)) return false;
    if (session.role === "tenant_admin" && session.orgId && !isOrgActive(session.orgId)) {
      return false;
    }
    return true;
  });

  mountWorkOrderRoutes(
    app,
    repo,
    getAuthSession,
    (username) =>
      getAllAccounts().some(
        (account) =>
          account.username === username &&
          account.role === "partner" &&
          isAccountActive(account)
      ),
    (organizationId, chargePointId) =>
      store.provisionedChargers.some(
        (charger) =>
          charger.organizationId === organizationId &&
          charger.chargePointId === chargePointId
      ),
    (username) =>
      getAllAccounts().find(
        (account) => account.username === username && account.role === "partner"
      )?.displayName
  );

  // --- 结算储值/补贴卡扣款并释放并发锁 ---
  function settlePrepaidCardSession(
    transactionId: number,
    finalActualFen: number,
    stopReasonText: string
  ): void {
    const tracker = cardSessions.get(transactionId);
    if (!tracker || tracker.settled) return;
    tracker.settled = true;

    const tag = repo.getIdTag(tracker.organizationId, tracker.tagId);
    if (tag) {
      const prevBalance = Math.round(Number(tag.balanceFen ?? 0));
      const mode: CardBillingMode = tag.billingMode ?? "postpaid";
      let nextBalance = prevBalance;

      if (mode === "prepaid") {
        const debitFen = Math.max(0, Math.min(prevBalance, Math.round(finalActualFen)));
        nextBalance = Math.max(0, prevBalance - debitFen);
        if (debitFen > 0) {
          repo.appendRfidLedger({
            id: `ldg-${randomUUID()}`,
            organizationId: tracker.organizationId,
            tagId: tag.tagId,
            type: "CONSUME",
            deltaFen: -debitFen,
            balanceAfterFen: nextBalance,
            refTxId: transactionId,
            operator: "system_billing",
            remark: `充电会话 #${transactionId} 扣减 (${stopReasonText})`,
            createdAt: new Date().toISOString(),
          });
        }
      }

      repo.upsertIdTag({
        ...tag,
        balanceFen: nextBalance,
        activeTxId: tag.activeTxId === transactionId ? null : tag.activeTxId ?? null,
      });
    }

    cardSessions.delete(transactionId);
  }

  // --- 动态负载均衡引擎（防跳闸，最低支持 6A / 1.5kW） ---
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

    const trackedOrder = orders.get(order.outTradeNo) ?? order;
    trackedOrder.status = "REFUNDING";
    trackedOrder.refundFen = refundFen;

    const record: RefundRecordState = {
      outRefundNo,
      outTradeNo: trackedOrder.outTradeNo,
      organizationId: trackedOrder.organizationId,
      refundFen,
      reason,
      status: "PENDING",
      createdAt: new Date().toISOString(),
    };
    refunds.set(outRefundNo, record);

    setTimeout(() => {
      const trackedRefund = refunds.get(outRefundNo);
      if (trackedRefund) {
        trackedRefund.status = "SUCCESS";
        trackedRefund.completedAt = new Date().toISOString();
      }
      const currentOrder = orders.get(trackedOrder.outTradeNo);
      if (currentOrder) currentOrder.status = "COMPLETED";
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

  // 1. 监听 session.started：绑定支付订单或储值卡会话 + 触发动态负载均衡
  eventBus.subscribe("session.started", async (evt) => {
    const { transactionId, meterStartWh, externalRefId, connectorId, idTag, triggerSource } = evt.payload;
    const acc = createAccumulator(meterStartWh, new Date(evt.occurredAt));
    accumulators.set(transactionId, acc);

    void rebalanceSiteLoad(evt.organizationId);

    if (triggerSource === "rfid" && idTag) {
      const orgCfg = getOrgConfig(evt.organizationId);
      const tag = repo.getIdTag(evt.organizationId, idTag);
      if (tag) {
        repo.upsertIdTag({
          ...tag,
          activeTxId: transactionId,
        });
      }
      cardSessions.set(transactionId, {
        organizationId: evt.organizationId,
        chargePointId: evt.chargePointId,
        tagId: idTag.toUpperCase(),
        tariffSnapshot: structuredClone(orgCfg.tariff),
        lastActualFen: 0,
        autoStopTriggered: false,
        settled: false,
      });
    }

    if (!externalRefId) {
      persistBillingSession(transactionId);
      return;
    }
    const order = orders.get(externalRefId);
    if (!order) {
      persistBillingSession(transactionId);
      return;
    }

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
      accumulators.delete(transactionId);
      repo.deletePersistentData?.("billing_sessions", String(transactionId));
      return;
    }

    order.ocppTransactionId = transactionId;
    order.status = "CHARGING";
    order.startedAt = evt.occurredAt;
    txToOrderNo.set(transactionId, order.outTradeNo);
    persistBillingSession(transactionId);
    console.info(
      `[PayBridge] Order ${order.outTradeNo} -> CHARGING (org=${evt.organizationId}, tx=${transactionId}, conn=${connectorId})`
    );
  });

  // 2. 监听 session.meter_updated：实时切片计费 + 安全垫自动停机（扫码预付 & 储值卡双支持）
  eventBus.subscribe("session.meter_updated", async (evt) => {
    const { transactionId } = evt.payload;
    if (frozenSessions.has(transactionId)) return;

    const session = repo.getSessionByTransactionId(transactionId);
    const acc = accumulators.get(transactionId);
    if (!acc || !session) return;

    const orgCfg = getOrgConfig(session.organizationId);
    const orderNo = txToOrderNo.get(transactionId);
    const order = orderNo ? orders.get(orderNo) : undefined;
    const cardTracker = cardSessions.get(transactionId);
    const snapshot = order?.tariffSnapshot ?? cardTracker?.tariffSnapshot ?? orgCfg.tariff;

    const breakdown = applyMeterSample(acc, snapshot, session.lastMeterWh, new Date(evt.occurredAt));
    repo.upsertSession({
      ...session,
      estimatedCost: breakdown.totalFen / 100,
    });
    const bufferFen = orgCfg.rules.safetyBufferFen;

    if (order) {
      order.totalEnergyWh = acc.totalEnergyWh;
      order.elecFeeFen = breakdown.elecFeeFen;
      order.svcFeeFen = breakdown.svcFeeFen;
      order.actualFen = breakdown.totalFen;

      if (order.status === "CHARGING" && shouldTriggerLowBalanceStop(order.prepaidFen, breakdown.totalFen, bufferFen)) {
        order.status = "STOPPING";
        order.stopReason = "LOW_BALANCE_AUTO_STOP";
        order.stopReasonLabel = stopReasonLabel(order.stopReason);
        armStopTimeout(order);
        await gateway
          .sendCommand(order.organizationId, order.chargePointId, "RemoteStopTransaction", {
            transactionId,
          })
          .catch((err) => {
            console.error(`[PayBridge] Auto-stop failed for ${order.outTradeNo}:`, err);
            if (order.status === "STOPPING") {
              order.status = "STALE_SESSION";
            }
          });
      }
    } else if (cardTracker) {
      cardTracker.lastActualFen = breakdown.totalFen;
      const tag = repo.getIdTag(session.organizationId, cardTracker.tagId);
      if (
        tag &&
        (tag.billingMode ?? "postpaid") === "prepaid" &&
        !cardTracker.autoStopTriggered &&
        !session.stoppedAt &&
        shouldTriggerLowBalanceStop(Number(tag.balanceFen ?? 0), breakdown.totalFen, bufferFen)
      ) {
        cardTracker.autoStopTriggered = true;
        console.info(
          `[CardBilling] Card ${cardTracker.tagId} hit safety buffer (bal=${tag.balanceFen} fen, used=${breakdown.totalFen} fen). Auto-stopping tx #${transactionId}...`
        );
        await gateway
          .sendCommand(session.organizationId, session.chargePointId, "RemoteStopTransaction", {
            transactionId,
          })
          .catch(() => undefined);
      }
    }
    persistBillingSession(transactionId);
  });

  // 3. 监听 session.stopped：最终核算、卡片原子扣款与释放功率
  eventBus.subscribe("session.stopped", (evt) => {
    const { transactionId, meterStopWh, stopReason } = evt.payload;
    void rebalanceSiteLoad(evt.organizationId);

    const frozen = frozenSessions.get(transactionId);
    const existingSession = repo.getSessionByTransactionId(transactionId);
    if (frozen || existingSession?.stopReason === "FORCE_CLOSED_BY_OPS") {
      if (existingSession && frozen) {
        existingSession.meterStopWh = frozen.meterStopWh;
        existingSession.stoppedAt = frozen.stoppedAt;
        existingSession.stopReason = frozen.stopReason;
        existingSession.stopReasonLabel = stopReasonLabel(frozen.stopReason);
        if (frozen.estimatedCost !== undefined) {
          existingSession.estimatedCost = frozen.estimatedCost;
        }
        repo.upsertSession(existingSession);
      }
      const cardTracker = cardSessions.get(transactionId);
      const finalFen = cardTracker?.lastActualFen ?? 0;
      settlePrepaidCardSession(transactionId, finalFen, frozen?.stopReason ?? "FORCE_CLOSED_BY_OPS");
      accumulators.delete(transactionId);
      repo.deletePersistentData?.("billing_sessions", String(transactionId));
      return;
    }

    const acc = accumulators.get(transactionId);
    const cardTracker = cardSessions.get(transactionId);
    const orderNo = txToOrderNo.get(transactionId);
    const order = orderNo ? orders.get(orderNo) : undefined;
    const finalCost = acc
      ? applyMeterSample(
          acc,
          order?.tariffSnapshot ?? cardTracker?.tariffSnapshot ?? getOrgConfig(evt.organizationId).tariff,
          meterStopWh,
          new Date(evt.occurredAt)
        )
      : undefined;
    const cardFinalFen = finalCost?.totalFen ?? cardTracker?.lastActualFen ?? 0;
    const session = repo.getSessionByTransactionId(transactionId);
    const finalStopReason =
      order?.stopReason ??
      (session?.stopReason === "FORCE_CLOSED_BY_OPS"
        ? session.stopReason
        : undefined) ??
      (cardSessions.get(transactionId)?.autoStopTriggered
        ? "LOW_BALANCE_AUTO_STOP"
        : stopReason ?? "Normal");
    if (session) {
      session.stopReason = finalStopReason;
      session.stopReasonLabel = stopReasonLabel(finalStopReason);
      if (finalCost) session.estimatedCost = finalCost.totalFen / 100;
      repo.upsertSession(session);
    }
    settlePrepaidCardSession(transactionId, cardFinalFen, finalStopReason);

    if (order) {
      const stTimer = stopTimers.get(order.outTradeNo);
      if (stTimer) {
        clearTimeout(stTimer);
        stopTimers.delete(order.outTradeNo);
      }

      if (order.status !== "COMPLETED" && order.status !== "REFUNDING") {
        order.status = "SETTLING";
        order.stoppedAt = evt.occurredAt;
        order.stopReason = finalStopReason;
        order.stopReasonLabel = stopReasonLabel(finalStopReason);

        if (acc && finalCost) {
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
    repo.deletePersistentData?.("billing_sessions", String(transactionId));
  });

  // ==================== 认证路由 ====================
  app.get("/ops/login", (c) => {
    const session = getAuthSession(c);
    if (hasWebBuild()) {
      return c.redirect(session ? (session.role === "partner" ? "/partner" : "/ops") : "/login");
    }
    if (session) return c.redirect("/ops");
    return c.html(renderLoginHtml());
  });

  app.post("/api/ops/auth/login", async (c) => {
    const body = (await c.req.json()) as { username?: string; password?: string };
    const username = (body.username ?? "").trim();
    const password = body.password ?? "";
    const account = getAllAccounts().find(
      (a) => a.username === username && verifyPassword(password, a.password)
    );
    if (!account) {
      return c.json({ ok: false, error: "账号或密码错误，请重新输入" }, 401);
    }
    if (!isAccountActive(account)) {
      return c.json({ ok: false, error: "该账号已被停用，请联系平台管理员" }, 403);
    }
    if (account.role === "tenant_admin" && account.orgId && !isOrgActive(account.orgId)) {
      return c.json({ ok: false, error: "该场站已停用，禁止登录" }, 403);
    }

    const session = authSessions.create({
      username: account.username,
      displayName: account.displayName,
      role: account.role,
      orgId: account.orgId,
    });
    c.header("Set-Cookie", formatCookie(c, SESSION_COOKIE_NAME, session.token, 86_400));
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

  app.get("/api/ops/auth/me", (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    return c.json({
      user: {
        username: session.username,
        displayName: session.displayName,
        role: session.role,
        orgId: session.orgId,
      },
    });
  });

  app.get("/api/ops/auth/session", (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ user: null });
    return c.json({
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
    authSessions.delete(token);
    c.header("Set-Cookie", formatCookie(c, SESSION_COOKIE_NAME, "", 0));
    return c.json({ ok: true });
  });

  app.get("/ops", (c) => {
    const session = getAuthSession(c);
    if (!session) return c.redirect("/ops/login");
    if (hasWebBuild()) return c.html(readWebIndex());
    return c.html(renderOpsDashboardHtml(session.role === "super_admin"));
  });

  // ==================== 新建场站与场站启停管理 API ====================
  app.get("/api/ops/orgs", (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (session.role !== "super_admin") {
      return c.json({ ok: false, error: "仅东山优能总控管理员可查看场站管理列表" }, 403);
    }
    const allAccounts = getAllAccounts();
    const allRepoChargers = repo.listChargers();
    const orgs = listOrganizations().map((org) => {
      const active = isOrgActive(org.id);
      const admins = allAccounts
        .filter((a) => a.role === "tenant_admin" && a.orgId === org.id)
        .map((a) => ({
          username: a.username,
          displayName: a.displayName,
          active: isAccountActive(a),
        }));
      const cpIds = new Set<string>();
      for (const p of store.provisionedChargers) {
        if (p.organizationId === org.id) cpIds.add(p.chargePointId);
      }
      for (const cp of allRepoChargers) {
        if (cp.organizationId === org.id) cpIds.add(cp.chargePointId);
      }
      return {
        id: org.id,
        name: org.name,
        active,
        status: active ? "active" : "disabled",
        admins,
        chargerCount: cpIds.size,
      };
    });
    return c.json({ ok: true, orgs });
  });

  app.patch("/api/ops/orgs/:orgId/status", async (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (session.role !== "super_admin") {
      return c.json({ ok: false, error: "仅东山优能总控管理员可启停场站" }, 403);
    }
    const targetOrgId = c.req.param("orgId").trim();
    const org = listOrganizations().find((o) => o.id === targetOrgId);
    if (!org) {
      return c.json({ ok: false, error: `未找到场站 ${targetOrgId}` }, 404);
    }
    const body = (await c.req.json()) as { active?: boolean; status?: string };
    let nextActive: boolean | undefined;
    if (typeof body.active === "boolean") {
      nextActive = body.active;
    } else if (body.status === "active") {
      nextActive = true;
    } else if (body.status === "disabled") {
      nextActive = false;
    }
    if (typeof nextActive !== "boolean") {
      return c.json({ ok: false, error: "active（布尔值）或 status（active/disabled）必填" }, 400);
    }

    const idx = store.disabledOrgIds.indexOf(targetOrgId);
    if (nextActive && idx >= 0) {
      store.disabledOrgIds.splice(idx, 1);
    } else if (!nextActive && idx < 0) {
      store.disabledOrgIds.push(targetOrgId);
    }
    savePersistedStore(store, repo);
    if (!nextActive) {
      authSessions.revokeByOrgId(targetOrgId, "tenant_admin");
    }

    return c.json({
      ok: true,
      org: {
        id: org.id,
        name: org.name,
        active: nextActive,
        status: nextActive ? "active" : "disabled",
      },
    });
  });

  app.patch("/api/ops/orgs/:orgId", async (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (session.role !== "super_admin") {
      return c.json({ ok: false, error: "仅东山优能总控管理员可修改场站信息" }, 403);
    }
    const targetOrgId = c.req.param("orgId").trim();
    const existingOrg = listOrganizations().find((o) => o.id === targetOrgId);
    if (!existingOrg) {
      return c.json({ ok: false, error: `未找到场站 ${targetOrgId}` }, 404);
    }

    const body = (await c.req.json()) as {
      name?: string;
      adminUsername?: string;
      adminDisplayName?: string;
      newPassword?: string;
      adminPassword?: string;
    };
    const nextName = typeof body.name === "string" ? body.name.trim() : existingOrg.name;
    if (!nextName) {
      return c.json({ ok: false, error: "场站名称不能为空" }, 400);
    }
    const requestedAdminUsername =
      typeof body.adminUsername === "string" ? body.adminUsername.trim() : "";
    const nextAdminDisplayName =
      typeof body.adminDisplayName === "string" ? body.adminDisplayName.trim() : undefined;
    const rawPassword =
      typeof body.newPassword === "string"
        ? body.newPassword
        : typeof body.adminPassword === "string"
          ? body.adminPassword
          : "";
    const nextAdminPassword = rawPassword.trim();
    if (nextAdminPassword && nextAdminPassword.length < 6) {
      return c.json({ ok: false, error: "管理员新密码至少需要 6 位" }, 400);
    }

    const primaryAdmin = getAllAccounts().find(
      (a) => a.role === "tenant_admin" && a.orgId === targetOrgId
    );

    if (!primaryAdmin) {
      // Unbound org: optionally bind a new tenant_admin when adminUsername is supplied
      if (requestedAdminUsername) {
        if (!/^[a-zA-Z0-9_-]{3,40}$/.test(requestedAdminUsername)) {
          return c.json({ ok: false, error: "场站管理员账号仅支持 3-40 位字母、数字、下划线或短横线" }, 400);
        }
        const conflict = formatUsernameConflict(requestedAdminUsername);
        if (conflict) {
          return c.json({ ok: false, error: conflict }, 409);
        }
        if (nextAdminPassword.length < 6) {
          return c.json({ ok: false, error: "为未绑定场站新建管理员时必须提供至少 6 位初始密码" }, 400);
        }
        upsertCustomAccount({
          username: requestedAdminUsername,
          password: hashPassword(nextAdminPassword),
          displayName: nextAdminDisplayName || `${nextName} · 场站管理员`,
          role: "tenant_admin",
          orgId: targetOrgId,
          active: true,
        });
      }
    } else {
      const renameAdmin =
        Boolean(requestedAdminUsername) && requestedAdminUsername !== primaryAdmin.username;
      if (renameAdmin) {
        if (!/^[a-zA-Z0-9_-]{3,40}$/.test(requestedAdminUsername)) {
          return c.json({ ok: false, error: "场站管理员账号仅支持 3-40 位字母、数字、下划线或短横线" }, 400);
        }
        const conflict = formatUsernameConflict(requestedAdminUsername);
        if (conflict) {
          return c.json({ ok: false, error: conflict }, 409);
        }
      }
      if (renameAdmin || nextAdminDisplayName !== undefined || nextAdminPassword) {
        const oldUsername = primaryAdmin.username;
        const updatedAdmin: OpsUserAccount = {
          ...primaryAdmin,
          username: renameAdmin ? requestedAdminUsername : primaryAdmin.username,
          displayName: nextAdminDisplayName || primaryAdmin.displayName,
          password: nextAdminPassword ? hashPassword(nextAdminPassword) : primaryAdmin.password,
        };
        upsertCustomAccount(updatedAdmin, renameAdmin ? oldUsername : undefined);
        if (renameAdmin || nextAdminPassword) {
          authSessions.revokeByUsername(oldUsername);
        }
      }
    }

    const existingCustomIdx = store.customOrgs.findIndex((o) => o.id === targetOrgId);
    if (existingCustomIdx >= 0) {
      store.customOrgs[existingCustomIdx] = { id: targetOrgId, name: nextName };
    } else {
      store.customOrgs.push({ id: targetOrgId, name: nextName });
    }

    savePersistedStore(store, repo);
    const active = isOrgActive(targetOrgId);
    const updatedAdmins = getAllAccounts()
      .filter((a) => a.role === "tenant_admin" && a.orgId === targetOrgId)
      .map((a) => ({
        username: a.username,
        displayName: a.displayName,
        active: isAccountActive(a),
      }));

    return c.json({
      ok: true,
      org: {
        id: targetOrgId,
        name: nextName,
        active,
        status: active ? "active" : "disabled",
        admins: updatedAdmins,
      },
    });
  });

  app.post("/api/ops/orgs", async (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (session.role !== "super_admin") {
      return c.json({ ok: false, error: "仅东山优能总控管理员可新建场站" }, 403);
    }

    const body = (await c.req.json()) as {
      orgId?: string;
      name?: string;
      billingMode?: "b2b" | "b2c";
      adminUsername?: string;
      adminPassword?: string;
    };

    const orgId = (body.orgId ?? "").trim();
    const name = (body.name ?? "").trim();
    if (!/^[a-zA-Z0-9_-]{3,40}$/.test(orgId)) {
      return c.json({ ok: false, error: "场站标识(orgId)仅支持 3-40 位字母、数字、下划线或短横线" }, 400);
    }
    if (!name) {
      return c.json({ ok: false, error: "请填写场站名称" }, 400);
    }
    if (listOrganizations().some((o) => o.id === orgId)) {
      return c.json({ ok: false, error: `场站 ${orgId} 已存在` }, 409);
    }

    const adminUsername = (body.adminUsername ?? "").trim();
    const adminPassword = (body.adminPassword ?? "").trim();
    if (!/^[a-zA-Z0-9_-]{3,40}$/.test(adminUsername)) {
      return c.json({ ok: false, error: "请填写 3-40 位有效的场站管理员账号" }, 400);
    }
    if (adminPassword.length < 6) {
      return c.json({ ok: false, error: "场站管理员初始密码至少需要 6 位" }, 400);
    }
    const adminConflict = formatUsernameConflict(adminUsername);
    if (adminConflict) {
      return c.json({ ok: false, error: adminConflict }, 409);
    }

    store.customAccounts.push({
      username: adminUsername,
      password: hashPassword(adminPassword),
      displayName: `${name} · 甲方管理员`,
      role: "tenant_admin",
      orgId,
    });
    store.customOrgs.push({ id: orgId, name });
    store.byOrg.set(orgId, createDefaultOrgConfig(orgId, body.billingMode));
    savePersistedStore(store, repo);

    return c.json({
      ok: true,
      org: { id: orgId, name },
      createdAccount: { username: adminUsername, password: adminPassword },
    });
  });

  // ==================== 维护商与桩企账号管理 API（仅平台总控） ====================
  app.get("/api/ops/accounts", (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (session.role !== "super_admin") {
      return c.json({ ok: false, error: "仅平台总控管理员可管理服务商与桩企账号" }, 403);
    }
    const roleFilter = c.req.query("role")?.trim();
    const builtinSet = new Set(DEMO_ACCOUNTS.map((a) => a.username));
    const accounts = getAllAccounts()
      .filter((a) => a.role === "partner" || a.role === "vendor")
      .filter((a) => !roleFilter || a.role === roleFilter)
      .map((a) => ({
        accountId: a.accountId ?? "",
        username: a.username,
        displayName: a.displayName,
        role: a.role,
        active: isAccountActive(a),
        builtin: builtinSet.has(a.username),
      }));
    return c.json({ ok: true, accounts });
  });

  app.post("/api/ops/accounts", async (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (session.role !== "super_admin") {
      return c.json({ ok: false, error: "仅平台总控管理员可新建服务商与集成测试账号" }, 403);
    }
    const body = (await c.req.json()) as {
      username?: string;
      displayName?: string;
      role?: string;
      password?: string;
    };
    const username = (body.username ?? "").trim();
    const displayName = (body.displayName ?? "").trim();
    const role = body.role === "partner" || body.role === "vendor" ? body.role : undefined;
    const password = body.password ?? "";

    if (!/^[a-zA-Z0-9_-]{3,40}$/.test(username)) {
      return c.json({ ok: false, error: "用户名仅支持 3-40 位字母、数字、下划线或短横线" }, 400);
    }
    if (!displayName) {
      return c.json({ ok: false, error: "请填写显示名称或机构名称" }, 400);
    }
    if (!role) {
      return c.json({ ok: false, error: "角色仅支持 partner（安装维护商）或 vendor（集成测试账号）" }, 400);
    }
    if (password.length < 6) {
      return c.json({ ok: false, error: "初始密码至少需要 6 位" }, 400);
    }
    const accountConflict = formatUsernameConflict(username);
    if (accountConflict) {
      return c.json({ ok: false, error: accountConflict }, 409);
    }

    const accountId = nextAccountId(role);
    const created: OpsUserAccount = {
      accountId,
      username,
      password: hashPassword(password),
      displayName,
      role,
      active: true,
    };
    store.customAccounts.push(created);
    savePersistedStore(store, repo);
    return c.json(
      {
        ok: true,
        account: {
          accountId: created.accountId,
          username: created.username,
          displayName: created.displayName,
          role: created.role,
          active: true,
          builtin: false,
        },
      },
      201
    );
  });

  app.patch("/api/ops/accounts/:username/status", async (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (session.role !== "super_admin") {
      return c.json({ ok: false, error: "仅平台总控管理员可启停账号" }, 403);
    }
    const targetKey = c.req.param("username").trim();
    const body = (await c.req.json()) as { active?: boolean };
    if (typeof body.active !== "boolean") {
      return c.json({ ok: false, error: "active 必须为布尔值" }, 400);
    }
    const account = getAllAccounts().find(
      (a) =>
        (a.role === "partner" || a.role === "vendor") &&
        (a.username === targetKey || (a.accountId && a.accountId === targetKey))
    );
    if (!account) {
      return c.json({ ok: false, error: "未找到该安装维护商或集成测试账号" }, 404);
    }

    const custom = store.customAccounts.find((a) => a.username === account.username);
    if (custom) {
      custom.active = body.active;
    }
    const idx = store.disabledUsernames.indexOf(account.username);
    if (body.active && idx >= 0) {
      store.disabledUsernames.splice(idx, 1);
    } else if (!body.active && idx < 0) {
      store.disabledUsernames.push(account.username);
    }
    savePersistedStore(store, repo);
    if (!body.active) {
      authSessions.revokeByUsername(account.username);
    }
    return c.json({
      ok: true,
      account: {
        accountId: account.accountId ?? "",
        username: account.username,
        displayName: account.displayName,
        role: account.role,
        active: isAccountActive(account),
      },
    });
  });

  app.patch("/api/ops/accounts/:idOrUsername", async (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (session.role !== "super_admin") {
      return c.json({ ok: false, error: "仅平台总控管理员可修改服务商与集成测试账号" }, 403);
    }
    const targetKey = c.req.param("idOrUsername").trim();
    const account = getAllAccounts().find(
      (a) =>
        (a.role === "partner" || a.role === "vendor") &&
        (a.username === targetKey || (a.accountId && a.accountId === targetKey))
    );
    if (!account) {
      return c.json({ ok: false, error: "未找到该安装维护商或集成测试账号" }, 404);
    }

    const body = (await c.req.json()) as {
      username?: string;
      displayName?: string;
      newPassword?: string;
      password?: string;
    };
    const oldUsername = account.username;
    const requestedUsername =
      typeof body.username === "string" ? body.username.trim() : oldUsername;
    const isRenaming = requestedUsername !== oldUsername;
    if (isRenaming) {
      if (!/^[a-zA-Z0-9_-]{3,40}$/.test(requestedUsername)) {
        return c.json({ ok: false, error: "用户名仅支持 3-40 位字母、数字、下划线或短横线" }, 400);
      }
      const renameConflict = formatUsernameConflict(requestedUsername);
      if (renameConflict) {
        return c.json({ ok: false, error: renameConflict }, 409);
      }
    }

    const nextDisplayName =
      typeof body.displayName === "string" ? body.displayName.trim() : account.displayName;
    if (!nextDisplayName) {
      return c.json({ ok: false, error: "显示名称或机构名称不能为空" }, 400);
    }
    const rawPassword =
      typeof body.newPassword === "string"
        ? body.newPassword
        : typeof body.password === "string"
          ? body.password
          : "";
    const nextPassword = rawPassword.trim();
    if (nextPassword && nextPassword.length < 6) {
      return c.json({ ok: false, error: "新密码至少需要 6 位" }, 400);
    }

    const stableAccountId =
      account.accountId ?? nextAccountId(account.role as "partner" | "vendor");
    const updated: OpsUserAccount = {
      ...account,
      accountId: stableAccountId,
      username: requestedUsername,
      displayName: nextDisplayName,
      password: nextPassword ? hashPassword(nextPassword) : account.password,
    };
    upsertCustomAccount(updated, isRenaming ? oldUsername : undefined);
    savePersistedStore(store, repo);

    // Sync related work orders / lab sessions when renaming or changing partner display name
    if (account.role === "partner" && (isRenaming || nextDisplayName !== account.displayName)) {
      const nowIso = new Date().toISOString();
      for (const wo of repo.listWorkOrders()) {
        if (wo.assigneePartner === oldUsername) {
          repo.upsertWorkOrder({
            ...wo,
            assigneePartner: requestedUsername,
            partnerName: nextDisplayName,
            updatedAt: nowIso,
          });
        }
      }
    }
    if (account.role === "vendor" && isRenaming && labRepo?.renameSessionOwner) {
      await labRepo.renameSessionOwner(oldUsername, requestedUsername);
    }

    if (isRenaming || nextPassword) {
      authSessions.revokeByUsername(oldUsername);
    }

    return c.json({
      ok: true,
      account: {
        accountId: updated.accountId,
        username: updated.username,
        displayName: updated.displayName,
        role: updated.role,
        active: isAccountActive(updated),
      },
    });
  });

  app.post("/api/ops/chargers/register", async (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (session.role !== "super_admin") {
      return c.json({ ok: false, error: "仅平台总控管理员可登记新充电桩" }, 403);
    }

    const body = (await c.req.json()) as {
      orgId?: string;
      chargePointId?: string;
      spotLabel?: string;
      model?: string;
      ratedKw?: number;
    };

    const orgId = resolveAuthorizedOrgId(session, body.orgId);
    if (orgId === "all") {
      return c.json({ ok: false, error: "请选择具体场站后再登记设备" }, 400);
    }
    const chargePointId = (body.chargePointId ?? "").trim();
    if (!/^[a-zA-Z0-9_-]{2,40}$/.test(chargePointId)) {
      return c.json({ ok: false, error: "桩号/SN码仅支持 2-40 位字母、数字、下划线或短横线" }, 400);
    }

    const existingIdx = store.provisionedChargers.findIndex(
      (cp) => cp.organizationId === orgId && cp.chargePointId === chargePointId
    );
    const existing = existingIdx >= 0 ? store.provisionedChargers[existingIdx] : undefined;

    const record: ProvisionedCharger = {
      organizationId: orgId,
      chargePointId,
      spotLabel: (body.spotLabel ?? "").trim() || "未指定车位",
      model: (body.model ?? "").trim() || "DS-AC7K-3C",
      ratedKw: Math.max(3.5, Number(body.ratedKw ?? 7) || 7),
      accessSecret: existing?.accessSecret ?? `ds_${randomBytes(6).toString("hex")}`,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    };

    if (existingIdx >= 0) {
      store.provisionedChargers[existingIdx] = record;
    } else {
      store.provisionedChargers.push(record);
    }
    savePersistedStore(store, repo);

    return c.json({ ok: true, charger: record });
  });

  app.post("/api/ops/chargers/delete", async (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (session.role !== "super_admin") {
      return c.json({ ok: false, error: "仅平台总控管理员可移除设备登记" }, 403);
    }

    const body = (await c.req.json()) as { orgId?: string; chargePointId?: string };
    const orgId = resolveAuthorizedOrgId(session, body.orgId);
    if (orgId === "all") {
      return c.json({ ok: false, error: "必须指定具体场站 ID" }, 400);
    }
    const chargePointId = (body.chargePointId ?? "").trim();

    const idx = store.provisionedChargers.findIndex(
      (cp) => cp.organizationId === orgId && cp.chargePointId === chargePointId
    );
    if (idx >= 0) {
      store.provisionedChargers.splice(idx, 1);
      savePersistedStore(store, repo);
    }
    return c.json({ ok: true });
  });

  // ==================== RFID 卡管理、充值与流水 API ====================
  app.post("/api/ops/rfid/add", async (c) => {
    const auth = getAuthSession(c);
    if (!auth) return c.json({ ok: false, error: "Unauthorized" }, 401);

    const body = (await c.req.json()) as {
      organizationId?: string;
      rawTag: string;
      label: string;
      billingMode?: CardBillingMode;
      initialBalanceYuan?: number;
      active?: boolean;
    };
    const orgId = resolveAuthorizedOrgId(auth, body.organizationId);
    if (orgId === "all") {
      return c.json({ ok: false, error: "请选择具体场站后再操作 RFID 卡片" }, 400);
    }
    const variants = generateRfidVariants(body.rawTag);
    const billingMode: CardBillingMode = body.billingMode === "prepaid" ? "prepaid" : "postpaid";
    const initFen =
      billingMode === "prepaid" ? Math.max(0, Math.round((Number(body.initialBalanceYuan) || 0) * 100)) : 0;

    const existing = repo.getIdTag(orgId, variants.tagRaw);
    const saved = repo.upsertIdTag({
      id: existing?.id ?? `rfid-${Date.now()}`,
      organizationId: orgId,
      tagId: variants.tagRaw,
      label: body.label || existing?.label || `员工卡 (${variants.tagHexBe})`,
      active: body.active ?? true,
      billingMode,
      balanceFen: existing ? existing.balanceFen ?? 0 : initFen,
      activeTxId: existing?.activeTxId ?? null,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    });

    if (!existing && initFen > 0) {
      repo.appendRfidLedger({
        id: `ldg-${randomUUID()}`,
        organizationId: orgId,
        tagId: saved.tagId,
        type: "TOPUP",
        deltaFen: initFen,
        balanceAfterFen: saved.balanceFen ?? initFen,
        operator: auth.username,
        remark: "建卡初始发放额度",
        createdAt: new Date().toISOString(),
      });
    }

    return c.json({ ok: true, saved, variants });
  });

  app.post("/api/ops/rfid/topup", async (c) => {
    const auth = getAuthSession(c);
    if (!auth) return c.json({ ok: false, error: "Unauthorized" }, 401);

    const body = (await c.req.json()) as {
      organizationId?: string;
      tagId: string;
      deltaYuan: number;
      remark?: string;
    };
    const orgId = resolveAuthorizedOrgId(auth, body.organizationId);
    if (orgId === "all") {
      return c.json({ ok: false, error: "请选择具体场站后再执行充值或调账" }, 400);
    }
    const tagId = (body.tagId ?? "").trim().toUpperCase();
    const tag = repo.getIdTag(orgId, tagId);
    if (!tag) {
      return c.json({ ok: false, error: "未找到该 RFID 卡" }, 404);
    }

    const deltaYuan = Number(body.deltaYuan);
    if (!Number.isFinite(deltaYuan) || deltaYuan === 0) {
      return c.json({ ok: false, error: "变动金额必须是非零有效数字" }, 400);
    }
    const deltaFen = Math.round(deltaYuan * 100);
    if (deltaFen === 0) {
      return c.json({ ok: false, error: "最小账变金额为 0.01 元" }, 400);
    }
    const remark = (body.remark ?? "").trim();
    if (deltaFen < 0 && !remark) {
      return c.json({ ok: false, error: "扣款调账必须填写原因备注" }, 400);
    }
    if (deltaFen < 0 && tag.activeTxId !== null && tag.activeTxId !== undefined) {
      return c.json(
        { ok: false, error: "该卡片当前正在充电中，请先结束充电后再进行扣款调账" },
        409
      );
    }

    const prevBalance = Math.round(Number(tag.balanceFen ?? 0));
    const nextBalance = prevBalance + deltaFen;
    if (nextBalance < 0) {
      return c.json({ ok: false, error: "扣减金额超出当前可用余额" }, 400);
    }

    const updated = repo.upsertIdTag({
      ...tag,
      billingMode: "prepaid",
      balanceFen: nextBalance,
    });

    const ledgerEntry = repo.appendRfidLedger({
      id: `ldg-${randomUUID()}`,
      organizationId: orgId,
      tagId: updated.tagId,
      type: deltaFen > 0 ? "TOPUP" : "ADJUSTMENT",
      deltaFen,
      balanceAfterFen: nextBalance,
      operator: auth.username,
      remark: remark || "后台充值/发放补贴",
      createdAt: new Date().toISOString(),
    });

    return c.json({ ok: true, tag: updated, ledger: ledgerEntry });
  });

  app.get("/api/ops/rfid/ledger", (c) => {
    const auth = getAuthSession(c);
    if (!auth) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const orgId = resolveAuthorizedOrgId(auth, c.req.query("orgId"));
    const tagId = c.req.query("tagId");
    const list = repo.listRfidLedger(orgId, tagId, 100);
    return c.json({ ok: true, entries: list });
  });

  // ==================== 公开车主扫码 H5 路由 ====================
  app.get("/m/pay/:cpId", (c) => {
    const cpId = c.req.param("cpId");
    const orgId = c.req.query("orgId") ?? "default-org";
    const prov = store.provisionedChargers.find(
      (p) => p.organizationId === orgId && p.chargePointId === cpId
    );
    const siteDisplay = prov ? `${getSiteName(orgId)} · ${prov.spotLabel}` : getSiteName(orgId);
    const cspNonce = randomBytes(16).toString("base64");
    c.header(
      "Content-Security-Policy",
      [
        "default-src 'self'",
        `script-src 'nonce-${cspNonce}' 'self'`,
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:",
        "connect-src 'self' ws: wss:",
        "object-src 'none'",
        "base-uri 'none'",
        "frame-ancestors 'none'",
        "form-action 'self'",
      ].join("; ")
    );
    return c.html(renderMobilePayHtml({ orgId, siteName: siteDisplay, cpId, cspNonce }));
  });

  app.get("/api/mobile/charger-state", (c) => {
    const orgId = c.req.query("orgId") ?? "default-org";
    const cpId = c.req.query("cpId") ?? "";
    const orderNo = c.req.query("orderNo");
    const driverToken =
      c.req.query("driverToken")?.trim() ??
      getCookieValue(c.req.header("cookie"), DRIVER_COOKIE_NAME);
    const opsSession = getAuthSession(c);
    const opsCanViewOrg =
      opsSession?.role === "super_admin" ||
      (opsSession?.role === "tenant_admin" && opsSession.orgId === orgId);

    const charger = repo.getCharger(orgId, cpId);
    const cfg = getOrgConfigReadOnly(orgId);
    const nowSlot = getSlotIndex(new Date(), cfg.tariff.timezoneOffsetMinutes);
    const currentSlot = cfg.tariff.slots[nowSlot];

    const chargerActiveOrders = Array.from(orders.values())
      .reverse()
      .filter(
        (o) =>
          o.organizationId === orgId &&
          o.chargePointId === cpId &&
          (o.status === "STARTING" ||
            o.status === "CHARGING" ||
            o.status === "STOPPING" ||
            o.status === "REFUNDING")
      );
    const hasActiveSession = repo
      .listSessions(orgId)
      .some((s) => s.chargePointId === cpId && !s.stoppedAt);

    let activeOrder: PaymentOrderState | undefined;
    if (orderNo) {
      const candidate = orders.get(orderNo);
      if (
        candidate &&
        candidate.organizationId === orgId &&
        candidate.chargePointId === cpId &&
        (opsCanViewOrg || safeTokenEqual(driverToken, candidate.driverToken))
      ) {
        activeOrder = candidate;
      }
    } else if (driverToken) {
      activeOrder = chargerActiveOrders.find((o) =>
        safeTokenEqual(driverToken, o.driverToken)
      );
    }

    return c.json({
      orgId,
      siteName: getSiteName(orgId),
      charger,
      busy: chargerActiveOrders.length > 0 || hasActiveSession,
      currentSlot,
      tariffVersion: cfg.tariff.version,
      safetyBufferFen: cfg.rules.safetyBufferFen,
      activeOrder: activeOrder ? sanitizePublicOrder(activeOrder) : null,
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
    if (orgId === "all") {
      return c.json({ ok: false, error: "请选择具体场站后再保存电价策略" }, 400);
    }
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

    store.byOrg.set(orgId, nextCfg);
    savePersistedStore(store, repo);
    await rebalanceSiteLoad(orgId);

    return c.json({ ok: true, config: nextCfg });
  });

  app.post("/api/ops/load-balance", async (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = (await c.req.json()) as {
      orgId?: string;
      siteMaxPowerKw?: number;
      loadBalanceEnabled?: boolean;
    };
    const orgId = resolveAuthorizedOrgId(session, body.orgId);
    if (orgId === "all") {
      return c.json({ ok: false, error: "请切换至具体场站后再调整负载均衡参数" }, 400);
    }
    const cfg = getOrgConfig(orgId);
    cfg.rules = normalizeRules({
      ...cfg.rules,
      siteMaxPowerKw: body.siteMaxPowerKw ?? cfg.rules.siteMaxPowerKw,
      loadBalanceEnabled: body.loadBalanceEnabled ?? cfg.rules.loadBalanceEnabled,
    });
    cfg.updatedAt = new Date().toISOString();
    savePersistedStore(store, repo);
    const state = await rebalanceSiteLoad(orgId);
    return c.json({ ok: true, loadBalance: state });
  });

  app.post("/api/ops/charger/unlock", async (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = (await c.req.json()) as { orgId?: string; chargePointId: string; connectorId?: number };
    const orgId = resolveAuthorizedOrgId(session, body.orgId);
    if (orgId === "all") return c.json({ ok: false, error: "Valid orgId is required" }, 400);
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
    if (orgId === "all") return c.json({ ok: false, error: "Valid orgId is required" }, 400);
    try {
      const response = await gateway.sendCommand(orgId, body.chargePointId, "Reset", { type: "Soft" });
      return c.json({ ok: true, response });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : "Reset failed" }, 400);
    }
  });

  app.post("/api/ops/charger/availability", async (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (session.role !== "super_admin" && session.role !== "tenant_admin") {
      return c.json({ ok: false, error: "Forbidden" }, 403);
    }
    const body = (await c.req.json()) as {
      orgId?: string;
      chargePointId?: string;
      type?: string;
    };
    const orgId = resolveAuthorizedOrgId(session, body.orgId);
    if (orgId === "all") {
      return c.json({ ok: false, error: "必须指定具体场站 ID（orgId）" }, 400);
    }
    const chargePointId = (body.chargePointId ?? "").trim();
    if (!chargePointId) {
      return c.json({ ok: false, error: "chargePointId is required" }, 400);
    }
    const type = body.type === "Inoperative" || body.type === "Operative" ? body.type : undefined;
    if (!type) {
      return c.json({ ok: false, error: "type 必须为 Inoperative 或 Operative" }, 400);
    }
    try {
      const response = await gateway.sendCommand(orgId, chargePointId, "ChangeAvailability", {
        connectorId: 0,
        type,
      });
      const status = String(response?.status ?? "Unknown");
      return c.json({ ok: true, status, type, response });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : "ChangeAvailability failed" },
        400
      );
    }
  });

  app.post("/api/ops/charger/remote-start", async (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (session.role !== "super_admin") {
      return c.json({ ok: false, error: "仅平台总控管理员可执行测试远程启动" }, 403);
    }
    const body = (await c.req.json()) as { orgId?: string; chargePointId?: string; connectorId?: number };
    const orgId = (body.orgId ?? "").trim();
    const chargePointId = (body.chargePointId ?? "").trim();
    if (!orgId || orgId === "all") {
      return c.json({ ok: false, error: "必须提供具体的场站租户 ID（orgId）" }, 400);
    }
    if (!chargePointId) {
      return c.json({ ok: false, error: "chargePointId is required" }, 400);
    }
    const charger = repo.getCharger(orgId, chargePointId);
    if (!charger || !charger.online) {
      return c.json({ ok: false, status: "Offline", error: "充电桩当前离线，无法下发测试远程启动" }, 409);
    }
    const activeSession = repo
      .listSessions(orgId)
      .find((item) => item.chargePointId === chargePointId && !item.stoppedAt);
    const connectorCharging = Object.values(charger.connectors ?? {}).some(
      (connector) => connector.status === "Charging"
    );
    if (activeSession || connectorCharging) {
      return c.json({ ok: false, status: "Charging", error: "充电桩当前正在充电中，请先结束当前会话" }, 409);
    }
    const testIdTag = "DSUNIT-ADMIN-TEST";
    const connectorId = Math.max(1, Number(body.connectorId ?? 1) || 1);
    try {
      const response = await gateway.remoteStart({
        organizationId: orgId,
        chargePointId,
        connectorId,
        idTag: testIdTag,
        triggerSource: "cpo_ui",
        externalRefId: `admin-test-${Date.now()}`,
      });
      const status = String(response?.status ?? "Unknown");
      return c.json({
        ok: true,
        status,
        response,
        idTag: testIdTag,
        source: "platform_admin_test",
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Remote start failed";
      const isTimeout = /timeout|timed out/i.test(message);
      return c.json(
        {
          ok: false,
          status: isTimeout ? "Timeout" : "Failed",
          error: isTimeout ? "下发远程启动超时，请检查设备心跳与网络连接" : message,
        },
        isTimeout ? 504 : 400
      );
    }
  });

  app.get("/api/ops/charger/connection-params", (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (session.role !== "super_admin") {
      return c.json({ ok: false, error: "仅平台总控管理员可查看设备连接参数" }, 403);
    }
    const orgId = (c.req.query("orgId") ?? "").trim();
    const chargePointId = (c.req.query("chargePointId") ?? "").trim();
    if (!orgId || orgId === "all") {
      return c.json({ ok: false, error: "必须提供具体的场站租户 ID（orgId）" }, 400);
    }
    if (!chargePointId) {
      return c.json({ ok: false, error: "chargePointId is required" }, 400);
    }
    const live = repo.getCharger(orgId, chargePointId);
    const prov = store.provisionedChargers.find(
      (item) => item.organizationId === orgId && item.chargePointId === chargePointId
    );
    if (!live && !prov) {
      return c.json({ ok: false, error: "未找到该充电桩" }, 404);
    }
    return c.json({
      ok: true,
      organizationId: orgId,
      siteName: getSiteName(orgId),
      chargePointId,
      spotLabel: prov?.spotLabel ?? "自动发现车位",
      model: prov?.model ?? live?.model ?? "DS-AC7K-3C",
      ratedKw: prov?.ratedKw ?? 7,
      accessSecret: prov?.accessSecret ?? "dev-open-mode",
      ocppPath: `/ocpp/1.6/${encodeURIComponent(orgId)}/${encodeURIComponent(chargePointId)}`,
      payPath: `/m/pay/${encodeURIComponent(chargePointId)}?orgId=${encodeURIComponent(orgId)}`,
    });
  });

  app.post("/api/ops/charger/remote-stop", async (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const body = (await c.req.json()) as { orgId?: string; chargePointId?: string };
    const orgId = resolveAuthorizedOrgId(session, body.orgId);
    if (orgId === "all") return c.json({ ok: false, error: "Valid orgId is required" }, 400);
    const chargePointId = body.chargePointId?.trim();
    if (!chargePointId) return c.json({ ok: false, error: "chargePointId is required" }, 400);
    const activeSession = repo
      .listSessions(orgId)
      .find((item) => item.chargePointId === chargePointId && !item.stoppedAt);
    if (!activeSession) {
      return c.json({ ok: false, error: "No active charging session found" }, 409);
    }
    const previousStopReason = activeSession.stopReason;
    const previousStopReasonLabel = activeSession.stopReasonLabel;
    activeSession.stopReason = "FORCE_CLOSED_BY_OPS";
    activeSession.stopReasonLabel = stopReasonLabel(activeSession.stopReason);
    repo.upsertSession(activeSession);
    const orderNo = txToOrderNo.get(activeSession.transactionId);
    const activeOrder = orderNo ? orders.get(orderNo) : undefined;
    const previousOrderStopReason = activeOrder?.stopReason;
    const previousOrderStopReasonLabel = activeOrder?.stopReasonLabel;
    if (activeOrder) {
      activeOrder.stopReason = "FORCE_CLOSED_BY_OPS";
      activeOrder.stopReasonLabel = stopReasonLabel(activeOrder.stopReason);
    }
    try {
      const response = await gateway.sendCommand(orgId, chargePointId, "RemoteStopTransaction", {
        transactionId: activeSession.transactionId,
      });
      if (response?.status !== "Accepted") {
        const currentSession = repo.getSessionByTransactionId(activeSession.transactionId);
        if (currentSession && !currentSession.stoppedAt) {
          currentSession.stopReason = previousStopReason;
          currentSession.stopReasonLabel = previousStopReasonLabel;
          repo.upsertSession(currentSession);
        }
        if (activeOrder && activeOrder.stopReason === "FORCE_CLOSED_BY_OPS") {
          activeOrder.stopReason = previousOrderStopReason;
          activeOrder.stopReasonLabel = previousOrderStopReasonLabel;
        }
        return c.json(
          {
            ok: false,
            error: `RemoteStopTransaction rejected: ${String(response?.status ?? "Unknown")}`,
            response,
          },
          409
        );
      }
      return c.json({ ok: true, response, transactionId: activeSession.transactionId });
    } catch (error) {
      const currentSession = repo.getSessionByTransactionId(activeSession.transactionId);
      if (currentSession && !currentSession.stoppedAt) {
        currentSession.stopReason = previousStopReason;
        currentSession.stopReasonLabel = previousStopReasonLabel;
        repo.upsertSession(currentSession);
      }
      if (activeOrder && activeOrder.stopReason === "FORCE_CLOSED_BY_OPS") {
        activeOrder.stopReason = previousOrderStopReason;
        activeOrder.stopReasonLabel = previousOrderStopReasonLabel;
      }
      return c.json(
        { ok: false, error: error instanceof Error ? error.message : "Remote stop failed" },
        400
      );
    }
  });

  app.get("/api/ops/reports", (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    const requestedOrg = c.req.query("orgId")?.trim();
    if (requestedOrg === "all" && session.role !== "super_admin") {
      return c.json({ ok: false, error: "仅平台总控管理员可查看全平台分站营收汇总" }, 403);
    }

    if (requestedOrg === "all" && session.role === "super_admin") {
      const organizations = listOrganizations();
      const sites = organizations.map((org) => {
        const siteCfg = getOrgConfig(org.id);
        const siteSessions = repo.listSessions(org.id);
        const siteLiveChargers = repo.listChargers(org.id);
        const siteProvChargers = store.provisionedChargers.filter(
          (item) => item.organizationId === org.id
        );
        const managedCpIds = new Set<string>([
          ...siteLiveChargers.map((item) => item.chargePointId),
          ...siteProvChargers.map((item) => item.chargePointId),
        ]);
        const managedChargerCount = managedCpIds.size;

        let rfidTotalWh = 0;
        let scanTotalWh = 0;
        const now = new Date();
        const offsetMs = siteCfg.tariff.timezoneOffsetMinutes * 60_000;
        const localDate = new Date(now.getTime() + offsetMs);
        const monthStart =
          Date.UTC(localDate.getUTCFullYear(), localDate.getUTCMonth(), 1) - offsetMs;
        let monthlyTotalWh = 0;
        for (const s of siteSessions) {
          const wh = Math.max(0, (s.meterStopWh ?? s.lastMeterWh) - s.meterStartWh);
          if (s.triggerSource === "rfid") rfidTotalWh += wh;
          else scanTotalWh += wh;
          const startedAt = Date.parse(s.startedAt);
          if (startedAt >= monthStart && startedAt <= now.getTime()) {
            monthlyTotalWh += wh;
          }
        }

        const settledStatuses = new Set<OrderStatus>(["COMPLETED", "REFUNDING", "REFUND_FAILED", "SETTLING"]);
        const siteOrders = Array.from(orders.values()).filter(
          (order) =>
            order.organizationId === org.id &&
            !order.startFailed &&
            settledStatuses.has(order.status)
        );
        let b2cElecFen = 0;
        let b2cSvcFen = 0;
        let b2cActualFen = 0;
        let b2cRefundFen = 0;
        for (const order of siteOrders) {
          const collectedFen = Math.max(0, order.prepaidFen - order.refundFen);
          b2cElecFen += order.elecFeeFen;
          b2cSvcFen += order.svcFeeFen;
          b2cActualFen += collectedFen;
          b2cRefundFen += order.refundFen;
        }

        const wxFeeFen = Math.round((b2cActualFen * siteCfg.rules.wxFeeRateBp) / 10000);
        const netSvcAfterWxFen = Math.max(0, b2cSvcFen - wxFeeFen);
        const hostShareFen = Math.round((netSvcAfterWxFen * siteCfg.rules.hostSharePct) / 100);
        const dsunitNetFen = netSvcAfterWxFen - hostShareFen;
        const b2bSettlement = calculateMonthlySiteSettlement({
          chargerCount: Math.max(1, managedChargerCount),
          totalEnergyWh: monthlyTotalWh,
          minFeePerChargerFen: siteCfg.rules.minFeePerChargerFen,
          unitRateLi: siteCfg.rules.b2bUnitRateLi,
        });

        return {
          orgId: org.id,
          siteName: org.name,
          chargerCount: managedChargerCount,
          finance: {
            rfidTotalKwh: Number((rfidTotalWh / 1000).toFixed(2)),
            scanTotalKwh: Number((scanTotalWh / 1000).toFixed(2)),
            b2cOrderCount: siteOrders.length,
            b2cActualFen,
            b2cElecFen,
            b2cSvcFen,
            b2cRefundFen,
            wxFeeRateBp: siteCfg.rules.wxFeeRateBp,
            wxFeeFen,
            hostSharePct: siteCfg.rules.hostSharePct,
            hostShareFen,
            dsunitNetFen,
            b2bSettlement,
          },
        };
      });

      const totals = sites.reduce(
        (acc, site) => {
          acc.chargerCount += site.chargerCount;
          acc.totalKwh = Number(
            (acc.totalKwh + site.finance.rfidTotalKwh + site.finance.scanTotalKwh).toFixed(2)
          );
          acc.b2cOrderCount += site.finance.b2cOrderCount;
          acc.b2cActualFen += site.finance.b2cActualFen;
          acc.b2cSvcFen += site.finance.b2cSvcFen;
          acc.hostShareFen += site.finance.hostShareFen;
          acc.dsunitNetFen += site.finance.dsunitNetFen;
          acc.b2bPayableFen += site.finance.b2bSettlement.payableFen;
          return acc;
        },
        {
          chargerCount: 0,
          totalKwh: 0,
          b2cOrderCount: 0,
          b2cActualFen: 0,
          b2cSvcFen: 0,
          hostShareFen: 0,
          dsunitNetFen: 0,
          b2bPayableFen: 0,
        }
      );

      return c.json({
        orgId: "all",
        siteName: "全部场站（平台总视图）",
        generatedAt: new Date().toISOString(),
        sites,
        totals,
      });
    }

    const orgId = resolveAuthorizedOrgId(session, requestedOrg);
    const chargerCountParam = Number(c.req.query("chargerCount") ?? 10);
    const simulatedExtraKwh = Number(c.req.query("extraKwh") ?? 0);

    const cfg = getOrgConfig(orgId);
    const sessions = repo.listSessions(orgId);
    const idTags = repo.listIdTags(orgId);
    const ledger = repo.listRfidLedger(orgId, undefined, 2000);
    const tagMap = new Map(idTags.map((t) => [t.tagId.toUpperCase(), t]));

    const empMap = new Map<
      string,
      {
        idTag: string;
        label: string;
        billingMode: CardBillingMode;
        currentBalanceFen: number;
        topupFen: number;
        consumedFen: number;
        sessionCount: number;
        totalWh: number;
        lastChargedAt: string;
      }
    >();
    let rfidTotalWh = 0;
    let scanTotalWh = 0;

    for (const s of sessions) {
      const wh = Math.max(0, (s.meterStopWh ?? s.lastMeterWh) - s.meterStartWh);
      if (s.triggerSource === "rfid") {
        rfidTotalWh += wh;
        const key = s.idTag.toUpperCase();
        const tRec = tagMap.get(key);
        const cur = empMap.get(key);
        if (cur) {
          cur.sessionCount += 1;
          cur.totalWh += wh;
          if (s.startedAt > cur.lastChargedAt) cur.lastChargedAt = s.startedAt;
        } else {
          empMap.set(key, {
            idTag: key,
            label: tRec?.label ?? "未命名员工卡",
            billingMode: tRec?.billingMode ?? "postpaid",
            currentBalanceFen: Math.round(Number(tRec?.balanceFen ?? 0)),
            topupFen: 0,
            consumedFen: 0,
            sessionCount: 1,
            totalWh: wh,
            lastChargedAt: s.startedAt,
          });
        }
      } else {
        scanTotalWh += wh;
      }
    }

    for (const entry of ledger) {
      const key = entry.tagId.toUpperCase();
      const tRec = tagMap.get(key);
      let item = empMap.get(key);
      if (!item) {
        item = {
          idTag: key,
          label: tRec?.label ?? "未命名员工卡",
          billingMode: tRec?.billingMode ?? "prepaid",
          currentBalanceFen: Math.round(Number(tRec?.balanceFen ?? 0)),
          topupFen: 0,
          consumedFen: 0,
          sessionCount: 0,
          totalWh: 0,
          lastChargedAt: entry.createdAt,
        };
        empMap.set(key, item);
      }
      if (entry.deltaFen > 0) {
        item.topupFen += entry.deltaFen;
      } else if (entry.deltaFen < 0) {
        item.consumedFen += Math.abs(entry.deltaFen);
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

    const settledOrderStatuses = new Set<OrderStatus>(["COMPLETED", "REFUNDING", "REFUND_FAILED", "SETTLING"]);
    const orgOrders = Array.from(orders.values()).filter(
      (o) => o.organizationId === orgId && !o.startFailed && settledOrderStatuses.has(o.status)
    );
    let b2cElecFen = 0;
    let b2cSvcFen = 0;
    let b2cActualFen = 0;
    let b2cRefundFen = 0;
    for (const o of orgOrders) {
      const collectedFen = Math.max(0, o.prepaidFen - o.refundFen);
      b2cElecFen += o.elecFeeFen;
      b2cSvcFen += o.svcFeeFen;
      b2cActualFen += collectedFen;
      b2cRefundFen += o.refundFen;
    }

    const reportNow = new Date();
    const reportOffsetMs = cfg.tariff.timezoneOffsetMinutes * 60_000;
    const reportLocalDate = new Date(reportNow.getTime() + reportOffsetMs);
    const reportMonthStart =
      Date.UTC(reportLocalDate.getUTCFullYear(), reportLocalDate.getUTCMonth(), 1) - reportOffsetMs;
    const monthlySessionsWh = sessions
      .filter((s) => {
        const startedAt = Date.parse(s.startedAt);
        return startedAt >= reportMonthStart && startedAt <= reportNow.getTime();
      })
      .reduce(
        (sum, s) => sum + Math.max(0, (s.meterStopWh ?? s.lastMeterWh) - s.meterStartWh),
        0
      );

    const wxFeeFen = Math.round((b2cActualFen * cfg.rules.wxFeeRateBp) / 10000);
    const netSvcAfterWxFen = Math.max(0, b2cSvcFen - wxFeeFen);
    const hostShareFen = Math.round((netSvcAfterWxFen * cfg.rules.hostSharePct) / 100);
    const dsunitNetFen = netSvcAfterWxFen - hostShareFen;

    const b2bSettlement = calculateMonthlySiteSettlement({
      chargerCount: Math.max(1, chargerCountParam),
      totalEnergyWh: monthlySessionsWh + Math.round(simulatedExtraKwh * 1000),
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

  app.get("/api/ops/reports/employees.csv", (c) => {
    const session = getAuthSession(c);
    if (!session) return c.text("Unauthorized", 401);
    const orgId = resolveAuthorizedOrgId(session, c.req.query("orgId"));
    const sessions = repo.listSessions(orgId).filter((s) => s.triggerSource === "rfid");
    const tagMap = new Map(repo.listIdTags(orgId).map((t) => [t.tagId.toUpperCase(), t]));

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

    const lines = ["\uFEFF卡号,员工姓名/备注,计费模式,当前余额(元),充电次数,累计电量(kWh),最近充电时间"];
    for (const [idTag, v] of agg.entries()) {
      const tRec = tagMap.get(idTag);
      const label = (tRec?.label ?? "未命名员工卡").replaceAll(",", " ");
      const mode = (tRec?.billingMode ?? "postpaid") === "prepaid" ? "储值/补贴扣费" : "月结/免费统付";
      const balYuan = ((Number(tRec?.balanceFen ?? 0)) / 100).toFixed(2);
      lines.push(`${idTag},${label},${mode},${balYuan},${v.count},${(v.wh / 1000).toFixed(2)},${v.lastAt}`);
    }
    c.header("Content-Type", "text/csv; charset=utf-8");
    c.header("Content-Disposition", `attachment; filename="employees-${orgId}.csv"`);
    return c.body(lines.join("\n"));
  });

  app.get("/api/ops/sessions/export.csv", (c) => {
    const session = getAuthSession(c);
    if (!session) return c.text("Unauthorized", 401);
    const orgId = resolveAuthorizedOrgId(session, c.req.query("orgId"));
    const csvCell = (value: string | number) =>
      `"${String(value).replaceAll('"', '""')}"`;
    const header = [
      "transaction_id",
      "organization_id",
      "charge_point_id",
      "connector_id",
      "id_tag",
      "trigger_source",
      "meter_start_wh",
      "meter_stop_wh",
      "energy_kwh",
      "started_at",
      "stopped_at",
      "stop_reason",
    ];
    const rows = repo.listSessions(orgId).map((chargingSession) => {
      const stopWh = chargingSession.meterStopWh ?? chargingSession.lastMeterWh;
      return [
        chargingSession.transactionId,
        chargingSession.organizationId,
        chargingSession.chargePointId,
        chargingSession.connectorId,
        chargingSession.idTag,
        chargingSession.triggerSource,
        chargingSession.meterStartWh,
        stopWh,
        ((stopWh - chargingSession.meterStartWh) / 1000).toFixed(3),
        chargingSession.startedAt,
        chargingSession.stoppedAt ?? "",
        chargingSession.stopReason ?? "",
      ]
        .map(csvCell)
        .join(",");
    });
    c.header("Content-Type", "text/csv; charset=utf-8");
    c.header("Content-Disposition", `attachment; filename="sessions-${orgId}.csv"`);
    return c.body([header.map(csvCell).join(","), ...rows].join("\n"));
  });

  // ==================== 运营总览 API ====================
  app.get("/api/ops/overview", (c) => {
    const session = getAuthSession(c);
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);

    const requestedOrg = c.req.query("orgId")?.trim();
    if (requestedOrg === "all" && session.role !== "super_admin") {
      return c.json({ ok: false, error: "仅平台总控管理员可访问全平台汇总视图" }, 403);
    }

    const isAllSites = session.role === "super_admin" && requestedOrg === "all";
    const orgId = isAllSites ? "all" : resolveAuthorizedOrgId(session, requestedOrg);
    const chargerCountParam = Number(c.req.query("chargerCount") ?? 10);
    const simulatedExtraKwh = Number(c.req.query("extraKwh") ?? 0);

    const allOrganizations = listOrganizations();
    const orgNameById = new Map(allOrganizations.map((item) => [item.id, item.name]));
    const cfg = getOrgConfig(isAllSites ? "default-org" : orgId);
    const liveChargers = isAllSites ? repo.listChargers() : repo.listChargers(orgId);
    const sessions = isAllSites ? repo.listSessions() : repo.listSessions(orgId);
    const idTags = isAllSites
      ? allOrganizations.flatMap((org) => repo.listIdTags(org.id))
      : repo.listIdTags(orgId);

    const activeCpSet = new Set(
      sessions
        .filter((s) => !s.stoppedAt)
        .map((s) => `${s.organizationId}::${s.chargePointId}`)
    );
    const provList = isAllSites
      ? store.provisionedChargers
      : store.provisionedChargers.filter((p) => p.organizationId === orgId);
    const provMap = new Map(
      provList.map((p) => [`${p.organizationId}::${p.chargePointId}`, p])
    );
    const liveMap = new Map(
      liveChargers.map((cp) => [`${cp.organizationId}::${cp.chargePointId}`, cp])
    );

    const mergedChargers: Array<{
      organizationId: string;
      siteName: string;
      chargePointId: string;
      online: boolean;
      provisionStatus: "ACTIVE" | "PENDING" | "AUTO_DISCOVERED";
      spotLabel: string;
      model: string;
      ratedKw: number;
      accessSecret: string;
      allocatedAmps: number;
      livePowerKw: number;
      connectors: Record<number, { status: string }>;
    }> = [];

    for (const cp of liveChargers) {
      const key = `${cp.organizationId}::${cp.chargePointId}`;
      const prov = provMap.get(key);
      const allocatedAmps = chargerAllocatedAmps.get(key) ?? 32;
      const isCharging = cp.online && activeCpSet.has(key);
      mergedChargers.push({
        organizationId: cp.organizationId,
        siteName: orgNameById.get(cp.organizationId) ?? getSiteName(cp.organizationId),
        chargePointId: cp.chargePointId,
        online: cp.online,
        provisionStatus: prov ? "ACTIVE" : "AUTO_DISCOVERED",
        spotLabel: prov?.spotLabel ?? "自动发现车位",
        model: prov?.model ?? cp.model ?? "DS-AC7K-3C",
        ratedKw: prov?.ratedKw ?? 7,
        accessSecret: prov?.accessSecret ?? "dev-open-mode",
        allocatedAmps,
        livePowerKw: isCharging ? Number(((allocatedAmps * 220) / 1000).toFixed(1)) : 0,
        connectors: cp.connectors ?? { 1: { status: "Unknown" } },
      });
    }

    for (const prov of provList) {
      const key = `${prov.organizationId}::${prov.chargePointId}`;
      if (!liveMap.has(key)) {
        mergedChargers.push({
          organizationId: prov.organizationId,
          siteName: orgNameById.get(prov.organizationId) ?? getSiteName(prov.organizationId),
          chargePointId: prov.chargePointId,
          online: false,
          provisionStatus: "PENDING",
          spotLabel: prov.spotLabel,
          model: prov.model,
          ratedKw: prov.ratedKw,
          accessSecret: prov.accessSecret,
          allocatedAmps: 32,
          livePowerKw: 0,
          connectors: { 1: { status: "Pending" } },
        });
      }
    }

    const activeChargingChargers = mergedChargers.filter((cp) => cp.livePowerKw > 0);
    const estimatedTotalKw = Number(
      activeChargingChargers.reduce((sum, cp) => sum + cp.livePowerKw, 0).toFixed(1)
    );
    const targetAmps = activeChargingChargers[0]?.allocatedAmps ?? 32;

    const knownTagSet = new Set(idTags.map((t) => `${t.organizationId}::${t.tagId.toUpperCase()}`));
    const traces = isAllSites
      ? repo.listTraces(undefined, undefined, 200)
      : repo.listTraces(orgId, undefined, 200);
    const unrecognizedMap = new Map<
      string,
      { organizationId: string; idTag: string; chargePointId: string; lastSeenAt: string; count: number }
    >();
    const inboundAuthTagByMessageId = new Map<string, string>();
    for (const tr of traces) {
      if (
        tr.direction === "inbound" &&
        tr.messageType === "CALL" &&
        (tr.action === "Authorize" || tr.action === "StartTransaction") &&
        tr.payload &&
        typeof tr.payload === "object"
      ) {
        const rawTag = String((tr.payload as Record<string, unknown>).idTag ?? "").toUpperCase();
        if (rawTag) {
          inboundAuthTagByMessageId.set(`${tr.organizationId}::${tr.chargePointId}::${tr.messageId}`, rawTag);
        }
        if (tr.action === "Authorize") {
          const tagKey = `${tr.organizationId}::${rawTag}`;
          if (rawTag && !knownTagSet.has(tagKey)) {
            const existing = unrecognizedMap.get(tagKey);
            if (existing) {
              existing.count += 1;
            } else {
              unrecognizedMap.set(tagKey, {
                organizationId: tr.organizationId,
                idTag: rawTag,
                chargePointId: tr.chargePointId,
                lastSeenAt: tr.timestamp,
                count: 1,
              });
            }
          }
        }
      }
    }

    const authRejectLabels: Record<string, string> = {
      ConcurrentTx: "同卡已在其他充电桩使用（并发冲突）",
      Blocked: "卡片已停用或预付余额不足安全垫",
      Invalid: "未登记或无效 RFID 卡片",
      Expired: "RFID 卡片已过期",
    };
    const failedStartAttempts: Array<{
      id: string;
      organizationId: string;
      chargePointId: string;
      source: "rfid";
      action: "Authorize" | "StartTransaction";
      idTag: string;
      status: string;
      reasonLabel: string;
      occurredAt: string;
    }> = [];
    for (const tr of traces) {
      if (
        tr.direction === "outbound" &&
        tr.messageType === "CALLRESULT" &&
        (tr.action === "Authorize" || tr.action === "StartTransaction") &&
        tr.payload &&
        typeof tr.payload === "object"
      ) {
        const idTagInfo = (tr.payload as { idTagInfo?: { status?: unknown } }).idTagInfo;
        const status = typeof idTagInfo?.status === "string" ? idTagInfo.status : undefined;
        if (!status || status === "Accepted") continue;
        const idTag =
          inboundAuthTagByMessageId.get(`${tr.organizationId}::${tr.chargePointId}::${tr.messageId}`) ??
          "UNKNOWN";
        failedStartAttempts.push({
          id: tr.id,
          organizationId: tr.organizationId,
          chargePointId: tr.chargePointId,
          source: "rfid",
          action: tr.action,
          idTag,
          status,
          reasonLabel: authRejectLabels[status] ?? `刷卡鉴权被拒绝（${status}）`,
          occurredAt: tr.timestamp,
        });
      }
    }
    failedStartAttempts.sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));

    const totalRecordedWh = sessions.reduce(
      (sum, s) => sum + Math.max(0, (s.meterStopWh ?? s.lastMeterWh) - s.meterStartWh),
      0
    );
    const now = new Date();
    const businessOffsetMs = cfg.tariff.timezoneOffsetMinutes * 60_000;
    const businessDate = new Date(now.getTime() + businessOffsetMs);
    const businessMonthStart =
      Date.UTC(businessDate.getUTCFullYear(), businessDate.getUTCMonth(), 1) -
      businessOffsetMs;
    const businessDayStart =
      Math.floor((now.getTime() + businessOffsetMs) / 86_400_000) * 86_400_000 -
      businessOffsetMs;
    const monthSessions = sessions.filter((session) => {
      const startedAt = Date.parse(session.startedAt);
      return startedAt >= businessMonthStart && startedAt <= now.getTime();
    });
    const monthlyKwh = Number(
      (
        monthSessions.reduce(
          (sum, session) =>
            sum + Math.max(0, (session.meterStopWh ?? session.lastMeterWh) - session.meterStartWh),
          0
        ) / 1000
      ).toFixed(2)
    );
    const ordersByTransaction = new Map(
      Array.from(orders.values())
        .filter(
          (order) =>
            (isAllSites || order.organizationId === orgId) &&
            order.ocppTransactionId !== undefined
        )
        .map((order) => [order.ocppTransactionId!, order])
    );
    const monthlyRevenueFen = monthSessions.reduce((sum, session) => {
      const order = ordersByTransaction.get(session.transactionId);
      const sessionRevenueFen = order
        ? order.actualFen
        : Math.round((session.estimatedCost ?? 0) * 100);
      return sum + Math.max(0, sessionRevenueFen);
    }, 0);
    const todaySessions = sessions.filter((s) => {
      const startedAt = Date.parse(s.startedAt);
      return startedAt >= businessDayStart && startedAt <= now.getTime();
    });
    const todayKwh = Number(
      (
        todaySessions.reduce(
          (sum, s) =>
            sum + Math.max(0, (s.meterStopWh ?? s.lastMeterWh) - s.meterStartWh),
          0
        ) / 1000
      ).toFixed(2)
    );
    const faultedChargerCount = mergedChargers.filter((charger) =>
      Object.values(charger.connectors).some((connector) => connector.status === "Faulted")
    ).length;
    const monthSessionsWh = monthSessions.reduce(
      (sum, session) =>
        sum + Math.max(0, (session.meterStopWh ?? session.lastMeterWh) - session.meterStartWh),
      0
    );
    const settlement = calculateMonthlySiteSettlement({
      chargerCount: Math.max(1, chargerCountParam),
      totalEnergyWh: monthSessionsWh + Math.round(simulatedExtraKwh * 1000),
      minFeePerChargerFen: cfg.rules.minFeePerChargerFen,
      unitRateLi: cfg.rules.b2bUnitRateLi,
    });

    const nowSlot = getSlotIndex(new Date(), cfg.tariff.timezoneOffsetMinutes);
    const currentRule = cfg.tariff.slots[nowSlot];

    const orgOrders = Array.from(orders.values())
      .filter((o) => isAllSites || o.organizationId === orgId)
      .reverse();
    const orgRefunds = Array.from(refunds.values())
      .filter((r) => isAllSites || r.organizationId === orgId)
      .reverse();
    const todayRevenueFen = todaySessions.reduce((sum, session) => {
      const order = ordersByTransaction.get(session.transactionId);
      const sessionRevenueFen = order
        ? Math.max(0, order.prepaidFen - order.refundFen)
        : Math.round((session.estimatedCost ?? 0) * 100);
      return sum + Math.max(0, sessionRevenueFen);
    }, 0);

    const visibleOrgs =
      session.role === "super_admin"
        ? allOrganizations.map((org) => ({ ...org, active: isOrgActive(org.id) }))
        : [{ id: orgId, name: getSiteName(orgId), active: isOrgActive(orgId) }];
    const siteMaxPowerKw = isAllSites
      ? allOrganizations.reduce(
          (sum, org) => sum + getOrgConfig(org.id).rules.siteMaxPowerKw,
          0
        )
      : cfg.rules.siteMaxPowerKw;

    return c.json({
      now: new Date().toISOString(),
      user: {
        username: session.username,
        displayName: session.displayName,
        role: session.role,
        orgId: session.orgId ?? null,
      },
      orgId,
      siteName: isAllSites ? "全部场站（平台总视图）" : getSiteName(orgId),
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
        siteMaxPowerKw,
        activeChargerCount: activeChargingChargers.length,
        targetAmpsPerCharger: targetAmps,
        estimatedTotalKw,
        throttled: cfg.rules.loadBalanceEnabled && activeChargingChargers.length > 0 && targetAmps < 32,
      },
      chargers: mergedChargers.map((charger) => ({
        ...charger,
        accessSecret: session.role === "super_admin" ? charger.accessSecret : undefined,
      })),
      sessions: sessions.slice(0, 20),
      orders: orgOrders,
      refunds: orgRefunds,
      idTags,
      unrecognizedSwipes: Array.from(unrecognizedMap.values()),
      failedStartAttempts: failedStartAttempts.slice(0, 50),
      settlement,
      daily: {
        kwh: todayKwh,
        revenueFen: todayRevenueFen,
        faultedChargerCount,
      },
      monthly: {
        kwh: monthlyKwh,
        revenueFen: monthlyRevenueFen,
      },
    });
  });

  // --- 微信 JSAPI 扫码预付启动 ---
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
      : (body.organizationId ?? "default-org").trim();
    const chargePointId = (body.chargePointId ?? "").trim();
    const connectorId = Math.max(1, Number(body.connectorId ?? 1) || 1);
    const prepaidYuan = Number(body.prepaidYuan);
    if (!organizationId || organizationId === "all" || !chargePointId) {
      return c.json({ ok: false, error: "organizationId and chargePointId are required" }, 400);
    }
    if (!Number.isFinite(prepaidYuan) || prepaidYuan <= 0 || prepaidYuan > 500) {
      return c.json({ ok: false, error: "预付金额必须在 0.01 ~ 500 元之间" }, 400);
    }

    const charger = repo.getCharger(organizationId, chargePointId);
    if (!charger || !charger.online) {
      return c.json({ ok: false, error: "充电桩当前离线，暂不可启动" }, 409);
    }
    const conn0Status = charger.connectors?.[0]?.status;
    const conn1Status = charger.connectors?.[connectorId]?.status ?? charger.connectors?.[1]?.status;
    if (conn0Status === "Unavailable" || conn1Status === "Unavailable") {
      return c.json({ ok: false, error: "充电桩当前维护中（不可用），暂不可启动" }, 409);
    }
    if (conn0Status === "Faulted" || conn1Status === "Faulted") {
      return c.json({ ok: false, error: "充电桩当前存在故障，暂不可启动" }, 409);
    }
    const busySession = repo
      .listSessions(organizationId)
      .some((s) => s.chargePointId === chargePointId && s.connectorId === connectorId && !s.stoppedAt);
    const busyOrder = Array.from(orders.values()).some(
      (o) =>
        o.organizationId === organizationId &&
        o.chargePointId === chargePointId &&
        o.connectorId === connectorId &&
        (o.status === "STARTING" || o.status === "CHARGING" || o.status === "STOPPING")
    );
    if (busySession || busyOrder) {
      return c.json({ ok: false, error: "该充电枪口当前占用中，请勿重复启动" }, 409);
    }

    const prepaidFen = Math.round(prepaidYuan * 100);
    const outTradeNo = `DS${Date.now().toString().slice(-8)}${randomBytes(3).toString("hex").toUpperCase()}`;
    const driverToken = randomBytes(24).toString("hex");
    const orgCfg = getOrgConfigReadOnly(organizationId);

    const rawOrder: PaymentOrderState = {
      outTradeNo,
      organizationId,
      chargePointId,
      connectorId,
      openid: `wx_mock_${randomUUID().slice(0, 8)}`,
      driverToken,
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
    orders.set(outTradeNo, rawOrder);
    const order = orders.get(outTradeNo)!;
    c.header("Set-Cookie", formatCookie(c, DRIVER_COOKIE_NAME, driverToken, 86_400));

    try {
      order.status = "STARTING";

      const timer = setTimeout(() => {
        const currentOrder = orders.get(outTradeNo);
        if (currentOrder && currentOrder.status === "STARTING") {
          currentOrder.status = "START_FAILED";
          currentOrder.startFailed = true;
          currentOrder.stopReason = "START_TIMEOUT_45S";
          currentOrder.stopReasonLabel = stopReasonLabel(currentOrder.stopReason);
          currentOrder.startFailureReason = currentOrder.stopReasonLabel ?? currentOrder.stopReason;
          currentOrder.stoppedAt = new Date().toISOString();
          triggerRefund(currentOrder, currentOrder.prepaidFen, "START_FAILED");
        }
      }, 45_000);
      startTimers.set(outTradeNo, timer);

      const remoteRes = await gateway.remoteStart({
        organizationId,
        chargePointId,
        connectorId,
        idTag: `WX_${outTradeNo.slice(-6)}`,
        triggerSource: "payment_kiosk",
        externalRefId: outTradeNo,
      });

      if (remoteRes?.status !== "Accepted") {
        const existingTimer = startTimers.get(outTradeNo);
        if (existingTimer) clearTimeout(existingTimer);
        startTimers.delete(outTradeNo);
        order.status = "START_FAILED";
        order.startFailed = true;
        order.stopReason = `REMOTE_START_${String(remoteRes?.status ?? "REJECTED").toUpperCase()}`;
        order.stopReasonLabel = stopReasonLabel(order.stopReason);
        order.startFailureReason = order.stopReasonLabel ?? order.stopReason;
        order.stoppedAt = new Date().toISOString();
        triggerRefund(order, order.prepaidFen, "START_FAILED");
        return c.json(
          { ok: false, error: order.stopReason, order: sanitizePublicOrder(order), driverToken },
          400
        );
      }

      return c.json({ ok: true, order: sanitizePublicOrder(order), driverToken });
    } catch (err) {
      const timer = startTimers.get(outTradeNo);
      if (timer) clearTimeout(timer);
      startTimers.delete(outTradeNo);
      order.status = "START_FAILED";
      order.startFailed = true;
      order.stopReason = err instanceof Error ? err.message : "Start failed";
      order.stopReasonLabel = stopReasonLabel(order.stopReason);
      order.startFailureReason = order.stopReasonLabel ?? order.stopReason;
      order.stoppedAt = new Date().toISOString();
      triggerRefund(order, order.prepaidFen, "START_FAILED");
      return c.json(
        { ok: false, error: order.stopReason, order: sanitizePublicOrder(order), driverToken },
        400
      );
    }
  });

  app.post("/api/ops/pay/stop", async (c) => {
    const body = (await c.req.json()) as { outTradeNo?: string; driverToken?: string };
    const outTradeNo = (body.outTradeNo ?? "").trim();
    const order = outTradeNo ? orders.get(outTradeNo) : undefined;
    if (!order || !order.ocppTransactionId) {
      return c.json({ ok: false, error: "Order not active" }, 404);
    }

    const opsSession = getAuthSession(c);
    const opsAuthorized =
      opsSession?.role === "super_admin" ||
      (opsSession?.role === "tenant_admin" && opsSession.orgId === order.organizationId);
    const providedDriverToken =
      body.driverToken?.trim() ?? getCookieValue(c.req.header("cookie"), DRIVER_COOKIE_NAME);
    const driverAuthorized = safeTokenEqual(providedDriverToken, order.driverToken);

    if (!opsAuthorized && !driverAuthorized) {
      return c.json({ ok: false, error: "Forbidden: invalid order ownership token" }, 403);
    }

    if (order.status !== "CHARGING") {
      return c.json(
        { ok: false, error: `Order cannot be stopped in status ${order.status}`, order: sanitizePublicOrder(order) },
        409
      );
    }

    order.status = "STOPPING";
    order.stopReason = "USER_MANUAL_STOP";
    order.stopReasonLabel = stopReasonLabel(order.stopReason);
    armStopTimeout(order);

    try {
      const res = await gateway.sendCommand(
        order.organizationId,
        order.chargePointId,
        "RemoteStopTransaction",
        {
          transactionId: order.ocppTransactionId,
        }
      );
      if (res?.status !== "Accepted" && order.status === "STOPPING") {
        const stTimer = stopTimers.get(order.outTradeNo);
        if (stTimer) {
          clearTimeout(stTimer);
          stopTimers.delete(order.outTradeNo);
        }
        order.status = "CHARGING";
        order.stopReason = undefined;
        order.stopReasonLabel = undefined;
        return c.json(
          { ok: false, error: `RemoteStop rejected: ${String(res?.status ?? "Unknown")}`, order: sanitizePublicOrder(order) },
          409
        );
      }
    } catch (err) {
      console.warn(`[PayBridge] RemoteStop failed for ${order.outTradeNo}:`, err);
      if (order.status === "STOPPING") {
        order.status = "STALE_SESSION";
      }
    }
    return c.json({ ok: true, order: sanitizePublicOrder(order) });
  });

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

    const sessionRecord = txId !== undefined ? repo.getSessionByTransactionId(txId) : undefined;
    const cardTrackerForAuth = txId !== undefined ? cardSessions.get(txId) : undefined;
    const targetOrgId =
      sessionRecord?.organizationId ?? order?.organizationId ?? cardTrackerForAuth?.organizationId;
    if (auth.role === "tenant_admin" && (!auth.orgId || (targetOrgId && targetOrgId !== auth.orgId))) {
      return c.json({ ok: false, error: "Forbidden" }, 403);
    }

    let affectedOrgId: string | undefined;

    if (txId !== undefined) {
      if (sessionRecord && !sessionRecord.stoppedAt) {
        affectedOrgId = sessionRecord.organizationId;
        const snapshot: FrozenSessionSnapshot = {
          meterStopWh: sessionRecord.lastMeterWh,
          stoppedAt: nowIso,
          stopReason: "FORCE_CLOSED_BY_OPS",
          estimatedCost: sessionRecord.estimatedCost,
        };
        frozenSessions.set(txId, snapshot);

        sessionRecord.meterStopWh = snapshot.meterStopWh;
        sessionRecord.stoppedAt = snapshot.stoppedAt;
        sessionRecord.stopReason = snapshot.stopReason;
        sessionRecord.stopReasonLabel = stopReasonLabel(snapshot.stopReason);
        repo.upsertSession(sessionRecord);

        void gateway
          .sendCommand(sessionRecord.organizationId, sessionRecord.chargePointId, "RemoteStopTransaction", {
            transactionId: txId,
          })
          .catch(() => undefined);
      }
      const cardTracker = cardSessions.get(txId);
      settlePrepaidCardSession(txId, cardTracker?.lastActualFen ?? 0, "FORCE_CLOSED_BY_OPS");
      accumulators.delete(txId);
      repo.deletePersistentData?.("billing_sessions", String(txId));
    }

    const closeableStatuses = new Set<OrderStatus>(["STARTING", "CHARGING", "STOPPING", "STALE_SESSION", "SETTLING"]);
    if (order && closeableStatuses.has(order.status)) {
      affectedOrgId = affectedOrgId ?? order.organizationId;
      const stTimer = stopTimers.get(order.outTradeNo);
      if (stTimer) {
        clearTimeout(stTimer);
        stopTimers.delete(order.outTradeNo);
      }
      order.stoppedAt = nowIso;
      order.stopReason = "FORCE_CLOSED_BY_OPS";
      order.stopReasonLabel = stopReasonLabel(order.stopReason);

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

    return c.json({ ok: true, order: order ? sanitizePublicOrder(order) : undefined, transactionId: txId });
  });
}