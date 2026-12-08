import { randomUUID } from "node:crypto";
import type { Context, Hono } from "hono";
import type { AuthSession, AuthSessionStore } from "./auth-session.js";
import type { LabOcppGateway } from "../gateway/lab-ocpp-gateway.js";
import { createLabIntegrityHash } from "../storage/lab-integrity.js";
import {
  LAB_TEST_ACTIONS,
  type LabReportAudit,
  type LabReportSnapshot,
  type LabRepository,
  type LabSessionRecord,
} from "../storage/lab-types.js";

type SessionResolver = (context: Context) => AuthSession | null;

const INITIAL_CASES = (): LabSessionRecord["cases"] =>
  LAB_TEST_ACTIONS.map((action) => ({ action, status: "NOT_RUN" }));

export function mountLabRoutes(
  app: Hono,
  repo: LabRepository,
  gateway: LabOcppGateway,
  sessions: AuthSessionStore
): void {
  const getSession: SessionResolver = (context) =>
    sessions.getFromCookie(context.req.header("cookie"));

  function getOpsAdmin(context: Context): AuthSession | Response {
    const user = getSession(context);
    if (!user) return context.json({ ok: false, error: "Unauthorized" }, 401);
    if (user.role !== "super_admin") return context.json({ ok: false, error: "Forbidden" }, 403);
    return user;
  }

  function getVendor(context: Context): AuthSession | Response {
    const user = getSession(context);
    if (!user) return context.json({ ok: false, error: "Unauthorized" }, 401);
    if (user.role !== "vendor") return context.json({ ok: false, error: "Forbidden" }, 403);
    return user;
  }

  app.post("/api/lab/sessions", async (context) => {
    const vendorAccount = getVendor(context);
    if (vendorAccount instanceof Response) return vendorAccount;
    let body: unknown;
    try {
      body = await context.req.json();
    } catch {
      return context.json({ ok: false, error: "Request body must be valid JSON" }, 400);
    }
    if (!isRecord(body)) {
      return context.json({ ok: false, error: "Request body must be a JSON object" }, 400);
    }

    const vendor = nonEmptyString(body.vendor);
    const model = nonEmptyString(body.model);
    const firmwareVersion = nonEmptyString(body.firmwareVersion);
    if (!vendor || !model || !firmwareVersion) {
      return context.json(
        { ok: false, error: "vendor, model, and firmwareVersion are required" },
        400
      );
    }

    const now = new Date().toISOString();
    const session: LabSessionRecord = {
      id: randomUUID(),
      ownerUsername: vendorAccount.username,
      chargePointId: `LAB-${randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase()}`,
      vendor,
      model,
      firmwareVersion,
      status: "ACTIVE",
      createdAt: now,
      cases: INITIAL_CASES(),
      messages: [],
    };
    await repo.createSession(session);

    const requestUrl = new URL(context.req.url);
    const forwardedProto = context.req.header("x-forwarded-proto")?.split(",")[0]?.trim();
    const secure = forwardedProto === "https" || requestUrl.protocol === "https:";
    const host = context.req.header("x-forwarded-host") ?? context.req.header("host") ?? requestUrl.host;
    const websocketUrl = `${secure ? "wss" : "ws"}://${host}/ocpp-lab/1.6/${encodeURIComponent(session.id)}/${encodeURIComponent(session.chargePointId)}`;
    return context.json({ ...session, websocketUrl }, 201);
  });

  app.get("/api/lab/sessions/:id", async (context) => {
    const vendorAccount = getVendor(context);
    if (vendorAccount instanceof Response) return vendorAccount;
    const session = await repo.getSession(context.req.param("id"));
    if (!session) return context.json({ ok: false, error: "Lab session not found" }, 404);
    if (session.ownerUsername && session.ownerUsername !== vendorAccount.username) {
      return context.json({ ok: false, error: "Forbidden" }, 403);
    }
    return context.json(session);
  });

  app.post("/api/lab/sessions/:id/commands", async (context) => {
    const vendorAccount = getVendor(context);
    if (vendorAccount instanceof Response) return vendorAccount;
    const session = await repo.getSession(context.req.param("id"));
    if (!session) return context.json({ ok: false, error: "Lab session not found" }, 404);
    if (session.ownerUsername && session.ownerUsername !== vendorAccount.username) {
      return context.json({ ok: false, error: "Forbidden" }, 403);
    }
    if (session.status !== "ACTIVE") {
      return context.json({ ok: false, error: "Lab session is no longer active" }, 409);
    }

    let body: unknown;
    try {
      body = await context.req.json();
    } catch {
      return context.json({ ok: false, error: "Request body must be valid JSON" }, 400);
    }
    if (!isRecord(body)) {
      return context.json({ ok: false, error: "Request body must be a JSON object" }, 400);
    }
    if (body.action !== "SetChargingProfile" && body.action !== "Reset") {
      return context.json(
        { ok: false, error: "Only SetChargingProfile and Reset are supported" },
        400
      );
    }
    if (
      body.payload !== undefined &&
      (typeof body.payload !== "object" || body.payload === null || Array.isArray(body.payload))
    ) {
      return context.json({ ok: false, error: "payload must be a JSON object" }, 400);
    }
    const action = body.action as "SetChargingProfile" | "Reset";
    const payload = (body.payload as Record<string, unknown> | undefined) ??
      defaultCommandPayload(action);
    try {
      const result = await gateway.sendTestCommand(session.id, action, payload);
      return context.json({ ok: true, action, result });
    } catch (error) {
      return context.json(
        { ok: false, error: error instanceof Error ? error.message : "Lab command failed" },
        409
      );
    }
  });

  app.post("/api/lab/sessions/:id/submit", async (context) => {
    const vendorAccount = getVendor(context);
    if (vendorAccount instanceof Response) return vendorAccount;
    const session = await repo.getSession(context.req.param("id"));
    if (!session) return context.json({ ok: false, error: "Lab session not found" }, 404);
    if (session.ownerUsername && session.ownerUsername !== vendorAccount.username) {
      return context.json({ ok: false, error: "Forbidden" }, 403);
    }
    if (session.status !== "ACTIVE") {
      return context.json({ ok: false, error: "Lab session has already been submitted" }, 409);
    }

    const submittedAt = new Date().toISOString();
    const passedCount = session.cases.filter((testCase) => testCase.status === "PASSED").length;
    const snapshotWithoutHash = {
      id: randomUUID(),
      sessionId: session.id,
      status: "PENDING_AUDIT" as const,
      vendor: session.vendor,
      model: session.model,
      firmwareVersion: session.firmwareVersion,
      submittedAt,
      passRate: Math.round((passedCount / LAB_TEST_ACTIONS.length) * 100),
      passedCount,
      totalCount: LAB_TEST_ACTIONS.length,
      cases: session.cases,
      messages: session.messages,
    };
    const report: LabReportSnapshot = {
      ...snapshotWithoutHash,
      integrityHash: createLabIntegrityHash(snapshotWithoutHash),
    };
    await repo.createReport(report);
    const saved = await repo.getReport(report.id);
    if (!saved) throw new Error("Submitted lab report could not be loaded");
    return context.json(saved, 201);
  });

  app.get("/api/ops/lab-reports", async (context) => {
    const admin = getOpsAdmin(context);
    if (admin instanceof Response) return admin;
    return context.json(await repo.listReports());
  });

  app.get("/api/ops/lab-reports/:id", async (context) => {
    const admin = getOpsAdmin(context);
    if (admin instanceof Response) return admin;
    const report = await repo.getReport(context.req.param("id"));
    if (!report) return context.json({ ok: false, error: "Lab report not found" }, 404);
    return context.json(report);
  });

  app.post("/api/ops/lab-reports/:id/review", async (context) => {
    const admin = getOpsAdmin(context);
    if (admin instanceof Response) return admin;
    const report = await repo.getReport(context.req.param("id"));
    if (!report) return context.json({ ok: false, error: "Lab report not found" }, 404);
    if (report.status !== "PENDING_AUDIT") {
      return context.json({ ok: false, error: "Lab report has already been reviewed" }, 409);
    }

    let body: unknown;
    try {
      body = await context.req.json();
    } catch {
      return context.json({ ok: false, error: "Request body must be valid JSON" }, 400);
    }
    if (!isRecord(body)) {
      return context.json({ ok: false, error: "Request body must be a JSON object" }, 400);
    }
    if (body.decision !== "approve" && body.decision !== "reject") {
      return context.json({ ok: false, error: "decision must be approve or reject" }, 400);
    }
    const comment = nonEmptyString(body.comment);
    if (!comment) return context.json({ ok: false, error: "comment is required" }, 400);

    const audit: LabReportAudit = {
      id: randomUUID(),
      reportId: report.id,
      status: body.decision === "approve" ? "APPROVED" : "REJECTED",
      reviewer: admin.username,
      comment,
      createdAt: new Date().toISOString(),
    };
    if (!(await repo.addReportAudit(audit))) {
      return context.json({ ok: false, error: "Lab report has already been reviewed" }, 409);
    }
    const updated = await repo.getReport(report.id);
    if (!updated) throw new Error("Reviewed lab report could not be loaded");
    return context.json(updated);
  });
}

function defaultCommandPayload(action: "SetChargingProfile" | "Reset"): Record<string, unknown> {
  if (action === "Reset") return { type: "Soft" };
  return {
    connectorId: 0,
    csChargingProfiles: {
      chargingProfileId: 1,
      stackLevel: 0,
      chargingProfilePurpose: "ChargePointMaxProfile",
      chargingProfileKind: "Absolute",
      chargingSchedule: {
        chargingRateUnit: "A",
        chargingSchedulePeriod: [{ startPeriod: 0, limit: 6 }],
      },
    },
  };
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
