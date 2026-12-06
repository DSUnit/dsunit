import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Hono } from "hono";
import {
  AuthSessionStore,
  installPartnerApiGuard,
} from "../api/auth-session.js";
import { mountWorkOrderRoutes } from "../api/work-orders.js";
import { JsonFileRepository } from "../storage/json-repository.js";
import type { WorkOrderRecord } from "../storage/types.js";

describe("work-order lifecycle and partner access", () => {
  let directory: string;
  let repo: JsonFileRepository;
  let app: Hono;
  const sessions = new AuthSessionStore();
  const admin = sessions.create({
    username: "admin",
    displayName: "Operator",
    role: "super_admin",
  });
  const tenant = sessions.create({
    username: "pilot_mz",
    displayName: "Tenant",
    role: "tenant_admin",
    orgId: "default-org",
  });
  const partner = sessions.create({
    username: "partner_mz",
    displayName: "Partner",
    role: "partner",
  });
  const otherPartner = sessions.create({
    username: "partner_other",
    displayName: "Other partner",
    role: "partner",
  });
  const vendor = sessions.create({
    username: "vendor_demo",
    displayName: "Vendor",
    role: "vendor",
  });

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "dsunit-work-orders-"));
    repo = new JsonFileRepository(join(directory, "state.json"));
    await repo.init();
    app = new Hono();
    installPartnerApiGuard(app, sessions);
    app.get("/api/ops/tariff", (context) => context.json({ tariff: "private" }));
    app.get("/api/ops/reports", (context) => context.json({ revenue: "private" }));
    app.get("/api/chargers", (context) => context.json({ chargers: "private" }));
    app.post("/api/ops/auth/logout", (context) => context.json({ ok: true }));
    app.post("/api/lab/sessions", (context) => context.json({ id: "lab-session" }, 201));
    for (const chargePointId of ["CP-WO-1", "CP-WO-2"]) {
      repo.upsertCharger({
        id: chargePointId,
        organizationId: "default-org",
        chargePointId,
        name: chargePointId,
        authMode: "whitelist",
        online: false,
        connectors: {},
        chaosConfig: { delayMs: 0, forceReject: false, dropNextMessage: false },
      });
    }
    mountWorkOrderRoutes(
      app,
      repo,
      (context) => sessions.getFromCookie(context.req.header("cookie")),
      (username) => username === "partner_mz" || username === "partner_other",
      undefined,
      (username) => username === "partner_mz" ? "梅州安装服务商" : undefined
    );
  });

  afterAll(async () => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    await rm(directory, { recursive: true, force: true });
  });

  async function request(
    path: string,
    session: typeof admin,
    method = "GET",
    payload?: unknown
  ): Promise<{ response: Response; body: unknown }> {
    const response = await app.request(path, {
      method,
      headers: {
        cookie: `dsunit_sid=${session.token}`,
        ...(payload ? { "content-type": "application/json" } : {}),
      },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    });
    const body = await response.json();
    return { response, body };
  }

  async function createOrder(overrides: Partial<WorkOrderRecord> = {}): Promise<WorkOrderRecord> {
    const { response, body } = await request("/api/ops/work-orders", admin, "POST", {
      organizationId: "default-org",
      chargePointId: "CP-WO-1",
      type: "install",
      title: "Install charger",
      description: "Install and commission a new charger",
      ...overrides,
    });
    expect(response.status).toBe(201);
    return body as WorkOrderRecord;
  }

  it("runs create, assign, clock-in, submit, and approval through completion", async () => {
    const created = await createOrder();
    expect(created.status).toBe("PENDING");

    const invalidAssignment = await request(
      `/api/ops/work-orders/${created.id}/assign`,
      admin,
      "POST",
      { assigneePartner: "not-a-provider" }
    );
    expect(invalidAssignment.response.status).toBe(400);

    const assigned = await request(
      `/api/ops/work-orders/${created.id}/assign`,
      admin,
      "POST",
      { assigneePartner: "partner_mz" }
    );
    expect(assigned.body).toMatchObject({
      status: "ASSIGNED",
      assigneePartner: "partner_mz",
      partnerName: "梅州安装服务商",
    });
    expect(Date.parse(String((assigned.body as WorkOrderRecord).dispatchedAt))).not.toBeNaN();

    const ownOrders = await request("/api/partner/work-orders", partner);
    expect(ownOrders.body).toContainEqual(expect.objectContaining({ id: created.id }));
    const otherOrders = await request("/api/partner/work-orders", otherPartner);
    expect(otherOrders.body).not.toContainEqual(expect.objectContaining({ id: created.id }));
    const hiddenOrder = await request(`/api/partner/work-orders/${created.id}`, otherPartner);
    expect(hiddenOrder.response.status).toBe(404);

    const accepted = await request(
      `/api/partner/work-orders/${created.id}/accept`,
      partner,
      "POST"
    );
    expect(accepted.body).toMatchObject({ status: "IN_PROGRESS" });
    const submitted = await request(
      `/api/partner/work-orders/${created.id}/submit`,
      partner,
      "POST",
      {
        evidenceNotes: "安装完成并完成通电测试",
        evidencePhotos: ["https://example.test/photos/installed.jpg"],
      }
    );
    expect(submitted.body).toMatchObject({
      status: "PENDING_REVIEW",
      evidenceNotes: "安装完成并完成通电测试",
      evidencePhotos: ["https://example.test/photos/installed.jpg"],
    });

    const approved = await request(
      `/api/ops/work-orders/${created.id}/review`,
      admin,
      "POST",
      { decision: "approve" }
    );
    expect(approved.body).toMatchObject({ status: "COMPLETED" });
  });

  it("returns rejected work to the partner for correction and supports resubmission", async () => {
    const created = await createOrder({ type: "repair", title: "Repair charger" });
    await request(`/api/ops/work-orders/${created.id}/assign`, admin, "POST", {
      assigneePartner: "partner_mz",
    });

    await request(`/api/partner/work-orders/${created.id}/accept`, partner, "POST");
    await request(`/api/partner/work-orders/${created.id}/submit`, partner, "POST", {
      evidenceNotes: "更换故障模块",
      evidencePhotos: ["https://example.test/photos/repair.jpg"],
    });

    const rejected = await request(
      `/api/ops/work-orders/${created.id}/review`,
      admin,
      "POST",
      { decision: "reject", reason: "缺少维修后绝缘测试照片" }
    );
    expect(rejected.body).toMatchObject({
      status: "IN_PROGRESS",
      evidenceNotes: "更换故障模块\n验收驳回：缺少维修后绝缘测试照片",
    });

    const resubmitted = await request(
      `/api/partner/work-orders/${created.id}/submit`,
      partner,
      "POST",
      {
        evidenceNotes: "已补充绝缘测试",
        evidencePhotos: ["https://example.test/photos/insulation.jpg"],
      }
    );
    expect(resubmitted.body).toMatchObject({ status: "PENDING_REVIEW" });
  });

  it("supports multi-charger orders and exclusive general-fault orders", async () => {
    const multi = await request("/api/ops/work-orders", admin, "POST", {
      organizationId: "default-org",
      chargePointIds: ["CP-WO-1", "CP-WO-2"],
      generalFault: false,
      type: "repair",
      title: "Multi-charger repair",
      description: "Repair both registered chargers",
    });
    expect(multi.response.status).toBe(201);
    expect(multi.body).toMatchObject({
      chargePointId: "CP-WO-1, CP-WO-2",
      chargePointIds: ["CP-WO-1", "CP-WO-2"],
      generalFault: false,
    });

    const general = await request("/api/ops/work-orders", admin, "POST", {
      organizationId: "default-org",
      chargePointIds: [],
      generalFault: true,
      type: "repair",
      title: "General station fault",
      description: "Affects the whole station",
    });
    expect(general.response.status).toBe(201);
    expect(general.body).toMatchObject({
      chargePointId: "通用",
      chargePointIds: [],
      generalFault: true,
    });

    const conflicting = await request("/api/ops/work-orders", admin, "POST", {
      organizationId: "default-org",
      chargePointIds: ["CP-WO-1"],
      generalFault: true,
      type: "repair",
      title: "Conflicting selection",
      description: "Cannot combine choices",
    });
    expect(conflicting.response.status).toBe(400);

    const unregistered = await request("/api/ops/work-orders", admin, "POST", {
      organizationId: "default-org",
      chargePointIds: ["CP-NOT-REGISTERED"],
      type: "repair",
      title: "Unregistered",
      description: "Must be rejected",
    });
    expect(unregistered.response.status).toBe(400);
  });

  it("restricts work-order dispatch and direct provider selection to platform admins", async () => {
    const pending = await createOrder();
    const tenantDirectAssignment = await request("/api/ops/work-orders", tenant, "POST", {
      organizationId: "default-org",
      chargePointId: "CP-WO-1",
      assigneePartner: "partner_mz",
      type: "repair",
      title: "Operator cannot dispatch",
      description: "Dispatch is controlled by platform administrators",
    });
    expect(tenantDirectAssignment.response.status).toBe(403);

    const tenantDispatch = await request(
      `/api/ops/work-orders/${pending.id}/assign`,
      tenant,
      "POST",
      { assigneePartner: "partner_mz" }
    );
    expect(tenantDispatch.response.status).toBe(403);

    const adminDispatch = await request(
      `/api/ops/work-orders/${pending.id}/assign`,
      admin,
      "POST",
      { assigneePartner: "partner_mz" }
    );
    expect(adminDispatch.response.status).toBe(200);
    expect(adminDispatch.body).toMatchObject({
      status: "ASSIGNED",
      partnerName: "梅州安装服务商",
      assigneePartner: "partner_mz",
    });
    expect(Date.parse(String((adminDispatch.body as WorkOrderRecord).dispatchedAt))).not.toBeNaN();
  });

  it("creates a repair ticket from a faulted charger and blocks other orgs for tenants", async () => {
    repo.upsertCharger({
      id: "CP-FAULTED",
      organizationId: "default-org",
      chargePointId: "CP-FAULTED",
      name: "Faulted charger",
      authMode: "whitelist",
      online: false,
      connectors: {
        1: {
          connectorId: 1,
          status: "Faulted",
          errorCode: "OtherError",
          updatedAt: new Date().toISOString(),
        },
      },
      chaosConfig: { delayMs: 0, forceReject: false, dropNextMessage: false },
    });
    const faultTicket = await request(
      "/api/ops/work-orders/from-fault",
      admin,
      "POST",
      { organizationId: "default-org", chargePointId: "CP-FAULTED" }
    );
    expect(faultTicket.response.status).toBe(201);
    expect(faultTicket.body).toMatchObject({ type: "repair", status: "PENDING" });

    const forbiddenCreate = await request("/api/ops/work-orders", tenant, "POST", {
      organizationId: "another-org",
      chargePointId: "CP-OTHER",
      type: "repair",
      title: "Cross-tenant",
      description: "Must not be created",
    });
    expect(forbiddenCreate.response.status).toBe(403);
    const forbiddenList = await request(
      "/api/ops/work-orders?organizationId=another-org",
      tenant
    );
    expect(forbiddenList.response.status).toBe(403);
  });

  it("denies partner access to operational, financial, and tariff APIs", async () => {
    for (const path of [
      "/api/ops/tariff",
      "/api/ops/reports",
      "/api/chargers",
      "/api/ops/work-orders",
    ]) {
      const { response } = await request(path, partner);
      expect(response.status, path).toBe(403);
    }

    const logout = await request("/api/ops/auth/logout", partner, "POST");
    expect(logout.response.status).not.toBe(403);

    const partnerLab = await request("/api/lab/sessions", partner, "POST", {
      vendor: "Forbidden",
      model: "Forbidden",
      firmwareVersion: "1",
    });
    expect(partnerLab.response.status).toBe(403);
  });

  it("isolates vendor accounts to lab APIs and denies cross-role navigation APIs", async () => {
    const ops = await request("/api/ops/reports", vendor);
    expect(ops.response.status).toBe(403);
    const partner = await request("/api/partner/work-orders", vendor);
    expect(partner.response.status).toBe(403);
    const lab = await request("/api/lab/sessions", vendor, "POST", {
      vendor: "Allowed OEM",
      model: "AC-01",
      firmwareVersion: "1.0",
    });
    expect(lab.response.status).toBe(201);
  });

  it("persists work orders through JsonRepository restart", async () => {
    const created = await createOrder({ title: "Persistent order" });
    await repo.flushNow();
    const restored = new JsonFileRepository(join(directory, "state.json"));
    await restored.init();
    expect(restored.getWorkOrder(created.id)).toMatchObject({
      id: created.id,
      status: "PENDING",
      title: "Persistent order",
    });
  });
});
