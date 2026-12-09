import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { createLabIntegrityHash } from "./lab-integrity.js";
import type {
  LabReportAudit,
  LabReportRecord,
  LabReportSnapshot,
  LabRepository,
  LabSessionRecord,
} from "./lab-types.js";

interface LabState {
  sessions: LabSessionRecord[];
  reports: LabReportSnapshot[];
  audits: LabReportAudit[];
}

export class JsonLabRepository implements LabRepository {
  private readonly filePath: string;
  private readonly sessions = new Map<string, LabSessionRecord>();
  private readonly reports = new Map<string, LabReportSnapshot>();
  private readonly audits: LabReportAudit[] = [];
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  async init(): Promise<void> {
    let raw: string;
    try {
      raw = await readFile(this.filePath, "utf-8");
    } catch (error) {
      if (isMissingFile(error)) return;
      throw error;
    }

    const state = JSON.parse(raw) as Partial<LabState>;
    for (const session of state.sessions ?? []) this.sessions.set(session.id, session);
    for (const report of state.reports ?? []) this.reports.set(report.id, report);
    this.audits.push(...(state.audits ?? []));
  }

  async createSession(session: LabSessionRecord): Promise<void> {
    if (this.sessions.has(session.id)) throw new Error("Lab session already exists");
    this.sessions.set(session.id, session);
    await this.persist();
  }

  async getSession(id: string): Promise<LabSessionRecord | undefined> {
    const session = this.sessions.get(id);
    return session ? clone(session) : undefined;
  }

  async listSessions(): Promise<LabSessionRecord[]> {
    return Array.from(this.sessions.values())
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(clone);
  }

  async saveSession(session: LabSessionRecord): Promise<void> {
    const current = this.sessions.get(session.id);
    if (!current) throw new Error("Lab session not found");
    if (current.status !== "ACTIVE") throw new Error("Lab session is no longer active");
    this.sessions.set(session.id, clone(session));
    await this.persist();
  }

  async renameSessionOwner(oldUsername: string, newUsername: string): Promise<number> {
    let updated = 0;
    for (const [id, session] of this.sessions.entries()) {
      if (session.ownerUsername === oldUsername) {
        this.sessions.set(id, { ...session, ownerUsername: newUsername });
        updated += 1;
      }
    }
    if (updated > 0) {
      await this.persist();
    }
    return updated;
  }

  async createReport(report: LabReportSnapshot): Promise<void> {
    if (this.reports.has(report.id)) throw new Error("Lab report already exists");
    if (Array.from(this.reports.values()).some((item) => item.sessionId === report.sessionId)) {
      throw new Error("Lab session has already been submitted");
    }
    const session = this.sessions.get(report.sessionId);
    if (!session || session.status !== "ACTIVE") {
      throw new Error("Lab session not found or already submitted");
    }
    this.reports.set(report.id, clone(report));
    this.sessions.set(session.id, { ...session, status: "SUBMITTED" });
    await this.persist();
  }

  async getReport(id: string): Promise<LabReportRecord | undefined> {
    const report = this.reports.get(id);
    return report ? this.withAuditState(report) : undefined;
  }

  async listReports(): Promise<LabReportRecord[]> {
    return Array.from(this.reports.values())
      .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))
      .map((report) => this.withAuditState(report));
  }

  async addReportAudit(audit: LabReportAudit): Promise<boolean> {
    const report = this.reports.get(audit.reportId);
    if (!report || this.withAuditState(report).status !== "PENDING_AUDIT") return false;
    this.audits.push(clone(audit));
    await this.persist();
    return true;
  }

  private withAuditState(report: LabReportSnapshot): LabReportRecord {
    verifyReportIntegrity(report);
    const audits = this.audits.filter((audit) => audit.reportId === report.id).map(clone);
    const latest = audits.at(-1);
    return {
      ...clone(report),
      status: latest?.status ?? "PENDING_AUDIT",
      audits,
    };
  }

  private async persist(): Promise<void> {
    const state: LabState = {
      sessions: Array.from(this.sessions.values()),
      reports: Array.from(this.reports.values()),
      audits: this.audits,
    };
    const serialized = JSON.stringify(state, null, 2);
    this.writeQueue = this.writeQueue.then(async () => {
      await mkdir(dirname(this.filePath), { recursive: true });
      const tempPath = `${this.filePath}.tmp`;
      await writeFile(tempPath, serialized, "utf-8");
      await rename(tempPath, this.filePath);
    });
    await this.writeQueue;
  }
}

function isMissingFile(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function verifyReportIntegrity(report: LabReportSnapshot): void {
  const { integrityHash, ...snapshot } = report;
  const actualHash = createLabIntegrityHash(snapshot);
  if (actualHash !== integrityHash) throw new Error(`Lab report ${report.id} integrity check failed`);
}
