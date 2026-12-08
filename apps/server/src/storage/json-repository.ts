import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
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

interface PersistedState {
  nextTransactionId: number;
  chargers: ChargerRecord[];
  idTags: IdTagRecord[];
  rfidLedger?: RfidLedgerEntry[];
  sessions: SessionRecord[];
  workOrders?: WorkOrderRecord[];
  traces: OcppTraceEntry[];
  persistentData?: Partial<Record<PersistentDataTable, Record<string, unknown>>>;
}

const MAX_TRACES_PER_CHARGER = 1000;
const MAX_LEDGER_ENTRIES = 5000;

export class JsonFileRepository implements StorageRepository {
  private readonly filePath: string;
  private chargers = new Map<string, ChargerRecord>();
  private idTags = new Map<string, IdTagRecord>();
  private rfidLedger: RfidLedgerEntry[] = [];
  private sessions = new Map<number, SessionRecord>();
  private workOrders = new Map<string, WorkOrderRecord>();
  private traces: OcppTraceEntry[] = [];
  private persistentData = new Map<PersistentDataTable, Map<string, unknown>>();
  private txCounter = 1000;
  private flushTimer: NodeJS.Timeout | undefined;

  constructor(filePath: string) {
    this.filePath = filePath;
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

  async init(): Promise<void> {
    try {
      const raw = await readFile(this.filePath, "utf-8");
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      this.txCounter = typeof parsed.nextTransactionId === "number" ? parsed.nextTransactionId : 1000;

      for (const charger of parsed.chargers ?? []) {
        this.chargers.set(this.chargerKey(charger.organizationId, charger.chargePointId), {
          ...charger,
          online: false,
        });
      }
      for (const tag of parsed.idTags ?? []) {
        const norm = this.normalizeTagRecord(tag);
        this.idTags.set(this.tagKey(norm.organizationId, norm.tagId), norm);
      }
      this.rfidLedger = Array.isArray(parsed.rfidLedger) ? parsed.rfidLedger : [];
      for (const session of parsed.sessions ?? []) {
        this.sessions.set(session.transactionId, session);
      }
      for (const workOrder of parsed.workOrders ?? []) {
        this.workOrders.set(workOrder.id, workOrder);
      }
      this.traces = Array.isArray(parsed.traces) ? parsed.traces : [];
      if (parsed.persistentData && typeof parsed.persistentData === "object") {
        for (const [table, entries] of Object.entries(parsed.persistentData)) {
          if (!entries || typeof entries !== "object") continue;
          const tableMap = new Map<string, unknown>();
          for (const [key, value] of Object.entries(entries)) {
            tableMap.set(key, value);
          }
          this.persistentData.set(table as PersistentDataTable, tableMap);
        }
      }
    } catch {
      this.upsertIdTag({
        id: "seed-tag-1",
        organizationId: "default-org",
        tagId: "DEADBEEF01",
        label: "Default Test RFID Card",
        active: true,
        billingMode: "postpaid",
        balanceFen: 0,
        activeTxId: null,
        createdAt: new Date().toISOString(),
      });
    }
  }

  private scheduleFlush(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
    }
    this.flushTimer = setTimeout(() => {
      void this.flushNow();
    }, 500);
  }

  async flushNow(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = undefined;
    }
    const serializedPersistentData: Partial<Record<PersistentDataTable, Record<string, unknown>>> = {};
    for (const [table, tableMap] of this.persistentData.entries()) {
      const obj: Record<string, unknown> = {};
      for (const [key, value] of tableMap.entries()) {
        obj[key] = value;
      }
      serializedPersistentData[table] = obj;
    }
    const state: PersistedState = {
      nextTransactionId: this.txCounter,
      chargers: Array.from(this.chargers.values()),
      idTags: Array.from(this.idTags.values()),
      rfidLedger: this.rfidLedger.slice(-MAX_LEDGER_ENTRIES),
      sessions: Array.from(this.sessions.values()),
      workOrders: Array.from(this.workOrders.values()),
      traces: this.traces.slice(-2000),
      persistentData: serializedPersistentData,
    };
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, JSON.stringify(state, null, 2), "utf-8");
  }

  loadPersistentData(table: PersistentDataTable): PersistentDataRecord[] {
    const tableMap = this.persistentData.get(table);
    if (!tableMap) return [];
    return Array.from(tableMap.entries()).map(([key, value]) => ({
      key,
      value: JSON.parse(JSON.stringify(value)) as unknown,
    }));
  }

  upsertPersistentData(table: PersistentDataTable, key: string, value: unknown): void {
    let tableMap = this.persistentData.get(table);
    if (!tableMap) {
      tableMap = new Map<string, unknown>();
      this.persistentData.set(table, tableMap);
    }
    tableMap.set(key, JSON.parse(JSON.stringify(value)) as unknown);
    this.scheduleFlush();
  }

  deletePersistentData(table: PersistentDataTable, key: string): void {
    const tableMap = this.persistentData.get(table);
    if (!tableMap) return;
    if (tableMap.delete(key)) {
      this.scheduleFlush();
    }
  }

  listChargers(organizationId?: string): ChargerRecord[] {
    const all = Array.from(this.chargers.values());
    if (!organizationId) return all;
    return all.filter((c) => c.organizationId === organizationId);
  }

  getCharger(organizationId: string, chargePointId: string): ChargerRecord | undefined {
    return this.chargers.get(this.chargerKey(organizationId, chargePointId));
  }

  upsertCharger(charger: ChargerRecord): ChargerRecord {
    this.chargers.set(this.chargerKey(charger.organizationId, charger.chargePointId), charger);
    this.scheduleFlush();
    return charger;
  }

  listIdTags(organizationId: string): IdTagRecord[] {
    return Array.from(this.idTags.values())
      .filter((t) => t.organizationId === organizationId)
      .map((t) => this.normalizeTagRecord(t));
  }

  getIdTag(organizationId: string, tagId: string): IdTagRecord | undefined {
    const found = this.idTags.get(this.tagKey(organizationId, tagId));
    return found ? this.normalizeTagRecord(found) : undefined;
  }

  upsertIdTag(tag: IdTagRecord): IdTagRecord {
    const normalized = this.normalizeTagRecord(tag);
    this.idTags.set(this.tagKey(normalized.organizationId, normalized.tagId), normalized);
    this.scheduleFlush();
    return normalized;
  }

  deleteIdTag(organizationId: string, tagId: string): boolean {
    const deleted = this.idTags.delete(this.tagKey(organizationId, tagId));
    if (deleted) this.scheduleFlush();
    return deleted;
  }

  appendRfidLedger(entry: RfidLedgerEntry): RfidLedgerEntry {
    this.rfidLedger.push({
      ...entry,
      tagId: entry.tagId.toUpperCase(),
      deltaFen: Math.round(Number(entry.deltaFen)),
      balanceAfterFen: Math.round(Number(entry.balanceAfterFen)),
    });
    if (this.rfidLedger.length > MAX_LEDGER_ENTRIES) {
      this.rfidLedger = this.rfidLedger.slice(-MAX_LEDGER_ENTRIES);
    }
    this.scheduleFlush();
    return entry;
  }

  listRfidLedger(organizationId: string, tagId?: string, limit = 100): RfidLedgerEntry[] {
    const upperTag = tagId?.trim().toUpperCase();
    const filtered = this.rfidLedger.filter((item) => {
      if (item.organizationId !== organizationId) return false;
      if (upperTag && item.tagId.toUpperCase() !== upperTag) return false;
      return true;
    });
    return filtered.slice(-limit).reverse();
  }

  listSessions(organizationId?: string): SessionRecord[] {
    const all = Array.from(this.sessions.values()).sort((a, b) =>
      b.startedAt.localeCompare(a.startedAt)
    );
    if (!organizationId) return all;
    return all.filter((s) => s.organizationId === organizationId);
  }

  getSessionByTransactionId(transactionId: number): SessionRecord | undefined {
    return this.sessions.get(transactionId);
  }

  getActiveSession(
    organizationId: string,
    chargePointId: string,
    connectorId: number
  ): SessionRecord | undefined {
    for (const session of this.sessions.values()) {
      if (
        session.organizationId === organizationId &&
        session.chargePointId === chargePointId &&
        session.connectorId === connectorId &&
        !session.stoppedAt
      ) {
        return session;
      }
    }
    return undefined;
  }

  nextTransactionId(): number {
    this.txCounter += 1;
    this.scheduleFlush();
    return this.txCounter;
  }

  upsertSession(session: SessionRecord): SessionRecord {
    this.sessions.set(session.transactionId, session);
    this.scheduleFlush();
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
    this.workOrders.set(workOrder.id, {
      ...workOrder,
      evidencePhotos: [...workOrder.evidencePhotos],
    });
    this.scheduleFlush();
    return workOrder;
  }

  appendTrace(entry: OcppTraceEntry): void {
    this.traces.push(entry);
    let countForCharger = 0;
    for (let i = this.traces.length - 1; i >= 0; i -= 1) {
      const item = this.traces[i];
      if (
        item &&
        item.organizationId === entry.organizationId &&
        item.chargePointId === entry.chargePointId
      ) {
        countForCharger += 1;
        if (countForCharger > MAX_TRACES_PER_CHARGER) {
          this.traces.splice(i, 1);
        }
      }
    }
    this.scheduleFlush();
  }

  listTraces(organizationId?: string, chargePointId?: string, limit = 100): OcppTraceEntry[] {
    const filtered = this.traces.filter((t) => {
      if (organizationId && t.organizationId !== organizationId) return false;
      if (chargePointId && t.chargePointId !== chargePointId) return false;
      return true;
    });
    return filtered.slice(-limit).reverse();
  }

  clearTraces(organizationId?: string, chargePointId?: string): void {
    if (!organizationId && !chargePointId) {
      this.traces = [];
    } else {
      this.traces = this.traces.filter((t) => {
        const matchOrg = !organizationId || t.organizationId === organizationId;
        const matchCp = !chargePointId || t.chargePointId === chargePointId;
        return !(matchOrg && matchCp);
      });
    }
    this.scheduleFlush();
  }
}