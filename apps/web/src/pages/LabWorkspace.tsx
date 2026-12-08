import { useEffect, useMemo, useRef, useState } from "react";
import { apiClient } from "../api/client";
import { Button, Card, StatusBadge, Toast } from "../components/ui";

type CaseStatus = "NOT_RUN" | "PASSED" | "FAILED";
type LabTestAction =
  | "BootNotification"
  | "Heartbeat"
  | "Authorize"
  | "StartTransaction"
  | "MeterValues"
  | "SetChargingProfile"
  | "Reset";

interface LabCase {
  action: LabTestAction;
  status: CaseStatus;
  detail?: string;
  updatedAt?: string;
}

interface LabMessage {
  direction: "inbound" | "outbound";
  messageType: string;
  action: string;
  timestamp: string;
  payloadSummary: string;
}

interface LabSession {
  id: string;
  chargePointId: string;
  vendor: string;
  model: string;
  firmwareVersion: string;
  websocketUrl?: string;
  status: "ACTIVE" | "SUBMITTED";
  createdAt: string;
  connectedAt?: string;
  disconnectedAt?: string;
  cases: LabCase[];
  messages: LabMessage[];
}

interface LabReport {
  id: string;
  status: "PENDING_AUDIT";
  passRate: number;
  passedCount: number;
  totalCount: number;
  integrityHash: string;
}

type Notice = { message: string; tone: "success" | "error" };

const testActions: LabTestAction[] = [
  "BootNotification",
  "Heartbeat",
  "Authorize",
  "StartTransaction",
  "MeterValues",
  "SetChargingProfile",
  "Reset",
];

const actionDetails: Record<LabTestAction, string> = {
  BootNotification: "设备连接后上报厂商、型号与固件版本",
  Heartbeat: "设备按周期发送心跳并接收服务端时间",
  Authorize: "使用有效 idTag 发起鉴权请求",
  StartTransaction: "鉴权通过后启动交易并记录服务端交易编号",
  MeterValues: "启动交易后上报包含采样值的电表数据",
  SetChargingProfile: "服务端下发充电策略，设备应返回 Accepted",
  Reset: "服务端下发软复位，设备应返回 Accepted",
};

function formatTime(value: string | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("zh-CN", { hour12: false });
}

function isConnected(session: LabSession): boolean {
  if (!session.connectedAt) return false;
  if (!session.disconnectedAt) return true;
  return new Date(session.connectedAt).getTime() > new Date(session.disconnectedAt).getTime();
}

function statusBadge(status: CaseStatus): { label: string; tone: string } {
  if (status === "PASSED") return { label: "通过", tone: "success" };
  if (status === "FAILED") return { label: "未通过", tone: "error" };
  return { label: "待测试", tone: "offline" };
}

export function LabWorkspace() {
  const [vendor, setVendor] = useState("");
  const [model, setModel] = useState("");
  const [firmwareVersion, setFirmwareVersion] = useState("");
  const [session, setSession] = useState<LabSession | null>(null);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [sessionError, setSessionError] = useState("");
  const [creating, setCreating] = useState(false);
  const [runningTests, setRunningTests] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [report, setReport] = useState<LabReport | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const pollSeqRef = useRef(0);

  useEffect(() => {
    if (!session?.id) return;
    let active = true;
    const sessionId = session.id;
    const refresh = async () => {
      const seq = ++pollSeqRef.current;
      try {
        const current = await apiClient<LabSession>(
          `/api/lab/sessions/${encodeURIComponent(sessionId)}`
        );
        if (active && seq === pollSeqRef.current) {
          setSession((previous) => ({
            ...current,
            websocketUrl: current.websocketUrl ?? previous?.websocketUrl,
          }));
          setSessionError("");
        }
      } catch (cause) {
        if (active && seq === pollSeqRef.current) {
          setSessionError(cause instanceof Error ? cause.message : "测试会话状态读取失败");
        }
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2_500);
    return () => {
      active = false;
      pollSeqRef.current += 1;
      window.clearInterval(timer);
    };
  }, [session?.id]);

  const caseCounts = useMemo(() => {
    const cases = session?.cases ?? [];
    return {
      passed: cases.filter((testCase) => testCase.status === "PASSED").length,
      failed: cases.filter((testCase) => testCase.status === "FAILED").length,
      pending: cases.filter((testCase) => testCase.status === "NOT_RUN").length,
    };
  }, [session?.cases]);
  const connected = session ? isConnected(session) : false;
  const allCasesComplete = Boolean(session?.cases.length) && caseCounts.pending === 0;

  async function createSession(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreating(true);
    setSessionError("");
    setReport(null);
    try {
      const created = await apiClient<LabSession>("/api/lab/sessions", {
        method: "POST",
        body: JSON.stringify({ vendor: vendor.trim(), model: model.trim(), firmwareVersion: firmwareVersion.trim() }),
      });
      setSession(created);
      setNotice({ message: "隔离测试会话已创建，请连接测试桩", tone: "success" });
    } catch (cause) {
      setNotice({
        message: cause instanceof Error ? cause.message : "创建测试会话失败",
        tone: "error",
      });
    } finally {
      setCreating(false);
    }
  }

  async function refreshSession() {
    if (!session) return;
    setSessionLoading(true);
    setSessionError("");
    try {
      const current = await apiClient<LabSession>(
        `/api/lab/sessions/${encodeURIComponent(session.id)}`
      );
      setSession((previous) => ({
        ...current,
        websocketUrl: current.websocketUrl ?? previous?.websocketUrl,
      }));
    } catch (cause) {
      setSessionError(cause instanceof Error ? cause.message : "测试会话状态读取失败");
    } finally {
      setSessionLoading(false);
    }
  }

  async function runIntegrationTests() {
    if (!session || !connected) return;
    setRunningTests(true);
    const failures: string[] = [];
    for (const action of ["SetChargingProfile", "Reset"] as const) {
      try {
        await apiClient(`/api/lab/sessions/${encodeURIComponent(session.id)}/commands`, {
          method: "POST",
          body: JSON.stringify({ action }),
        });
      } catch (cause) {
        failures.push(
          `${action}：${cause instanceof Error ? cause.message : "指令测试失败"}`
        );
      }
    }
    await refreshSession();
    setNotice(
      failures.length
        ? { message: failures.join("；"), tone: "error" }
        : { message: "下行指令联调完成，已更新测试结果", tone: "success" }
    );
    setRunningTests(false);
  }

  async function submitReport() {
    if (!session || !allCasesComplete) return;
    setSubmitting(true);
    try {
      const submitted = await apiClient<LabReport>(
        `/api/lab/sessions/${encodeURIComponent(session.id)}/submit`,
        { method: "POST" }
      );
      setReport(submitted);
      setNotice({ message: "测试报告已提交至运营后台审核", tone: "success" });
      await refreshSession();
    } catch (cause) {
      setNotice({
        message: cause instanceof Error ? cause.message : "测试报告提交失败",
        tone: "error",
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold tracking-[0.14em] text-slate-400">设备厂商联调</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
            OCPP 1.6J 协议测试台
          </h1>
          <p className="mt-1.5 max-w-3xl text-sm leading-6 text-slate-500">
            独立隔离的桩企测试环境。检查连接、验证核心协议指令，并将完整测试结果提交运营后台审核。
          </p>
        </div>
        {session && (
          <Button variant="secondary" onClick={() => void refreshSession()} disabled={sessionLoading}>
            {sessionLoading ? "同步中…" : "刷新状态"}
          </Button>
        )}
      </div>

      {sessionError && (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          会话状态同步失败：{sessionError}
        </div>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(300px,0.8fr)_minmax(0,1.2fr)]">
        <Card className="p-5 sm:p-6">
          <h2 className="text-sm font-semibold text-slate-800">测试设备</h2>
          <p className="mt-1 text-xs text-slate-500">登记设备信息，创建独立 OCPP 接入地址</p>
          <form className="mt-5 space-y-4" onSubmit={(event) => void createSession(event)}>
            <Field label="设备厂商">
              <input required value={vendor} onChange={(event) => setVendor(event.target.value)} placeholder="例如：DSUnit" className="form-input" />
            </Field>
            <Field label="设备型号">
              <input required value={model} onChange={(event) => setModel(event.target.value)} placeholder="例如：AC-01" className="form-input" />
            </Field>
            <Field label="固件版本">
              <input required value={firmwareVersion} onChange={(event) => setFirmwareVersion(event.target.value)} placeholder="例如：1.0.0" className="form-input" />
            </Field>
            <Button disabled={creating} className="w-full sm:w-auto">
              {creating ? "正在创建…" : session ? "创建新测试会话" : "创建测试会话"}
            </Button>
          </form>
          <div className="mt-6 border-t border-slate-100 pt-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-medium text-slate-800">连接状态</h3>
              <StatusBadge status={connected ? "online" : "offline"}>
                {connected ? "设备在线" : "等待设备连接"}
              </StatusBadge>
            </div>
            {session ? (
              <div className="mt-4 space-y-3 text-sm">
                <div className="grid grid-cols-2 gap-3">
                  <Info label="厂商 / 型号" value={`${session.vendor} / ${session.model}`} />
                  <Info label="固件版本" value={session.firmwareVersion} />
                  <Info label="测试桩编号" value={session.chargePointId} mono />
                  <Info label="协议版本" value="OCPP 1.6J" />
                </div>
                {session.websocketUrl && (
                  <div>
                    <p className="text-xs text-slate-500">WebSocket 接入地址</p>
                    <code className="mt-1 block break-all rounded-md border border-[#DCE4F0] bg-slate-50 p-2.5 text-xs leading-5 text-slate-700">
                      {session.websocketUrl}
                    </code>
                  </div>
                )}
                <p className="text-xs tabular-nums text-slate-500">
                  {connected ? `已连接 · ${formatTime(session.connectedAt)}` : "请将设备连接至以上地址"}
                </p>
              </div>
            ) : (
              <p className="mt-3 text-sm text-slate-500">创建会话后，这里会显示连接状态与接入信息。</p>
            )}
          </div>
        </Card>

        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-800">OCPP 1.6J 核心指令校验</h2>
              <p className="mt-1 text-xs text-slate-500">设备上行请求自动记录；下行指令由联调操作触发</p>
            </div>
            <div className="flex gap-2 text-xs tabular-nums">
              <span className="rounded bg-emerald-50 px-2 py-1 text-emerald-700">通过 {caseCounts.passed}</span>
              <span className="rounded bg-red-50 px-2 py-1 text-red-700">失败 {caseCounts.failed}</span>
              <span className="rounded bg-slate-100 px-2 py-1 text-slate-600">待测 {caseCounts.pending}</span>
            </div>
          </div>
          {!session ? (
            <div className="px-5 py-12 text-center text-sm text-slate-500">
              创建测试会话并连接设备后，协议校验明细会显示在这里。
            </div>
          ) : (
            <>
              <div className="divide-y divide-slate-100">
                {testActions.map((action) => {
                  const testCase = session.cases.find((item) => item.action === action);
                  const status = statusBadge(testCase?.status ?? "NOT_RUN");
                  return (
                    <div key={action} className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <code className="text-sm font-medium text-slate-800">{action}</code>
                          <StatusBadge status={status.tone}>{status.label}</StatusBadge>
                        </div>
                        <p className="mt-1 text-xs leading-5 text-slate-500">{actionDetails[action]}</p>
                        {testCase?.detail && (
                          <p className="mt-1.5 text-xs leading-5 text-slate-700">{testCase.detail}</p>
                        )}
                        {testCase?.updatedAt && (
                          <p className="mt-1 text-[11px] tabular-nums text-slate-400">{formatTime(testCase.updatedAt)}</p>
                        )}
                      </div>
                      {(action === "SetChargingProfile" || action === "Reset") && (
                        <span className="shrink-0 text-[11px] text-slate-400">联调测试触发</span>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="flex flex-col gap-3 border-t border-slate-100 bg-slate-50 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs leading-5 text-slate-500">
                  联调会依次下发 SetChargingProfile 与 Reset。设备上行项需由测试桩主动发送。
                </p>
                <Button
                  className="shrink-0"
                  disabled={!connected || runningTests || session.status !== "ACTIVE"}
                  onClick={() => void runIntegrationTests()}
                >
                  {runningTests ? "正在等待设备响应…" : "开始联调测试"}
                </Button>
              </div>
            </>
          )}
        </Card>
      </div>

      {session && (
        <div className="grid items-start gap-5 xl:grid-cols-2">
          <Card className="overflow-hidden">
            <div className="border-b border-slate-100 px-5 py-4">
              <h2 className="text-sm font-semibold text-slate-800">协议报文记录</h2>
              <p className="mt-1 text-xs text-slate-500">显示最近 8 条报文摘要</p>
            </div>
            {session.messages.length === 0 ? (
              <div className="px-5 py-8 text-center text-sm text-slate-500">
                暂无报文。测试桩连接并发送 OCPP 请求后会自动记录。
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {[...session.messages].slice(-8).reverse().map((message, index) => (
                  <div key={`${message.timestamp}-${index}`} className="grid gap-1 px-5 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-800">
                        {message.direction === "inbound" ? "设备 → 平台" : "平台 → 设备"} · {message.action} · {message.messageType}
                      </p>
                      <p className="mt-1 break-all text-[11px] leading-5 text-slate-500">{message.payloadSummary}</p>
                    </div>
                    <time className="text-[11px] tabular-nums text-slate-400">{formatTime(message.timestamp)}</time>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-5 sm:p-6">
            <h2 className="text-sm font-semibold text-slate-800">提交测评报告</h2>
            <p className="mt-1.5 text-sm leading-6 text-slate-500">
              所有核心用例均完成后，可将带完整性摘要的测试快照提交至运营后台「桩企测评审核」。
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button
                disabled={!allCasesComplete || submitting || Boolean(report) || session.status !== "ACTIVE"}
                onClick={() => void submitReport()}
              >
                {submitting ? "提交中…" : "提交测试报告至审核"}
              </Button>
              {!allCasesComplete && (
                <span className="text-xs text-slate-500">还有 {caseCounts.pending} 项待完成</span>
              )}
            </div>
            {report && (
              <div className="mt-5 rounded-md border border-emerald-200 bg-emerald-50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-emerald-900">报告已提交，等待运营审核</p>
                  <StatusBadge status="pending">待审核</StatusBadge>
                </div>
                <p className="mt-2 break-all font-mono text-xs tabular-nums text-emerald-800">
                  报告编号：{report.id}
                </p>
                <p className="mt-1 text-xs tabular-nums text-emerald-800">
                  通过 {report.passedCount}/{report.totalCount} 项 · 通过率 {report.passRate}%
                </p>
                <p className="mt-2 break-all font-mono text-[11px] text-emerald-700">
                  完整性摘要：{report.integrityHash}
                </p>
              </div>
            )}
          </Card>
        </div>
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

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-slate-700">{label}</span>
      {children}
    </label>
  );
}

function Info({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-slate-500">{label}</p>
      <p className={`mt-1 break-all text-slate-800 ${mono ? "font-mono text-xs tabular-nums" : "text-sm"}`}>
        {value}
      </p>
    </div>
  );
}
