import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { User } from "../api/client";
import { apiClient } from "../api/client";
import { Button, Card, StatusBadge, Toast } from "../components/ui";

type WorkOrderStatus =
  | "PENDING"
  | "ASSIGNED"
  | "IN_PROGRESS"
  | "PENDING_REVIEW"
  | "COMPLETED";
type WorkOrderType = "install" | "repair";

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

type Notice = { message: string; tone: "success" | "error" };

const orderGroups = [
  { id: "assigned", label: "待接单", detail: "已指派给您的新任务" },
  { id: "inProgress", label: "施工中", detail: "正在处理的工单" },
  { id: "pendingReview", label: "待验收", detail: "已提交施工结果，等待运营方验收" },
  { id: "rejected", label: "已驳回", detail: "根据验收意见补充材料后可重新提交" },
] as const;

function rejectionReasons(notes: string | undefined): string[] {
  return (notes ?? "")
    .split("\n")
    .filter((line) => line.startsWith("验收驳回："))
    .map((line) => line.slice("验收驳回：".length).trim())
    .filter(Boolean);
}

function workNotes(notes: string | undefined): string {
  return (notes ?? "")
    .split("\n")
    .filter((line) => !line.startsWith("验收驳回："))
    .join("\n")
    .trim();
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("zh-CN", { hour12: false });
}

function isRejected(order: WorkOrder): boolean {
  return order.status === "IN_PROGRESS" && rejectionReasons(order.evidenceNotes).length > 0;
}

export function PartnerWorkspace({ user }: { user: User }) {
  const [orders, setOrders] = useState<WorkOrder[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyKey, setBusyKey] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const requestIdRef = useRef(0);

  const refresh = useCallback(async () => {
    const seq = ++requestIdRef.current;
    setError("");
    try {
      const next = await apiClient<WorkOrder[]>("/api/partner/work-orders");
      if (seq === requestIdRef.current) setOrders(next);
    } catch (cause) {
      if (seq === requestIdRef.current) {
        setError(cause instanceof Error ? cause.message : "工单加载失败");
      }
    } finally {
      if (seq === requestIdRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 10_000);
    return () => {
      window.clearInterval(timer);
      requestIdRef.current += 1;
    };
  }, [refresh]);

  const groupedOrders = useMemo(() => {
    const currentOrders = orders ?? [];
    return {
      assigned: currentOrders.filter((order) => order.status === "ASSIGNED"),
      inProgress: currentOrders.filter(
        (order) => order.status === "IN_PROGRESS" && !isRejected(order)
      ),
      pendingReview: currentOrders.filter((order) => order.status === "PENDING_REVIEW"),
      rejected: currentOrders.filter(isRejected),
    };
  }, [orders]);

  async function acceptOrder(order: WorkOrder) {
    await mutateOrder(
      order.id,
      `/api/partner/work-orders/${encodeURIComponent(order.id)}/accept`,
      undefined,
      "已接单，工单已转入施工中"
    );
  }

  async function submitOrder(order: WorkOrder, notes: string, photos: string[]) {
    await mutateOrder(
      order.id,
      `/api/partner/work-orders/${encodeURIComponent(order.id)}/submit`,
      { evidenceNotes: notes, evidencePhotos: photos },
      "验收申请已提交"
    );
  }

  async function mutateOrder(
    orderId: string,
    path: string,
    body: object | undefined,
    successMessage: string
  ) {
    setBusyKey(orderId);
    try {
      await apiClient<WorkOrder>(path, {
        method: "POST",
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      setNotice({ message: successMessage, tone: "success" });
      await refresh();
    } catch (cause) {
      setNotice({
        message: cause instanceof Error ? cause.message : "工单操作失败",
        tone: "error",
      });
    } finally {
      setBusyKey("");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold tracking-[0.14em] text-slate-400">服务伙伴</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
            安装服务工作台
          </h1>
          <p className="mt-1.5 text-sm text-slate-500">
            {user.displayName} · 仅展示指派给当前服务商的工单
          </p>
        </div>
        <Button variant="secondary" onClick={() => void refresh()} disabled={loading}>
          {loading ? "加载中…" : "刷新工单"}
        </Button>
      </div>

      {error && (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          工单加载失败：{error}
        </div>
      )}

      <div className="grid gap-3 grid-cols-2 xl:grid-cols-4">
        {orderGroups.map((group) => (
          <Card key={group.id} className="p-4 sm:p-5">
            <p className="text-sm text-slate-500">{group.label}</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-900">
              {loading && !orders ? "…" : groupedOrders[group.id].length}
            </p>
            <p className="mt-1 text-xs text-slate-400">{group.detail}</p>
          </Card>
        ))}
      </div>

      {loading && !orders ? (
        <Card role="status" className="p-10 text-center text-sm text-slate-500">
          <span
            aria-hidden="true"
            className="mx-auto mb-3 block h-5 w-5 rounded-full border-2 border-slate-300 border-t-[#163A70] motion-safe:animate-spin"
          />
          正在加载您的工单…
        </Card>
      ) : (
        <div className="grid items-start gap-5 xl:grid-cols-2">
          {orderGroups.map((group) => {
            const groupOrders = groupedOrders[group.id];
            return (
              <Card key={group.id} className="overflow-hidden">
                <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-800">{group.label}</h2>
                    <p className="mt-1 text-xs text-slate-500">{group.detail}</p>
                  </div>
                  <span className="rounded-full bg-[#EBF2FA] px-2.5 py-1 text-xs font-medium tabular-nums text-[#163A70]">
                    {groupOrders.length}
                  </span>
                </div>
                {groupOrders.length === 0 ? (
                  <div className="px-5 py-8 text-center">
                    <p className="text-sm text-slate-500">暂无{group.label}工单</p>
                    <p className="mt-1 text-xs text-slate-400">新任务指派后会显示在这里</p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {groupOrders.map((order) => (
                      <PartnerOrderCard
                        key={order.id}
                        order={order}
                        busy={busyKey === order.id}
                        onAccept={() => void acceptOrder(order)}
                        onSubmit={(notes, photos) => void submitOrder(order, notes, photos)}
                      />
                    ))}
                  </div>
                )}
              </Card>
            );
          })}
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

function PartnerOrderCard({
  order,
  busy,
  onAccept,
  onSubmit,
}: {
  order: WorkOrder;
  busy: boolean;
  onAccept: () => void;
  onSubmit: (notes: string, photos: string[]) => void;
}) {
  const rejected = isRejected(order);
  const [showForm, setShowForm] = useState(rejected);
  const [notes, setNotes] = useState(() => workNotes(order.evidenceNotes));
  const [photosText, setPhotosText] = useState(() => order.evidencePhotos.join("\n"));
  const [formError, setFormError] = useState("");
  const statusLabel = rejected ? "已驳回" : order.status === "ASSIGNED" ? "待接单" :
    order.status === "PENDING_REVIEW" ? "待验收" : "施工中";
  const statusTone = rejected ? "error" : order.status === "ASSIGNED" ? "pending" :
    order.status === "PENDING_REVIEW" ? "pending" : "warning";
  const reasons = rejectionReasons(order.evidenceNotes);

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");
    const photos = photosText.split("\n").map((url) => url.trim()).filter(Boolean);
    if (!notes.trim()) {
      setFormError("请填写施工说明。");
      return;
    }
    if (photos.length === 0) {
      setFormError("请至少填写一条现场凭证链接。");
      return;
    }
    const invalidPhoto = photos.find((photo) => {
      try {
        const url = new URL(photo);
        return url.protocol !== "http:" && url.protocol !== "https:";
      } catch {
        return true;
      }
    });
    if (invalidPhoto) {
      setFormError("凭证必须是有效的 HTTP 或 HTTPS 图片链接。");
      return;
    }
    onSubmit(notes.trim(), photos);
  }

  return (
    <article className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-medium text-slate-900">{order.title}</h3>
            <StatusBadge status={statusTone}>{statusLabel}</StatusBadge>
          </div>
          <p className="mt-1.5 break-all font-mono text-xs tabular-nums text-slate-500">
            {order.id}
          </p>
        </div>
        {order.status === "ASSIGNED" && (
          <Button className="shrink-0" disabled={busy} onClick={onAccept}>
            {busy ? "接单中…" : "确认接单"}
          </Button>
        )}
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-xs text-slate-400">任务类型</dt>
          <dd className="mt-1 text-slate-700">{order.type === "install" ? "安装" : "维修"}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-400">场站 / 设备</dt>
          <dd className="mt-1 break-all text-slate-700">
            {order.organizationId} · {order.generalFault ||
            order.chargePointId === "普遍故障" ||
            order.chargePointId === "通用"
              ? "通用"
              : order.chargePointIds?.length
                ? order.chargePointIds.join("、")
                : order.chargePointId}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-slate-400">创建时间</dt>
          <dd className="mt-1 tabular-nums text-slate-700">{formatTime(order.createdAt)}</dd>
        </div>
      </dl>
      <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-600">{order.description}</p>

      {rejected && (
        <div role="alert" className="mt-4 rounded-md border border-red-200 bg-red-50 px-3.5 py-3">
          <p className="text-xs font-semibold text-red-800">验收驳回原因</p>
          {reasons.map((reason, index) => (
            <p key={`${index}-${reason}`} className="mt-1 text-sm leading-5 text-red-700">
              {reason}
            </p>
          ))}
        </div>
      )}

      {order.evidencePhotos.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {order.evidencePhotos.map((photo) => (
            <a
              key={photo}
              href={photo}
              target="_blank"
              rel="noreferrer"
              className="rounded-md border border-[#DCE4F0] px-2.5 py-1.5 text-xs text-[#163A70] hover:bg-[#EBF2FA]"
            >
              查看现场凭证
            </a>
          ))}
        </div>
      )}

      {order.status === "IN_PROGRESS" && (
        <div className="mt-4">
          {!showForm ? (
            <Button variant="secondary" onClick={() => setShowForm(true)}>
              填写施工与验收材料
            </Button>
          ) : (
            <form onSubmit={submit} className="space-y-3 rounded-md border border-[#DCE4F0] bg-slate-50 p-4">
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-slate-700">施工说明</span>
                <textarea
                  required
                  rows={3}
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="描述安装 / 维修内容、完成情况与现场检查结果"
                  className="form-input h-auto min-h-24 py-2"
                />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-slate-700">现场凭证图片链接</span>
                <textarea
                  required
                  rows={2}
                  value={photosText}
                  onChange={(event) => setPhotosText(event.target.value)}
                  placeholder={"每行一个 HTTP 或 HTTPS 图片链接"}
                  className="form-input h-auto min-h-20 py-2"
                />
                <span className="mt-1 block text-xs text-slate-500">
                  图片需先上传至可访问的存储服务，再填写图片地址。
                </span>
              </label>
              {formError && <p role="alert" className="text-sm text-red-700">{formError}</p>}
              <div className="flex flex-wrap gap-2">
                <Button disabled={busy}>{busy ? "提交中…" : "提交验收申请"}</Button>
                {!rejected && (
                  <Button type="button" variant="quiet" onClick={() => setShowForm(false)}>
                    收起
                  </Button>
                )}
              </div>
            </form>
          )}
        </div>
      )}
    </article>
  );
}
