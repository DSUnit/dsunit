import { useState } from "react";
import type { User } from "../api/client";
import { apiClient } from "../api/client";
import { Button, Card, StatusBadge, TableContainer, Toast } from "../components/ui";

export function OpsPage({ user }: { user: User }) {
  const metrics = [
    { label: "管理场站", value: user.orgId ? "1" : "03", hint: "当前账号可访问" },
    { label: "充电桩", value: "—", hint: "设备数据将在工作台接入" },
    { label: "在线设备", value: "—", hint: "实时状态" },
    { label: "今日充电", value: "—", hint: "会话统计" },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-slate-500">运营管理 / 总览</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-slate-900">
            早上好，{user.displayName}
          </h1>
          <p className="mt-1.5 text-sm text-slate-500">
            查看您的场站、设备与运营数据。
          </p>
        </div>
        <div className="text-sm text-slate-500">
          {new Intl.DateTimeFormat("zh-CN", {
            year: "numeric",
            month: "long",
            day: "numeric",
            weekday: "long",
          }).format(new Date())}
        </div>
      </div>
      <div className="mt-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {metrics.map((metric, index) => (
          <Card key={metric.label} className="p-5">
            <div className="flex items-center justify-between">
              <p className="text-sm text-slate-500">{metric.label}</p>
              <span className="grid h-8 w-8 place-items-center rounded-md bg-slate-50 text-xs font-medium text-slate-500">
                0{index + 1}
              </span>
            </div>
            <p className="mt-4 text-3xl font-semibold tracking-tight text-slate-900">
              {metric.value}
            </p>
            <p className="mt-1 text-xs text-slate-400">{metric.hint}</p>
          </Card>
        ))}
      </div>
      <div className="mt-6 grid gap-5 xl:grid-cols-[1.4fr_1fr]">
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-800">设备运行概况</h2>
              <p className="mt-1 text-xs text-slate-500">当前场站设备连接状态</p>
            </div>
            <StatusBadge status="online">服务正常</StatusBadge>
          </div>
          <TableContainer>
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-medium">设备编号</th>
                  <th className="px-5 py-3 font-medium">所属场站</th>
                  <th className="px-5 py-3 font-medium">连接状态</th>
                  <th className="px-5 py-3 font-medium">当前功率</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td colSpan={4} className="px-5 py-10 text-center text-sm text-slate-400">
                    暂无设备数据
                    <span className="mt-1 block text-xs">设备接入后将在此显示实时状态</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </TableContainer>
        </Card>
        <Card className="p-5">
          <h2 className="text-sm font-semibold text-slate-800">快速入口</h2>
          <p className="mt-1 text-xs text-slate-500">常用的管理与验证工具</p>
          <div className="mt-5 space-y-3">
            <QuickLink title="场站与充电桩" detail="维护场站信息与设备接入" />
            <QuickLink title="运营报表" detail="查看充电会话与能耗统计" />
            <QuickLink title="OCPP 桩企测试" detail="在隔离环境验证设备协议" />
          </div>
        </Card>
      </div>
    </div>
  );
}

function QuickLink({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="flex items-center justify-between rounded-md border border-slate-100 px-3.5 py-3">
      <div>
        <p className="text-sm font-medium text-slate-700">{title}</p>
        <p className="mt-1 text-xs text-slate-500">{detail}</p>
      </div>
      <span className="text-slate-300">→</span>
    </div>
  );
}

export function PartnerPage({ user }: { user: User }) {
  return (
    <div>
      <p className="text-sm text-slate-500">服务伙伴 / 工单</p>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            我的工单
          </h1>
          <p className="mt-1.5 text-sm text-slate-500">
            你好，{user.displayName}。查看分配给您的安装与维修任务。
          </p>
        </div>
        <StatusBadge status="online">账号已验证</StatusBadge>
      </div>
      <Card className="mt-7 overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-800">工单列表</h2>
            <p className="mt-1 text-xs text-slate-500">仅显示指派给当前账号的任务</p>
          </div>
          <Button variant="secondary" onClick={() => window.location.reload()}>
            刷新
          </Button>
        </div>
        <table className="w-full min-w-[620px] text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              <th className="px-5 py-3 font-medium">工单编号</th>
              <th className="px-5 py-3 font-medium">任务类型</th>
              <th className="px-5 py-3 font-medium">场站</th>
              <th className="px-5 py-3 font-medium">状态</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td colSpan={4} className="px-5 py-10 text-center text-sm text-slate-400">
                当前没有待处理工单
                <span className="mt-1 block text-xs">新任务指派后会显示在这里</span>
              </td>
            </tr>
          </tbody>
        </table>
      </Card>
    </div>
  );
}

interface LabSession {
  id: string;
  chargePointId: string;
  vendor: string;
  model: string;
  firmwareVersion: string;
  websocketUrl: string;
  status: string;
  cases: Array<{ action: string; status: string }>;
}

export function LabPage() {
  const [vendor, setVendor] = useState("");
  const [model, setModel] = useState("");
  const [firmwareVersion, setFirmwareVersion] = useState("");
  const [session, setSession] = useState<LabSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  async function createSession(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNotice("");
    try {
      const created = await apiClient<LabSession>("/api/lab/sessions", {
        method: "POST",
        body: JSON.stringify({ vendor, model, firmwareVersion }),
      });
      setSession(created);
      setNotice("隔离测试会话已创建");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "创建测试会话失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <p className="text-sm text-slate-500">桩企测试 / OCPP 1.6J</p>
      <div className="mt-2">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          OCPP 设备测试工作台
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm leading-6 text-slate-500">
          为设备厂商创建独立的协议测试会话。测试桩与生产场站完全隔离，无需运营账号即可使用。
        </p>
      </div>
      <div className="mt-7 grid gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(360px,0.9fr)]">
        <Card className="p-5 sm:p-6">
          <h2 className="text-sm font-semibold text-slate-800">创建测试会话</h2>
          <p className="mt-1 text-xs text-slate-500">填写设备信息以生成独立的 OCPP 接入地址</p>
          <form className="mt-5 space-y-4" onSubmit={(event) => void createSession(event)}>
            <Field label="设备厂商">
              <input
                required
                value={vendor}
                onChange={(event) => setVendor(event.target.value)}
                placeholder="例如：DSUnit"
                className="form-input"
              />
            </Field>
            <Field label="设备型号">
              <input
                required
                value={model}
                onChange={(event) => setModel(event.target.value)}
                placeholder="例如：AC-01"
                className="form-input"
              />
            </Field>
            <Field label="固件版本">
              <input
                required
                value={firmwareVersion}
                onChange={(event) => setFirmwareVersion(event.target.value)}
                placeholder="例如：1.0.0"
                className="form-input"
              />
            </Field>
            <Button disabled={busy} className="w-full sm:w-auto">
              {busy ? "正在创建…" : "创建隔离测试会话"}
            </Button>
          </form>
          {notice && (
            <Toast
              message={notice}
              tone={session ? "success" : "error"}
              onDismiss={() => setNotice("")}
            />
          )}
        </Card>
        <Card className="p-5 sm:p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-800">测试环境说明</h2>
              <p className="mt-1 text-xs text-slate-500">专为设备接入验证设计</p>
            </div>
            <StatusBadge status="online">独立环境</StatusBadge>
          </div>
          <div className="mt-5 space-y-4">
            {[
              ["协议版本", "OCPP 1.6J"],
              ["数据隔离", "不会写入生产设备与交易记录"],
              ["支持验证", "BootNotification、Heartbeat、Authorize 等"],
              ["报告提交", "测试结果可生成不可篡改的报告快照"],
            ].map(([label, value]) => (
              <div
                key={label}
                className="flex flex-col gap-1 border-b border-slate-100 pb-3 last:border-0"
              >
                <span className="text-xs text-slate-500">{label}</span>
                <span className="text-sm text-slate-800">{value}</span>
              </div>
            ))}
          </div>
          {session && (
            <div className="mt-3 rounded-md border border-emerald-200 bg-emerald-50 p-4">
              <p className="text-sm font-semibold text-emerald-800">会话已就绪</p>
              <p className="mt-2 text-xs text-emerald-800">
                测试桩编号：{session.chargePointId}
              </p>
              <code className="mt-2 block break-all rounded bg-white/80 p-2 text-xs text-slate-700">
                {session.websocketUrl}
              </code>
              <p className="mt-2 text-xs text-emerald-800">
                将设备 CSMS 地址配置为以上地址并使用 OCPP 1.6J 连接。
              </p>
            </div>
          )}
        </Card>
      </div>
      <Card className="mt-5 p-5">
        <h2 className="text-sm font-semibold text-slate-800">测试流程</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          {[
            ["01", "登记设备", "填写厂商、型号和固件信息"],
            ["02", "建立连接", "使用生成的 WebSocket 地址连接设备"],
            ["03", "查看结果", "运行协议用例并提交测试报告"],
          ].map(([number, title, detail]) => (
            <div key={number} className="flex gap-3">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-slate-100 text-xs font-semibold text-slate-600">
                {number}
              </span>
              <div>
                <p className="text-sm font-medium text-slate-800">{title}</p>
                <p className="mt-1 text-xs leading-5 text-slate-500">{detail}</p>
              </div>
            </div>
          ))}
        </div>
      </Card>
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
