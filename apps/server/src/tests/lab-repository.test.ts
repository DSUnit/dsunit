import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { JsonLabRepository } from "../storage/lab-json-repository.js";
import { createLabIntegrityHash } from "../storage/lab-integrity.js";
import type { LabReportSnapshot, LabSessionRecord } from "../storage/lab-types.js";

let temporaryDirectory: string | undefined;

afterEach(async () => {
  if (temporaryDirectory) {
    await rm(temporaryDirectory, { recursive: true, force: true });
    temporaryDirectory = undefined;
  }
});

describe("JsonLabRepository", () => {
  it("persists isolated sessions and append-only report audits across restarts", async () => {
    temporaryDirectory = await mkdtemp(join(tmpdir(), "dsunit-lab-repository-"));
    const filePath = join(temporaryDirectory, "lab-state.json");
    const repository = new JsonLabRepository(filePath);
    await repository.init();

    const session = createSession();
    await repository.createSession(session);
    const report = createReport(session);
    await repository.createReport(report);
    expect(await repository.addReportAudit({
      id: "audit-1",
      reportId: report.id,
      status: "APPROVED",
      reviewer: "ops-admin",
      comment: "Passed review",
      createdAt: "2026-01-01T00:02:00.000Z",
    })).toBe(true);
    expect(await repository.addReportAudit({
      id: "audit-2",
      reportId: report.id,
      status: "REJECTED",
      reviewer: "ops-admin",
      comment: "Second review must not replace the first",
      createdAt: "2026-01-01T00:03:00.000Z",
    })).toBe(false);

    const restored = new JsonLabRepository(filePath);
    await restored.init();
    await expect(restored.getSession(session.id)).resolves.toMatchObject({ status: "SUBMITTED" });
    await expect(restored.getReport(report.id)).resolves.toMatchObject({
      status: "APPROVED",
      integrityHash: report.integrityHash,
      audits: [{ status: "APPROVED", comment: "Passed review" }],
    });
  });

  it("detects tampering with a persisted report snapshot", async () => {
    temporaryDirectory = await mkdtemp(join(tmpdir(), "dsunit-lab-integrity-"));
    const filePath = join(temporaryDirectory, "lab-state.json");
    const repository = new JsonLabRepository(filePath);
    await repository.init();

    const session = createSession();
    await repository.createSession(session);
    const report = createReport(session);
    await repository.createReport(report);

    const state = JSON.parse(await readFile(filePath, "utf-8")) as {
      reports: Array<{ vendor: string }>;
    };
    state.reports[0]!.vendor = "Modified OEM";
    await writeFile(filePath, JSON.stringify(state), "utf-8");

    const restored = new JsonLabRepository(filePath);
    await restored.init();
    await expect(restored.getReport(report.id)).rejects.toThrow("integrity check failed");
  });
});

function createSession(): LabSessionRecord {
  return {
    id: "lab-session-1",
    chargePointId: "LAB-CP-1",
    vendor: "Example OEM",
    model: "AC-01",
    firmwareVersion: "1.0",
    status: "ACTIVE",
    createdAt: "2026-01-01T00:00:00.000Z",
    cases: [],
    messages: [],
  };
}

function createReport(session: LabSessionRecord): LabReportSnapshot {
  const snapshot = {
    id: "lab-report-1",
    sessionId: session.id,
    status: "PENDING_AUDIT" as const,
    vendor: session.vendor,
    model: session.model,
    firmwareVersion: session.firmwareVersion,
    submittedAt: "2026-01-01T00:01:00.000Z",
    passRate: 0,
    passedCount: 0,
    totalCount: 7,
    cases: session.cases,
    messages: session.messages,
  };
  return { ...snapshot, integrityHash: createLabIntegrityHash(snapshot) };
}
