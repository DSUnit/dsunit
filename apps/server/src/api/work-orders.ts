import { randomUUID } from "node:crypto";
import type { Context, Hono } from "hono";
import type { AuthSession } from "./auth-session.js";
import type {
  StorageRepository,
  WorkOrderRecord,
  WorkOrderStatus,
  WorkOrderType,
} from "../storage/types.js";

type SessionResolver = (context: Context) => AuthSession | null;

const WORK_ORDER_STATUSES: WorkOrderStatus[] = [
  "PENDING",
  "ASSIGNED",
  "IN_PROGRESS",
  "PENDING_REVIEW",
  "COMPLETED",
];

function isWorkOrderType(value: unknown): value is WorkOrderType {
  return value === "install" || value === "repair";
}

function isWorkOrderStatus(value: string | undefined): value is WorkOrderStatus {
  return value !== undefined && WORK_ORDER_STATUSES.includes(value as WorkOrderStatus);
}

function validPhotos(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((photo) => {
      if (typeof photo !== "string") return false;
      try {
        const url = new URL(photo);
        return url.protocol === "http:" || url.protocol === "https:";
      } catch {
        return false;
      }
    })
  );
}

function canManageOrganization(session: AuthSession, organizationId: string): boolean {
  return session.role === "super_admin" || session.orgId === organizationId;
}

function jsonError(context: Context, message: string, status: 400 | 401 | 403 | 404 | 409) {
  return context.json({ ok: false, error: message }, status);
}

export function mountWorkOrderRoutes(
  app: Hono,
  repo: StorageRepository,
  getSession: SessionResolver,
  isPartnerAccount: (username: string) => boolean,
  isRegisteredCharger: (organizationId: string, chargePointId: string) => boolean =
    (organizationId, chargePointId) => Boolean(repo.getCharger(organizationId, chargePointId)),
  getPartnerDisplayName: (username: string) => string | undefined = () => undefined
): void {
  function getOpsSession(context: Context): AuthSession | Response {
    const session = getSession(context);
    if (!session) return jsonError(context, "Unauthorized", 401);
    if (session.role !== "super_admin" && session.role !== "tenant_admin") {
      return jsonError(context, "Forbidden", 403);
    }
    return session;
  }

  function getPartnerSession(context: Context): AuthSession | Response {
    const session = getSession(context);
    if (!session) return jsonError(context, "Unauthorized", 401);
    if (session.role !== "partner") return jsonError(context, "Forbidden", 403);
    return session;
  }

  function getWorkOrderForPartner(
    context: Context,
    session: AuthSession
  ): WorkOrderRecord | Response {
    const id = context.req.param("id");
    if (!id) return jsonError(context, "Work order not found", 404);
    const workOrder = repo.getWorkOrder(id);
    if (!workOrder) return jsonError(context, "Work order not found", 404);
    if (workOrder.assigneePartner !== session.username) {
      return jsonError(context, "Work order not assigned to this partner", 404);
    }
    return workOrder;
  }

  app.get("/api/ops/work-orders", (context) => {
    const session = getOpsSession(context);
    if (session instanceof Response) return session;

    const requestedOrg = context.req.query("organizationId");
    const organizationId =
      session.role === "tenant_admin" ? session.orgId : requestedOrg;
    if (
      requestedOrg &&
      session.role === "tenant_admin" &&
      requestedOrg !== session.orgId
    ) {
      return jsonError(context, "Forbidden", 403);
    }

    const type = context.req.query("type");
    const status = context.req.query("status");
    if (type && !isWorkOrderType(type)) return jsonError(context, "Invalid type", 400);
    if (status && !isWorkOrderStatus(status)) return jsonError(context, "Invalid status", 400);
    const assignee = context.req.query("assigneePartner");

    return context.json(
      repo
        .listWorkOrders(organizationId)
        .filter((workOrder) => !type || workOrder.type === type)
        .filter((workOrder) => !status || workOrder.status === status)
        .filter((workOrder) => !assignee || workOrder.assigneePartner === assignee)
    );
  });

  app.get("/api/ops/work-orders/:id", (context) => {
    const session = getOpsSession(context);
    if (session instanceof Response) return session;
    const workOrder = repo.getWorkOrder(context.req.param("id"));
    if (!workOrder) return jsonError(context, "Work order not found", 404);
    if (!canManageOrganization(session, workOrder.organizationId)) {
      return jsonError(context, "Forbidden", 403);
    }
    return context.json(workOrder);
  });

  app.post("/api/ops/work-orders", async (context) => {
    const session = getOpsSession(context);
    if (session instanceof Response) return session;
    const body = (await context.req.json()) as {
      organizationId?: string;
      chargePointId?: string;
      chargePointIds?: unknown;
      generalFault?: unknown;
      assigneePartner?: unknown;
      type?: WorkOrderType;
      title?: string;
      description?: string;
    };
    if (
      session.role === "tenant_admin" &&
      body.organizationId &&
      body.organizationId !== session.orgId
    ) {
      return jsonError(context, "Forbidden", 403);
    }
    if (body.assigneePartner !== undefined && session.role !== "super_admin") {
      return jsonError(context, "Only platform administrators can assign service providers", 403);
    }
    if (body.assigneePartner !== undefined) {
      return jsonError(context, "Create the work order first, then assign it", 400);
    }
    const organizationId =
      session.role === "tenant_admin" ? session.orgId : body.organizationId;
    if (!organizationId) {
      return jsonError(context, "organizationId is required", 400);
    }
    const chargePointIds = Array.isArray(body.chargePointIds)
      ? body.chargePointIds
          .filter((value): value is string => typeof value === "string")
          .map((value) => value.trim())
      : body.chargePointId?.trim()
        ? [body.chargePointId.trim()]
        : [];
    if (body.chargePointIds !== undefined && !Array.isArray(body.chargePointIds)) {
      return jsonError(context, "chargePointIds must be an array", 400);
    }
    if (Array.isArray(body.chargePointIds) && body.chargePointIds.some((id) => typeof id !== "string")) {
      return jsonError(context, "chargePointIds must contain only strings", 400);
    }
    if (body.generalFault !== undefined && typeof body.generalFault !== "boolean") {
      return jsonError(context, "generalFault must be a boolean", 400);
    }
    if (body.generalFault === true && chargePointIds.length > 0) {
      return jsonError(context, "generalFault cannot be combined with charger selections", 400);
    }
    if (body.generalFault !== true && chargePointIds.length === 0) {
      return jsonError(context, "Select at least one registered charger or choose generalFault", 400);
    }
    if (chargePointIds.length > 0 && (
      chargePointIds.some((id) => !/^[a-zA-Z0-9_-]{2,40}$/.test(id)) ||
      new Set(chargePointIds).size !== chargePointIds.length
    )) {
      return jsonError(context, "Invalid or duplicate chargePointIds", 400);
    }
    if (chargePointIds.some((id) => !isRegisteredCharger(organizationId, id))) {
      return jsonError(context, "All selected chargers must be registered at this station", 400);
    }
    if (!isWorkOrderType(body.type)) return jsonError(context, "Invalid type", 400);
    if (!body.title?.trim()) return jsonError(context, "title is required", 400);
    if (!body.description?.trim()) return jsonError(context, "description is required", 400);

    return context.json(
      repo.upsertWorkOrder({
        id: randomUUID(),
        organizationId,
        chargePointId: body.generalFault === true ? "通用" : chargePointIds.join(", "),
        chargePointIds,
        generalFault: body.generalFault === true,
        type: body.type,
        status: "PENDING",
        title: body.title.trim(),
        description: body.description.trim(),
        evidencePhotos: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
      201
    );
  });

  app.post("/api/ops/work-orders/from-fault", async (context) => {
    const session = getOpsSession(context);
    if (session instanceof Response) return session;
    const body = (await context.req.json()) as {
      organizationId?: string;
      chargePointId?: string;
      title?: string;
      description?: string;
    };
    if (
      session.role === "tenant_admin" &&
      body.organizationId &&
      body.organizationId !== session.orgId
    ) {
      return jsonError(context, "Forbidden", 403);
    }
    const organizationId =
      session.role === "tenant_admin" ? session.orgId : body.organizationId;
    if (!organizationId) {
      return jsonError(context, "organizationId is required", 400);
    }
    if (!body.chargePointId?.trim()) return jsonError(context, "chargePointId is required", 400);
    const charger = repo.getCharger(organizationId, body.chargePointId.trim());
    if (!charger) return jsonError(context, "Charger not found", 404);
    const faulted = Object.values(charger.connectors).some(
      (connector) => connector.status === "Faulted"
    );
    if (!faulted) return jsonError(context, "Charger is not faulted", 409);

    const now = new Date().toISOString();
    return context.json(
      repo.upsertWorkOrder({
        id: randomUUID(),
        organizationId,
        chargePointId: charger.chargePointId,
        type: "repair",
        status: "PENDING",
        title: body.title?.trim() || `故障维修：${charger.chargePointId}`,
        description: body.description?.trim() || "由故障充电桩创建的维修工单",
        evidencePhotos: [],
        createdAt: now,
        updatedAt: now,
      }),
      201
    );
  });

  app.post("/api/ops/work-orders/:id/assign", async (context) => {
    const session = getOpsSession(context);
    if (session instanceof Response) return session;
    if (session.role !== "super_admin") {
      return jsonError(context, "Only platform administrators can assign work orders", 403);
    }
    const workOrder = repo.getWorkOrder(context.req.param("id"));
    if (!workOrder) return jsonError(context, "Work order not found", 404);
    if (!canManageOrganization(session, workOrder.organizationId)) {
      return jsonError(context, "Forbidden", 403);
    }
    if (workOrder.status !== "PENDING" && workOrder.status !== "ASSIGNED") {
      return jsonError(context, "Only pending work orders can be assigned", 409);
    }
    const body = (await context.req.json()) as { assigneePartner?: string };
    const assigneePartner = body.assigneePartner?.trim();
    if (!assigneePartner) return jsonError(context, "assigneePartner is required", 400);
    if (!isPartnerAccount(assigneePartner)) {
      return jsonError(context, "Unknown partner account", 400);
    }

    const dispatchedAt = new Date().toISOString();
    return context.json(
      repo.upsertWorkOrder({
        ...workOrder,
        assigneePartner,
        partnerName: getPartnerDisplayName(assigneePartner) ?? assigneePartner,
        dispatchedAt,
        status: "ASSIGNED",
        updatedAt: dispatchedAt,
      })
    );
  });

  app.post("/api/ops/work-orders/:id/review", async (context) => {
    const session = getOpsSession(context);
    if (session instanceof Response) return session;
    const workOrder = repo.getWorkOrder(context.req.param("id"));
    if (!workOrder) return jsonError(context, "Work order not found", 404);
    if (!canManageOrganization(session, workOrder.organizationId)) {
      return jsonError(context, "Forbidden", 403);
    }
    if (workOrder.status !== "PENDING_REVIEW") {
      return jsonError(context, "Work order is not awaiting review", 409);
    }
    const body = (await context.req.json()) as {
      decision?: "approve" | "reject";
      reason?: string;
    };
    if (body.decision !== "approve" && body.decision !== "reject") {
      return jsonError(context, "decision must be approve or reject", 400);
    }
    if (body.decision === "reject" && !body.reason?.trim()) {
      return jsonError(context, "reason is required when rejecting", 400);
    }
    const updated: WorkOrderRecord = {
      ...workOrder,
      status: body.decision === "approve" ? "COMPLETED" : "IN_PROGRESS",
      ...(body.decision === "reject"
        ? {
            evidenceNotes: [
              workOrder.evidenceNotes,
              `验收驳回：${body.reason!.trim()}`,
            ]
              .filter(Boolean)
              .join("\n"),
          }
        : {}),
      updatedAt: new Date().toISOString(),
    };
    return context.json(repo.upsertWorkOrder(updated));
  });

  app.get("/api/partner/work-orders", (context) => {
    const session = getPartnerSession(context);
    if (session instanceof Response) return session;
    const status = context.req.query("status");
    if (status && !isWorkOrderStatus(status)) return jsonError(context, "Invalid status", 400);
    return context.json(
      repo
        .listWorkOrders()
        .filter((workOrder) => workOrder.assigneePartner === session.username)
        .filter((workOrder) => !status || workOrder.status === status)
    );
  });

  app.get("/api/partner/work-orders/:id", (context) => {
    const session = getPartnerSession(context);
    if (session instanceof Response) return session;
    const workOrder = getWorkOrderForPartner(context, session);
    return workOrder instanceof Response ? workOrder : context.json(workOrder);
  });

  app.post("/api/partner/work-orders/:id/accept", (context) => {
    const session = getPartnerSession(context);
    if (session instanceof Response) return session;
    const workOrder = getWorkOrderForPartner(context, session);
    if (workOrder instanceof Response) return workOrder;
    if (workOrder.status !== "ASSIGNED") {
      return jsonError(context, "Work order is not awaiting acceptance", 409);
    }
    return context.json(
      repo.upsertWorkOrder({
        ...workOrder,
        status: "IN_PROGRESS",
        updatedAt: new Date().toISOString(),
      })
    );
  });

  app.post("/api/partner/work-orders/:id/submit", async (context) => {
    const session = getPartnerSession(context);
    if (session instanceof Response) return session;
    const workOrder = getWorkOrderForPartner(context, session);
    if (workOrder instanceof Response) return workOrder;
    if (workOrder.status !== "IN_PROGRESS") {
      return jsonError(context, "Work order is not in progress", 409);
    }
    const body = (await context.req.json()) as {
      evidenceNotes?: string;
      evidencePhotos?: unknown;
    };
    if (!body.evidenceNotes?.trim()) {
      return jsonError(context, "evidenceNotes is required", 400);
    }
    if (!validPhotos(body.evidencePhotos) || body.evidencePhotos.length === 0) {
      return jsonError(context, "At least one valid evidence photo URL is required", 400);
    }
    return context.json(
      repo.upsertWorkOrder({
        ...workOrder,
        evidenceNotes: body.evidenceNotes.trim(),
        evidencePhotos: body.evidencePhotos,
        status: "PENDING_REVIEW",
        updatedAt: new Date().toISOString(),
      })
    );
  });
}
