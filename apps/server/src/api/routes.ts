import { Hono, type Context } from "hono";
import { streamSSE } from "hono/streaming";
import type { OcppGateway } from "../gateway/ocpp-gateway.js";
import type { TraceInspector } from "../inspector/trace-stream.js";
import type { AuthMode, StorageRepository } from "../storage/types.js";
import {
  type AuthSession,
  AuthSessionStore,
  installPartnerApiGuard,
} from "./auth-session.js";
import { hasWebBuild, readWebIndex } from "../web-frontend.js";

const DEFAULT_SPA_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://api.qrserver.com",
  "font-src 'self' data:",
  "connect-src 'self' ws: wss:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join("; ");

export function createApiApp(
  repo: StorageRepository,
  gateway: OcppGateway,
  inspector: TraceInspector,
  authSessions: AuthSessionStore
): Hono {
  const app = new Hono();

  // Baseline security headers & starter CSP (compatible with React SPA, inline SVG, WebSocket, and QR stickers)
  app.use("*", async (c, next) => {
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "strict-origin-when-cross-origin");
    c.header("X-Frame-Options", "DENY");
    c.header("Permissions-Policy", "camera=(), geolocation=(), microphone=()");
    c.header("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
    if (!c.req.path.startsWith("/m/pay/")) {
      c.header("Content-Security-Policy", DEFAULT_SPA_CSP);
    }
    await next();
  });

  installPartnerApiGuard(app, authSessions);

  function requireOpsSession(c: Context): AuthSession | Response {
    const session = authSessions.getFromCookie(c.req.header("cookie"));
    if (!session) return c.json({ ok: false, error: "Unauthorized" }, 401);
    if (session.role !== "super_admin" && session.role !== "tenant_admin") {
      return c.json({ ok: false, error: "Forbidden" }, 403);
    }
    return session;
  }

  function resolveQueryOrg(
    c: Context,
    session: AuthSession
  ): string | undefined | Response {
    const requestedOrg = c.req.query("orgId")?.trim();
    if (session.role === "super_admin") {
      return requestedOrg && requestedOrg !== "all" ? requestedOrg : undefined;
    }
    if (!session.orgId) {
      return c.json({ ok: false, error: "Forbidden" }, 403);
    }
    if (requestedOrg && requestedOrg !== session.orgId) {
      return c.json({ ok: false, error: "Forbidden: cross-tenant access denied" }, 403);
    }
    return session.orgId;
  }

  function requirePathOrg(
    c: Context,
    session: AuthSession,
    targetOrgId: string
  ): string | Response {
    if (session.role === "super_admin") return targetOrgId;
    if (!session.orgId || targetOrgId !== session.orgId) {
      return c.json({ ok: false, error: "Forbidden: cross-tenant access denied" }, 403);
    }
    return session.orgId;
  }

  app.get("/", (c) =>
    hasWebBuild()
      ? c.html(readWebIndex())
      : c.json({ status: "ok", service: "dsunit-server" })
  );

  app.get("/health", (c) =>
    c.json({
      status: "ok",
      service: "dsunit-server",
      version: "0.1.0",
      timestamp: new Date().toISOString(),
    })
  );

  app.get("/api/health", (c) =>
    c.json({
      status: "ok",
      service: "dsunit-server",
      version: "0.1.0",
      timestamp: new Date().toISOString(),
    })
  );

  // --- Chargers ---
  app.get("/api/chargers", (c) => {
    const session = requireOpsSession(c);
    if (session instanceof Response) return session;
    const orgId = resolveQueryOrg(c, session);
    if (orgId instanceof Response) return orgId;
    return c.json(repo.listChargers(orgId));
  });

  app.patch("/api/chargers/:orgId/:cpId/settings", async (c) => {
    const session = requireOpsSession(c);
    if (session instanceof Response) return session;
    const orgId = requirePathOrg(c, session, c.req.param("orgId"));
    if (orgId instanceof Response) return orgId;
    const cpId = c.req.param("cpId");
    const charger = repo.getCharger(orgId, cpId);
    if (!charger) return c.json({ error: "Charger not found" }, 404);

    const body = (await c.req.json()) as {
      name?: string;
      authMode?: AuthMode;
      chaosConfig?: Partial<typeof charger.chaosConfig>;
    };

    const updated = repo.upsertCharger({
      ...charger,
      name: body.name ?? charger.name,
      authMode: body.authMode ?? charger.authMode,
      chaosConfig: {
        ...charger.chaosConfig,
        ...(body.chaosConfig ?? {}),
      },
    });
    return c.json(updated);
  });

  app.post("/api/chargers/:orgId/:cpId/command", async (c) => {
    const session = requireOpsSession(c);
    if (session instanceof Response) return session;
    const orgId = requirePathOrg(c, session, c.req.param("orgId"));
    if (orgId instanceof Response) return orgId;
    const cpId = c.req.param("cpId");
    const body = (await c.req.json()) as {
      action: string;
      payload?: Record<string, unknown>;
      externalRefId?: string;
    };

    try {
      if (body.action === "RemoteStartTransaction") {
        if (session.role !== "super_admin") {
          return c.json({ ok: false, error: "仅平台总控管理员可执行测试远程启动" }, 403);
        }
        const result = await gateway.remoteStart({
          organizationId: orgId,
          chargePointId: cpId,
          connectorId: Number(body.payload?.connectorId ?? 1),
          idTag: String(body.payload?.idTag ?? "DEADBEEF01"),
          triggerSource: body.externalRefId ? "payment_kiosk" : "cpo_ui",
          externalRefId: body.externalRefId,
        });
        return c.json({ ok: true, result });
      }

      const result = await gateway.sendCommand(orgId, cpId, body.action, body.payload ?? {});
      return c.json({ ok: true, result });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Command failed" }, 400);
    }
  });

  app.post("/api/chargers/:orgId/:cpId/limit", async (c) => {
    const session = requireOpsSession(c);
    if (session instanceof Response) return session;
    const orgId = requirePathOrg(c, session, c.req.param("orgId"));
    if (orgId instanceof Response) return orgId;
    const cpId = c.req.param("cpId");
    const body = (await c.req.json()) as { connectorId?: number; limitAmps: number };

    try {
      const result = await gateway.setCurrentLimit({
        organizationId: orgId,
        chargePointId: cpId,
        connectorId: Number(body.connectorId ?? 1),
        limitAmps: Number(body.limitAmps),
        source: "manual_ui",
      });
      return c.json({ ok: true, ...result });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Failed to set limit" }, 400);
    }
  });

  // --- RFID Tags ---
  app.get("/api/tags/:orgId", (c) => {
    const session = requireOpsSession(c);
    if (session instanceof Response) return session;
    const orgId = requirePathOrg(c, session, c.req.param("orgId"));
    if (orgId instanceof Response) return orgId;
    return c.json(repo.listIdTags(orgId));
  });

  app.post("/api/tags/:orgId", async (c) => {
    const session = requireOpsSession(c);
    if (session instanceof Response) return session;
    const orgId = requirePathOrg(c, session, c.req.param("orgId"));
    if (orgId instanceof Response) return orgId;
    const body = (await c.req.json()) as { tagId: string; label?: string; expiresAt?: string };
    if (!body.tagId) return c.json({ error: "tagId is required" }, 400);
    const normalizedTagId = body.tagId.trim().toUpperCase();
    const existing = repo.getIdTag(orgId, normalizedTagId);
    const saved = repo.upsertIdTag({
      id: existing?.id ?? `tag-${Date.now()}`,
      organizationId: orgId,
      tagId: normalizedTagId,
      label: body.label ?? existing?.label ?? normalizedTagId,
      active: existing?.active ?? true,
      expiresAt: body.expiresAt ?? existing?.expiresAt,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      billingMode: existing?.billingMode ?? "postpaid",
      balanceFen: existing?.balanceFen ?? 0,
      activeTxId: existing?.activeTxId ?? null,
    });
    return c.json(saved, 201);
  });

  // --- Sessions & CSV Export ---
  app.get("/api/sessions", (c) => {
    const session = requireOpsSession(c);
    if (session instanceof Response) return session;
    const orgId = resolveQueryOrg(c, session);
    if (orgId instanceof Response) return orgId;
    return c.json(repo.listSessions(orgId));
  });

  app.get("/api/sessions/export.csv", (c) => {
    const session = requireOpsSession(c);
    if (session instanceof Response) return session;
    const orgId = resolveQueryOrg(c, session);
    if (orgId instanceof Response) return orgId;
    const sessions = repo.listSessions(orgId);
    const header = [
      "transaction_id",
      "organization_id",
      "charge_point_id",
      "connector_id",
      "id_tag",
      "trigger_source",
      "external_ref_id",
      "meter_start_wh",
      "meter_stop_wh",
      "energy_kwh",
      "estimated_cost_eur",
      "started_at",
      "stopped_at",
      "stop_reason",
    ].join(",");

    const rows = sessions.map((s) => {
      const stopWh = s.meterStopWh ?? s.lastMeterWh;
      const kwh = ((stopWh - s.meterStartWh) / 1000).toFixed(3);
      return [
        s.transactionId,
        s.organizationId,
        s.chargePointId,
        s.connectorId,
        s.idTag,
        s.triggerSource,
        s.externalRefId ?? "",
        s.meterStartWh,
        stopWh,
        kwh,
        s.estimatedCost ?? "",
        s.startedAt,
        s.stoppedAt ?? "",
        s.stopReason ?? "",
      ].join(",");
    });

    const csv = [header, ...rows].join("\n");
    return c.text(csv, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="dsunit-sessions.csv"',
    });
  });

  // --- Live Traces & SSE ---
  app.get("/api/traces", (c) => {
    const session = requireOpsSession(c);
    if (session instanceof Response) return session;
    const orgId = resolveQueryOrg(c, session);
    if (orgId instanceof Response) return orgId;
    const cpId = c.req.query("cpId");
    const limit = Number(c.req.query("limit") ?? 100);
    return c.json(repo.listTraces(orgId, cpId, limit));
  });

  app.delete("/api/traces", (c) => {
    const session = requireOpsSession(c);
    if (session instanceof Response) return session;
    const orgId = resolveQueryOrg(c, session);
    if (orgId instanceof Response) return orgId;
    repo.clearTraces(orgId, c.req.query("cpId"));
    return c.json({ ok: true });
  });

  app.get("/api/traces/stream", (c) => {
    const session = requireOpsSession(c);
    if (session instanceof Response) return session;
    const scopedOrg = resolveQueryOrg(c, session);
    if (scopedOrg instanceof Response) return scopedOrg;

    return streamSSE(c, async (stream) => {
      const unsubscribe = inspector.subscribe((entry) => {
        if (scopedOrg && entry.organizationId !== scopedOrg) return;
        void stream.writeSSE({
          event: "trace",
          id: entry.id,
          data: JSON.stringify(entry),
        });
      });

      const keepAlive = setInterval(() => {
        void stream.writeSSE({ event: "ping", data: new Date().toISOString() });
      }, 15_000);

      await new Promise<void>((resolve) => {
        stream.onAbort(() => {
          clearInterval(keepAlive);
          unsubscribe();
          resolve();
        });
      });
    });
  });

  return app;
}
