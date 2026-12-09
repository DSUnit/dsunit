import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { User } from "../api/client";
import { apiClient } from "../api/client";
import { connectorFaultReason } from "../utils/charger-fault.js";
import {
  LoadGaugeCard,
  RevenueDonutChart,
  StationHeroBanner,
  TariffStepChart,
} from "../components/ExecutiveCharts";
import {
  Button,
  Card,
  ConfirmDialog,
  FormDialog,
  StatusBadge,
  TableContainer,
  Toast,
  useDialogLightDismissFallback,
} from "../components/ui";

type TariffPeriod = "valley" | "flat" | "peak" | "super_peak";
type WorkOrderStatus =
  | "PENDING"
  | "ASSIGNED"
  | "IN_PROGRESS"
  | "PENDING_REVIEW"
  | "COMPLETED";
type WorkOrderType = "install" | "repair";

interface Organization {
  id: string;
  name: string;
}

interface Charger {
  organizationId: string;
  siteName?: string;
  chargePointId: string;
  online: boolean;
  provisionStatus: "ACTIVE" | "PENDING" | "AUTO_DISCOVERED";
  spotLabel: string;
  model: string;
  ratedKw: number;
  accessSecret?: string;
  allocatedAmps: number;
  livePowerKw: number;
  connectors: Record<string, {
    status: string;
    errorCode?: string;
    info?: string;
    vendorErrorCode?: string;
  }>;
}

interface ChargerConnectionParams {
  organizationId: string;
  siteName: string;
  chargePointId: string;
  spotLabel: string;
  model: string;
  ratedKw: number;
  accessSecret: string;
  ocppPath: string;
  payPath: string;
}

interface ProvisionedCharger {
  organizationId: string;
  chargePointId: string;
  spotLabel: string;
  model: string;
  ratedKw: number;
  accessSecret: string;
  createdAt: string;
}

interface ChargeSession {
  organizationId?: string;
  transactionId: number;
  chargePointId: string;
  connectorId: number;
  idTag: string;
  triggerSource: string;
  meterStartWh: number;
  meterStopWh?: number;
  lastMeterWh: number;
  startedAt: string;
  stoppedAt?: string;
  stopReason?: string;
  stopReasonLabel?: string;
  estimatedCost?: number;
}

interface PaymentOrder {
  outTradeNo: string;
  organizationId?: string;
  chargePointId: string;
  ocppTransactionId?: number;
  status: string;
  prepaidFen: number;
  elecFeeFen: number;
  svcFeeFen: number;
  actualFen: number;
  refundFen: number;
  totalEnergyWh: number;
  createdAt: string;
  stoppedAt?: string;
  stopReason?: string;
  stopReasonLabel?: string;
  startFailed?: boolean;
  startFailureReason?: string;
}

interface RfidCard {
  tagId: string;
  label: string;
  active: boolean;
  billingMode?: "postpaid" | "prepaid";
  balanceFen?: number;
}

interface FailedStartAttempt {
  id: string;
  organizationId: string;
  chargePointId: string;
  source: "rfid";
  action: "Authorize" | "StartTransaction";
  idTag: string;
  status: string;
  reasonLabel: string;
  occurredAt: string;
}

interface Overview {
  orgId: string;
  siteName: string;
  organizations: Organization[];
  chargers: Charger[];
  sessions: ChargeSession[];
  orders: PaymentOrder[];
  idTags: RfidCard[];
  unrecognizedSwipes: Array<{
    organizationId?: string;
    idTag: string;
    chargePointId: string;
    lastSeenAt: string;
    count: number;
  }>;
  failedStartAttempts?: FailedStartAttempt[];
  rules: {
    safetyBufferFen: number;
    minFeePerChargerFen: number;
    b2bUnitRateLi: number;
    siteMaxPowerKw: number;
    loadBalanceEnabled: boolean;
    wxFeeRateBp: number;
    hostSharePct: number;
  };
  loadBalance: {
    enabled: boolean;
    siteMaxPowerKw: number;
    activeChargerCount: number;
    targetAmpsPerCharger: number;
    estimatedTotalKw: number;
    throttled: boolean;
  };
  daily: {
    kwh: number;
    revenueFen: number;
    faultedChargerCount: number;
  };
  monthly: {
    kwh: number;
    revenueFen: number;
  };
}

interface TariffSlot {
  slot: number;
  period: TariffPeriod;
  elecPriceLi: number;
  svcPriceLi: number;
}

interface TariffConfig {
  tariff: {
    version: number;
    name: string;
    slots: TariffSlot[];
    flatFeeFen: number;
  };
  rules: Overview["rules"];
}

interface RfidLedgerEntry {
  id: string;
  tagId: string;
  type: string;
  deltaFen: number;
  balanceAfterFen: number;
  remark: string;
  createdAt: string;
}

interface WorkOrder {
  id: string;
  organizationId: string;
  chargePointId: string;
  chargePointIds?: string[];
  generalFault?: boolean;
  type: WorkOrderType;
  status: WorkOrderStatus;
  title: string;
  description: string;
  assigneePartner?: string;
  partnerName?: string;
  dispatchedAt?: string;
  evidenceNotes?: string;
  evidencePhotos: string[];
  createdAt: string;
  updatedAt: string;
}

interface LabCase {
  action: string;
  status: "NOT_RUN" | "PASSED" | "FAILED";
  detail?: string;
  updatedAt?: string;
}

interface LabReport {
  id: string;
  sessionId: string;
  status: "PENDING_AUDIT" | "APPROVED" | "REJECTED";
  vendor: string;
  model: string;
  firmwareVersion: string;
  submittedAt: string;
  passRate: number;
  passedCount: number;
  totalCount: number;
  cases: LabCase[];
  messages: Array<{
    direction: string;
    messageType: string;
    action: string;
    timestamp: string;
    payloadSummary: string;
  }>;
  integrityHash: string;
  audits: Array<{ reviewer: string; comment: string; status: string; createdAt: string }>;
}

type OpsModule =
  | "overview"
  | "billing"
  | "rfid"
  | "work-orders"
  | "lab-reports"
  | "sites"
  | "partners"
  | "test-accounts";
type Notice = { message: string; tone: "success" | "error" };

const modules: Record<OpsModule, { title: string; description: string }> = {
  overview: {
    title: "总览与设备监控",
    description: "查看场站经营指标、设备连接状态与动态负载配置。",
  },
  billing: {
    title: "订单与计费分账",
    description: "核对充电会话、扫码交易及 B2B/B2C 结算数据。",
  },
  rfid: {
    title: "RFID 卡片与账本",
    description: "管理场站卡片模式、储值额度与账变流水。",
  },
  "work-orders": {
    title: "服务工单管理",
    description: "创建服务任务、派单并验收服务商回传的施工结果。",
  },
  "lab-reports": {
    title: "桩企测评审核",
    description: "核验桩企 OCPP 测试结果、完整性摘要并记录审核意见。",
  },
  sites: {
    title: "场站管理",
    description: "新建场站并绑定场站管理员，统一管理全平台场站启停状态与登录权限。",
  },
  partners: {
    title: "安装维护商",
    description: "新建与启停安装运维服务商（/partner）账号，与工单派单实时联动。",
  },
  "test-accounts": {
    title: "集成测试账号",
    description: "新建与启停集成测试账号（/lab），用于 OCPP 协议接入测试与报告提报。",
  },
};

const periods: Array<{ id: TariffPeriod; label: string }> = [
  { id: "valley", label: "低谷" },
  { id: "flat", label: "平段" },
  { id: "peak", label: "高峰" },
  { id: "super_peak", label: "尖峰" },
];

const workOrderStatuses: Array<{ id: WorkOrderStatus | ""; label: string }> = [
  { id: "", label: "全部状态" },
  { id: "PENDING", label: "待派单" },
  { id: "ASSIGNED", label: "已派单" },
  { id: "IN_PROGRESS", label: "施工中" },
  { id: "PENDING_REVIEW", label: "待验收" },
  { id: "COMPLETED", label: "已完成" },
];

const periodTone: Record<TariffPeriod, string> = {
  valley: "bg-slate-100 text-slate-700",
  flat: "bg-[#EBF2FA] text-[#163A70]",
  peak: "bg-amber-50 text-amber-800",
  super_peak: "bg-red-50 text-red-700",
};

function money(fen: number | undefined): string {
  return `¥${((fen ?? 0) / 100).toFixed(2)}`;
}

function time(value: string | undefined): string {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString("zh-CN", { hour12: false });
}

function kwhForSession(session: ChargeSession): number {
  return Math.max(0, (session.meterStopWh ?? session.lastMeterWh) - session.meterStartWh) / 1000;
}

function chargerFaulted(charger: Charger): boolean {
  return Object.values(charger.connectors).some((connector) => connector.status === "Faulted");
}

function chargerUnavailable(charger: Charger): boolean {
  return (
    charger.connectors["0"]?.status === "Unavailable" ||
    charger.connectors["1"]?.status === "Unavailable"
  );
}

function chargerStatus(charger: Charger, active: boolean): { label: string; tone: string } {
  if (chargerFaulted(charger)) return { label: "故障", tone: "error" };
  if (active) return { label: "充电中", tone: "online" };
  if (!charger.online) {
    return charger.provisionStatus === "PENDING"
      ? { label: "待入网", tone: "pending" }
      : { label: "离线", tone: "offline" };
  }
  if (chargerUnavailable(charger)) return { label: "维护中 / 不可用", tone: "warning" };
  return { label: "在线", tone: "online" };
}

function workOrderStatus(status: WorkOrderStatus): { label: string; tone: string } {
  const labels: Record<WorkOrderStatus, { label: string; tone: string }> = {
    PENDING: { label: "待派单", tone: "pending" },
    ASSIGNED: { label: "已派单", tone: "online" },
    IN_PROGRESS: { label: "施工中", tone: "warning" },
    PENDING_REVIEW: { label: "待验收", tone: "pending" },
    COMPLETED: { label: "已完成", tone: "success" },
  };
  return labels[status];
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
    .join(",")}}`;
}

async function verifyLabReport(report: LabReport): Promise<"valid" | "invalid" | "unavailable"> {
  if (!globalThis.crypto?.subtle) {
    return "unavailable";
  }
  const snapshot = {
    id: report.id,
    sessionId: report.sessionId,
    status: "PENDING_AUDIT",
    vendor: report.vendor,
    model: report.model,
    firmwareVersion: report.firmwareVersion,
    submittedAt: report.submittedAt,
    passRate: report.passRate,
    passedCount: report.passedCount,
    totalCount: report.totalCount,
    cases: report.cases,
    messages: report.messages,
  };
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(stableJson(snapshot))
  );
  const actualHash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
  return actualHash === report.integrityHash ? "valid" : "invalid";
}

export function OpsConsole({ user }: { user: User }) {
  const location = useLocation();
  const navigate = useNavigate();
  const initialOrg = user.orgId ?? (user.role === "super_admin" ? "all" : "default-org");
  const [orgId, setOrgId] = useState(initialOrg);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [overviewError, setOverviewError] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busyKey, setBusyKey] = useState("");
  const requestId = useRef(0);
  const hasLoadedOverview = useRef(false);

  const activeModule = useMemo<OpsModule>(() => {
    const section = location.pathname.replace(/^\/ops\/?/, "").split("/")[0] as OpsModule;
    return section in modules ? section : "overview";
  }, [location.pathname]);

  const isPlatformGlobalModule =
    activeModule === "lab-reports" ||
    activeModule === "sites" ||
    activeModule === "partners" ||
    activeModule === "test-accounts";

  useEffect(() => {
    if (location.pathname === "/ops" || location.pathname === "/ops/") {
      navigate("/ops/overview", { replace: true });
      return;
    }
    if (user.role !== "super_admin" && isPlatformGlobalModule) {
      navigate("/ops/overview", { replace: true });
    }
  }, [isPlatformGlobalModule, location.pathname, navigate, user.role]);

  useEffect(() => {
    if (user.orgId) setOrgId(user.orgId);
  }, [user.orgId]);

  const refreshOverview = useCallback(async () => {
    const currentRequest = ++requestId.current;
    if (!hasLoadedOverview.current) setOverviewLoading(true);
    setOverviewError("");
    try {
      const requestedOrg = user.orgId ?? orgId;
      const next = await apiClient<Overview>(
        `/api/ops/overview?orgId=${encodeURIComponent(requestedOrg)}`
      );
      if (currentRequest !== requestId.current) return;
      setOverview(next);
      hasLoadedOverview.current = true;
      if (user.role === "super_admin") setOrgId(next.orgId);
    } catch (error) {
      if (currentRequest !== requestId.current) return;
      setOverviewError(error instanceof Error ? error.message : "运营数据加载失败");
    } finally {
      if (currentRequest === requestId.current) setOverviewLoading(false);
    }
  }, [orgId, user.orgId, user.role]);

  useEffect(() => {
    void refreshOverview();
    const timer = window.setInterval(() => void refreshOverview(), 10_000);
    return () => {
      window.clearInterval(timer);
      requestId.current += 1;
    };
  }, [refreshOverview]);

  const runMutation = useCallback(
    async (
      key: string,
      action: () => Promise<unknown>,
      successMessage: string,
      refresh = true
    ): Promise<boolean> => {
      setBusyKey(key);
      try {
        await action();
        setNotice({ message: successMessage, tone: "success" });
        if (refresh) await refreshOverview();
        return true;
      } catch (error) {
        setNotice({
          message: error instanceof Error ? error.message : "操作失败，请稍后重试",
          tone: "error",
        });
        return false;
      } finally {
        setBusyKey("");
      }
    },
    [refreshOverview]
  );

  const title = modules[activeModule];
  const scopedOrgId = user.orgId ?? orgId;
  const effectiveSingleOrgId =
    scopedOrgId === "all"
      ? (overview?.organizations[0]?.id ?? "default-org")
      : scopedOrgId;
  const currentOrgName =
    scopedOrgId === "all"
      ? "全部场站（平台总视图）"
      : (overview?.organizations.find((organization) => organization.id === scopedOrgId)?.name ??
        overview?.siteName ??
        scopedOrgId);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            {title.title}
          </h1>
          <p className="mt-1.5 text-sm text-slate-500">{title.description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {user.role === "super_admin" && overview?.organizations.length ? (
            !isPlatformGlobalModule ? (
              <label className="flex items-center gap-2 text-sm text-slate-600">
                  <span className="shrink-0 whitespace-nowrap">当前场站</span>
                  <select
                    className="form-input min-w-56"
                    value={scopedOrgId}
                    onChange={(event) => {
                      setOverviewLoading(true);
                      setOrgId(event.target.value);
                    }}
                    aria-label="选择管理场站"
                  >
                    <option value="all">全部场站（平台总视图）</option>
                    {overview.organizations.map((organization) => (
                      <option key={organization.id} value={organization.id}>
                        {organization.name}
                      </option>
                    ))}
                  </select>
              </label>
            ) : null
          ) : !isPlatformGlobalModule ? (
            <span className="shrink-0 whitespace-nowrap rounded-md border border-[#DCE4F0] bg-white px-3 py-2 text-sm text-slate-600">
              场站：{currentOrgName}
            </span>
          ) : null}
          <Button variant="secondary" onClick={() => void refreshOverview()} disabled={overviewLoading}>
            {overviewLoading ? "加载中…" : "刷新"}
          </Button>
        </div>
      </div>

      {overviewError && (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          运营数据加载失败：{overviewError}
        </div>
      )}

      {activeModule === "overview" && (
        <OverviewModule
          key={scopedOrgId}
          user={user}
          orgId={scopedOrgId}
          overview={overview}
          loading={overviewLoading}
          busyKey={busyKey}
          runMutation={runMutation}
          onNotice={setNotice}
          onRefresh={refreshOverview}
        />
      )}
      {activeModule === "billing" && (
        <BillingModule
          key={scopedOrgId}
          orgId={scopedOrgId}
          overview={overview}
          user={user}
          runMutation={runMutation}
          busyKey={busyKey}
          onSelectOrg={(targetOrgId) => {
            setOverviewLoading(true);
            setOrgId(targetOrgId);
          }}
        />
      )}
      {activeModule === "rfid" && (
        <RfidModule
          key={effectiveSingleOrgId}
          orgId={effectiveSingleOrgId}
          cards={overview?.idTags ?? []}
          loading={overviewLoading}
          runMutation={runMutation}
          busyKey={busyKey}
        />
      )}
      {activeModule === "work-orders" && (
        <WorkOrdersModule
          key={effectiveSingleOrgId}
          orgId={effectiveSingleOrgId}
          user={user}
          chargers={Array.from(
            new Set(
              (overview?.chargers ?? [])
                .filter((charger) => charger.organizationId === effectiveSingleOrgId)
                .map((charger) => charger.chargePointId)
            )
          ).sort((a, b) => a.localeCompare(b))}
          runMutation={runMutation}
          busyKey={busyKey}
        />
      )}
      {activeModule === "lab-reports" && (
        user.role === "super_admin" ? (
          <LabReportsModule runMutation={runMutation} busyKey={busyKey} />
        ) : (
          <Card className="p-6 text-sm text-slate-600">
            当前账号无权查看桩企测评审核。
          </Card>
        )
      )}
      {activeModule === "sites" && (
        user.role === "super_admin" ? (
          <SitesManagementModule
            onNotice={setNotice}
            onOrgChanged={refreshOverview}
          />
        ) : (
          <Card className="p-6 text-sm text-slate-600">
            当前账号无权访问场站管理。
          </Card>
        )
      )}
      {activeModule === "partners" && (
        user.role === "super_admin" ? (
          <ManagedRoleAccountsModule role="partner" onNotice={setNotice} />
        ) : (
          <Card className="p-6 text-sm text-slate-600">
            当前账号无权访问安装维护商管理。
          </Card>
        )
      )}
      {activeModule === "test-accounts" && (
        user.role === "super_admin" ? (
          <ManagedRoleAccountsModule role="vendor" onNotice={setNotice} />
        ) : (
          <Card className="p-6 text-sm text-slate-600">
            当前账号无权访问集成测试账号管理。
          </Card>
        )
      )}

      {notice && (
        <Toast
          message={notice.message}
          tone={notice.tone}
          onDismiss={() => setNotice(null)}
        />
      )}
    </div>
  );
}

function OverviewModule({
  user,
  orgId,
  overview,
  loading,
  busyKey,
  runMutation,
  onNotice,
  onRefresh,
}: {
  user: User;
  orgId: string;
  overview: Overview | null;
  loading: boolean;
  busyKey: string;
  runMutation: (
    key: string,
    action: () => Promise<unknown>,
    successMessage: string,
    refresh?: boolean
  ) => Promise<boolean>;
  onNotice: (notice: Notice) => void;
  onRefresh: () => Promise<void>;
}) {
  const isAllSites = orgId === "all";
  const defaultSingleOrgId = overview?.organizations[0]?.id ?? "default-org";
  const [maxPower, setMaxPower] = useState(35);
  const [balanceEnabled, setBalanceEnabled] = useState(true);
  const [showRegistration, setShowRegistration] = useState(false);
  const [registerOrgId, setRegisterOrgId] = useState(
    isAllSites ? defaultSingleOrgId : orgId
  );
  const [connectionParams, setConnectionParams] = useState<ChargerConnectionParams | null>(null);
  const [remoteStartingKey, setRemoteStartingKey] = useState("");
  const [availabilityKey, setAvailabilityKey] = useState("");
  const [loadingParamsKey, setLoadingParamsKey] = useState("");
  const [chargePointId, setChargePointId] = useState("");
  const [spotLabel, setSpotLabel] = useState("");
  const [model, setModel] = useState("DS-AC7K-3C");
  const [ratedKw, setRatedKw] = useState(7);

  useEffect(() => {
    if (!overview) return;
    setMaxPower(overview.loadBalance.siteMaxPowerKw);
    setBalanceEnabled(overview.loadBalance.enabled);
  }, [overview?.orgId]);

  useEffect(() => {
    if (isAllSites) {
      setRegisterOrgId((current) =>
        current && current !== "all" ? current : (overview?.organizations[0]?.id ?? "default-org")
      );
    } else {
      setRegisterOrgId(orgId);
    }
  }, [isAllSites, orgId, overview?.organizations]);

  const sessions = overview?.sessions ?? [];
  const activeChargers = new Set(
    sessions
      .filter((session) => !session.stoppedAt)
      .map((session) => `${session.organizationId ?? orgId}::${session.chargePointId}`)
  );
  const totalCount = overview?.chargers.length ?? 0;
  const onlineCount = overview?.chargers.filter((charger) => charger.online).length ?? 0;
  const onlineRate = totalCount > 0 ? Math.round((onlineCount / totalCount) * 100) : 0;
  const chargingCount = overview?.loadBalance.activeChargerCount ?? activeChargers.size;
  const faultCount = overview?.daily.faultedChargerCount ?? (overview?.chargers.filter(chargerFaulted).length ?? 0);
  const dailyRevenueYuan = ((overview?.daily.revenueFen ?? 0) / 100).toFixed(2);
  const dailyKwhText = (overview?.daily.kwh ?? 0).toFixed(2);
  const monthlyRevenueYuan = ((overview?.monthly.revenueFen ?? 0) / 100).toFixed(2);
  const monthlyKwhText = (overview?.monthly.kwh ?? 0).toFixed(2);

  async function resetCharger(targetOrgId: string, chargerId: string) {
    const key = `reset:${targetOrgId}:${chargerId}`;
    await runMutation(
      key,
      () => apiClient("/api/ops/charger/reset", {
        method: "POST",
        body: JSON.stringify({ orgId: targetOrgId, chargePointId: chargerId }),
      }),
      `已向 ${chargerId} 下发软复位指令`
    );
  }

  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);

  async function executeToggleAvailability(
    targetOrgId: string,
    chargerId: string,
    type: "Inoperative" | "Operative"
  ) {
    const key = `${targetOrgId}:${chargerId}`;
    setAvailabilityKey(key);
    try {
      const result = await apiClient<{ ok: boolean; status: string; type: string }>(
        "/api/ops/charger/availability",
        {
          method: "POST",
          body: JSON.stringify({ orgId: targetOrgId, chargePointId: chargerId, type }),
        }
      );
      if (result.status === "Scheduled") {
        onNotice({
          message: "已预约停用，本次充电结束后自动进入不可用状态",
          tone: "success",
        });
      } else if (result.status === "Accepted") {
        onNotice({
          message: type === "Inoperative" ? `已暂停 ${chargerId} 服务` : `已恢复 ${chargerId} 可用`,
          tone: "success",
        });
      } else {
        onNotice({
          message: `${chargerId} 变更可用性返回状态：${result.status}`,
          tone: "error",
        });
      }
    } catch (error) {
      onNotice({
        message: error instanceof Error ? error.message : "设备启停操作失败",
        tone: "error",
      });
    } finally {
      setAvailabilityKey("");
      await onRefresh();
    }
  }

  async function toggleAvailability(
    targetOrgId: string,
    chargerId: string,
    type: "Inoperative" | "Operative"
  ) {
    if (type === "Inoperative") {
      setConfirmAction({
        title: `暂停 ${chargerId} 服务`,
        description: `确认暂停 ${chargerId} 服务？（若当前在充，本次充电结束后将自动进入不可用状态）`,
        confirmLabel: "确认暂停服务",
        onConfirm: () => {
          void executeToggleAvailability(targetOrgId, chargerId, type);
        },
      });
      return;
    }
    await executeToggleAvailability(targetOrgId, chargerId, type);
  }

  async function remoteStopCharger(targetOrgId: string, chargerId: string) {
    setConfirmAction({
      title: `强制停止 ${chargerId}`,
      description: `确认强制停止 ${chargerId} 当前充电并触发结算/退差？`,
      confirmLabel: "确认强停",
      onConfirm: () => {
        const key = `remote-stop:${targetOrgId}:${chargerId}`;
        void runMutation(
          key,
          () => apiClient("/api/ops/charger/remote-stop", {
            method: "POST",
            body: JSON.stringify({ orgId: targetOrgId, chargePointId: chargerId }),
          }),
          `已向 ${chargerId} 下发强制停止指令，系统将结算并退还差额`
        );
      },
    });
  }

  async function remoteStartCharger(targetOrgId: string, chargerId: string) {
    const key = `${targetOrgId}:${chargerId}`;
    setRemoteStartingKey(key);
    try {
      const result = await apiClient<{
        ok: boolean;
        status: string;
        idTag?: string;
        error?: string;
      }>("/api/ops/charger/remote-start", {
        method: "POST",
        body: JSON.stringify({
          orgId: targetOrgId,
          chargePointId: chargerId,
          connectorId: 1,
        }),
      });
      if (result.status === "Accepted") {
        onNotice({
          message: `已向 ${chargerId} 下发测试远程启动：已接受（Accepted）`,
          tone: "success",
        });
      } else if (result.status === "Rejected") {
        onNotice({
          message: `向 ${chargerId} 下发测试远程启动：设备已拒绝（Rejected）`,
          tone: "error",
        });
      } else {
        onNotice({
          message: `向 ${chargerId} 下发测试远程启动返回状态：${result.status}`,
          tone: "success",
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "测试远程启动下发失败";
      onNotice({ message: `${chargerId} 测试远程启动失败：${message}`, tone: "error" });
    } finally {
      setRemoteStartingKey("");
      await onRefresh();
    }
  }

  async function openConnectionParams(targetOrgId: string, chargerId: string) {
    const key = `${targetOrgId}:${chargerId}`;
    setLoadingParamsKey(key);
    try {
      const params = await apiClient<ChargerConnectionParams>(
        `/api/ops/charger/connection-params?orgId=${encodeURIComponent(targetOrgId)}&chargePointId=${encodeURIComponent(chargerId)}`
      );
      setConnectionParams(params);
    } catch (error) {
      onNotice({
        message: error instanceof Error ? error.message : "获取设备连接参数失败",
        tone: "error",
      });
    } finally {
      setLoadingParamsKey("");
    }
  }

  async function saveLoadBalance(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isAllSites) return;
    await runMutation(
      "load-balance",
      () => apiClient("/api/ops/load-balance", {
        method: "POST",
        body: JSON.stringify({
          orgId,
          siteMaxPowerKw: maxPower,
          loadBalanceEnabled: balanceEnabled,
        }),
      }),
      "动态负载均衡参数已保存"
    );
  }

  async function registerCharger(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const targetOrgId = isAllSites ? registerOrgId : orgId;
    let createdCharger: ProvisionedCharger | undefined;
    const saved = await runMutation(
      "register-charger",
      async () => {
        const result = await apiClient<{ charger: ProvisionedCharger }>("/api/ops/chargers/register", {
          method: "POST",
          body: JSON.stringify({
            orgId: targetOrgId,
            chargePointId,
            spotLabel,
            model,
            ratedKw,
          }),
        });
        createdCharger = result.charger;
      },
      "设备已登记，入网参数与桩贴配置已生成"
    );
    if (saved && createdCharger) {
      setChargePointId("");
      setSpotLabel("");
      setShowRegistration(false);
      void openConnectionParams(createdCharger.organizationId, createdCharger.chargePointId);
    }
  }

  return (
    <div className="space-y-5">
      <StationHeroBanner
        stationName={overview?.siteName ?? (isAllSites ? "全部场站（平台总视图）" : orgId)}
        onlineCount={onlineCount}
        totalCount={totalCount}
        chargingCount={chargingCount}
        faultCount={faultCount}
      />

      {/* 分层 Bento KPI 看板：上 3（设备实时态势）下 2（经营与电量复合看板） */}
      <div className="space-y-4">
        <div className="grid gap-4 md:grid-cols-3">
          {/* 1. 在线桩数 */}
          <Card className="relative overflow-hidden border-[#DCE4F0] bg-white p-5">
            <div aria-hidden="true" className="absolute inset-x-0 top-0 h-[3px] bg-[#163A70]" />
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium text-slate-600">在线桩数</p>
              <span className="inline-flex items-center rounded-full border border-[#DCE4F0] bg-[#F2F6FC] px-2.5 py-0.5 text-xs font-medium tabular-nums text-[#163A70]">
                {loading ? "…" : `${onlineRate}% 在线率`}
              </span>
            </div>
            <div className="mt-4 flex min-h-[36px] items-baseline gap-1.5 tabular-nums">
              <span className="text-3xl font-semibold tracking-tight text-[#0F172A]">
                {loading ? "…" : onlineCount}
              </span>
              <span className="text-base font-normal text-slate-400">
                / {loading ? "…" : totalCount}
              </span>
            </div>
            <div className="mt-3.5 h-1.5 w-full overflow-hidden rounded-full bg-[#EBF2FA]">
              <div
                className="h-full rounded-full bg-[#163A70] transition-all duration-300"
                style={{ width: `${loading ? 0 : onlineRate}%` }}
              />
            </div>
            <p className="mt-2 text-xs text-slate-400">在线 / 纳管设备</p>
          </Card>

          {/* 2. 充电中 */}
          <Card className="relative overflow-hidden border-[#DCE4F0] bg-white p-5">
            <div aria-hidden="true" className="absolute inset-x-0 top-0 h-[3px] bg-[#0F8A5F]" />
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium text-slate-600">充电中</p>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#D4EDE3] bg-[#F1FAF6] px-2.5 py-0.5 text-xs font-medium text-[#0F8A5F]">
                {chargingCount > 0 && (
                  <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full bg-[#0F8A5F] motion-safe:animate-pulse" />
                )}
                {chargingCount > 0 ? "活跃输出" : "待机中"}
              </span>
            </div>
            <div className="mt-4 flex min-h-[36px] items-baseline gap-1.5 tabular-nums">
              <span className="text-3xl font-semibold tracking-tight text-[#0F172A]">
                {loading ? "…" : chargingCount}
              </span>
              <span className="text-sm font-normal text-slate-400">台</span>
            </div>
            <p className="mt-5 text-xs text-slate-400">当前活跃充电桩</p>
          </Card>

          {/* 3. 故障数 */}
          <Card
            className={`relative overflow-hidden p-5 transition-colors ${
              faultCount > 0
                ? "border-[#F5C2C7] bg-[#FFF5F5]"
                : "border-[#DCE4F0] bg-white"
            }`}
          >
            <div
              aria-hidden="true"
              className={`absolute inset-x-0 top-0 h-[3px] ${
                faultCount > 0 ? "bg-[#C83737]" : "bg-[#DCE4F0]"
              }`}
            />
            <div className="flex items-center justify-between gap-2">
              <p className={`text-sm font-medium ${faultCount > 0 ? "text-[#9B2226]" : "text-slate-600"}`}>
                故障数
              </p>
              <span
                className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                  faultCount > 0
                    ? "border border-[#F5C2C7] bg-white text-[#C83737]"
                    : "border border-[#DCE4F0] bg-[#F6F8FC] text-slate-500"
                }`}
              >
                {faultCount > 0 ? "需及时排查" : "运行正常"}
              </span>
            </div>
            <div className="mt-4 flex min-h-[36px] items-baseline gap-1.5 tabular-nums">
              <span
                className={`text-3xl font-semibold tracking-tight ${
                  faultCount > 0 ? "text-[#C83737]" : "text-[#0F172A]"
                }`}
              >
                {loading ? "…" : faultCount}
              </span>
              <span className={`text-sm font-normal ${faultCount > 0 ? "text-[#C83737]/70" : "text-slate-400"}`}>
                台
              </span>
            </div>
            <p className={`mt-5 text-xs ${faultCount > 0 ? "text-[#9B2226]/80" : "text-slate-400"}`}>
              至少一个接口故障的设备
            </p>
          </Card>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          {/* 左卡：今日运营 */}
          <Card className="ds-kpi-card border-[#DCE4F0] bg-white p-5">
            <div className="flex items-center justify-between gap-2 border-b border-[#EDF2F8] pb-3">
              <div className="flex items-center gap-2">
                <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[#2B5EA7]" />
                <h3 className="text-sm font-semibold text-[#0F172A]">今日运营</h3>
              </div>
              <span className="text-xs text-slate-400">按业务时区与结算时间统计</span>
            </div>
            <div className="ds-kpi-split mt-4">
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-500">当日营收</p>
                <p className="mt-2.5 flex min-h-[36px] items-baseline tabular-nums">
                  <span className="mr-1 text-lg font-medium text-slate-400">¥</span>
                  <span className="text-3xl font-semibold tracking-tight text-[#163A70]">
                    {loading ? "…" : dailyRevenueYuan}
                  </span>
                </p>
                <p className="mt-1.5 text-xs text-slate-400">按订单结算时间统计</p>
              </div>
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-500">当日电量</p>
                <p className="mt-2.5 flex min-h-[36px] items-baseline tabular-nums">
                  <span className="text-2xl font-semibold tracking-tight text-slate-800">
                    {loading ? "…" : dailyKwhText}
                  </span>
                  <span className="ml-1.5 text-sm font-normal text-slate-400">kWh</span>
                </p>
                <p className="mt-1.5 text-xs text-slate-400">按场站业务时区统计</p>
              </div>
            </div>
          </Card>

          {/* 右卡：当月累计（极浅青花釉蓝核心业绩主卡） */}
          <Card className="ds-kpi-card border-[#C9D8EE] bg-[#F2F6FC] p-5">
            <div className="flex items-center justify-between gap-2 border-b border-[#D8E4F4] pb-3">
              <div className="flex items-center gap-2">
                <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[#163A70]" />
                <h3 className="text-sm font-semibold text-[#163A70]">当月累计</h3>
              </div>
              <span className="rounded-full border border-[#C9D8EE] bg-white/80 px-2.5 py-0.5 text-[11px] font-medium text-[#163A70]">
                核心业绩
              </span>
            </div>
            <div className="ds-kpi-split mt-4">
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#355582]">当月营收</p>
                <p className="mt-2.5 flex min-h-[36px] items-baseline tabular-nums">
                  <span className="mr-1 text-lg font-medium text-[#6B85AA]">¥</span>
                  <span className="text-3xl font-semibold tracking-tight text-[#163A70]">
                    {loading ? "…" : monthlyRevenueYuan}
                  </span>
                </p>
                <p className="mt-1.5 text-xs text-[#5B7496]">当前自然月会话实际结算</p>
              </div>
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#355582]">当月电量</p>
                <p className="mt-2.5 flex min-h-[36px] items-baseline tabular-nums">
                  <span className="text-2xl font-semibold tracking-tight text-[#163A70]">
                    {loading ? "…" : monthlyKwhText}
                  </span>
                  <span className="ml-1.5 text-sm font-normal text-[#6B85AA]">kWh</span>
                </p>
                <p className="mt-1.5 text-xs text-[#5B7496]">当前自然月有效会话累计</p>
              </div>
            </div>
          </Card>
        </div>
      </div>

      <Card className="overflow-hidden">
        <CardHeading
          title="充电桩状态"
          detail={`${overview?.siteName ?? (isAllSites ? "全部场站（平台总视图）" : orgId)} · 实时连接与接口状态`}
          action={
            <div className="flex flex-wrap items-center gap-2">
              {user.role === "super_admin" && (
                <Button
                  variant="secondary"
                  className="px-3 py-1.5"
                  onClick={() => {
                    setShowRegistration((value) => !value);
                  }}
                >
                  {showRegistration ? "收起登记" : "平台设备入网登记"}
                </Button>
              )}
            </div>
          }
        />
        {showRegistration && user.role === "super_admin" && (
          <form onSubmit={(event) => void registerCharger(event)} className="grid items-end gap-3 border-b border-[#DCE4F0] bg-slate-50 p-4 sm:grid-cols-2 xl:grid-cols-6">
            <label className="block min-w-0">
              <span className="mb-1.5 block whitespace-nowrap text-xs font-medium text-slate-600">登记至当前场站</span>
              {isAllSites ? (
                <select
                  aria-label="登记至当前场站"
                  className="form-input h-10 min-w-0"
                  value={registerOrgId}
                  onChange={(event) => setRegisterOrgId(event.target.value)}
                >
                  {(overview?.organizations ?? []).map((organization) => (
                    <option key={organization.id} value={organization.id}>
                      {organization.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input readOnly aria-label="登记至当前场站" className="form-input h-10 min-w-0 bg-slate-100" value={overview?.siteName ?? orgId} />
              )}
            </label>
            <label className="block min-w-0">
              <span className="mb-1.5 block whitespace-nowrap text-xs font-medium text-slate-600">桩号 / SN</span>
              <input required className="form-input h-10" placeholder="桩号 / SN" value={chargePointId} onChange={(event) => setChargePointId(event.target.value)} />
            </label>
            <label className="block min-w-0">
              <span className="mb-1.5 block whitespace-nowrap text-xs font-medium text-slate-600">车位说明</span>
              <input className="form-input h-10" placeholder="例如：A 区 01 号位" value={spotLabel} onChange={(event) => setSpotLabel(event.target.value)} />
            </label>
            <label className="block min-w-0">
              <span className="mb-1.5 block whitespace-nowrap text-xs font-medium text-slate-600">设备型号</span>
              <input required className="form-input h-10" placeholder="设备型号" value={model} onChange={(event) => setModel(event.target.value)} />
            </label>
            <label className="block min-w-0">
              <span className="mb-1.5 block whitespace-nowrap text-xs font-medium text-slate-600">额定功率（kW）</span>
              <input required min="0.1" step="0.1" type="number" className="form-input h-10 tabular-nums" value={ratedKw} onChange={(event) => setRatedKw(Number(event.target.value))} />
            </label>
            <Button className="h-10 whitespace-nowrap" disabled={busyKey === "register-charger"}>{busyKey === "register-charger" ? "提交中…" : "确认登记"}</Button>
          </form>
        )}
        {loading && !overview ? (
          <LoadingState label="正在读取设备状态…" />
        ) : !overview?.chargers.length ? (
          <EmptyState title="暂无纳管设备" detail="登记设备或等待充电桩首次连接后，设备状态会显示在此处。" />
        ) : (
          <TableContainer>
            <table className="w-full min-w-[920px] text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">设备编号 / 位置</th>
                  <th className="px-4 py-3 font-medium">型号</th>
                  <th className="px-4 py-3 font-medium">状态</th>
                  <th className="px-4 py-3 text-right font-medium">功率 kW</th>
                  <th className="px-4 py-3 text-right font-medium">限流 A</th>
                  <th className="px-4 py-3 font-medium">接口状态</th>
                  <th className="px-4 py-3 font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {overview.chargers.map((charger) => {
                  const chargerKey = `${charger.organizationId}:${charger.chargePointId}`;
                  const active = activeChargers.has(`${charger.organizationId}::${charger.chargePointId}`);
                  const status = chargerStatus(charger, active);
                  const charging =
                    active ||
                    Object.values(charger.connectors).some((connector) => connector.status === "Charging");
                  const unavailable = chargerUnavailable(charger);
                  const chargerSiteName =
                    charger.siteName ??
                    overview.organizations.find((item) => item.id === charger.organizationId)?.name ??
                    charger.organizationId;
                  const remoteStartDisabled =
                    !charger.online || unavailable || remoteStartingKey === chargerKey;
                  const remoteStartHint = !charger.online
                    ? "充电桩离线，无法执行测试远程启动"
                    : unavailable
                      ? "充电桩维护中（不可用），无法执行测试远程启动"
                      : "向该充电桩下发平台测试 RemoteStartTransaction";
                  return (
                    <tr key={chargerKey}>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-slate-800">{charger.chargePointId}</span>
                          {isAllSites && (
                            <span className="inline-flex items-center rounded-md border border-[#DCE4F0] bg-[#F2F6FC] px-2 py-0.5 text-[11px] font-medium text-[#163A70]">
                              {chargerSiteName}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500">{charger.spotLabel}</div>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{charger.model} · {charger.ratedKw} kW</td>
                      <td className="px-4 py-3 whitespace-nowrap"><StatusBadge status={status.tone}>{status.label}</StatusBadge></td>
                      <td className="px-4 py-3 text-right tabular-nums">{charger.livePowerKw.toFixed(1)}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{charger.allocatedAmps}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {Object.entries(charger.connectors).map(([connector, value]) => (
                          <span key={connector} className="mr-2 inline-flex max-w-full flex-wrap gap-x-1 whitespace-nowrap">
                            <span>#{connector} {value.status}</span>
                            {value.status === "Faulted" && (
                              <span className="whitespace-normal text-red-700">
                                故障原因：{connectorFaultReason(value)}
                              </span>
                            )}
                          </span>
                        ))}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex flex-nowrap items-center gap-1.5 whitespace-nowrap">
                          {charging ? (
                            <Button
                              className="shrink-0 whitespace-nowrap border-[#C83737] bg-[#C83737] px-2 py-1 text-xs text-white hover:bg-[#A62828]"
                              disabled={busyKey === `remote-stop:${charger.organizationId}:${charger.chargePointId}`}
                              onClick={() => void remoteStopCharger(charger.organizationId, charger.chargePointId)}
                            >
                              {busyKey === `remote-stop:${charger.organizationId}:${charger.chargePointId}` ? "强停中…" : "强停"}
                            </Button>
                          ) : user.role === "super_admin" ? (
                            <Button
                              variant="secondary"
                              className="shrink-0 whitespace-nowrap border-[#163A70]/30 bg-[#F2F6FC] px-2 py-1 text-xs text-[#163A70] hover:bg-[#E4EEF9]"
                              disabled={remoteStartDisabled}
                              title={remoteStartHint}
                              onClick={() => void remoteStartCharger(charger.organizationId, charger.chargePointId)}
                            >
                              {remoteStartingKey === chargerKey ? "下发中…" : "测试远程启动"}
                            </Button>
                          ) : null}
                          {unavailable ? (
                            <Button
                              variant="secondary"
                              className="shrink-0 whitespace-nowrap px-2 py-1 text-xs"
                              disabled={!charger.online || availabilityKey === chargerKey}
                              onClick={() => void toggleAvailability(charger.organizationId, charger.chargePointId, "Operative")}
                            >
                              {availabilityKey === chargerKey ? "恢复中…" : "恢复可用"}
                            </Button>
                          ) : (
                            <Button
                              variant="secondary"
                              className="shrink-0 whitespace-nowrap px-2 py-1 text-xs"
                              disabled={!charger.online || availabilityKey === chargerKey}
                              onClick={() => void toggleAvailability(charger.organizationId, charger.chargePointId, "Inoperative")}
                            >
                              {availabilityKey === chargerKey ? "下发中…" : "暂停服务"}
                            </Button>
                          )}
                          <Button
                            variant="secondary"
                            className="shrink-0 whitespace-nowrap px-2 py-1 text-xs"
                            disabled={busyKey === `reset:${charger.organizationId}:${charger.chargePointId}`}
                            onClick={() => void resetCharger(charger.organizationId, charger.chargePointId)}
                          >
                            远程重启
                          </Button>
                          {user.role === "super_admin" && (
                            <Button
                              variant="secondary"
                              className="shrink-0 whitespace-nowrap px-2 py-1 text-xs"
                              disabled={loadingParamsKey === chargerKey}
                              onClick={() => void openConnectionParams(charger.organizationId, charger.chargePointId)}
                            >
                              {loadingParamsKey === chargerKey ? "读取中…" : "查看配置 / 桩贴"}
                            </Button>
                          )}
                          {user.role === "super_admin" && charger.provisionStatus === "PENDING" && (
                            <Button
                              variant="quiet"
                              className="shrink-0 whitespace-nowrap px-2 py-1 text-xs text-red-700"
                              disabled={busyKey === `delete-charger:${charger.organizationId}:${charger.chargePointId}`}
                              onClick={() => {
                                setConfirmAction({
                                  title: `移除待入网设备 ${charger.chargePointId}`,
                                  description: `确认移除待入网设备 ${charger.chargePointId} 的登记记录？移除后需重新登记方可下发鉴权密钥。`,
                                  confirmLabel: "确认移除",
                                  onConfirm: () => {
                                    void runMutation(
                                      `delete-charger:${charger.organizationId}:${charger.chargePointId}`,
                                      () => apiClient("/api/ops/chargers/delete", {
                                        method: "POST",
                                        body: JSON.stringify({
                                          orgId: charger.organizationId,
                                          chargePointId: charger.chargePointId,
                                        }),
                                      }),
                                      "待入网设备登记已移除"
                                    );
                                  },
                                });
                              }}
                            >
                              移除登记
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableContainer>
        )}
      </Card>

      {user.role === "super_admin" && connectionParams && (
        <ChargerConfigStickerModal
          params={connectionParams}
          onClose={() => setConnectionParams(null)}
          onNotice={onNotice}
        />
      )}

      <ConfirmDialog
        open={confirmAction !== null}
        title={confirmAction?.title ?? ""}
        description={confirmAction?.description ?? ""}
        confirmLabel={confirmAction?.confirmLabel ?? "确认"}
        tone="danger"
        onConfirm={() => {
          const action = confirmAction;
          setConfirmAction(null);
          action?.onConfirm();
        }}
        onCancel={() => setConfirmAction(null)}
      />

      <Card className="overflow-hidden">
        <CardHeading title="未识别刷卡" detail="发现新卡后可直接认领为月结统付卡，再到 RFID 模块切换储值模式" />
        {!overview?.unrecognizedSwipes.length ? (
          <EmptyState title="暂无待认领卡片" detail="设备收到未登记 RFID 刷卡后，会将卡号列在此处。" />
        ) : (
          <div className="divide-y divide-slate-100">
            {overview.unrecognizedSwipes.map((swipe) => (
              <div
                key={`${swipe.organizationId ?? orgId}:${swipe.idTag}`}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
              >
                <div>
                  <p className="font-mono text-sm font-medium text-slate-800">{swipe.idTag}</p>
                  <p className="mt-1 text-xs tabular-nums text-slate-500">
                    {swipe.chargePointId} · {swipe.count} 次 · 最近 {time(swipe.lastSeenAt)}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  disabled={busyKey === `claim:${swipe.organizationId ?? orgId}:${swipe.idTag}`}
                  onClick={() => void runMutation(
                    `claim:${swipe.organizationId ?? orgId}:${swipe.idTag}`,
                    () => apiClient("/api/ops/rfid/add", {
                      method: "POST",
                      body: JSON.stringify({
                        organizationId: swipe.organizationId ?? (isAllSites ? defaultSingleOrgId : orgId),
                        rawTag: swipe.idTag,
                        label: `员工-${swipe.idTag.slice(-4)}`,
                        billingMode: "postpaid",
                      }),
                    }),
                    "未识别 RFID 卡已认领"
                  )}
                >
                  一键认领
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>

      <LoadGaugeCard
        currentKw={overview?.loadBalance.estimatedTotalKw ?? 0}
        limitKw={overview?.loadBalance.siteMaxPowerKw ?? maxPower}
        chargingCount={chargingCount}
        targetCurrentA={overview?.loadBalance.targetAmpsPerCharger ?? 32}
        enabled={overview?.loadBalance.enabled ?? balanceEnabled}
      >
        {isAllSites ? (
          <p className="rounded-md border border-[#DCE4F0] bg-[#F6F8FC] px-3 py-2 text-xs text-slate-600">
            当前为全平台汇总视图，请从顶部切换至具体场站后调整动态负载均衡参数。
          </p>
        ) : (
          <form onSubmit={(event) => void saveLoadBalance(event)} className="flex flex-wrap items-end gap-3">
            <label className="min-w-32 flex-1 text-xs font-medium text-slate-600">
              场站上限 kW
              <input required min="1.5" max="200" step="0.5" type="number" className="form-input mt-1 tabular-nums" value={maxPower} onChange={(event) => setMaxPower(Number(event.target.value))} />
            </label>
            <label className="flex h-10 items-center gap-2 whitespace-nowrap text-xs text-slate-600">
              <input type="checkbox" checked={balanceEnabled} onChange={(event) => setBalanceEnabled(event.target.checked)} />
              启用自动限流
            </label>
            <Button disabled={busyKey === "load-balance"}>{busyKey === "load-balance" ? "保存中…" : "保存并重算"}</Button>
          </form>
        )}
      </LoadGaugeCard>
    </div>
  );
}

interface ManagedAccount {
  accountId: string;
  username: string;
  displayName: string;
  role: "partner" | "vendor";
  active: boolean;
  builtin?: boolean;
}

interface ManagedOrganization {
  id: string;
  name: string;
  active: boolean;
  status: "active" | "disabled";
  admins: Array<{ username: string; displayName: string; active: boolean }>;
  chargerCount: number;
}

function nextDefaultSiteId(orgs: Array<{ id: string }>): string {
  const sequenceIds = orgs
    .map((organization) => /^site-(\d+)$/.exec(organization.id))
    .flatMap((match) => (match?.[1] ? [Number(match[1])] : []));
  let sequence = Math.max(orgs.length, ...sequenceIds) + 1;
  let candidate = `site-${String(sequence).padStart(3, "0")}`;
  const existingIds = new Set(orgs.map((organization) => organization.id));
  while (existingIds.has(candidate)) {
    sequence += 1;
    candidate = `site-${String(sequence).padStart(3, "0")}`;
  }
  return candidate;
}

function SitesManagementModule({
  onNotice,
  onOrgChanged,
}: {
  onNotice: (notice: Notice) => void;
  onOrgChanged: () => Promise<void>;
}) {
  const [orgs, setOrgs] = useState<ManagedOrganization[]>([]);
  const [loading, setLoading] = useState(true);
  const [newOrgId, setNewOrgId] = useState("");
  const [newOrgName, setNewOrgName] = useState("");
  const [newOrgBillingMode, setNewOrgBillingMode] = useState<"b2b" | "b2c">("b2c");
  const [newOrgUser, setNewOrgUser] = useState("");
  const [newOrgPassword, setNewOrgPassword] = useState("123456");
  const [submitting, setSubmitting] = useState(false);
  const [togglingOrgId, setTogglingOrgId] = useState("");
  const [pendingDisableOrg, setPendingDisableOrg] = useState<ManagedOrganization | null>(null);
  const [editingOrg, setEditingOrg] = useState<ManagedOrganization | null>(null);
  const [editOrgName, setEditOrgName] = useState("");
  const [editAdminUsername, setEditAdminUsername] = useState("");
  const [editAdminDisplayName, setEditAdminDisplayName] = useState("");
  const [editAdminPassword, setEditAdminPassword] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const reqRef = useRef(0);

  const loadOrgs = useCallback(async () => {
    const seq = ++reqRef.current;
    setLoading(true);
    try {
      const res = await apiClient<{ ok: boolean; orgs: ManagedOrganization[] }>("/api/ops/orgs");
      if (seq === reqRef.current) {
        const list = res.orgs ?? [];
        setOrgs(list);
        setNewOrgId((current) => current || nextDefaultSiteId(list));
      }
    } catch (err) {
      if (seq === reqRef.current) {
        onNotice({
          message: err instanceof Error ? err.message : "场站列表加载失败",
          tone: "error",
        });
      }
    } finally {
      if (seq === reqRef.current) setLoading(false);
    }
  }, [onNotice]);

  useEffect(() => {
    void loadOrgs();
    return () => {
      reqRef.current += 1;
    };
  }, [loadOrgs]);

  async function handleCreateOrg(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    try {
      const result = await apiClient<{ ok: boolean; org: Organization }>("/api/ops/orgs", {
        method: "POST",
        body: JSON.stringify({
          orgId: newOrgId.trim(),
          name: newOrgName.trim(),
          billingMode: newOrgBillingMode,
          adminUsername: newOrgUser.trim(),
          adminPassword: newOrgPassword,
        }),
      });
      onNotice({
        message: `场站 ${result.org.name}（${result.org.id}）已创建`,
        tone: "success",
      });
      setNewOrgName("");
      setNewOrgUser("");
      setNewOrgPassword("123456");
      setNewOrgId("");
      await Promise.all([loadOrgs(), onOrgChanged()]);
    } catch (err) {
      onNotice({
        message: err instanceof Error ? err.message : "创建场站失败",
        tone: "error",
      });
    } finally {
      setSubmitting(false);
    }
  }

  function openEditOrg(org: ManagedOrganization) {
    setEditingOrg(org);
    setEditOrgName(org.name);
    setEditAdminUsername(org.admins[0]?.username ?? "");
    setEditAdminDisplayName(org.admins[0]?.displayName ?? "");
    setEditAdminPassword("");
  }

  async function handleSaveOrgEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingOrg) return;
    setSavingEdit(true);
    try {
      const hasBoundAdmin = editingOrg.admins.length > 0;
      const trimmedAdminUser = editAdminUsername.trim();
      const trimmedPassword = editAdminPassword.trim();
      const payload: Record<string, string> = {
        name: editOrgName.trim(),
      };
      if (trimmedAdminUser) {
        payload.adminUsername = trimmedAdminUser;
      }
      if (editAdminDisplayName.trim()) {
        payload.adminDisplayName = editAdminDisplayName.trim();
      }
      if (trimmedPassword) {
        payload.newPassword = trimmedPassword;
      }
      await apiClient(`/api/ops/orgs/${encodeURIComponent(editingOrg.id)}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      const renamedOrReset =
        hasBoundAdmin &&
        (trimmedAdminUser !== (editingOrg.admins[0]?.username ?? "") || Boolean(trimmedPassword));
      onNotice({
        message: !hasBoundAdmin && trimmedAdminUser
          ? `场站「${editOrgName.trim()}」已更新，并成功绑定管理员 ${trimmedAdminUser}`
          : renamedOrReset
            ? `场站「${editOrgName.trim()}」已更新，原管理员登录会话已失效`
            : `场站「${editOrgName.trim()}」信息已更新`,
        tone: "success",
      });
      setEditingOrg(null);
      await Promise.all([loadOrgs(), onOrgChanged()]);
    } catch (err) {
      onNotice({
        message: err instanceof Error ? err.message : "修改场站信息失败",
        tone: "error",
      });
    } finally {
      setSavingEdit(false);
    }
  }

  async function executeToggleOrg(org: ManagedOrganization, nextActive: boolean) {
    setTogglingOrgId(org.id);
    try {
      await apiClient(`/api/ops/orgs/${encodeURIComponent(org.id)}/status`, {
        method: "PATCH",
        body: JSON.stringify({ active: nextActive }),
      });
      onNotice({
        message: nextActive
          ? `场站 ${org.name} 已恢复运行`
          : `场站 ${org.name} 已停用，该场站管理员将无法登录`,
        tone: "success",
      });
      await Promise.all([loadOrgs(), onOrgChanged()]);
    } catch (err) {
      onNotice({
        message: err instanceof Error ? err.message : "更新场站状态失败",
        tone: "error",
      });
    } finally {
      setTogglingOrgId("");
    }
  }

  return (
    <div className="space-y-5">
      <Card className="overflow-hidden">
        <CardHeading
          title="新建场站"
          detail="自动生成顺序默认场站 ID，并必选绑定场站管理员账号与计费模式"
        />
        <form
          onSubmit={(event) => void handleCreateOrg(event)}
          className="grid gap-3.5 p-5 sm:grid-cols-2 xl:grid-cols-3"
        >
          <label className="block min-w-0">
            <span className="mb-1.5 block text-xs font-medium text-slate-600">场站 ID</span>
            <input
              required
              minLength={3}
              maxLength={40}
              pattern="[a-zA-Z0-9_\-]+"
              className="form-input h-10 font-mono"
              placeholder="英文 / 数字 / - / _"
              value={newOrgId}
              onChange={(event) => setNewOrgId(event.target.value)}
            />
          </label>
          <label className="block min-w-0">
            <span className="mb-1.5 block text-xs font-medium text-slate-600">场站名称</span>
            <input
              required
              className="form-input h-10"
              placeholder="例如：梅州高新区充电站"
              value={newOrgName}
              onChange={(event) => setNewOrgName(event.target.value)}
            />
          </label>
          <label className="block min-w-0">
            <span className="mb-1.5 block text-xs font-medium text-slate-600">计费模式</span>
            <select
              className="form-input h-10"
              value={newOrgBillingMode}
              onChange={(event) => setNewOrgBillingMode(event.target.value as "b2b" | "b2c")}
            >
              <option value="b2c">B2C 自营</option>
              <option value="b2b">B2B 月度托管</option>
            </select>
          </label>
          <label className="block min-w-0">
            <span className="mb-1.5 block text-xs font-medium text-slate-600">新建并绑定场站管理员账号（必选）</span>
            <input
              required
              minLength={3}
              maxLength={40}
              pattern="[a-zA-Z0-9_\-]+"
              className="form-input h-10"
              autoComplete="username"
              placeholder="英文 / 数字 / - / _"
              value={newOrgUser}
              onChange={(event) => setNewOrgUser(event.target.value)}
            />
          </label>
          <label className="block min-w-0">
            <span className="mb-1.5 block text-xs font-medium text-slate-600">管理员初始密码</span>
            <input
              required
              minLength={6}
              className="form-input h-10"
              type="password"
              autoComplete="new-password"
              placeholder="至少 6 位"
              value={newOrgPassword}
              onChange={(event) => setNewOrgPassword(event.target.value)}
            />
          </label>
          <div className="flex items-end">
            <Button className="h-10 w-full whitespace-nowrap" disabled={submitting}>
              {submitting ? "创建中…" : "确认创建场站"}
            </Button>
          </div>
        </form>
      </Card>

      <Card className="overflow-hidden">
        <CardHeading
          title="现有场站列表"
          detail="停用场站后，该场站关联管理员将被禁止登录，且已有登录会话立即失效"
          action={
            <Button variant="secondary" className="px-3 py-1.5 text-xs" onClick={() => void loadOrgs()} disabled={loading}>
              {loading ? "刷新中…" : "刷新列表"}
            </Button>
          }
        />
        {loading && orgs.length === 0 ? (
          <LoadingState label="正在读取场站列表…" />
        ) : orgs.length === 0 ? (
          <EmptyState title="暂无场站记录" detail="使用上方表单新建首个场站。" />
        ) : (
          <TableContainer>
            <table className="w-full min-w-[720px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#DCE4F0] bg-[#F6F8FC] text-xs font-medium text-slate-500">
                  <th scope="col" className="px-4 py-3">场站 ID</th>
                  <th scope="col" className="px-4 py-3">场站名称</th>
                  <th scope="col" className="px-4 py-3">关联管理员</th>
                  <th scope="col" className="px-4 py-3">设备数</th>
                  <th scope="col" className="px-4 py-3">当前状态</th>
                  <th scope="col" className="px-4 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {orgs.map((org) => (
                  <tr key={org.id} className="hover:bg-[#F8FAFD]">
                    <td className="px-4 py-3 font-mono text-xs font-medium text-[#163A70]">
                      {org.id}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-900">
                      {org.name}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {org.admins.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {org.admins.map((admin) => (
                            <span
                              key={admin.username}
                              className="inline-flex items-center rounded-md border border-[#DCE4F0] bg-[#F6F8FC] px-2 py-0.5 font-mono text-[11px] text-slate-700"
                            >
                              {admin.username}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-slate-400">未绑定</span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums text-slate-700">
                      {org.chargerCount} 台
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <StatusBadge status={org.active ? "online" : "offline"}>
                        {org.active ? "运行中" : "已停用"}
                      </StatusBadge>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex flex-nowrap items-center justify-end gap-1.5 whitespace-nowrap">
                        <Button
                          variant="secondary"
                          className="shrink-0 whitespace-nowrap px-2.5 py-1 text-xs"
                          onClick={() => openEditOrg(org)}
                        >
                          修改
                        </Button>
                        <Button
                          variant="secondary"
                          className={`shrink-0 whitespace-nowrap px-2.5 py-1 text-xs ${org.active ? "text-red-700 hover:bg-red-50" : "text-[#163A70]"}`}
                          disabled={togglingOrgId === org.id}
                          onClick={() => {
                            if (org.active) {
                              setPendingDisableOrg(org);
                            } else {
                              void executeToggleOrg(org, true);
                            }
                          }}
                        >
                          {togglingOrgId === org.id
                            ? "处理中…"
                            : org.active
                              ? "停用场站"
                              : "启用场站"}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableContainer>
        )}
      </Card>

      <FormDialog
        open={editingOrg !== null}
        title="修改场站信息"
        subtitle={editingOrg ? `场站 ID：${editingOrg.id}（不可变更）` : undefined}
        onClose={() => setEditingOrg(null)}
      >
        <form onSubmit={(event) => void handleSaveOrgEdit(event)} className="space-y-3.5">
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-600">场站 ID</span>
            <input
              disabled
              className="form-input h-10 bg-slate-50 font-mono text-slate-500"
              value={editingOrg?.id ?? ""}
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-600">场站名称</span>
            <input
              required
              className="form-input h-10"
              value={editOrgName}
              onChange={(event) => setEditOrgName(event.target.value)}
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-600">场站管理员登录名</span>
            <input
              required={Boolean(editingOrg && editingOrg.admins.length > 0)}
              minLength={editAdminUsername.trim() ? 3 : undefined}
              maxLength={40}
              pattern={editAdminUsername.trim() ? "[a-zA-Z0-9_\\-]+" : undefined}
              className="form-input h-10 font-mono"
              placeholder={
                editingOrg && editingOrg.admins.length === 0
                  ? "选填，填写后可为该场站新建并绑定管理员"
                  : "英文 / 数字 / - / _"
              }
              value={editAdminUsername}
              onChange={(event) => setEditAdminUsername(event.target.value)}
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-600">管理员显示名称</span>
            <input
              required={Boolean(editingOrg && editingOrg.admins.length > 0)}
              className="form-input h-10"
              placeholder="例如：XX 场站管理员（选填）"
              value={editAdminDisplayName}
              onChange={(event) => setEditAdminDisplayName(event.target.value)}
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-600">管理员密码</span>
            <input
              type="password"
              autoComplete="new-password"
              required={Boolean(
                editingOrg && editingOrg.admins.length === 0 && editAdminUsername.trim()
              )}
              minLength={
                editAdminPassword.trim() ||
                (editingOrg && editingOrg.admins.length === 0 && editAdminUsername.trim())
                  ? 6
                  : undefined
              }
              className="form-input h-10"
              placeholder={
                editingOrg && editingOrg.admins.length === 0
                  ? "绑定新管理员时必填（至少 6 位）"
                  : "留空则不修改"
              }
              value={editAdminPassword}
              onChange={(event) => setEditAdminPassword(event.target.value)}
            />
          </label>
          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              className="px-3.5 py-1.5 text-xs"
              onClick={() => setEditingOrg(null)}
            >
              取消
            </Button>
            <Button className="px-4 py-1.5 text-xs" disabled={savingEdit}>
              {savingEdit ? "保存中…" : "保存修改"}
            </Button>
          </div>
        </form>
      </FormDialog>

      <ConfirmDialog
        open={pendingDisableOrg !== null}
        title={pendingDisableOrg ? `停用场站：${pendingDisableOrg.name}` : ""}
        description={
          pendingDisableOrg
            ? `确认停用场站「${pendingDisableOrg.name}」（${pendingDisableOrg.id}）？停用后该场站管理员将无法登录，且当前已登录会话将立即失效。`
            : ""
        }
        confirmLabel="确认停用"
        tone="danger"
        onConfirm={() => {
          const target = pendingDisableOrg;
          setPendingDisableOrg(null);
          if (target) void executeToggleOrg(target, false);
        }}
        onCancel={() => setPendingDisableOrg(null)}
      />
    </div>
  );
}

function ManagedRoleAccountsModule({
  role,
  onNotice,
}: {
  role: "partner" | "vendor";
  onNotice: (notice: Notice) => void;
}) {
  const isPartner = role === "partner";
  const label = isPartner ? "安装维护商" : "集成测试账号";
  const portalPath = isPartner ? "/partner" : "/lab";
  const [accounts, setAccounts] = useState<ManagedAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [togglingUser, setTogglingUser] = useState("");
  const [pendingDisableAccount, setPendingDisableAccount] = useState<ManagedAccount | null>(null);
  const [editingAccount, setEditingAccount] = useState<ManagedAccount | null>(null);
  const [editUsername, setEditUsername] = useState("");
  const [editDisplayName, setEditDisplayName] = useState("");
  const [editPassword, setEditPassword] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const reqRef = useRef(0);

  const loadAccounts = useCallback(async () => {
    const seq = ++reqRef.current;
    setLoading(true);
    try {
      const res = await apiClient<{ ok: boolean; accounts: ManagedAccount[] }>(
        `/api/ops/accounts?role=${role}`
      );
      if (seq === reqRef.current) setAccounts(res.accounts ?? []);
    } catch (err) {
      if (seq === reqRef.current) {
        onNotice({
          message: err instanceof Error ? err.message : `${label}列表加载失败`,
          tone: "error",
        });
      }
    } finally {
      if (seq === reqRef.current) setLoading(false);
    }
  }, [label, onNotice, role]);

  useEffect(() => {
    void loadAccounts();
    return () => {
      reqRef.current += 1;
    };
  }, [loadAccounts]);

  async function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    try {
      await apiClient("/api/ops/accounts", {
        method: "POST",
        body: JSON.stringify({
          username: username.trim(),
          displayName: displayName.trim(),
          role,
          password,
        }),
      });
      onNotice({
        message: `${label} ${username.trim()} 已创建`,
        tone: "success",
      });
      setUsername("");
      setDisplayName("");
      setPassword("");
      await loadAccounts();
    } catch (err) {
      onNotice({
        message: err instanceof Error ? err.message : `创建${label}失败`,
        tone: "error",
      });
    } finally {
      setSubmitting(false);
    }
  }

  function openEditAccount(account: ManagedAccount) {
    setEditingAccount(account);
    setEditUsername(account.username);
    setEditDisplayName(account.displayName);
    setEditPassword("");
  }

  async function handleSaveAccountEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingAccount) return;
    setSavingEdit(true);
    try {
      const nextUsername = editUsername.trim();
      const nextPassword = editPassword.trim();
      const payload: Record<string, string> = {
        username: nextUsername,
        displayName: editDisplayName.trim(),
      };
      if (nextPassword) {
        payload.newPassword = nextPassword;
      }
      const targetKey = editingAccount.accountId || editingAccount.username;
      await apiClient(`/api/ops/accounts/${encodeURIComponent(targetKey)}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      const renamedOrReset = nextUsername !== editingAccount.username || Boolean(nextPassword);
      onNotice({
        message: renamedOrReset
          ? `账号 ${nextUsername} 已更新，原登录会话已失效`
          : `账号 ${nextUsername} 信息已更新`,
        tone: "success",
      });
      setEditingAccount(null);
      await loadAccounts();
    } catch (err) {
      onNotice({
        message: err instanceof Error ? err.message : `修改${label}失败`,
        tone: "error",
      });
    } finally {
      setSavingEdit(false);
    }
  }

  async function executeToggle(account: ManagedAccount, nextActive: boolean) {
    setTogglingUser(account.username);
    try {
      await apiClient(`/api/ops/accounts/${encodeURIComponent(account.username)}/status`, {
        method: "PATCH",
        body: JSON.stringify({ active: nextActive }),
      });
      onNotice({
        message: `账号 ${account.username} 已${nextActive ? "启用" : "停用"}`,
        tone: "success",
      });
      await loadAccounts();
    } catch (err) {
      onNotice({
        message: err instanceof Error ? err.message : "更新账号状态失败",
        tone: "error",
      });
    } finally {
      setTogglingUser("");
    }
  }

  return (
    <div className="space-y-5">
      <Card className="overflow-hidden">
        <CardHeading
          title={`新建${label}`}
          detail={
            isPartner
              ? "新建后可立即在服务工单派单下拉框中选择，登录入口为 /partner"
              : "新建后可用于登录协议测试工作台（/lab）执行 OCPP 集成测试"
          }
        />
        <form
          onSubmit={(event) => void handleCreate(event)}
          className="grid gap-3.5 p-5 sm:grid-cols-2 xl:grid-cols-4"
        >
          <label className="block min-w-0">
            <span className="mb-1.5 block text-xs font-medium text-slate-600">登录用户名</span>
            <input
              required
              minLength={3}
              maxLength={40}
              pattern="[a-zA-Z0-9_\-]+"
              className="form-input h-10 font-mono"
              placeholder="英文 / 数字 / - / _"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
          </label>
          <label className="block min-w-0">
            <span className="mb-1.5 block text-xs font-medium text-slate-600">
              {isPartner ? "机构 / 显示名称" : "厂商 / 显示名称"}
            </span>
            <input
              required
              className="form-input h-10"
              placeholder={isPartner ? "例如：梅州兴宁安装队" : "例如：星辰充电桩集成测试"}
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
            />
          </label>
          <label className="block min-w-0">
            <span className="mb-1.5 block text-xs font-medium text-slate-600">初始密码</span>
            <input
              required
              minLength={6}
              type="password"
              autoComplete="new-password"
              className="form-input h-10"
              placeholder="至少 6 位"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <div className="flex items-end">
            <Button className="h-10 w-full whitespace-nowrap" disabled={submitting}>
              {submitting ? "创建中…" : `确认创建${label}`}
            </Button>
          </div>
        </form>
      </Card>

      <Card className="overflow-hidden">
        <CardHeading
          title={`现有${label}列表`}
          detail={
            isPartner
              ? "仅「已启用」的安装维护商会出现在服务工单派单列表中；停用后立即失效其 /partner 会话"
              : "停用集成测试账号后将立即失效其 /lab 会话并禁止再次登录"
          }
          action={
            <Button variant="secondary" className="px-3 py-1.5 text-xs" onClick={() => void loadAccounts()} disabled={loading}>
              {loading ? "刷新中…" : "刷新列表"}
            </Button>
          }
        />
        {loading && accounts.length === 0 ? (
          <LoadingState label={`正在读取${label}列表…`} />
        ) : accounts.length === 0 ? (
          <EmptyState title={`暂无${label}`} detail={`使用上方表单新建首个${label}。`} />
        ) : (
          <TableContainer>
            <table className="w-full min-w-[640px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#DCE4F0] bg-[#F6F8FC] text-xs font-medium text-slate-500">
                  <th scope="col" className="px-4 py-3">账号 ID</th>
                  <th scope="col" className="px-4 py-3">登录用户名</th>
                  <th scope="col" className="px-4 py-3">{isPartner ? "机构 / 显示名称" : "厂商 / 显示名称"}</th>
                  <th scope="col" className="px-4 py-3">访问入口</th>
                  <th scope="col" className="px-4 py-3">当前状态</th>
                  <th scope="col" className="px-4 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {accounts.map((account) => (
                  <tr key={account.accountId || account.username} className="hover:bg-[#F8FAFD]">
                    <td className="px-4 py-3 font-mono text-xs font-semibold tabular-nums text-[#163A70]">
                      {account.accountId || "—"}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs font-medium text-slate-800">
                      {account.username}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-900">
                      {account.displayName}
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex rounded-full border border-[#DCE4F0] bg-[#F2F6FC] px-2.5 py-0.5 font-mono text-[11px] font-medium text-[#163A70]">
                        {portalPath}
                      </span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <StatusBadge status={account.active ? "success" : "offline"}>
                        {account.active ? "已启用" : "已停用"}
                      </StatusBadge>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex flex-nowrap items-center justify-end gap-1.5 whitespace-nowrap">
                        <Button
                          variant="secondary"
                          className="shrink-0 whitespace-nowrap px-2.5 py-1 text-xs"
                          onClick={() => openEditAccount(account)}
                        >
                          修改
                        </Button>
                        <Button
                          variant="secondary"
                          className={`shrink-0 whitespace-nowrap px-2.5 py-1 text-xs ${account.active ? "text-red-700 hover:bg-red-50" : "text-[#163A70]"}`}
                          disabled={togglingUser === account.username}
                          onClick={() => {
                            if (account.active) {
                              setPendingDisableAccount(account);
                            } else {
                              void executeToggle(account, true);
                            }
                          }}
                        >
                          {togglingUser === account.username
                            ? "处理中…"
                            : account.active
                              ? "停用账号"
                              : "启用账号"}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableContainer>
        )}
      </Card>

      <FormDialog
        open={editingAccount !== null}
        title={`修改${label}`}
        subtitle={editingAccount ? `账号 ID：${editingAccount.accountId}（不可变更）` : undefined}
        onClose={() => setEditingAccount(null)}
      >
        <form onSubmit={(event) => void handleSaveAccountEdit(event)} className="space-y-3.5">
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-600">账号 ID</span>
            <input
              disabled
              className="form-input h-10 bg-slate-50 font-mono text-slate-500"
              value={editingAccount?.accountId ?? ""}
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-600">登录用户名</span>
            <input
              required
              minLength={3}
              maxLength={40}
              pattern="[a-zA-Z0-9_\-]+"
              className="form-input h-10 font-mono"
              value={editUsername}
              onChange={(event) => setEditUsername(event.target.value)}
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-600">
              {isPartner ? "机构 / 显示名称" : "厂商 / 显示名称"}
            </span>
            <input
              required
              className="form-input h-10"
              value={editDisplayName}
              onChange={(event) => setEditDisplayName(event.target.value)}
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-slate-600">新密码</span>
            <input
              type="password"
              autoComplete="new-password"
              minLength={editPassword ? 6 : undefined}
              className="form-input h-10"
              placeholder="留空则不修改"
              value={editPassword}
              onChange={(event) => setEditPassword(event.target.value)}
            />
          </label>
          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              className="px-3.5 py-1.5 text-xs"
              onClick={() => setEditingAccount(null)}
            >
              取消
            </Button>
            <Button className="px-4 py-1.5 text-xs" disabled={savingEdit}>
              {savingEdit ? "保存中…" : "保存修改"}
            </Button>
          </div>
        </form>
      </FormDialog>

      <ConfirmDialog
        open={pendingDisableAccount !== null}
        title={pendingDisableAccount ? `停用${label}：${pendingDisableAccount.username}` : ""}
        description={
          pendingDisableAccount
            ? isPartner
              ? `确认停用安装维护商「${pendingDisableAccount.displayName}」（${pendingDisableAccount.username}）？停用后将无法继续派单，且其已登录的 /partner 会话将立即失效。`
              : `确认停用集成测试账号「${pendingDisableAccount.displayName}」（${pendingDisableAccount.username}）？停用后其已登录的 /lab 会话将立即失效且禁止再次登录。`
            : ""
        }
        confirmLabel="确认停用"
        tone="danger"
        onConfirm={() => {
          const target = pendingDisableAccount;
          setPendingDisableAccount(null);
          if (target) void executeToggle(target, false);
        }}
        onCancel={() => setPendingDisableAccount(null)}
      />
    </div>
  );
}

function ChargerConfigStickerModal({
  params,
  onClose,
  onNotice,
}: {
  params: ChargerConnectionParams;
  onClose: () => void;
  onNotice: (notice: Notice) => void;
}) {
  const [copiedKey, setCopiedKey] = useState("");
  const copyTimerRef = useRef<number | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useDialogLightDismissFallback(dialogRef, true);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) {
      dialog.returnValue = "";
      dialog.showModal();
    }
    return () => {
      if (dialog.open) {
        dialog.close("");
      }
    };
  }, []);

  const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const ocppUrl = `${wsProto}//${window.location.host}${params.ocppPath}`;
  const payUrl = `${window.location.origin}${params.payPath}`;
  const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=240x240&data=${encodeURIComponent(payUrl)}`;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const items = [
    { key: "orgId", label: "场站租户 ID（orgId）", value: params.organizationId },
    { key: "chargePointId", label: "桩号（chargePointId）", value: params.chargePointId },
    { key: "ocppUrl", label: "OCPP 1.6J 接入地址", value: ocppUrl },
    { key: "accessSecret", label: "设备 Basic Auth 鉴权密钥", value: params.accessSecret },
    { key: "payUrl", label: "桩贴扫码地址", value: payUrl },
  ];

  async function copyItem(key: string, label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      onNotice({ message: `${label}已复制`, tone: "success" });
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? "" : current));
        copyTimerRef.current = null;
      }, 2000);
    } catch (error) {
      onNotice({
        message: error instanceof Error ? `复制失败：${error.message}` : "复制失败，请检查浏览器剪贴板权限",
        tone: "error",
      });
    }
  }

  function printSticker() {
    const printWindow = window.open("", "_blank", "width=440,height=600");
    if (!printWindow) {
      onNotice({ message: "浏览器阻止了打印窗口，请允许弹出窗口后重试", tone: "error" });
      return;
    }

    const doc = printWindow.document;
    doc.title = `充电桩贴纸 - ${params.chargePointId}`;
    const style = doc.createElement("style");
    style.textContent = `
      body { margin: 0; padding: 24px; font-family: sans-serif; color: #0F172A; }
      .sticker { width: 320px; margin: 0 auto; border: 2px solid #163A70; border-radius: 12px; overflow: hidden; text-align: center; }
      .head { padding: 14px; color: white; background: #163A70; font-weight: 700; }
      .site { margin-top: 4px; font-size: 12px; font-weight: 400; }
      .body { padding: 16px; }
      .spot { color: #52637A; font-size: 13px; }
      .cp { margin: 8px 0; color: #163A70; font: 700 20px ui-monospace, monospace; }
      img { width: 190px; height: 190px; object-fit: contain; }
      .foot { padding: 10px; background: #EBF2FA; color: #163A70; font-size: 11px; }
      @media print { body { padding: 0; } }
    `;
    const sticker = doc.createElement("main");
    sticker.className = "sticker";
    const header = doc.createElement("header");
    header.className = "head";
    header.append(doc.createTextNode("DSUnit · 扫码充电"));
    const site = doc.createElement("div");
    site.className = "site";
    site.textContent = params.siteName;
    header.append(site);

    const body = doc.createElement("section");
    body.className = "body";
    const spot = doc.createElement("div");
    spot.className = "spot";
    spot.textContent = params.spotLabel || "充电车位";
    const chargePoint = doc.createElement("div");
    chargePoint.className = "cp";
    chargePoint.textContent = params.chargePointId;
    const qr = doc.createElement("img");
    qr.alt = "扫码充电";
    qr.src = qrUrl;
    const payment = doc.createElement("div");
    payment.className = "spot";
    payment.textContent = "微信扫码 · 预付直充";
    body.append(spot, chargePoint, qr, payment);

    const footer = doc.createElement("footer");
    footer.className = "foot";
    footer.textContent = "东山优能 DSUnit · 客服 / 报修请扫码查看";
    sticker.append(header, body, footer);
    doc.head.append(style);
    doc.body.replaceChildren(sticker);

    const print = () => {
      printWindow.focus();
      printWindow.print();
    };
    if (qr.complete) print();
    else {
      qr.onload = print;
      qr.onerror = print;
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="ds-dialog m-auto w-[calc(100%-2rem)] max-w-2xl"
      {...({ closedby: "any" } as Record<string, string>)}
      onClose={(event) => {
        event.currentTarget.returnValue = "";
        onCloseRef.current();
      }}
    >
      <Card className="w-full overflow-hidden border-[#DCE4F0] bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-[#DCE4F0] bg-[#F6F8FC] px-5 py-4">
          <div className="min-w-0">
            <p className="text-xs font-medium text-[#163A70]">平台总控 · 配置与桩贴</p>
            <h1 id={titleId} className="mt-0.5 text-base font-semibold text-slate-900">
              {params.chargePointId}
            </h1>
            <p className="mt-0.5 text-xs text-slate-500">
              {params.siteName} · {params.spotLabel} · {params.model} ({params.ratedKw} kW)
            </p>
          </div>
          <button
            type="button"
            autoFocus
            aria-label="关闭弹窗"
            className="rounded-md px-2 py-1 text-base leading-none text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
            onClick={() => dialogRef.current?.close("close")}
          >
            ×
          </button>
        </div>
        <div className="grid gap-5 p-5 sm:grid-cols-[minmax(0,1fr)_208px]">
          <div className="divide-y divide-[#EDF2F8]">
            {items.map((item) => (
              <div key={item.key} className="flex items-end justify-between gap-2.5 py-2.5 first:pt-0 last:pb-0">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-slate-500">{item.label}</p>
                  <p className="mt-1 break-all rounded-lg border border-[#DCE4F0] bg-[#F6F8FC] px-3 py-1.5 font-mono text-xs leading-5 text-[#163A70]">
                    {item.value}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  className="h-8 shrink-0 whitespace-nowrap rounded-lg px-3 py-0 text-xs"
                  onClick={() => void copyItem(item.key, item.label, item.value)}
                >
                  {copiedKey === item.key ? "已复制" : "复制"}
                </Button>
              </div>
            ))}
          </div>
          <div className="flex flex-col items-center justify-between rounded-xl border border-[#DCE4F0] bg-[#F8FAFD] p-4 text-center">
            <div>
              <p className="text-xs font-medium text-[#163A70]">扫码充电桩贴预览</p>
              <img
                src={qrUrl}
                alt={`${params.chargePointId} 桩贴二维码`}
                width={152}
                height={152}
                className="mx-auto mt-3 aspect-square w-38 rounded-lg border border-[#DCE4F0] bg-white p-2"
              />
              <p className="mt-2.5 font-mono text-xs font-semibold text-[#163A70]">
                {params.chargePointId}
              </p>
              <p className="mt-0.5 break-all text-[11px] text-slate-500">{params.spotLabel}</p>
            </div>
            <div className="mt-4 flex w-full flex-col gap-2">
              <Button
                variant="primary"
                className="h-9 w-full rounded-lg px-4 text-sm font-medium"
                onClick={printSticker}
              >
                打印桩贴
              </Button>
              <a
                href={payUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 w-full items-center justify-center rounded-lg border border-[#DCE4F0] bg-white px-4 text-sm font-medium text-[#163A70] transition-colors hover:bg-[#EBF2FA]"
              >
                打开扫码测试页
              </a>
            </div>
          </div>
        </div>
      </Card>
    </dialog>
  );
}

interface AllSitesRevenueSummary {
  orgId: "all";
  siteName: string;
  generatedAt: string;
  sites: Array<{
    orgId: string;
    siteName: string;
    chargerCount: number;
    finance: RevenueReport["finance"];
  }>;
  totals: {
    chargerCount: number;
    totalKwh: number;
    b2cOrderCount: number;
    b2cActualFen: number;
    b2cSvcFen: number;
    hostShareFen: number;
    dsunitNetFen: number;
    b2bPayableFen: number;
  };
}

function AllSitesBillingSummary({
  overview,
  runMutation,
  busyKey,
  onSelectOrg,
}: {
  overview: Overview | null;
  runMutation: (
    key: string,
    action: () => Promise<unknown>,
    successMessage: string,
    refresh?: boolean
  ) => Promise<boolean>;
  busyKey: string;
  onSelectOrg?: (orgId: string) => void;
}) {
  const [summary, setSummary] = useState<AllSitesRevenueSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    apiClient<AllSitesRevenueSummary>("/api/ops/reports?orgId=all")
      .then((data) => {
        if (active) setSummary(data);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : "全平台营收汇总加载失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading && !summary) {
    return <LoadingState label="正在汇总全平台分站营收与分账数据…" />;
  }

  if (error) {
    return (
      <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
        {error}
      </div>
    );
  }

  if (!summary) return null;

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Card className="border-[#DCE4F0] bg-white p-4">
          <p className="text-xs font-medium text-slate-500">纳管场站 / 桩数</p>
          <p className="mt-2.5 text-2xl font-semibold tabular-nums text-[#0F172A]">
            {summary.sites.length}
            <span className="ml-1 text-sm font-normal text-slate-400">
              站 · {summary.totals.chargerCount} 台
            </span>
          </p>
        </Card>
        <Card className="border-[#DCE4F0] bg-white p-4">
          <p className="text-xs font-medium text-slate-500">全平台累计电量</p>
          <p className="mt-2.5 text-2xl font-semibold tabular-nums text-[#0F172A]">
            {summary.totals.totalKwh.toFixed(2)}
            <span className="ml-1 text-sm font-normal text-slate-400">kWh</span>
          </p>
        </Card>
        <Card className="border-[#DCE4F0] bg-white p-4">
          <p className="text-xs font-medium text-slate-500">B2C 车主实付合计</p>
          <p className="mt-2.5 text-2xl font-semibold tabular-nums text-[#163A70]">
            {money(summary.totals.b2cActualFen)}
          </p>
          <p className="mt-1 text-xs text-slate-400">{summary.totals.b2cOrderCount} 笔扫码订单</p>
        </Card>
        <Card className="border-[#C9D8EE] bg-[#F2F6FC] p-4">
          <p className="text-xs font-medium text-[#355582]">B2C 平台净留存 / 场地方分成</p>
          <p className="mt-2.5 text-2xl font-semibold tabular-nums text-[#163A70]">
            {money(summary.totals.dsunitNetFen)}
          </p>
          <p className="mt-1 text-xs tabular-nums text-[#5B7496]">
            场地方分成合计 {money(summary.totals.hostShareFen)}
          </p>
        </Card>
        <Card className="border-[#DCE4F0] bg-white p-4">
          <p className="text-xs font-medium text-slate-500">B2B 应收服务费合计</p>
          <p className="mt-2.5 text-2xl font-semibold tabular-nums text-[#163A70]">
            {money(summary.totals.b2bPayableFen)}
          </p>
        </Card>
      </div>

      <Card className="overflow-hidden border-[#DCE4F0]">
        <CardHeading
          title="分站营收报表与 B2B / B2C 分账汇总"
          detail="当前为全平台汇总视图；点击「查看站点明细」可切换至对应场站查看会话、订单与电价配置"
        />
        {summary.sites.length === 0 ? (
          <EmptyState title="暂无场站数据" detail="创建场站并接入设备后，将按站点汇总展示营收与分账。" />
        ) : (
          <TableContainer>
            <table className="w-full min-w-[960px] text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">场站名称</th>
                  <th className="px-4 py-3 text-right font-medium">电量 kWh（扫码 / RFID）</th>
                  <th className="px-4 py-3 text-right font-medium">B2C 车主实付</th>
                  <th className="px-4 py-3 text-right font-medium">B2C 场地方分成</th>
                  <th className="px-4 py-3 text-right font-medium">B2C 平台净留存</th>
                  <th className="px-4 py-3 text-right font-medium">B2B 应收服务费</th>
                  <th className="px-4 py-3 font-medium">B2B 结算方式</th>
                  <th className="px-4 py-3 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {summary.sites.map((site) => {
                  const totalSiteKwh = site.finance.scanTotalKwh + site.finance.rfidTotalKwh;
                  return (
                    <tr key={site.orgId} className="hover:bg-[#F8FAFD]">
                      <td className="px-4 py-3.5">
                        <div className="font-medium text-slate-900">{site.siteName}</div>
                        <div className="mt-0.5 text-xs tabular-nums text-slate-400">
                          纳管 {site.chargerCount} 台 · 扫码 {site.finance.b2cOrderCount} 笔
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        <div className="font-medium text-slate-800">{totalSiteKwh.toFixed(2)}</div>
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          {site.finance.scanTotalKwh.toFixed(2)} / {site.finance.rfidTotalKwh.toFixed(2)}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums text-slate-800">
                        {money(site.finance.b2cActualFen)}
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums text-slate-700">
                        {money(site.finance.hostShareFen)}
                        <span className="mt-0.5 block text-[11px] text-slate-400">
                          比例 {site.finance.hostSharePct}%
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-right font-semibold tabular-nums text-[#163A70]">
                        {money(site.finance.dsunitNetFen)}
                      </td>
                      <td className="px-4 py-3.5 text-right font-semibold tabular-nums text-[#163A70]">
                        {money(site.finance.b2bSettlement.payableFen)}
                      </td>
                      <td className="px-4 py-3.5">
                        <StatusBadge
                          status={site.finance.b2bSettlement.triggeredMinimum ? "warning" : "success"}
                        >
                          {site.finance.b2bSettlement.triggeredMinimum ? "触发月度保底" : "按实际电量结算"}
                        </StatusBadge>
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <Button
                          variant="secondary"
                          className="border-[#163A70]/30 bg-[#F2F6FC] px-3 py-1.5 text-xs text-[#163A70] hover:bg-[#E4EEF9]"
                          onClick={() => onSelectOrg?.(site.orgId)}
                        >
                          查看站点明细
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableContainer>
        )}
      </Card>

      <ChargingSessionsCard
        orgId="all"
        overview={overview}
        sessions={overview?.sessions ?? []}
        orders={overview?.orders ?? []}
        attempts={overview?.failedStartAttempts ?? []}
        organizations={overview?.organizations ?? []}
        runMutation={runMutation}
        busyKey={busyKey}
        showSite
      />
    </div>
  );
}

function isFailedStartOrder(order: PaymentOrder): boolean {
  return (
    order.startFailed === true ||
    order.status === "START_FAILED" ||
    order.status === "CLOSED" ||
    (!order.ocppTransactionId && Boolean(order.stopReason))
  );
}

function formatStartFailureReason(order: PaymentOrder): { label: string; code?: string } {
  const raw = order.stopReason ?? "";
  let label = order.startFailureReason ?? order.stopReasonLabel;
  if (!label) {
    if (raw === "START_TIMEOUT_45S") label = "启动超时（45 秒未收到桩端响应）";
    else if (raw.startsWith("REMOTE_START_")) label = "桩端拒启";
    else if (raw === "SERVER_RESTARTED_BEFORE_SESSION_START") label = "启桩期间服务重启中断";
    else if (order.status === "CLOSED") label = "超时未支付关闭";
    else if (/offline|not connected|timed out|timeout|failed/i.test(raw)) label = "桩离线/指令失败";
    else label = raw || "启动失败";
  }
  return { label, code: raw && raw !== label ? raw : undefined };
}

function ChargingSessionsCard({
  orgId,
  overview,
  sessions,
  orders,
  attempts,
  organizations,
  runMutation,
  busyKey,
  showSite = false,
}: {
  orgId: string;
  overview: Overview | null;
  sessions: ChargeSession[];
  orders: PaymentOrder[];
  attempts: FailedStartAttempt[];
  organizations: Organization[];
  runMutation: (
    key: string,
    action: () => Promise<unknown>,
    successMessage: string,
    refresh?: boolean
  ) => Promise<boolean>;
  busyKey: string;
  showSite?: boolean;
}) {
  const orgNameMap = new Map(organizations.map((org) => [org.id, org.name]));
  const orderByTxId = new Map(
    orders
      .filter((order) => order.ocppTransactionId !== undefined)
      .map((order) => [order.ocppTransactionId!, order])
  );

  type UnifiedSessionRow = {
    key: string;
    idText: string;
    chargePointId: string;
    organizationId?: string;
    sourceText: string;
    kwhText: string;
    actualFen: number;
    startedAt: string;
    stoppedAt?: string;
    statusText: string;
    statusTone: string;
    reasonText: string;
    reasonCode?: string;
    isErrorReason?: boolean;
    activeTransactionId?: number;
  };

  const rows: UnifiedSessionRow[] = [
    ...sessions.map((session) => {
      const matchedOrder = orderByTxId.get(session.transactionId);
      const actualFen = matchedOrder
        ? matchedOrder.actualFen
        : Math.round((session.estimatedCost ?? 0) * 100);
      return {
        key: `tx:${session.transactionId}`,
        idText: String(session.transactionId),
        chargePointId: session.chargePointId,
        organizationId: session.organizationId,
        sourceText: `${session.triggerSource} · ${session.idTag}`,
        kwhText: kwhForSession(session).toFixed(3),
        actualFen,
        startedAt: session.startedAt,
        stoppedAt: session.stoppedAt,
        statusText: session.stoppedAt ? "已结束" : "进行中",
        statusTone: session.stoppedAt ? "offline" : "online",
        reasonText: session.stopReasonLabel ?? session.stopReason ?? "—",
        activeTransactionId: session.stoppedAt ? undefined : session.transactionId,
      };
    }),
    ...orders.filter(isFailedStartOrder).map((order) => {
      const reason = formatStartFailureReason(order);
      const refundTag =
        order.status === "COMPLETED" && order.refundFen > 0
          ? "启动失败 · 已退款"
          : order.status === "REFUNDING"
            ? "启动失败 · 退款中"
            : order.status === "REFUND_FAILED"
              ? "启动失败 · 退款失败"
              : "启动失败";
      const statusTone =
        order.status === "REFUNDING" ? "pending" : "error";
      return {
        key: `failed-order:${order.outTradeNo}`,
        idText: order.outTradeNo,
        chargePointId: order.chargePointId,
        organizationId: order.organizationId,
        sourceText: "扫码预付",
        kwhText: "0.00",
        actualFen: 0,
        startedAt: order.createdAt,
        stoppedAt: order.stoppedAt ?? order.createdAt,
        statusText: refundTag,
        statusTone,
        reasonText: reason.label,
        reasonCode: reason.code,
        isErrorReason: true,
      };
    }),
    ...attempts.map((attempt) => ({
      key: `failed-rfid:${attempt.id}`,
      idText: attempt.idTag,
      chargePointId: attempt.chargePointId,
      organizationId: attempt.organizationId,
      sourceText: `RFID 刷卡 · ${attempt.action}`,
      kwhText: "0.00",
      actualFen: 0,
      startedAt: attempt.occurredAt,
      stoppedAt: attempt.occurredAt,
      statusText: attempt.action === "Authorize" ? "启动失败 · 鉴权拒绝" : "启动失败 · 启充拒绝",
      statusTone: "error",
      reasonText: attempt.reasonLabel,
      reasonCode: attempt.status,
      isErrorReason: true,
    })),
  ].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));

  const [pendingForceSessionId, setPendingForceSessionId] = useState<number | null>(null);

  return (
    <Card className="overflow-hidden">
      <CardHeading
        title="充电会话"
        detail="合并展示正常充电会话及启动失败记录（按时间倒序）；导出入口提供完整 CSV 流水"
        action={
          !showSite ? (
            <a
              href={`/api/ops/sessions/export.csv?orgId=${encodeURIComponent(orgId)}`}
              className="inline-flex items-center rounded-md border border-[#DCE4F0] bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              导出会话 CSV
            </a>
          ) : undefined
        }
      />
      {!overview ? (
        <LoadingState label="正在读取会话…" />
      ) : rows.length === 0 ? (
        <EmptyState title="暂无充电会话" detail="设备启动充电或发生启动失败记录后，会显示在此处。" />
      ) : (
        <TableContainer>
          <table className="w-full min-w-[1060px] text-left text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="px-4 py-3 font-medium">交易 / 会话 ID</th>
                <th className="px-4 py-3 font-medium">充电桩</th>
                {showSite && <th className="px-4 py-3 font-medium">所属场站</th>}
                <th className="px-4 py-3 font-medium">来源 / 卡号</th>
                <th className="px-4 py-3 text-right font-medium">电量 kWh</th>
                <th className="px-4 py-3 text-right font-medium">实收</th>
                <th className="px-4 py-3 font-medium">开始时间</th>
                <th className="px-4 py-3 font-medium">结束时间</th>
                <th className="px-4 py-3 font-medium">状态</th>
                <th className="px-4 py-3 font-medium">停充/失败原因</th>
                <th className="px-4 py-3 font-medium">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row) => {
                const siteLabel = row.organizationId
                  ? (orgNameMap.get(row.organizationId) ?? row.organizationId)
                  : "—";
                return (
                  <tr key={row.key}>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums">{row.idText}</td>
                    <td className="px-4 py-3 font-medium text-slate-800">{row.chargePointId}</td>
                    {showSite && (
                      <td className="px-4 py-3 text-xs text-slate-600">{siteLabel}</td>
                    )}
                    <td className="px-4 py-3 text-slate-600">{row.sourceText}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{row.kwhText}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{money(row.actualFen)}</td>
                    <td className="px-4 py-3 text-xs tabular-nums whitespace-nowrap">{time(row.startedAt)}</td>
                    <td className="px-4 py-3 text-xs tabular-nums whitespace-nowrap">{time(row.stoppedAt)}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <StatusBadge status={row.statusTone}>{row.statusText}</StatusBadge>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div className={row.isErrorReason ? "font-medium text-red-700" : "text-slate-600"}>
                        {row.reasonText}
                      </div>
                      {row.reasonCode && (
                        <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                          {row.reasonCode}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {row.activeTransactionId !== undefined ? (
                        <Button
                          variant="secondary"
                          className="px-2.5 py-1.5 text-xs"
                          disabled={busyKey === `force-session:${row.activeTransactionId}`}
                          onClick={() => {
                            setPendingForceSessionId(row.activeTransactionId!);
                          }}
                        >
                          强制结单
                        </Button>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableContainer>
      )}
      <ConfirmDialog
        open={pendingForceSessionId !== null}
        title={pendingForceSessionId !== null ? `强制结束会话 #${pendingForceSessionId}` : ""}
        description={pendingForceSessionId !== null ? `确认强制结束会话 #${pendingForceSessionId}？系统将按当前电表读数结算并退还差额。` : ""}
        confirmLabel="确认强制结单"
        tone="danger"
        onConfirm={() => {
          const txId = pendingForceSessionId;
          setPendingForceSessionId(null);
          if (txId === null) return;
          void runMutation(
            `force-session:${txId}`,
            () => apiClient("/api/ops/pay/force-close", {
              method: "POST",
              body: JSON.stringify({ transactionId: txId }),
            }),
            `会话 #${txId} 已强制结单`
          );
        }}
        onCancel={() => setPendingForceSessionId(null)}
      />
    </Card>
  );
}

function BillingModule({
  orgId,
  overview,
  user,
  runMutation,
  busyKey,
  onSelectOrg,
}: {
  orgId: string;
  overview: Overview | null;
  user: User;
  runMutation: (
    key: string,
    action: () => Promise<unknown>,
    successMessage: string,
    refresh?: boolean
  ) => Promise<boolean>;
  busyKey: string;
  onSelectOrg?: (orgId: string) => void;
}) {
  if (user.role === "super_admin" && orgId === "all") {
    return (
      <AllSitesBillingSummary
        overview={overview}
        runMutation={runMutation}
        busyKey={busyKey}
        onSelectOrg={onSelectOrg}
      />
    );
  }
  return (
    <SingleSiteBillingModule
      orgId={orgId}
      overview={overview}
      user={user}
      runMutation={runMutation}
      busyKey={busyKey}
    />
  );
}

function SingleSiteBillingModule({
  orgId,
  overview,
  user,
  runMutation,
  busyKey,
}: {
  orgId: string;
  overview: Overview | null;
  user: User;
  runMutation: (
    key: string,
    action: () => Promise<unknown>,
    successMessage: string,
    refresh?: boolean
  ) => Promise<boolean>;
  busyKey: string;
}) {
  const [showTariff, setShowTariff] = useState(false);
  const [chargerCount, setChargerCount] = useState(10);
  const [extraKwh, setExtraKwh] = useState(0);
  const [report, setReport] = useState<RevenueReport | null>(null);
  const [loadingReport, setLoadingReport] = useState(true);
  const [reportError, setReportError] = useState("");
  const [tariffConfig, setTariffConfig] = useState<TariffConfig | null>(null);
  const [tariffError, setTariffError] = useState("");
  const sessions = overview?.sessions ?? [];
  const orders = overview?.orders ?? [];

  useEffect(() => {
    let active = true;
    setTariffConfig(null);
    setTariffError("");
    apiClient<TariffConfig>(`/api/ops/tariff?orgId=${encodeURIComponent(orgId)}`)
      .then((config) => {
        if (active) setTariffConfig(config);
      })
      .catch((error: unknown) => {
        if (active) setTariffError(error instanceof Error ? error.message : "费率读取失败");
      });
    return () => {
      active = false;
    };
  }, [orgId]);

  useEffect(() => {
    let active = true;
    setLoadingReport(true);
    setReportError("");
    apiClient<RevenueReport>(
      `/api/ops/reports?orgId=${encodeURIComponent(orgId)}&chargerCount=${chargerCount}&extraKwh=${extraKwh}`
    )
      .then((data) => {
        if (active) setReport(data);
      })
      .catch((error: unknown) => {
        if (active) setReportError(error instanceof Error ? error.message : "营收报表加载失败");
      })
      .finally(() => {
        if (active) setLoadingReport(false);
      });
    return () => {
      active = false;
    };
  }, [chargerCount, extraKwh, orgId]);

  const prices48 =
    tariffConfig?.tariff.slots.length === 48
      ? [...tariffConfig.tariff.slots]
          .sort((left, right) => left.slot - right.slot)
          .map((slot) => (slot.elecPriceLi + slot.svcPriceLi) / 1000)
      : undefined;
  const revenueSlices = report
    ? [
        {
          label: "B2C 基础电费",
          value: report.finance.b2cElecFen / 100,
          color: "#163A70",
        },
        {
          label: "B2C 服务费",
          value: report.finance.b2cSvcFen / 100,
          color: "#2B5EA7",
        },
        {
          label: "B2B 月度保底",
          value: report.finance.b2bSettlement.triggeredMinimum
            ? report.finance.b2bSettlement.payableFen / 100
            : 0,
          color: "#7EA6D8",
        },
        {
          label: "B2B 按度结算",
          value: report.finance.b2bSettlement.triggeredMinimum
            ? 0
            : report.finance.b2bSettlement.payableFen / 100,
          color: "#0F8A5F",
        },
      ]
    : [];

  const [pendingForceOrderNo, setPendingForceOrderNo] = useState<string | null>(null);

  return (
    <div className="space-y-5">
      {tariffError && (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          场站费率读取失败：{tariffError}
        </div>
      )}
      <div className="grid gap-4 xl:grid-cols-2">
        <TariffStepChart prices48={prices48} />
        <RevenueDonutChart
          title="B2C / B2B 结算构成"
          subtitle="按当前场站营收报表结算口径汇总"
          slices={revenueSlices}
        />
      </div>
      <ChargingSessionsCard
        orgId={orgId}
        overview={overview}
        sessions={sessions}
        orders={orders}
        attempts={overview?.failedStartAttempts ?? []}
        organizations={overview?.organizations ?? []}
        runMutation={runMutation}
        busyKey={busyKey}
      />

      <Card className="overflow-hidden">
        <CardHeading title="扫码交易流水" detail="展示当前场站的预付、结算与退款状态" />
        {!overview ? (
          <LoadingState label="正在读取交易…" />
        ) : orders.length === 0 ? (
          <EmptyState title="暂无交易流水" detail="当前场站尚无扫码充电交易记录。" />
        ) : (
          <TableContainer>
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">商户单号</th>
                  <th className="px-4 py-3 font-medium">设备</th>
                  <th className="px-4 py-3 font-medium">状态</th>
                  <th className="px-4 py-3 text-right font-medium">电量 kWh</th>
                  <th className="px-4 py-3 text-right font-medium">预付</th>
                  <th className="px-4 py-3 text-right font-medium">实收</th>
                  <th className="px-4 py-3 text-right font-medium">退款</th>
                  <th className="px-4 py-3 font-medium">时间</th>
                  <th className="px-4 py-3 font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {orders.map((order) => (
                  <tr key={order.outTradeNo}>
                    <td className="px-4 py-3 font-mono text-xs">{order.outTradeNo}</td>
                    <td className="px-4 py-3">{order.chargePointId}</td>
                    <td className="px-4 py-3"><StatusBadge status={order.status === "COMPLETED" || order.status === "CHARGING" ? "success" : order.status === "REFUND_FAILED" || order.status === "START_FAILED" || order.status === "STALE_SESSION" ? "error" : "pending"}>{order.status}</StatusBadge></td>
                    <td className="px-4 py-3 text-right tabular-nums">{(order.totalEnergyWh / 1000).toFixed(2)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{money(order.prepaidFen)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {money(order.actualFen)}
                      <span className="mt-1 block whitespace-nowrap text-[10px] text-slate-400">
                        电 {money(order.elecFeeFen)} · 服 {money(order.svcFeeFen)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{money(order.refundFen)}</td>
                    <td className="px-4 py-3 text-xs tabular-nums whitespace-nowrap">{time(order.stoppedAt ?? order.createdAt)}</td>
                    <td className="px-4 py-3">
                      {order.status === "CHARGING" ? (
                        <Button
                          variant="secondary"
                          className="px-2.5 py-1.5 text-xs"
                          disabled={busyKey === `stop-order:${order.outTradeNo}`}
                          onClick={() => void runMutation(
                            `stop-order:${order.outTradeNo}`,
                            () => apiClient("/api/ops/pay/stop", {
                              method: "POST",
                              body: JSON.stringify({ outTradeNo: order.outTradeNo }),
                            }),
                            "已发送停止充电指令"
                          )}
                        >
                          停止充电
                        </Button>
                      ) : order.status === "STOPPING" || order.status === "STALE_SESSION" ? (
                        <Button
                          variant="secondary"
                          className="px-2.5 py-1.5 text-xs"
                          disabled={busyKey === `force-order:${order.outTradeNo}`}
                          onClick={() => setPendingForceOrderNo(order.outTradeNo)}
                        >
                          强制结单
                        </Button>
                      ) : <span className="text-xs text-slate-400">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableContainer>
        )}
        <ConfirmDialog
          open={pendingForceOrderNo !== null}
          title="强制结单并退差"
          description="确认按当前电表读数强制结单，并处理剩余预付款？"
          confirmLabel="确认强制结单"
          tone="danger"
          onConfirm={() => {
            const outTradeNo = pendingForceOrderNo;
            setPendingForceOrderNo(null);
            if (!outTradeNo) return;
            void runMutation(
              `force-order:${outTradeNo}`,
              () => apiClient("/api/ops/pay/force-close", {
                method: "POST",
                body: JSON.stringify({ outTradeNo }),
              }),
              "订单已强制结单"
            );
          }}
          onCancel={() => setPendingForceOrderNo(null)}
        />
      </Card>

      <Card className="overflow-hidden">
        <CardHeading
          title="营收报表与 B2B / B2C 分账"
          detail={report?.siteName ?? orgId}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-xs text-slate-600">
                桩数
                <input className="form-input w-20 tabular-nums" type="number" min="1" max="100" value={chargerCount} onChange={(event) => setChargerCount(Number(event.target.value))} />
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-600">
                模拟电量 kWh
                <input className="form-input w-24 tabular-nums" type="number" min="0" step="100" value={extraKwh} onChange={(event) => setExtraKwh(Number(event.target.value))} />
              </label>
              <a
                href={`/api/ops/reports/employees.csv?orgId=${encodeURIComponent(orgId)}`}
                className="inline-flex items-center rounded-md border border-[#DCE4F0] bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                员工用电 CSV
              </a>
            </div>
          }
        />
        {loadingReport && !report ? (
          <LoadingState label="正在汇总营收报表…" />
        ) : reportError ? (
          <div role="alert" className="p-5 text-sm text-red-700">{reportError}</div>
        ) : report ? (
          <div className="grid gap-5 p-5 xl:grid-cols-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-800">B2C 扫码月度分账</h3>
              <div className="mt-3 divide-y divide-slate-100">
                <FinanceRow label="扫码订单 / 充电量" value={`${report.finance.b2cOrderCount} 笔 / ${report.finance.scanTotalKwh.toFixed(2)} kWh`} />
                <FinanceRow label="车主实付" value={money(report.finance.b2cActualFen)} />
                <FinanceRow label="基础电费" value={money(report.finance.b2cElecFen)} />
                <FinanceRow label="毛服务费" value={money(report.finance.b2cSvcFen)} />
                <FinanceRow label={`微信通道费 (${(report.finance.wxFeeRateBp / 100).toFixed(2)}%)`} value={`−${money(report.finance.wxFeeFen)}`} />
                <FinanceRow label={`场地方分成 (${report.finance.hostSharePct}%)`} value={money(report.finance.hostShareFen)} />
                <FinanceRow label="平台净服务费留存" value={money(report.finance.dsunitNetFen)} strong />
              </div>
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-800">B2B 月度保底结算</h3>
              <div className="mt-3 divide-y divide-slate-100">
                <FinanceRow label="托管桩数" value={`${report.finance.b2bSettlement.chargerCount} 台`} />
                <FinanceRow label="RFID 实测电量" value={`${report.finance.rfidTotalKwh.toFixed(2)} kWh`} />
                <FinanceRow label="账单总电量" value={`${report.finance.b2bSettlement.totalKwh.toFixed(2)} kWh`} />
                <FinanceRow label="月度保底" value={money(report.finance.b2bSettlement.siteMinGuaranteeFen)} />
                <FinanceRow label="按度实结金额" value={money(report.finance.b2bSettlement.actualByEnergyFen)} />
                <FinanceRow label="应收服务费" value={money(report.finance.b2bSettlement.payableFen)} strong />
                <div className="flex items-center justify-between py-2 text-sm">
                  <span className="text-slate-500">结算方式</span>
                  <StatusBadge status={report.finance.b2bSettlement.triggeredMinimum ? "warning" : "success"}>
                    {report.finance.b2bSettlement.triggeredMinimum ? "触发月度保底" : "按实际电量结算"}
                  </StatusBadge>
                </div>
              </div>
            </div>
            <div className="xl:col-span-2">
              <h3 className="text-sm font-semibold text-slate-800">员工 RFID 分卡用电</h3>
              {report.employeeReport.length === 0 ? (
                <EmptyState title="暂无员工刷卡记录" detail="有 RFID 充电或账变记录后将汇总显示。" />
              ) : (
                <div className="mt-3">
                  <TableContainer>
                    <table className="w-full min-w-[780px] text-left text-sm">
                      <thead className="bg-slate-50 text-xs text-slate-500">
                        <tr>
                          <th className="px-4 py-3 font-medium">卡号 / 备注</th>
                          <th className="px-4 py-3 font-medium">模式</th>
                          <th className="px-4 py-3 text-right font-medium">充值</th>
                          <th className="px-4 py-3 text-right font-medium">消费</th>
                          <th className="px-4 py-3 text-right font-medium">余额</th>
                          <th className="px-4 py-3 text-right font-medium">累计电量 kWh</th>
                          <th className="px-4 py-3 font-medium">最近充电</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {report.employeeReport.map((employee) => (
                          <tr key={employee.idTag}>
                            <td className="px-4 py-3">
                              <span className="font-mono text-xs">{employee.idTag}</span>
                              <span className="ml-2 text-slate-600">{employee.label}</span>
                            </td>
                            <td className="px-4 py-3">{employee.billingMode === "prepaid" ? "储值补贴" : "月结统付"}</td>
                            <td className="px-4 py-3 text-right tabular-nums">{money(employee.topupFen)}</td>
                            <td className="px-4 py-3 text-right tabular-nums">{money(employee.consumedFen)}</td>
                            <td className="px-4 py-3 text-right tabular-nums">{employee.billingMode === "prepaid" ? money(employee.currentBalanceFen) : "不限额"}</td>
                            <td className="px-4 py-3 text-right tabular-nums">{employee.totalKwh.toFixed(2)} ({employee.sessionCount} 次)</td>
                            <td className="px-4 py-3 text-xs tabular-nums whitespace-nowrap">{time(employee.lastChargedAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </TableContainer>
                </div>
              )}
            </div>
          </div>
        ) : (
          <EmptyState title="暂无营收数据" detail="选择场站后可查看对应的分账汇总。" />
        )}
      </Card>

      <Card className="overflow-hidden">
        <CardHeading
          title="48 时段动态费率"
          detail="按半小时配置电费与服务费，更新后发布新费率版本"
          action={<Button variant="secondary" onClick={() => setShowTariff((visible) => !visible)}>{showTariff ? "收起配置" : "打开费率配置"}</Button>}
        />
        {showTariff && (
          <TariffEditor
            key={orgId}
            orgId={orgId}
            runMutation={runMutation}
            busyKey={busyKey}
          />
        )}
      </Card>

      {user.role === "super_admin" && (
        <p className="text-xs text-slate-500">
          总控账号当前查看场站：<span className="font-mono tabular-nums">{orgId}</span>
        </p>
      )}
    </div>
  );
}

interface RevenueReport {
  siteName: string;
  finance: {
    rfidTotalKwh: number;
    scanTotalKwh: number;
    b2cOrderCount: number;
    b2cActualFen: number;
    b2cElecFen: number;
    b2cSvcFen: number;
    wxFeeRateBp: number;
    wxFeeFen: number;
    hostSharePct: number;
    hostShareFen: number;
    dsunitNetFen: number;
    b2bSettlement: {
      chargerCount: number;
      totalKwh: number;
      siteMinGuaranteeFen: number;
      thresholdKwh: number;
      actualByEnergyFen: number;
      payableFen: number;
      triggeredMinimum: boolean;
    };
  };
  employeeReport: Array<{
    idTag: string;
    label: string;
    billingMode: "postpaid" | "prepaid";
    currentBalanceFen: number;
    topupFen: number;
    consumedFen: number;
    sessionCount: number;
    totalKwh: number;
    lastChargedAt: string;
  }>;
}

function FinanceRow({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2 text-sm">
      <span className="text-slate-500">{label}</span>
      <span className={`text-right tabular-nums ${strong ? "font-semibold text-[#163A70]" : "text-slate-800"}`}>{value}</span>
    </div>
  );
}

function TariffEditor({
  orgId,
  runMutation,
  busyKey,
}: {
  orgId: string;
  runMutation: (
    key: string,
    action: () => Promise<unknown>,
    successMessage: string,
    refresh?: boolean
  ) => Promise<boolean>;
  busyKey: string;
}) {
  const [config, setConfig] = useState<TariffConfig | null>(null);
  const [slots, setSlots] = useState<TariffSlot[]>([]);
  const [name, setName] = useState("");
  const [prices, setPrices] = useState<Record<TariffPeriod, { elec: number; service: number }>>({
    valley: { elec: 0.317, service: 0.2 },
    flat: { elec: 0.679, service: 0.2 },
    peak: { elec: 1.088, service: 0.2 },
    super_peak: { elec: 1.36, service: 0.2 },
  });
  const [draftRules, setDraftRules] = useState({
    safetyBufferYuan: 3,
    hostSharePct: 30,
    wxFeePct: 0.6,
    minFeePerChargerYuan: 50,
    b2bRateYuan: 0.15,
    flatFeeYuan: 0,
  });
  const [brush, setBrush] = useState<TariffPeriod>("valley");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    apiClient<TariffConfig>(`/api/ops/tariff?orgId=${encodeURIComponent(orgId)}`)
      .then((next) => {
        if (!active) return;
        setConfig(next);
        setSlots(next.tariff.slots);
        setName(next.tariff.name);
        const priceMap = { ...prices };
        for (const period of periods) {
          const sample = next.tariff.slots.find((slot) => slot.period === period.id);
          if (sample) {
            priceMap[period.id] = {
              elec: sample.elecPriceLi / 1000,
              service: sample.svcPriceLi / 1000,
            };
          }
        }
        setPrices(priceMap);
        setDraftRules({
          safetyBufferYuan: next.rules.safetyBufferFen / 100,
          hostSharePct: next.rules.hostSharePct,
          wxFeePct: next.rules.wxFeeRateBp / 100,
          minFeePerChargerYuan: next.rules.minFeePerChargerFen / 100,
          b2bRateYuan: next.rules.b2bUnitRateLi / 1000,
          flatFeeYuan: next.tariff.flatFeeFen / 100,
        });
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "费率读取失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
    // Load the draft once for each selected organization.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId]);

  function updatePrice(period: TariffPeriod, key: "elec" | "service", value: number) {
    const updated = { ...prices, [period]: { ...prices[period], [key]: value } };
    setPrices(updated);
    setSlots((current) =>
      current.map((slot) =>
        slot.period === period
          ? {
              ...slot,
              elecPriceLi: Math.round(updated[period].elec * 1000),
              svcPriceLi: Math.round(updated[period].service * 1000),
            }
          : slot
      )
    );
  }

  function paintSlot(slotIndex: number) {
    setSlots((current) =>
      current.map((slot) =>
        slot.slot === slotIndex
          ? {
              ...slot,
              period: brush,
              elecPriceLi: Math.round(prices[brush].elec * 1000),
              svcPriceLi: Math.round(prices[brush].service * 1000),
            }
          : slot
      )
    );
  }

  function applyPreset(kind: "b2c" | "b2b" | "flat") {
    if (kind === "flat") {
      const nextPrices = { ...prices, flat: { elec: 0.7, service: 0.3 } };
      setPrices(nextPrices);
      setName("全天一口价");
      setSlots(Array.from({ length: 48 }, (_, slot) => ({
        slot,
        period: "flat",
        elecPriceLi: 700,
        svcPriceLi: 300,
      })));
      return;
    }
    const service = kind === "b2c" ? 0.2 : 0.15;
    const nextPrices = {
      valley: { elec: 0.317, service },
      flat: { elec: 0.679, service },
      peak: { elec: 1.088, service },
      super_peak: { elec: 1.36, service },
    };
    setPrices(nextPrices);
    setName(kind === "b2c" ? "梅州工商业 B2C" : "梅州单位 B2B");
    setSlots(Array.from({ length: 48 }, (_, slot) => {
      const hour = Math.floor(slot / 2);
      const period: TariffPeriod =
        hour < 8 ? "valley" : (hour >= 10 && hour < 12) || (hour >= 14 && hour < 19) ? "peak" : "flat";
      return {
        slot,
        period,
        elecPriceLi: Math.round(nextPrices[period].elec * 1000),
        svcPriceLi: Math.round(nextPrices[period].service * 1000),
      };
    }));
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (slots.length !== 48) {
      setError("费率必须包含完整的 48 个半小时时段。");
      return;
    }
    const result = await runMutation(
      "save-tariff",
      async () => {
        const response = await apiClient<{ config: TariffConfig }>(
          `/api/ops/tariff?orgId=${encodeURIComponent(orgId)}`,
          {
            method: "POST",
            body: JSON.stringify({
              name,
              slots: slots.map((slot, index) => ({ ...slot, slot: index })),
              flatFeeFen: Math.round(draftRules.flatFeeYuan * 100),
              rules: {
                safetyBufferFen: Math.round(draftRules.safetyBufferYuan * 100),
                hostSharePct: draftRules.hostSharePct,
                wxFeeRateBp: Math.round(draftRules.wxFeePct * 100),
                minFeePerChargerFen: Math.round(draftRules.minFeePerChargerYuan * 100),
                b2bUnitRateLi: Math.round(draftRules.b2bRateYuan * 1000),
              },
            }),
          }
        );
        setConfig(response.config);
      },
      "费率模板已保存并发布",
      false
    );
    if (result) setError("");
  }

  if (loading) return <LoadingState label="正在读取费率模板…" />;
  if (error && !config) return <div role="alert" className="p-5 text-sm text-red-700">{error}</div>;
  if (!config) return <EmptyState title="费率模板不可用" detail={error || "暂时无法读取此场站的费率配置。"} />;

  return (
    <form onSubmit={(event) => void save(event)} className="space-y-5 p-5">
      {error && <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <label className="min-w-64 flex-1 text-xs font-medium text-slate-600">
          模板名称
          <input required className="form-input mt-1" value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <div className="text-xs tabular-nums text-slate-500">版本 v{config.tariff.version}</div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" className="px-3 py-1.5 text-xs" onClick={() => applyPreset("b2c")}>梅州 B2C 预设</Button>
          <Button type="button" variant="secondary" className="px-3 py-1.5 text-xs" onClick={() => applyPreset("b2b")}>梅州 B2B 预设</Button>
          <Button type="button" variant="secondary" className="px-3 py-1.5 text-xs" onClick={() => applyPreset("flat")}>全天一口价</Button>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {periods.map((period) => (
          <div key={period.id} className="rounded-md border border-[#DCE4F0] p-3">
            <div className="mb-3 flex items-center justify-between">
              <span className={`rounded px-2 py-1 text-xs font-medium ${periodTone[period.id]}`}>{period.label}</span>
              <span className="text-xs tabular-nums text-slate-500">
                {slots.filter((slot) => slot.period === period.id).length} 格
              </span>
            </div>
            <label className="block text-xs text-slate-500">
              电费 元/kWh
              <input className="form-input mt-1 tabular-nums" min="0" step="0.001" type="number" value={prices[period.id].elec} onChange={(event) => updatePrice(period.id, "elec", Number(event.target.value))} />
            </label>
            <label className="mt-2 block text-xs text-slate-500">
              服务费 元/kWh
              <input className="form-input mt-1 tabular-nums" min="0" step="0.001" type="number" value={prices[period.id].service} onChange={(event) => updatePrice(period.id, "service", Number(event.target.value))} />
            </label>
          </div>
        ))}
      </div>

      <div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm font-medium text-slate-700">半小时费率时段（点击格子选择时段类型）</span>
          <div className="flex flex-wrap gap-2">
            {periods.map((period) => (
              <Button
                key={period.id}
                type="button"
                variant={brush === period.id ? "primary" : "secondary"}
                className="px-2.5 py-1.5 text-xs"
                onClick={() => setBrush(period.id)}
              >
                {period.label}
              </Button>
            ))}
          </div>
        </div>
        <div className="mt-3 grid grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-8 xl:grid-cols-12">
          {slots.map((slot) => (
            <button
              key={slot.slot}
              type="button"
              onClick={() => paintSlot(slot.slot)}
              className={`rounded border border-[#DCE4F0] px-2 py-2 text-left ${periodTone[slot.period]}`}
              aria-label={`${String(Math.floor(slot.slot / 2)).padStart(2, "0")}:${slot.slot % 2 ? "30" : "00"} ${periods.find((period) => period.id === slot.period)?.label}`}
            >
              <span className="block text-[11px] tabular-nums">
                {String(Math.floor(slot.slot / 2)).padStart(2, "0")}:{slot.slot % 2 ? "30" : "00"}
              </span>
              <span className="mt-1 block text-[10px] tabular-nums">
                ¥{((slot.elecPriceLi + slot.svcPriceLi) / 1000).toFixed(3)}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <NumberField label="防欠费安全垫 元" value={draftRules.safetyBufferYuan} min={0} step={0.5} onChange={(value) => setDraftRules({ ...draftRules, safetyBufferYuan: value })} />
        <NumberField label="甲方服务费分成 %" value={draftRules.hostSharePct} min={0} max={100} step={1} onChange={(value) => setDraftRules({ ...draftRules, hostSharePct: value })} />
        <NumberField label="微信支付通道费率 %" value={draftRules.wxFeePct} min={0} max={5} step={0.01} onChange={(value) => setDraftRules({ ...draftRules, wxFeePct: value })} />
        <NumberField label="单次固定启动费 元" value={draftRules.flatFeeYuan} min={0} step={0.1} onChange={(value) => setDraftRules({ ...draftRules, flatFeeYuan: value })} />
        <NumberField label="单桩月保底 元/桩" value={draftRules.minFeePerChargerYuan} min={0} step={5} onChange={(value) => setDraftRules({ ...draftRules, minFeePerChargerYuan: value })} />
        <NumberField label="B2B 超额结算 元/kWh" value={draftRules.b2bRateYuan} min={0.01} step={0.01} onChange={(value) => setDraftRules({ ...draftRules, b2bRateYuan: value })} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#DCE4F0] pt-4">
        <p className="text-xs text-slate-500">
          B2B 月保底按「托管桩数 × 单桩保底」计价，超过保底临界电量后按实际电量结算。
        </p>
        <Button disabled={busyKey === "save-tariff"}>{busyKey === "save-tariff" ? "发布中…" : "保存并发布费率"}</Button>
      </div>
    </form>
  );
}

function NumberField({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max?: number;
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="text-xs font-medium text-slate-600">
      {label}
      <input
        className="form-input mt-1 tabular-nums"
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

function RfidModule({
  orgId,
  cards,
  loading,
  runMutation,
  busyKey,
}: {
  orgId: string;
  cards: RfidCard[];
  loading: boolean;
  runMutation: (
    key: string,
    action: () => Promise<unknown>,
    successMessage: string,
    refresh?: boolean
  ) => Promise<boolean>;
  busyKey: string;
}) {
  const [rawTag, setRawTag] = useState("");
  const [label, setLabel] = useState("");
  const [billingMode, setBillingMode] = useState<"postpaid" | "prepaid">("postpaid");
  const [initialBalance, setInitialBalance] = useState(100);
  const [topupCard, setTopupCard] = useState("");
  const [topupYuan, setTopupYuan] = useState(100);
  const [adjustmentMode, setAdjustmentMode] = useState<"credit" | "debit">("credit");
  const [adjustmentRemark, setAdjustmentRemark] = useState("");
  const [ledgerTag, setLedgerTag] = useState("");
  const [ledger, setLedger] = useState<RfidLedgerEntry[]>([]);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerError, setLedgerError] = useState("");

  async function addCard(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const success = await runMutation(
      "add-rfid",
      () => apiClient("/api/ops/rfid/add", {
        method: "POST",
        body: JSON.stringify({
          organizationId: orgId,
          rawTag,
          label: label.trim() || rawTag,
          billingMode,
          initialBalanceYuan: billingMode === "prepaid" ? initialBalance : 0,
        }),
      }),
      "RFID 卡已开通"
    );
    if (success) {
      setRawTag("");
      setLabel("");
    }
  }

  async function changeMode(card: RfidCard, mode: "postpaid" | "prepaid") {
    await runMutation(
      `mode:${card.tagId}`,
      () => apiClient("/api/ops/rfid/add", {
        method: "POST",
        body: JSON.stringify({
          organizationId: orgId,
          rawTag: card.tagId,
          label: card.label,
          billingMode: mode,
          active: card.active,
        }),
      }),
      `${card.tagId} 的计费模式已更新`
    );
  }

  async function toggleActive(card: RfidCard) {
    await runMutation(
      `active:${card.tagId}`,
      () => apiClient("/api/ops/rfid/add", {
        method: "POST",
        body: JSON.stringify({
          organizationId: orgId,
          rawTag: card.tagId,
          label: card.label,
          billingMode: card.billingMode ?? "postpaid",
          active: !card.active,
        }),
      }),
      card.active ? "RFID 卡已停用" : "RFID 卡已启用"
    );
  }

  async function adjustBalance(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const deltaYuan = adjustmentMode === "debit" ? -topupYuan : topupYuan;
    const success = await runMutation(
      `balance:${topupCard}`,
      () => apiClient("/api/ops/rfid/topup", {
        method: "POST",
        body: JSON.stringify({
          organizationId: orgId,
          tagId: topupCard,
          deltaYuan,
          remark: adjustmentRemark.trim() || undefined,
        }),
      }),
      adjustmentMode === "credit" ? `${topupCard} 充值成功` : `${topupCard} 扣款调账成功`
    );
    if (success) {
      setTopupCard("");
      setAdjustmentRemark("");
      setAdjustmentMode("credit");
    }
  }

  const ledgerReqRef = useRef(0);

  async function showLedger(tagId: string) {
    const seq = ++ledgerReqRef.current;
    setLedgerTag(tagId);
    setLedger([]);
    setLedgerLoading(true);
    setLedgerError("");
    try {
      const result = await apiClient<{ entries: RfidLedgerEntry[] }>(
        `/api/ops/rfid/ledger?orgId=${encodeURIComponent(orgId)}&tagId=${encodeURIComponent(tagId)}`
      );
      if (seq === ledgerReqRef.current) setLedger(result.entries);
    } catch (error) {
      if (seq === ledgerReqRef.current) {
        setLedgerError(error instanceof Error ? error.message : "账本读取失败");
      }
    } finally {
      if (seq === ledgerReqRef.current) setLedgerLoading(false);
    }
  }

  return (
    <div className="space-y-5">
      <Card className="p-5">
        <h2 className="text-sm font-semibold text-slate-800">新建 RFID 卡</h2>
        <p className="mt-1 text-xs text-slate-500">免费月结统付卡不扣储值；储值补贴卡按余额授权与扣费。</p>
        <form onSubmit={(event) => void addCard(event)} className={`mt-4 grid gap-3 sm:grid-cols-2 ${billingMode === "prepaid" ? "xl:grid-cols-5" : "xl:grid-cols-4"}`}>
          <input required className="form-input" placeholder="卡号（十进制或 Hex）" value={rawTag} onChange={(event) => setRawTag(event.target.value)} />
          <input className="form-input" placeholder="姓名 / 车辆备注" value={label} onChange={(event) => setLabel(event.target.value)} />
          <select className="form-input" value={billingMode} onChange={(event) => setBillingMode(event.target.value as "postpaid" | "prepaid")}>
            <option value="postpaid">免费月结统付</option>
            <option value="prepaid">储值补贴限额</option>
          </select>
          {billingMode === "prepaid" ? (
            <label className="flex items-center gap-2 text-xs text-slate-600">
              初始金额 ¥
              <input className="form-input min-w-0 flex-1 tabular-nums" min="0" step="1" type="number" value={initialBalance} onChange={(event) => setInitialBalance(Number(event.target.value))} />
            </label>
          ) : null}
          <Button disabled={busyKey === "add-rfid"}>{busyKey === "add-rfid" ? "开卡中…" : "开卡"}</Button>
        </form>
      </Card>

      <Card className="overflow-hidden">
        <CardHeading title="场站卡片" detail={`${cards.length} 张卡 · ${orgId}`} />
        {loading && cards.length === 0 ? (
          <LoadingState label="正在读取卡片…" />
        ) : cards.length === 0 ? (
          <EmptyState title="暂无 RFID 卡" detail="开卡后可以在此切换计费模式、状态或查询账本。" />
        ) : (
          <TableContainer>
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">卡号</th>
                  <th className="px-4 py-3 font-medium">备注</th>
                  <th className="px-4 py-3 font-medium">计费模式</th>
                  <th className="px-4 py-3 text-right font-medium">可用余额</th>
                  <th className="px-4 py-3 font-medium">状态</th>
                  <th className="px-4 py-3 font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {cards.map((card) => (
                  <tr key={card.tagId}>
                    <td className="px-4 py-3 font-mono text-xs">{card.tagId}</td>
                    <td className="px-4 py-3">{card.label}</td>
                    <td className="px-4 py-3">
                      <select
                        className="form-input w-40"
                        value={card.billingMode ?? "postpaid"}
                        disabled={busyKey === `mode:${card.tagId}`}
                        onChange={(event) => void changeMode(card, event.target.value as "postpaid" | "prepaid")}
                        aria-label={`修改 ${card.tagId} 计费模式`}
                      >
                        <option value="postpaid">免费月结统付</option>
                        <option value="prepaid">储值补贴限额</option>
                      </select>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {card.billingMode === "prepaid" ? money(card.balanceFen) : "不限额"}
                    </td>
                    <td className="px-4 py-3"><StatusBadge status={card.active ? "online" : "offline"}>{card.active ? "启用" : "停用"}</StatusBadge></td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-2">
                        <Button variant="secondary" className="px-2.5 py-1.5 text-xs" disabled={busyKey === `active:${card.tagId}`} onClick={() => void toggleActive(card)}>
                          {card.active ? "停用" : "启用"}
                        </Button>
                        {card.billingMode === "prepaid" && (
                          <>
                          <Button variant="secondary" className="px-2.5 py-1.5 text-xs" onClick={() => {
                            setTopupCard(topupCard === card.tagId && adjustmentMode === "credit" ? "" : card.tagId);
                            setAdjustmentMode("credit");
                          }}>
                            充值
                          </Button>
                          <Button variant="secondary" className="px-2.5 py-1.5 text-xs" onClick={() => {
                            setTopupCard(topupCard === card.tagId && adjustmentMode === "debit" ? "" : card.tagId);
                            setAdjustmentMode("debit");
                          }}>
                            扣款调账
                          </Button>
                          </>
                        )}
                        <Button variant="quiet" className="px-2.5 py-1.5 text-xs" onClick={() => void showLedger(card.tagId)}>账本明细</Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableContainer>
        )}
      </Card>

      {topupCard && (
        <Card className="p-5">
          <form onSubmit={(event) => void adjustBalance(event)} className="flex flex-wrap items-end gap-3">
            <div className="mr-auto">
              <h2 className="text-sm font-semibold text-slate-800">{adjustmentMode === "credit" ? "卡片充值 / 补贴" : "卡片扣款调账"}</h2>
              <p className="mt-1 text-xs text-slate-500">卡号 {topupCard} · 账变将写入 RFID 流水。</p>
            </div>
            <label className="w-36 text-xs text-slate-600">
              {adjustmentMode === "credit" ? "充值金额 元" : "扣款金额 元"}
              <input required min="0.01" step="0.01" className="form-input mt-1 tabular-nums" type="number" value={topupYuan} onChange={(event) => setTopupYuan(Number(event.target.value))} />
            </label>
            {adjustmentMode === "debit" && (
              <label className="min-w-60 flex-1 text-xs text-slate-600">
                扣款原因（必填）
                <input required className="form-input mt-1" value={adjustmentRemark} onChange={(event) => setAdjustmentRemark(event.target.value)} />
              </label>
            )}
            <Button disabled={busyKey === `balance:${topupCard}`}>{busyKey === `balance:${topupCard}` ? "提交中…" : adjustmentMode === "credit" ? "确认充值" : "确认扣款"}</Button>
            <Button type="button" variant="secondary" onClick={() => setTopupCard("")}>取消</Button>
          </form>
        </Card>
      )}

      {ledgerTag && (
        <Card className="overflow-hidden">
          <CardHeading title={`RFID 账本 · ${ledgerTag}`} detail="最多显示最近 100 条账变记录" action={<Button variant="quiet" className="px-2 py-1" onClick={() => setLedgerTag("")}>关闭</Button>} />
          {ledgerLoading ? <LoadingState label="正在读取账本…" /> : ledgerError ? (
            <div role="alert" className="p-5 text-sm text-red-700">{ledgerError}</div>
          ) : ledger.length === 0 ? (
            <EmptyState title="暂无账变记录" detail="开卡、充值或充电消费后，流水会显示在这里。" />
          ) : (
            <TableContainer>
              <table className="w-full min-w-[650px] text-left text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-medium">时间</th>
                    <th className="px-4 py-3 font-medium">类型</th>
                    <th className="px-4 py-3 text-right font-medium">变动金额</th>
                    <th className="px-4 py-3 text-right font-medium">变动后余额</th>
                    <th className="px-4 py-3 font-medium">说明</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ledger.map((entry) => (
                    <tr key={entry.id}>
                      <td className="px-4 py-3 text-xs tabular-nums">{time(entry.createdAt)}</td>
                      <td className="px-4 py-3">{entry.type === "ADJUSTMENT" ? "扣款调账" : entry.type === "TOPUP" ? "充值" : entry.type}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{entry.deltaFen >= 0 ? "+" : "−"}{money(Math.abs(entry.deltaFen))}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{money(entry.balanceAfterFen)}</td>
                      <td className="px-4 py-3 text-slate-600">{entry.remark}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableContainer>
          )}
        </Card>
      )}
    </div>
  );
}

function WorkOrdersModule({
  orgId,
  user,
  chargers,
  runMutation,
  busyKey,
}: {
  orgId: string;
  user: User;
  chargers: string[];
  runMutation: (
    key: string,
    action: () => Promise<unknown>,
    successMessage: string,
    refresh?: boolean
  ) => Promise<boolean>;
  busyKey: string;
}) {
  const [orders, setOrders] = useState<WorkOrder[]>([]);
  const [statusFilter, setStatusFilter] = useState<WorkOrderStatus | "">("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [type, setType] = useState<WorkOrderType>("repair");
  const [chargePointIds, setChargePointIds] = useState<string[]>([]);
  const [generalFault, setGeneralFault] = useState(true);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [expandedId, setExpandedId] = useState("");
  const [partnerByOrder, setPartnerByOrder] = useState<Record<string, string>>({});
  const [reasonByOrder, setReasonByOrder] = useState<Record<string, string>>({});
  const [partners, setPartners] = useState<ManagedAccount[]>([]);
  const [fetchedChargers, setFetchedChargers] = useState<string[]>([]);
  const ordersReqRef = useRef(0);
  const chargersReqRef = useRef(0);

  useEffect(() => {
    setFetchedChargers([]);
    if (chargers.length > 0) return;
    const seq = ++chargersReqRef.current;
    apiClient<Overview>(`/api/ops/overview?orgId=${encodeURIComponent(orgId)}`)
      .then((res) => {
        if (seq !== chargersReqRef.current) return;
        const ids = Array.from(
          new Set(
            (res.chargers ?? [])
              .filter((cp) => cp.organizationId === orgId)
              .map((cp) => cp.chargePointId)
          )
        ).sort((a, b) => a.localeCompare(b));
        setFetchedChargers(ids);
      })
      .catch(() => undefined);
    return () => {
      chargersReqRef.current += 1;
    };
  }, [chargers.length, orgId]);

  const availableChargers = useMemo(
    () =>
      Array.from(new Set([...chargers, ...fetchedChargers])).sort((a, b) =>
        a.localeCompare(b)
      ),
    [chargers, fetchedChargers]
  );

  useEffect(() => {
    if (user.role !== "super_admin") return;
    let active = true;
    apiClient<{ ok: boolean; accounts: ManagedAccount[] }>("/api/ops/accounts?role=partner")
      .then((res) => {
        if (active) setPartners((res.accounts ?? []).filter((account) => account.active));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [user.role]);

  const loadOrders = useCallback(async () => {
    const seq = ++ordersReqRef.current;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ organizationId: orgId });
      if (statusFilter) params.set("status", statusFilter);
      const next = await apiClient<WorkOrder[]>(`/api/ops/work-orders?${params}`);
      if (seq === ordersReqRef.current) setOrders(next);
    } catch (cause) {
      if (seq === ordersReqRef.current) {
        setError(cause instanceof Error ? cause.message : "工单列表加载失败");
      }
    } finally {
      if (seq === ordersReqRef.current) setLoading(false);
    }
  }, [orgId, statusFilter]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  async function createOrder(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const success = await runMutation(
      "create-work-order",
      () => apiClient("/api/ops/work-orders", {
        method: "POST",
        body: JSON.stringify({
          organizationId: orgId,
          chargePointIds,
          generalFault,
          type,
          title,
          description,
        }),
      }),
      "服务工单已创建",
      false
    );
    if (success) {
      setChargePointIds([]);
      setGeneralFault(true);
      setTitle("");
      setDescription("");
      await loadOrders();
    }
  }

  async function assignOrder(order: WorkOrder) {
    const defaultPartner = partners[0]?.username ?? "";
    const assigneePartner = partnerByOrder[order.id] || order.assigneePartner || defaultPartner;
    if (!assigneePartner) {
      setError("当前无可用的已启用维护商账号，请先在「安装维护商」页创建维护商账号。");
      return;
    }
    const success = await runMutation(
      `assign:${order.id}`,
      () => apiClient(`/api/ops/work-orders/${encodeURIComponent(order.id)}/assign`, {
        method: "POST",
        body: JSON.stringify({ assigneePartner }),
      }),
      `工单已派给 ${assigneePartner}`,
      false
    );
    if (success) await loadOrders();
  }

  async function reviewOrder(order: WorkOrder, decision: "approve" | "reject") {
    const reason = reasonByOrder[order.id]?.trim() ?? "";
    if (decision === "reject" && !reason) {
      setError("驳回工单前请填写原因。");
      return;
    }
    const success = await runMutation(
      `review:${order.id}`,
      () => apiClient(`/api/ops/work-orders/${encodeURIComponent(order.id)}/review`, {
        method: "POST",
        body: JSON.stringify({ decision, reason: decision === "reject" ? reason : undefined }),
      }),
      decision === "approve" ? "工单验收通过" : "工单已驳回并退回施工",
      false
    );
    if (success) await loadOrders();
  }

  return (
    <div className="space-y-5">
      <Card className="p-5">
        <h2 className="text-base font-semibold text-slate-900">新建服务工单</h2>
        <p className="mt-1 text-xs text-slate-500">场站范围：{orgId}{user.orgId ? "（由登录账号锁定）" : ""}</p>
        <form onSubmit={(event) => void createOrder(event)} className="mt-4 grid gap-3.5 sm:grid-cols-2">
          <label className="block text-xs font-medium text-slate-600">
            工单类型
            <select
              className="form-input mt-1.5 h-10 px-3 font-sans text-sm"
              value={type}
              onChange={(event) => setType(event.target.value as WorkOrderType)}
            >
              <option value="install">报装 / 安装</option>
              <option value="repair">故障维修</option>
            </select>
          </label>
          <label className="block text-xs font-medium text-slate-600">
            充电桩编号
            <select
              className="form-input mt-1.5 h-10 px-3 font-sans text-sm"
              value={generalFault ? "__general__" : (chargePointIds[0] ?? "__general__")}
              onChange={(event) => {
                const value = event.target.value;
                if (value === "__general__") {
                  setGeneralFault(true);
                  setChargePointIds([]);
                } else {
                  setGeneralFault(false);
                  setChargePointIds([value]);
                }
              }}
            >
              <option value="__general__">通用</option>
              {availableChargers.map((chargerId) => (
                <option key={chargerId} value={chargerId}>{chargerId}</option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-medium text-slate-600 sm:col-span-2">
            工单标题
            <input
              required
              className="form-input mt-1.5 h-10 px-3 font-sans text-sm placeholder:text-sm placeholder:text-slate-400"
              placeholder="请输入工单标题"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <label className="block text-xs font-medium text-slate-600 sm:col-span-2">
            现场说明
            <textarea
              required
              rows={3}
              className="form-input mt-1.5 h-auto min-h-[88px] px-3 py-2 font-sans text-sm leading-relaxed placeholder:text-sm placeholder:text-slate-400"
              placeholder="故障现象、安装需求或现场说明"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          <div className="pt-1 sm:col-span-2">
            <Button
              className="h-9 rounded-lg px-4 text-sm font-medium"
              disabled={busyKey === "create-work-order"}
            >
              {busyKey === "create-work-order" ? "提交中…" : "创建工单"}
            </Button>
          </div>
        </form>
      </Card>

      <Card className="overflow-hidden">
        <CardHeading
          title="工单列表"
          detail={`${orders.length} 条记录 · 可查看服务商说明与施工照片`}
          action={
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
                状态
                <select
                  className="form-input h-9 w-36 px-3 font-sans text-sm"
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value as WorkOrderStatus | "")}
                >
                  {workOrderStatuses.map((status) => <option key={status.id || "all"} value={status.id}>{status.label}</option>)}
                </select>
              </label>
              <Button
                variant="secondary"
                className="h-9 rounded-lg px-3.5 text-sm font-medium"
                disabled={loading}
                onClick={() => void loadOrders()}
              >
                刷新
              </Button>
            </div>
          }
        />
        {loading ? <LoadingState label="正在加载工单…" /> : error ? (
          <div role="alert" className="p-5 text-sm text-red-700">{error}</div>
        ) : orders.length === 0 ? (
          <EmptyState title="没有匹配的工单" detail="调整状态筛选条件，或创建一张新的报装 / 维修工单。" />
        ) : (
          <div className="divide-y divide-slate-100">
            {orders.map((order) => {
              const status = workOrderStatus(order.status);
              const expanded = expandedId === order.id;
              return (
                <article key={order.id} className="p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs text-slate-500">{order.id.slice(0, 8)}</span>
                        <StatusBadge status={status.tone}>{status.label}</StatusBadge>
                        <StatusBadge status="offline">{order.type === "install" ? "报装" : "维修"}</StatusBadge>
                      </div>
                      <h3 className="mt-2 text-base font-semibold text-slate-900">{order.title}</h3>
                      <p className="mt-1 text-sm text-slate-600">
                        {order.generalFault || order.chargePointId === "普遍故障" || order.chargePointId === "通用"
                          ? "通用"
                          : order.chargePointIds?.length
                            ? order.chargePointIds.join("、")
                            : order.chargePointId}
                        {" · "}{order.description}
                      </p>
                      <p className="mt-1 text-xs tabular-nums text-slate-400">
                        创建于 {time(order.createdAt)} · 服务商 {order.partnerName ?? order.assigneePartner ?? "尚未派单"}
                        {order.dispatchedAt ? ` · 平台派单时间 ${time(order.dispatchedAt)}` : ""}
                      </p>
                    </div>
                    <Button
                      variant="secondary"
                      className="h-8 rounded-lg px-3 text-xs font-medium"
                      onClick={() => setExpandedId(expanded ? "" : order.id)}
                    >
                      {expanded ? "收起详情" : "施工 / 验收详情"}
                    </Button>
                  </div>

                  {user.role === "super_admin" && (order.status === "PENDING" || order.status === "ASSIGNED") && (
                    <div className="mt-4 flex flex-wrap items-end gap-2.5 rounded-lg bg-slate-50 p-3">
                      <label className="w-64 text-xs font-medium text-slate-600">
                        派单服务商
                        <select
                          className="form-input mt-1.5 h-10 px-3 font-sans text-sm"
                          value={partnerByOrder[order.id] ?? order.assigneePartner ?? partners[0]?.username ?? ""}
                          onChange={(event) => setPartnerByOrder({ ...partnerByOrder, [order.id]: event.target.value })}
                          disabled={partners.length === 0}
                        >
                          {partners.length === 0 ? (
                            <option value="">暂无已启用服务商</option>
                          ) : (
                            partners.map((partner) => (
                              <option key={partner.username} value={partner.username}>
                                {partner.displayName} ({partner.username})
                              </option>
                            ))
                          )}
                        </select>
                      </label>
                      <Button
                        className="h-10 rounded-lg px-4 text-sm font-medium"
                        disabled={busyKey === `assign:${order.id}` || partners.length === 0}
                        onClick={() => void assignOrder(order)}
                      >
                        {busyKey === `assign:${order.id}` ? "派单中…" : "派单"}
                      </Button>
                    </div>
                  )}

                  {order.status === "PENDING_REVIEW" && (
                    <div className="mt-4 rounded-lg border border-[#DCE4F0] p-3.5">
                      <label className="block text-xs font-medium text-slate-600">
                        验收驳回原因（通过时可留空）
                        <textarea
                          rows={2}
                          className="form-input mt-1.5 h-auto min-h-[68px] px-3 py-2 font-sans text-sm leading-relaxed placeholder:text-sm placeholder:text-slate-400"
                          value={reasonByOrder[order.id] ?? ""}
                          onChange={(event) => setReasonByOrder({ ...reasonByOrder, [order.id]: event.target.value })}
                          placeholder="请说明需要补充或返工的内容"
                        />
                      </label>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button
                          className="h-9 rounded-lg px-4 text-sm font-medium"
                          disabled={busyKey === `review:${order.id}`}
                          onClick={() => void reviewOrder(order, "approve")}
                        >
                          验收通过
                        </Button>
                        <Button
                          variant="secondary"
                          className="h-9 rounded-lg px-4 text-sm font-medium"
                          disabled={busyKey === `review:${order.id}`}
                          onClick={() => void reviewOrder(order, "reject")}
                        >
                          驳回返工
                        </Button>
                      </div>
                    </div>
                  )}

                  {expanded && (
                    <div className="mt-4 rounded-md border border-[#DCE4F0] bg-slate-50 p-4">
                      <h4 className="text-xs font-semibold text-slate-700">服务商回传</h4>
                      <p className="mt-2 whitespace-pre-wrap text-sm text-slate-600">{order.evidenceNotes || "服务商尚未提交施工说明。"}</p>
                      {order.evidencePhotos.length > 0 ? (
                        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                          {order.evidencePhotos.map((photo) => (
                            <a key={photo} href={photo} target="_blank" rel="noreferrer" className="block overflow-hidden rounded border border-[#DCE4F0] bg-white">
                              <img src={photo} alt="施工现场回传照片" loading="lazy" referrerPolicy="no-referrer" className="h-32 w-full object-cover" />
                            </a>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-2 text-xs text-slate-400">暂无施工照片</p>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}

function LabReportsModule({
  runMutation,
  busyKey,
}: {
  runMutation: (
    key: string,
    action: () => Promise<unknown>,
    successMessage: string,
    refresh?: boolean
  ) => Promise<boolean>;
  busyKey: string;
}) {
  const [reports, setReports] = useState<LabReport[]>([]);
  const [selectedReport, setSelectedReport] = useState<LabReport | null>(null);
  const [integrity, setIntegrity] = useState<"checking" | "valid" | "invalid" | "unavailable">("checking");
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState("");
  const [comment, setComment] = useState("");
  const detailReqRef = useRef(0);

  const loadReports = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setReports(await apiClient<LabReport[]>("/api/ops/lab-reports"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "测评报告加载失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  useEffect(() => {
    let active = true;
    if (!selectedReport) return;
    setIntegrity("checking");
    verifyLabReport(selectedReport)
      .then((result) => {
        if (active) setIntegrity(result);
      })
      .catch(() => {
        if (active) setIntegrity("invalid");
      });
    return () => {
      active = false;
    };
  }, [selectedReport]);

  async function selectReport(reportId: string) {
    const seq = ++detailReqRef.current;
    setDetailLoading(true);
    setError("");
    try {
      const detail = await apiClient<LabReport>(`/api/ops/lab-reports/${encodeURIComponent(reportId)}`);
      if (seq === detailReqRef.current) {
        setSelectedReport(detail);
        setComment("");
      }
    } catch (cause) {
      if (seq === detailReqRef.current) {
        setError(cause instanceof Error ? cause.message : "报告详情读取失败");
      }
    } finally {
      if (seq === detailReqRef.current) setDetailLoading(false);
    }
  }

  async function review(decision: "approve" | "reject") {
    if (!selectedReport) return;
    if (!comment.trim()) {
      setError("审核意见为必填项。");
      return;
    }
    const reportId = selectedReport.id;
    const success = await runMutation(
      `lab-review:${reportId}`,
      async () => {
        const updated = await apiClient<LabReport>(
          `/api/ops/lab-reports/${encodeURIComponent(reportId)}/review`,
          {
            method: "POST",
            body: JSON.stringify({ decision, comment: comment.trim() }),
          }
        );
        setSelectedReport(updated);
      },
      decision === "approve" ? "测评报告审核通过" : "测评报告已驳回",
      false
    );
    if (success) {
      await loadReports();
      setComment("");
    }
  }

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(320px,0.75fr)_minmax(0,1.25fr)]">
      <Card className="overflow-hidden">
        <CardHeading
          title="待审及历史报告"
          detail={`${reports.length} 份报告`}
        />
        {loading ? <LoadingState label="正在读取测评报告…" /> : error && !selectedReport ? (
          <div role="alert" className="p-5 text-sm text-red-700">{error}</div>
        ) : reports.length === 0 ? (
          <EmptyState title="暂无测评报告" detail="桩企提交 OCPP 测试后，报告会进入审核列表。" />
        ) : (
          <div className="divide-y divide-slate-100">
            {reports.map((report) => (
              <button
                key={report.id}
                type="button"
                onClick={() => void selectReport(report.id)}
                className={`block w-full px-4 py-4 text-left hover:bg-slate-50 ${selectedReport?.id === report.id ? "bg-[#EBF2FA]" : "bg-white"}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-800">{report.vendor} · {report.model}</span>
                  <StatusBadge status={report.status === "APPROVED" ? "success" : report.status === "REJECTED" ? "error" : "pending"}>
                    {report.status === "PENDING_AUDIT" ? "待审核" : report.status === "APPROVED" ? "已通过" : "已驳回"}
                  </StatusBadge>
                </div>
                <div className="mt-2 flex items-center justify-between text-xs text-slate-500">
                  <span>{report.firmwareVersion} · {report.passedCount}/{report.totalCount} 通过</span>
                  <span className="tabular-nums">{time(report.submittedAt)}</span>
                </div>
              </button>
            ))}
          </div>
        )}
      </Card>

      <Card className="overflow-hidden">
        <CardHeading title="报告详情与审核" detail="含 7 项 OCPP 检查结果及报告完整性校验" />
        {detailLoading ? <LoadingState label="正在读取报告详情…" /> : !selectedReport ? (
          <EmptyState title="选择一份测评报告" detail="报告通过后会记录审核员与意见；驳回时请给出整改建议。" />
        ) : (
          <div className="space-y-5 p-5">
            {error && <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">{selectedReport.vendor} · {selectedReport.model}</h3>
                <p className="mt-1 text-sm text-slate-500">固件 {selectedReport.firmwareVersion} · 会话 {selectedReport.sessionId}</p>
                <p className="mt-1 text-xs tabular-nums text-slate-400">提交于 {time(selectedReport.submittedAt)}</p>
              </div>
              <StatusBadge
                status={
                  integrity === "valid"
                    ? "success"
                    : integrity === "invalid"
                      ? "error"
                      : integrity === "unavailable"
                        ? "warning"
                        : "pending"
                }
              >
                {integrity === "checking"
                  ? "校验中…"
                  : integrity === "valid"
                    ? "完整性校验通过"
                    : integrity === "unavailable"
                      ? "当前为非 HTTPS 环境，跳过本地哈希校验"
                      : "完整性校验失败"}
              </StatusBadge>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <Metric label="用例通过率" value={`${selectedReport.passRate}%`} />
              <Metric label="通过项" value={`${selectedReport.passedCount} / ${selectedReport.totalCount}`} />
              <Metric label="报告状态" value={selectedReport.status === "PENDING_AUDIT" ? "待审核" : selectedReport.status === "APPROVED" ? "已通过" : "已驳回"} />
            </div>

            <div>
              <h4 className="text-sm font-semibold text-slate-800">OCPP 过检项</h4>
              <div className="mt-2 divide-y divide-slate-100 rounded-md border border-[#DCE4F0]">
                {selectedReport.cases.map((testCase) => (
                  <div key={testCase.action} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
                    <div>
                      <span className="font-mono text-xs text-slate-700">{testCase.action}</span>
                      {testCase.detail && <p className="mt-1 text-xs text-slate-500">{testCase.detail}</p>}
                    </div>
                    <StatusBadge status={testCase.status === "PASSED" ? "success" : testCase.status === "FAILED" ? "error" : "offline"}>
                      {testCase.status === "PASSED" ? "通过" : testCase.status === "FAILED" ? "失败" : "未执行"}
                    </StatusBadge>
                  </div>
                ))}
              </div>
            </div>

            <details className="rounded-md border border-[#DCE4F0] p-3">
              <summary className="cursor-pointer text-sm font-medium text-slate-700">消息摘要与完整性哈希</summary>
              <p className="mt-3 break-all font-mono text-[11px] text-slate-500">{selectedReport.integrityHash}</p>
              <div className="mt-3 max-h-56 space-y-2 overflow-auto">
                {selectedReport.messages.map((message, index) => (
                  <div key={`${message.timestamp}:${index}`} className="rounded bg-slate-50 p-2 text-xs text-slate-600">
                    <div className="flex flex-wrap justify-between gap-2">
                      <span>{message.direction} · {message.messageType} · {message.action}</span>
                      <span className="tabular-nums">{time(message.timestamp)}</span>
                    </div>
                    <p className="mt-1 break-all">{message.payloadSummary}</p>
                  </div>
                ))}
              </div>
            </details>

            {selectedReport.audits.length > 0 && (
              <div className="rounded-md border border-[#DCE4F0] p-3">
                <h4 className="text-sm font-semibold text-slate-800">审核记录</h4>
                {selectedReport.audits.map((audit) => (
                  <p key={`${audit.createdAt}:${audit.reviewer}`} className="mt-2 text-sm text-slate-600">
                    {audit.reviewer} · {audit.status} · {time(audit.createdAt)}：{audit.comment}
                  </p>
                ))}
              </div>
            )}

            {selectedReport.status === "PENDING_AUDIT" && (
              <div className="border-t border-[#DCE4F0] pt-4">
                <label className="block text-sm font-medium text-slate-700">
                  审核意见 <span className="text-red-600">*</span>
                  <textarea rows={3} className="form-input mt-1" value={comment} onChange={(event) => setComment(event.target.value)} placeholder="填写通过依据或需要整改的内容" />
                </label>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button disabled={busyKey === `lab-review:${selectedReport.id}`} onClick={() => void review("approve")}>审核通过</Button>
                  <Button variant="secondary" disabled={busyKey === `lab-review:${selectedReport.id}`} onClick={() => void review("reject")}>驳回报告</Button>
                </div>
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-[#DCE4F0] p-3">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-2 text-lg font-semibold tabular-nums text-slate-900">{value}</p>
    </div>
  );
}

function CardHeading({
  title,
  detail,
  action,
}: {
  title: string;
  detail?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE4F0] px-5 py-4">
      <div>
        <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
        {detail && <p className="mt-1 text-xs text-slate-500">{detail}</p>}
      </div>
      {action}
    </div>
  );
}

function LoadingState({ label }: { label: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-3 px-5 py-10 text-sm text-slate-500">
      <span
        aria-hidden="true"
        className="h-4 w-4 rounded-full border-2 border-slate-300 border-t-[#163A70] motion-safe:animate-spin"
      />
      {label}
    </div>
  );
}

function EmptyState({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="px-5 py-10 text-center">
      <p className="text-sm font-medium text-slate-600">{title}</p>
      <p className="mt-1 text-xs text-slate-400">{detail}</p>
    </div>
  );
}
