import { Pool } from "pg";
import { createLabIntegrityHash } from "./lab-integrity.js";
import type {
  LabReportAudit,
  LabReportRecord,
  LabReportSnapshot,
  LabRepository,
  LabSessionRecord,
} from "./lab-types.js";

const CREATE_TABLES = `
  CREATE TABLE IF NOT EXISTS lab_sessions (
    id text PRIMARY KEY,
    charge_point_id text NOT NULL,
    status text NOT NULL CHECK (status IN ('ACTIVE', 'SUBMITTED')),
    data jsonb NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lab_sessions_created
    ON lab_sessions ((data->>'createdAt') DESC);
  CREATE TABLE IF NOT EXISTS lab_reports (
    id text PRIMARY KEY,
    session_id text NOT NULL UNIQUE REFERENCES lab_sessions(id),
    submitted_at timestamptz NOT NULL,
    data jsonb NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lab_reports_submitted
    ON lab_reports (submitted_at DESC);
  CREATE TABLE IF NOT EXISTS lab_report_audits (
    id text PRIMARY KEY,
    report_id text NOT NULL UNIQUE REFERENCES lab_reports(id),
    status text NOT NULL CHECK (status IN ('APPROVED', 'REJECTED')),
    reviewer text NOT NULL,
    comment text NOT NULL,
    created_at timestamptz NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lab_report_audits_report
    ON lab_report_audits (report_id, created_at DESC);
  CREATE UNIQUE INDEX IF NOT EXISTS uq_lab_report_audit_once
    ON lab_report_audits (report_id);
  CREATE OR REPLACE FUNCTION prevent_lab_record_mutation() RETURNS trigger AS $$
  BEGIN
    RAISE EXCEPTION 'Lab reports and audit records are append-only';
  END;
  $$ LANGUAGE plpgsql;
  DO $$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_trigger
      WHERE tgname = 'lab_reports_append_only'
        AND tgrelid = 'lab_reports'::regclass
    ) THEN
      CREATE TRIGGER lab_reports_append_only
        BEFORE UPDATE OR DELETE ON lab_reports
        FOR EACH ROW EXECUTE FUNCTION prevent_lab_record_mutation();
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_trigger
      WHERE tgname = 'lab_report_audits_append_only'
        AND tgrelid = 'lab_report_audits'::regclass
    ) THEN
      CREATE TRIGGER lab_report_audits_append_only
        BEFORE UPDATE OR DELETE ON lab_report_audits
        FOR EACH ROW EXECUTE FUNCTION prevent_lab_record_mutation();
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_trigger
      WHERE tgname = 'lab_reports_no_truncate'
        AND tgrelid = 'lab_reports'::regclass
    ) THEN
      CREATE TRIGGER lab_reports_no_truncate
        BEFORE TRUNCATE ON lab_reports
        FOR EACH STATEMENT EXECUTE FUNCTION prevent_lab_record_mutation();
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_trigger
      WHERE tgname = 'lab_report_audits_no_truncate'
        AND tgrelid = 'lab_report_audits'::regclass
    ) THEN
      CREATE TRIGGER lab_report_audits_no_truncate
        BEFORE TRUNCATE ON lab_report_audits
        FOR EACH STATEMENT EXECUTE FUNCTION prevent_lab_record_mutation();
    END IF;
  END;
  $$;
`;

function jsonValue<T>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}

export class PostgresLabRepository implements LabRepository {
  private readonly pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString });
  }

  async init(): Promise<void> {
    await this.pool.query(CREATE_TABLES);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async createSession(session: LabSessionRecord): Promise<void> {
    await this.pool.query(
      "INSERT INTO lab_sessions (id, charge_point_id, status, data) VALUES ($1, $2, $3, $4::jsonb)",
      [session.id, session.chargePointId, session.status, JSON.stringify(session)]
    );
  }

  async getSession(id: string): Promise<LabSessionRecord | undefined> {
    const result = await this.pool.query<{ data: unknown }>(
      "SELECT data FROM lab_sessions WHERE id = $1",
      [id]
    );
    return result.rows[0] ? jsonValue<LabSessionRecord>(result.rows[0].data) : undefined;
  }

  async renameSessionOwner(oldUsername: string, newUsername: string): Promise<number> {
    const result = await this.pool.query(
      "UPDATE lab_sessions SET data = jsonb_set(data, '{ownerUsername}', to_jsonb($2::text), true) WHERE data->>'ownerUsername' = $1",
      [oldUsername, newUsername]
    );
    return result.rowCount ?? 0;
  }

  async listSessions(): Promise<LabSessionRecord[]> {
    const result = await this.pool.query<{ data: unknown }>(
      "SELECT data FROM lab_sessions ORDER BY data->>'createdAt' DESC"
    );
    return result.rows.map((row) => jsonValue<LabSessionRecord>(row.data));
  }

  async saveSession(session: LabSessionRecord): Promise<void> {
    const result = await this.pool.query(
      `UPDATE lab_sessions SET charge_point_id = $2, status = $3, data = $4::jsonb
       WHERE id = $1 AND status = 'ACTIVE'`,
      [session.id, session.chargePointId, session.status, JSON.stringify(session)]
    );
    if (result.rowCount !== 1) throw new Error("Lab session not found or no longer active");
  }

  async createReport(report: LabReportSnapshot): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const session = await client.query(
        "SELECT id FROM lab_sessions WHERE id = $1 AND status = 'ACTIVE' FOR UPDATE",
        [report.sessionId]
      );
      if (session.rowCount !== 1) throw new Error("Lab session not found or already submitted");
      await client.query(
        "INSERT INTO lab_reports (id, session_id, submitted_at, data) VALUES ($1, $2, $3, $4::jsonb)",
        [report.id, report.sessionId, report.submittedAt, JSON.stringify(report)]
      );
      await client.query(
        `UPDATE lab_sessions
         SET status = 'SUBMITTED', data = jsonb_set(data, '{status}', '"SUBMITTED"'::jsonb)
         WHERE id = $1`,
        [report.sessionId]
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async getReport(id: string): Promise<LabReportRecord | undefined> {
    const result = await this.pool.query<{ data: unknown }>(
      "SELECT data FROM lab_reports WHERE id = $1",
      [id]
    );
    if (!result.rows[0]) return undefined;
    const report = jsonValue<LabReportSnapshot>(result.rows[0].data);
    return this.withAuditState(report);
  }

  async listReports(): Promise<LabReportRecord[]> {
    const result = await this.pool.query<{ data: unknown }>(
      "SELECT data FROM lab_reports ORDER BY submitted_at DESC"
    );
    return Promise.all(
      result.rows.map((row) => this.withAuditState(jsonValue<LabReportSnapshot>(row.data)))
    );
  }

  async addReportAudit(audit: LabReportAudit): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const report = await client.query("SELECT id FROM lab_reports WHERE id = $1 FOR UPDATE", [
        audit.reportId,
      ]);
      if (report.rowCount !== 1) {
        await client.query("ROLLBACK");
        return false;
      }
      const latest = await client.query<{ status: string }>(
        "SELECT status FROM lab_report_audits WHERE report_id = $1 ORDER BY created_at DESC LIMIT 1",
        [audit.reportId]
      );
      if (latest.rows[0]?.status) {
        await client.query("ROLLBACK");
        return false;
      }
      await client.query(
        `INSERT INTO lab_report_audits (id, report_id, status, reviewer, comment, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [audit.id, audit.reportId, audit.status, audit.reviewer, audit.comment, audit.createdAt]
      );
      await client.query("COMMIT");
      return true;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async withAuditState(report: LabReportSnapshot): Promise<LabReportRecord> {
    verifyReportIntegrity(report);
    const result = await this.pool.query<{
      id: string;
      report_id: string;
      status: "APPROVED" | "REJECTED";
      reviewer: string;
      comment: string;
      created_at: Date | string;
    }>(
      `SELECT id, report_id, status, reviewer, comment, created_at
       FROM lab_report_audits WHERE report_id = $1 ORDER BY created_at`,
      [report.id]
    );
    const audits: LabReportAudit[] = result.rows.map((row) => ({
      id: row.id,
      reportId: row.report_id,
      status: row.status,
      reviewer: row.reviewer,
      comment: row.comment,
      createdAt: new Date(row.created_at).toISOString(),
    }));
    return {
      ...report,
      status: audits.at(-1)?.status ?? "PENDING_AUDIT",
      audits,
    };
  }
}

function verifyReportIntegrity(report: LabReportSnapshot): void {
  const { integrityHash, ...snapshot } = report;
  const actualHash = createLabIntegrityHash(snapshot);
  if (actualHash !== integrityHash) throw new Error(`Lab report ${report.id} integrity check failed`);
}
