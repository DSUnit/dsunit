import { Pool } from "pg";
import type {
  ChargerRecord,
  IdTagRecord,
  OcppTraceEntry,
  PersistentDataRecord,
  PersistentDataTable,
  RfidLedgerEntry,
  SessionRecord,
  StorageRepository,
  WorkOrderRecord,
} from "./types.js";

const MAX_TRACES_PER_CHARGER = 1000;
const MAX_LEDGER_ENTRIES = 5000;

const CREATE_TABLES = `
  CREATE TABLE IF NOT EXISTS organizations (
    id text PRIMARY KEY,
    name text NOT NULL,
    data jsonb NOT NULL DEFAULT '{}'::jsonb
  );
  CREATE TABLE IF NOT EXISTS chargers (
    organization_id text NOT NULL,
    charge_point_id text NOT NULL,
    data jsonb NOT NULL,
    PRIMARY KEY (organization_id, charge_point_id)
  );
  CREATE TABLE IF NOT EXISTS sessions (
    transaction_id integer PRIMARY KEY,
    organization_id text NOT NULL,
    charge_point_id text NOT NULL,
    connector_id integer NOT NULL,
    stopped_at timestamptz,
    data jsonb NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_org_started
    ON sessions (organization_id, transaction_id DESC);
  CREATE INDEX IF NOT EXISTS idx_sessions_active
    ON sessions (organization_id, charge_point_id, connector_id)
    WHERE stopped_at IS NULL;
  CREATE TABLE IF NOT EXISTS work_orders (
    id text PRIMARY KEY,
    organization_id text NOT NULL,
    charge_point_id text NOT NULL,
    type text NOT NULL CHECK (type IN ('install', 'repair')),
    status text NOT NULL CHECK (
      status IN ('PENDING', 'ASSIGNED', 'IN_PROGRESS', 'PENDING_REVIEW', 'COMPLETED')
    ),
    title text NOT NULL,
    description text NOT NULL,
    assignee_partner text,
    evidence_notes text,
    evidence_photos text[] NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    data jsonb NOT NULL DEFAULT '{}'::jsonb
  );
  ALTER TABLE work_orders ADD COLUMN IF NOT EXISTS data jsonb NOT NULL DEFAULT '{}'::jsonb;
  CREATE INDEX IF NOT EXISTS idx_work_orders_org_status
    ON work_orders (organization_id, status);
  CREATE INDEX IF NOT EXISTS idx_work_orders_partner_status
    ON work_orders (assignee_partner, status);
  CREATE TABLE IF NOT EXISTS id_tags (
    organization_id text NOT NULL,
    tag_id text NOT NULL,
    id text NOT NULL,
    data jsonb NOT NULL,
    PRIMARY KEY (organization_id, tag_id)
  );
  CREATE TABLE IF NOT EXISTS rfid_ledger (
    id text PRIMARY KEY,
    organization_id text NOT NULL,
    tag_id text NOT NULL,
    created_at timestamptz NOT NULL,
    data jsonb NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_rfid_ledger_org_tag_created
    ON rfid_ledger (organization_id, tag_id, created_at DESC);
  CREATE TABLE IF NOT EXISTS payment_orders (
    out_trade_no text PRIMARY KEY,
    organization_id text NOT NULL,
    status text NOT NULL,
    data jsonb NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_payment_orders_org_status
    ON payment_orders (organization_id, status);
  CREATE TABLE IF NOT EXISTS refunds (
    out_refund_no text PRIMARY KEY,
    out_trade_no text NOT NULL,
    organization_id text NOT NULL,
    data jsonb NOT NULL
  );
  CREATE TABLE IF NOT EXISTS commercial_configs (
    config_key text PRIMARY KEY,
    organization_id text,
    data jsonb NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ops_accounts (
    username text PRIMARY KEY,
    data jsonb NOT NULL
  );
  CREATE TABLE IF NOT EXISTS billing_sessions (
    transaction_id integer PRIMARY KEY,
    data jsonb NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ocpp_traces (
    id text PRIMARY KEY,
    organization_id text NOT NULL,
    charge_point_id text NOT NULL,
    timestamp timestamptz NOT NULL,
    data jsonb NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ocpp_traces_org_cp_time
    ON ocpp_traces (organization_id, charge_point_id, timestamp DESC);
  CREATE TABLE IF NOT EXISTS repository_meta (
    key text PRIMARY KEY,
    value text NOT NULL
  );
`;

const PERSISTENT_TABLES: Record<
  PersistentDataTable,
  { table: string; keyColumn: string; organizationColumn?: string }
> = {
  payment_orders: {
    table: "payment_orders",
    keyColumn: "out_trade_no",
    organizationColumn: "organization_id",
  },
  refunds: { table: "refunds", keyColumn: "out_refund_no", organizationColumn: "organization_id" },
  commercial_configs: {
    table: "commercial_configs",
    keyColumn: "config_key",
    organizationColumn: "organization_id",
  },
  ops_accounts: { table: "ops_accounts", keyColumn: "username" },
  billing_sessions: { table: "billing_sessions", keyColumn: "transaction_id" },
};

function jsonValue<T>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}

export class PostgresRepository implements StorageRepository {
  private readonly pool: Pool;
  private readonly chargers = new Map<string, ChargerRecord>();
  private readonly idTags = new Map<string, IdTagRecord>();
  private readonly rfidLedger: RfidLedgerEntry[] = [];
  private readonly sessions = new Map<number, SessionRecord>();
  private readonly workOrders = new Map<string, WorkOrderRecord>();
  private readonly traces: OcppTraceEntry[] = [];
  private readonly persistentData = new Map<PersistentDataTable, Map<string, unknown>>();
  private txCounter = 1000;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString });
    for (const table of Object.keys(PERSISTENT_TABLES) as PersistentDataTable[]) {
      this.persistentData.set(table, new Map());
    }
  }

  private chargerKey(orgId: string, cpId: string): string {
    return `${orgId}::${cpId}`;
  }

  private tagKey(orgId: string, tagId: string): string {
    return `${orgId}::${tagId.toUpperCase()}`;
  }

  private normalizeTagRecord(tag: IdTagRecord): IdTagRecord {
    return {
      ...tag,
      tagId: tag.tagId.toUpperCase(),
      billingMode: tag.billingMode ?? "postpaid",
      balanceFen: Math.round(Number(tag.balanceFen ?? 0)),
      activeTxId: tag.activeTxId ?? null,
    };
  }

  private lastWriteError: Error | null = null;

  private enqueueWrite(query: string, values: unknown[] = []): void {
    this.writeQueue = this.writeQueue
      .then(async () => {
        await this.pool.query(query, values);
      })
      .catch((error: unknown) => {
        const err = error instanceof Error ? error : new Error(String(error));
        this.lastWriteError = err;
        console.error("[PostgresRepository] Failed to persist repository change:", err);
      });
  }

  getLastWriteError(): Error | null {
    return this.lastWriteError;
  }

  async flushWrites(): Promise<void> {
    await this.writeQueue;
    if (this.lastWriteError) {
      const err = this.lastWriteError;
      this.lastWriteError = null;
      throw err;
    }
  }

  async init(): Promise<void> {
    await this.pool.query(CREATE_TABLES);

    const [
      chargerRows,
      tagRows,
      ledgerRows,
      sessionRows,
      workOrderRows,
      traceRows,
      metadata,
      ...persistentRows
    ] = await Promise.all([
      this.pool.query<{ data: unknown }>("SELECT data FROM chargers"),
      this.pool.query<{ data: unknown }>("SELECT data FROM id_tags"),
      this.pool.query<{ data: unknown }>("SELECT data FROM rfid_ledger ORDER BY created_at"),
      this.pool.query<{ data: unknown }>("SELECT data FROM sessions"),
      this.pool.query<{
        id: string;
        organization_id: string;
        charge_point_id: string;
        type: WorkOrderRecord["type"];
        status: WorkOrderRecord["status"];
        title: string;
        description: string;
        assignee_partner: string | null;
        evidence_notes: string | null;
        evidence_photos: string[];
        created_at: Date | string;
        updated_at: Date | string;
        data: unknown;
      }>("SELECT * FROM work_orders ORDER BY created_at DESC"),
      this.pool.query<{ data: unknown }>(
        "SELECT data FROM ocpp_traces ORDER BY timestamp"
      ),
      this.pool.query<{ value: string }>(
        "SELECT value FROM repository_meta WHERE key = 'next_transaction_id'"
      ),
      ...(
        Object.entries(PERSISTENT_TABLES) as Array<
          [PersistentDataTable, (typeof PERSISTENT_TABLES)[PersistentDataTable]]
        >
      ).map(([storageName, config]) =>
        config.organizationColumn
          ? this.pool.query<{ key: string; data: unknown }>(
              `SELECT ${config.keyColumn} AS key, data FROM ${config.table}`
            ).then((result) => ({ storageName, rows: result.rows }))
          : this.pool.query<{ key: string; data: unknown }>(
              `SELECT ${config.keyColumn}::text AS key, data FROM ${config.table}`
            ).then((result) => ({ storageName, rows: result.rows }))
      ),
    ]);

    for (const row of chargerRows.rows) {
      const charger = jsonValue<ChargerRecord>(row.data);
      const recovered = { ...charger, online: false };
      this.chargers.set(this.chargerKey(recovered.organizationId, recovered.chargePointId), recovered);
      this.persistCharger(recovered);
    }
    for (const row of tagRows.rows) {
      const tag = this.normalizeTagRecord(jsonValue<IdTagRecord>(row.data));
      this.idTags.set(this.tagKey(tag.organizationId, tag.tagId), tag);
    }
    for (const row of ledgerRows.rows) {
      this.rfidLedger.push(jsonValue<RfidLedgerEntry>(row.data));
    }
    for (const row of sessionRows.rows) {
      const session = jsonValue<SessionRecord>(row.data);
      this.sessions.set(session.transactionId, session);
      this.txCounter = Math.max(this.txCounter, session.transactionId);
    }
    for (const row of workOrderRows.rows) {
      const saved = jsonValue<Partial<WorkOrderRecord>>(row.data ?? {});
      this.workOrders.set(row.id, {
        ...saved,
        id: row.id,
        organizationId: row.organization_id,
        chargePointId: row.charge_point_id,
        type: row.type,
        status: row.status,
        title: row.title,
        description: row.description,
        ...(row.assignee_partner ? { assigneePartner: row.assignee_partner } : {}),
        ...(row.evidence_notes ? { evidenceNotes: row.evidence_notes } : {}),
        evidencePhotos: row.evidence_photos ?? [],
        createdAt: new Date(row.created_at).toISOString(),
        updatedAt: new Date(row.updated_at).toISOString(),
      });
    }
    for (const row of traceRows.rows) {
      this.traces.push(jsonValue<OcppTraceEntry>(row.data));
    }

    const storedCounter = Number(metadata.rows[0]?.value);
    if (Number.isSafeInteger(storedCounter)) this.txCounter = Math.max(this.txCounter, storedCounter);
    for (const result of persistentRows) {
      for (const row of result.rows) {
        this.persistentData.get(result.storageName)?.set(row.key, jsonValue(row.data));
      }
    }
  }

  async close(): Promise<void> {
    await this.writeQueue;
    await this.pool.end();
  }

  upsertOrganization(organization: { id: string; name: string }): void {
    this.enqueueWrite(
      `INSERT INTO organizations (id, name) VALUES ($1, $2)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [organization.id, organization.name]
    );
  }

  loadPersistentData(table: PersistentDataTable): PersistentDataRecord[] {
    return Array.from(this.persistentData.get(table) ?? [], ([key, value]) => ({ key, value }));
  }

  upsertPersistentData(table: PersistentDataTable, key: string, value: unknown): void {
    const config = PERSISTENT_TABLES[table];
    this.persistentData.get(table)?.set(key, value);

    const data = JSON.stringify(value);
    if (table === "payment_orders") {
      const row = value as { organizationId: string; status: string };
      this.enqueueWrite(
        `INSERT INTO ${config.table} (${config.keyColumn}, organization_id, status, data)
         VALUES ($1, $2, $3, $4::jsonb)
         ON CONFLICT (${config.keyColumn}) DO UPDATE SET
           organization_id = EXCLUDED.organization_id, status = EXCLUDED.status, data = EXCLUDED.data`,
        [key, row.organizationId, row.status, data]
      );
    } else if (table === "refunds") {
      const row = value as { outTradeNo: string; organizationId: string };
      this.enqueueWrite(
        `INSERT INTO ${config.table} (${config.keyColumn}, out_trade_no, organization_id, data)
         VALUES ($1, $2, $3, $4::jsonb)
         ON CONFLICT (${config.keyColumn}) DO UPDATE SET
           out_trade_no = EXCLUDED.out_trade_no, organization_id = EXCLUDED.organization_id, data = EXCLUDED.data`,
        [key, row.outTradeNo, row.organizationId, data]
      );
    } else if (table === "commercial_configs") {
      const row = value as { organizationId?: string };
      this.enqueueWrite(
        `INSERT INTO ${config.table} (${config.keyColumn}, organization_id, data)
         VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (${config.keyColumn}) DO UPDATE SET
           organization_id = EXCLUDED.organization_id, data = EXCLUDED.data`,
        [key, row.organizationId ?? null, data]
      );
    } else if (table === "ops_accounts") {
      this.enqueueWrite(
        `INSERT INTO ${config.table} (${config.keyColumn}, data)
         VALUES ($1, $2::jsonb)
         ON CONFLICT (${config.keyColumn}) DO UPDATE SET data = EXCLUDED.data`,
        [key, data]
      );
    } else {
      this.enqueueWrite(
        `INSERT INTO ${config.table} (${config.keyColumn}, data)
         VALUES ($1, $2::jsonb)
         ON CONFLICT (${config.keyColumn}) DO UPDATE SET data = EXCLUDED.data`,
        [Number(key), data]
      );
    }
  }

  deletePersistentData(table: PersistentDataTable, key: string): void {
    const config = PERSISTENT_TABLES[table];
    this.persistentData.get(table)?.delete(key);
    this.enqueueWrite(`DELETE FROM ${config.table} WHERE ${config.keyColumn} = $1`, [
      table === "billing_sessions" ? Number(key) : key,
    ]);
  }

  private persistCharger(charger: ChargerRecord): void {
    this.enqueueWrite(
      `INSERT INTO chargers (organization_id, charge_point_id, data)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (organization_id, charge_point_id) DO UPDATE SET data = EXCLUDED.data`,
      [charger.organizationId, charger.chargePointId, JSON.stringify(charger)]
    );
    this.enqueueWrite(
      `INSERT INTO organizations (id, name) VALUES ($1, $2)
       ON CONFLICT (id) DO NOTHING`,
      [charger.organizationId, charger.organizationId]
    );
  }

  listChargers(organizationId?: string): ChargerRecord[] {
    const all = Array.from(this.chargers.values());
    return organizationId ? all.filter((charger) => charger.organizationId === organizationId) : all;
  }

  getCharger(organizationId: string, chargePointId: string): ChargerRecord | undefined {
    return this.chargers.get(this.chargerKey(organizationId, chargePointId));
  }

  upsertCharger(charger: ChargerRecord): ChargerRecord {
    this.chargers.set(this.chargerKey(charger.organizationId, charger.chargePointId), charger);
    this.persistCharger(charger);
    return charger;
  }

  listIdTags(organizationId: string): IdTagRecord[] {
    return Array.from(this.idTags.values())
      .filter((tag) => tag.organizationId === organizationId)
      .map((tag) => this.normalizeTagRecord(tag));
  }

  getIdTag(organizationId: string, tagId: string): IdTagRecord | undefined {
    const tag = this.idTags.get(this.tagKey(organizationId, tagId));
    return tag ? this.normalizeTagRecord(tag) : undefined;
  }

  upsertIdTag(tag: IdTagRecord): IdTagRecord {
    const normalized = this.normalizeTagRecord(tag);
    this.idTags.set(this.tagKey(normalized.organizationId, normalized.tagId), normalized);
    this.enqueueWrite(
      `INSERT INTO id_tags (organization_id, tag_id, id, data)
       VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (organization_id, tag_id) DO UPDATE SET id = EXCLUDED.id, data = EXCLUDED.data`,
      [
        normalized.organizationId,
        normalized.tagId,
        normalized.id,
        JSON.stringify(normalized),
      ]
    );
    this.enqueueWrite(
      "INSERT INTO organizations (id, name) VALUES ($1, $1) ON CONFLICT (id) DO NOTHING",
      [normalized.organizationId]
    );
    return normalized;
  }

  deleteIdTag(organizationId: string, tagId: string): boolean {
    const key = this.tagKey(organizationId, tagId);
    const deleted = this.idTags.delete(key);
    if (deleted) {
      this.enqueueWrite("DELETE FROM id_tags WHERE organization_id = $1 AND tag_id = $2", [
        organizationId,
        tagId.toUpperCase(),
      ]);
    }
    return deleted;
  }

  appendRfidLedger(entry: RfidLedgerEntry): RfidLedgerEntry {
    const normalized = {
      ...entry,
      tagId: entry.tagId.toUpperCase(),
      deltaFen: Math.round(Number(entry.deltaFen)),
      balanceAfterFen: Math.round(Number(entry.balanceAfterFen)),
    };
    this.rfidLedger.push(normalized);
    if (this.rfidLedger.length > MAX_LEDGER_ENTRIES) {
      this.rfidLedger.splice(0, this.rfidLedger.length - MAX_LEDGER_ENTRIES);
    }
    this.enqueueWrite(
      `INSERT INTO rfid_ledger (id, organization_id, tag_id, created_at, data)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [
        normalized.id,
        normalized.organizationId,
        normalized.tagId,
        normalized.createdAt,
        JSON.stringify(normalized),
      ]
    );
    return normalized;
  }

  listRfidLedger(organizationId: string, tagId?: string, limit = 100): RfidLedgerEntry[] {
    const upperTag = tagId?.trim().toUpperCase();
    return this.rfidLedger
      .filter(
        (entry) =>
          entry.organizationId === organizationId &&
          (!upperTag || entry.tagId.toUpperCase() === upperTag)
      )
      .slice(-limit)
      .reverse();
  }

  listSessions(organizationId?: string): SessionRecord[] {
    const all = Array.from(this.sessions.values()).sort((a, b) =>
      b.startedAt.localeCompare(a.startedAt)
    );
    return organizationId ? all.filter((session) => session.organizationId === organizationId) : all;
  }

  getSessionByTransactionId(transactionId: number): SessionRecord | undefined {
    return this.sessions.get(transactionId);
  }

  getActiveSession(
    organizationId: string,
    chargePointId: string,
    connectorId: number
  ): SessionRecord | undefined {
    return Array.from(this.sessions.values()).find(
      (session) =>
        session.organizationId === organizationId &&
        session.chargePointId === chargePointId &&
        session.connectorId === connectorId &&
        !session.stoppedAt
    );
  }

  nextTransactionId(): number {
    this.txCounter += 1;
    this.enqueueWrite(
      `INSERT INTO repository_meta (key, value) VALUES ('next_transaction_id', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [String(this.txCounter)]
    );
    return this.txCounter;
  }

  upsertSession(session: SessionRecord): SessionRecord {
    this.sessions.set(session.transactionId, session);
    this.txCounter = Math.max(this.txCounter, session.transactionId);
    this.enqueueWrite(
      `INSERT INTO sessions (transaction_id, organization_id, charge_point_id, connector_id, stopped_at, data)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)
       ON CONFLICT (transaction_id) DO UPDATE SET
         organization_id = EXCLUDED.organization_id, charge_point_id = EXCLUDED.charge_point_id,
         connector_id = EXCLUDED.connector_id, stopped_at = EXCLUDED.stopped_at, data = EXCLUDED.data`,
      [
        session.transactionId,
        session.organizationId,
        session.chargePointId,
        session.connectorId,
        session.stoppedAt ?? null,
        JSON.stringify(session),
      ]
    );
    this.enqueueWrite(
      "INSERT INTO organizations (id, name) VALUES ($1, $1) ON CONFLICT (id) DO NOTHING",
      [session.organizationId]
    );
    return session;
  }

  listWorkOrders(organizationId?: string): WorkOrderRecord[] {
    const orders = Array.from(this.workOrders.values()).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
    return organizationId
      ? orders.filter((workOrder) => workOrder.organizationId === organizationId)
      : orders;
  }

  getWorkOrder(id: string): WorkOrderRecord | undefined {
    return this.workOrders.get(id);
  }

  upsertWorkOrder(workOrder: WorkOrderRecord): WorkOrderRecord {
    const saved = { ...workOrder, evidencePhotos: [...workOrder.evidencePhotos] };
    this.workOrders.set(saved.id, saved);
    this.enqueueWrite(
      `INSERT INTO work_orders (
         id, organization_id, charge_point_id, type, status, title, description,
         assignee_partner, evidence_notes, evidence_photos, created_at, updated_at, data
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb)
       ON CONFLICT (id) DO UPDATE SET
         organization_id = EXCLUDED.organization_id,
         charge_point_id = EXCLUDED.charge_point_id,
         type = EXCLUDED.type,
         status = EXCLUDED.status,
         title = EXCLUDED.title,
         description = EXCLUDED.description,
         assignee_partner = EXCLUDED.assignee_partner,
         evidence_notes = EXCLUDED.evidence_notes,
         evidence_photos = EXCLUDED.evidence_photos,
         updated_at = EXCLUDED.updated_at,
         data = EXCLUDED.data`,
      [
        saved.id,
        saved.organizationId,
        saved.chargePointId,
        saved.type,
        saved.status,
        saved.title,
        saved.description,
        saved.assigneePartner ?? null,
        saved.evidenceNotes ?? null,
        saved.evidencePhotos,
        saved.createdAt,
        saved.updatedAt,
        JSON.stringify(saved),
      ]
    );
    return saved;
  }

  appendTrace(entry: OcppTraceEntry): void {
    this.traces.push(entry);
    let countForCharger = 0;
    for (let index = this.traces.length - 1; index >= 0; index -= 1) {
      const item = this.traces[index];
      if (item?.organizationId === entry.organizationId && item.chargePointId === entry.chargePointId) {
        countForCharger += 1;
        if (countForCharger > MAX_TRACES_PER_CHARGER) {
          const [removed] = this.traces.splice(index, 1);
          if (removed) {
            this.enqueueWrite("DELETE FROM ocpp_traces WHERE id = $1", [removed.id]);
          }
        }
      }
    }
    this.enqueueWrite(
      `INSERT INTO ocpp_traces (id, organization_id, charge_point_id, timestamp, data)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [
        entry.id,
        entry.organizationId,
        entry.chargePointId,
        entry.timestamp,
        JSON.stringify(entry),
      ]
    );
  }

  listTraces(organizationId?: string, chargePointId?: string, limit = 100): OcppTraceEntry[] {
    return this.traces
      .filter(
        (trace) =>
          (!organizationId || trace.organizationId === organizationId) &&
          (!chargePointId || trace.chargePointId === chargePointId)
      )
      .slice(-limit)
      .reverse();
  }

  clearTraces(organizationId?: string, chargePointId?: string): void {
    const matches = (trace: OcppTraceEntry) =>
      (!organizationId || trace.organizationId === organizationId) &&
      (!chargePointId || trace.chargePointId === chargePointId);
    const removed = this.traces.filter(matches);
    for (const trace of removed) {
      this.enqueueWrite("DELETE FROM ocpp_traces WHERE id = $1", [trace.id]);
    }
    for (let index = this.traces.length - 1; index >= 0; index -= 1) {
      if (this.traces[index] && matches(this.traces[index]!)) this.traces.splice(index, 1);
    }
  }
}
